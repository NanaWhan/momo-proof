import { validateSharedSummary, type SharedProofSummary } from "./consent.ts";

export type LenderTierId = "A" | "B" | "C";

export interface TierRule {
  readonly id: LenderTierId;
  readonly label: string;
  readonly minAverageInflow: number;
  readonly minPositiveRatio: number;
  readonly maxBoostUses: number;
  readonly inflowMultiplier: number;
  readonly absoluteCap: number;
  readonly allowedTerms: readonly number[];
  readonly feeRatePerFourWeeksPercent: number;
}

export const DEMO_LENDER_NAME = "Demo Lender (Fictional)";
export const MIN_MONTHS_HISTORY = 3;
export const MIN_PRINCIPAL_GHS = 100;
export const PRINCIPAL_STEP_GHS = 50;
export const DEMO_OFFER_NOTICE =
  "Fictional demo offer only. No money moves and nothing is signed. Cash-flow summary is self-reported and unverified.";

export const LENDER_RULE_TABLE: readonly TierRule[] = [
  {
    id: "A",
    label: "Strong cash flow",
    minAverageInflow: 2500,
    minPositiveRatio: 0.75,
    maxBoostUses: 1,
    inflowMultiplier: 1.5,
    absoluteCap: 5000,
    allowedTerms: [4, 8, 12, 16],
    feeRatePerFourWeeksPercent: 4,
  },
  {
    id: "B",
    label: "Standard cash flow",
    minAverageInflow: 1200,
    minPositiveRatio: 0.5,
    maxBoostUses: 3,
    inflowMultiplier: 1.0,
    absoluteCap: 3000,
    allowedTerms: [4, 8, 12],
    feeRatePerFourWeeksPercent: 5,
  },
  {
    id: "C",
    label: "Starter cash flow",
    minAverageInflow: 500,
    minPositiveRatio: 0,
    maxBoostUses: Number.POSITIVE_INFINITY,
    inflowMultiplier: 0.6,
    absoluteCap: 1200,
    allowedTerms: [4, 8],
    feeRatePerFourWeeksPercent: 6,
  },
];

export interface LoanOffer {
  lenderName: string;
  currency: "GHS";
  tier: LenderTierId;
  principal: number;
  termWeeks: number;
  feeRatePercent: number;
  totalFee: number;
  totalRepayable: number;
  weeklyPayment: number;
  maxPrincipal: number;
  allowedTerms: readonly number[];
  notice: string;
}

export type UnderwritingDecision =
  | { approved: true; offer: LoanOffer }
  | { approved: false; lenderName: string; reasons: string[] };

export interface TierAllowance {
  tier: TierRule;
  maxPrincipal: number;
}

function floorToStep(amount: number, step: number): number {
  return Math.floor(amount / step) * step;
}

function ceilCents(cents: number): number {
  return Math.ceil(cents) / 100;
}

export function priceOffer(
  tier: TierRule,
  principal: number,
  termWeeks: number,
  maxPrincipal: number,
): LoanOffer {
  if (!Number.isFinite(principal) || principal < MIN_PRINCIPAL_GHS || principal > maxPrincipal) {
    throw new Error(
      `Principal ${principal} is outside allowed range ${MIN_PRINCIPAL_GHS} to ${maxPrincipal}`,
    );
  }
  if (!tier.allowedTerms.includes(termWeeks)) {
    throw new Error(
      `Term ${termWeeks} weeks is not allowed for tier ${tier.id} (allowed: ${tier.allowedTerms.join(", ")})`,
    );
  }

  const fourWeekBlocks = termWeeks / 4;
  const feeRatePercent = tier.feeRatePerFourWeeksPercent * fourWeekBlocks;
  const principalCents = Math.round(principal * 100);
  const totalFeeCents = Math.round((principalCents * feeRatePercent) / 100);
  const totalRepayableCents = principalCents + totalFeeCents;
  const weeklyPayment = ceilCents(totalRepayableCents / termWeeks);

  return {
    lenderName: DEMO_LENDER_NAME,
    currency: "GHS",
    tier: tier.id,
    principal: principalCents / 100,
    termWeeks,
    feeRatePercent,
    totalFee: totalFeeCents / 100,
    totalRepayable: totalRepayableCents / 100,
    weeklyPayment,
    maxPrincipal,
    allowedTerms: [...tier.allowedTerms],
    notice: DEMO_OFFER_NOTICE,
  };
}

export function resolveTierAllowance(
  summaryInput: SharedProofSummary,
): { eligible: true; allowance: TierAllowance } | { eligible: false; reasons: string[] } {
  const summary = validateSharedSummary(summaryInput);
  const reasons: string[] = [];

  if (summary.monthCount < MIN_MONTHS_HISTORY) {
    reasons.push(
      `At least ${MIN_MONTHS_HISTORY} months of history are required (received ${summary.monthCount}).`,
    );
  }

  const minIncomeMonths = Math.ceil(summary.monthCount * 0.67);
  if (summary.monthsWithIncome < minIncomeMonths) {
    reasons.push(
      `Income must appear in at least ${minIncomeMonths} of ${summary.monthCount} months (received ${summary.monthsWithIncome}).`,
    );
  }

  const maxNegativeMonths = Math.floor(summary.monthCount / 2);
  if (summary.monthsEndedNegative > maxNegativeMonths) {
    reasons.push(
      `Too many months ended negative (${summary.monthsEndedNegative} of ${summary.monthCount}; max allowed is ${maxNegativeMonths}).`,
    );
  }

  if (summary.averageMonthlyInflow < 500) {
    reasons.push(
      `Average monthly inflow must be at least GHS 500 (received GHS ${summary.averageMonthlyInflow}).`,
    );
  }

  if (reasons.length > 0) {
    return { eligible: false, reasons };
  }

  const positiveRatio = summary.monthsPositive / summary.monthCount;
  for (const tier of LENDER_RULE_TABLE) {
    if (
      summary.averageMonthlyInflow >= tier.minAverageInflow &&
      positiveRatio >= tier.minPositiveRatio &&
      summary.boostUsesTotal <= tier.maxBoostUses
    ) {
      const computedCap = floorToStep(
        Math.min(tier.absoluteCap, summary.averageMonthlyInflow * tier.inflowMultiplier),
        PRINCIPAL_STEP_GHS,
      );
      if (computedCap < MIN_PRINCIPAL_GHS) {
        return {
          eligible: false,
          reasons: [`Computed maximum principal is below GHS ${MIN_PRINCIPAL_GHS}.`],
        };
      }
      return { eligible: true, allowance: { tier, maxPrincipal: computedCap } };
    }
  }

  return {
    eligible: false,
    reasons: ["Cash-flow summary did not meet any published lending tier."],
  };
}

export function makeInitialOffer(
  summaryInput: SharedProofSummary,
  requestedAmount?: number,
): UnderwritingDecision {
  const eligibility = resolveTierAllowance(summaryInput);
  if (!eligibility.eligible) {
    return {
      approved: false,
      lenderName: DEMO_LENDER_NAME,
      reasons: eligibility.reasons,
    };
  }

  if (requestedAmount !== undefined) {
    if (!Number.isFinite(requestedAmount) || requestedAmount < MIN_PRINCIPAL_GHS) {
      throw new Error(`Requested amount must be at least GHS ${MIN_PRINCIPAL_GHS}`);
    }
  }

  const { tier, maxPrincipal } = eligibility.allowance;
  const target =
    requestedAmount === undefined
      ? maxPrincipal
      : Math.max(
          MIN_PRINCIPAL_GHS,
          Math.min(maxPrincipal, floorToStep(requestedAmount, PRINCIPAL_STEP_GHS)),
        );
  const initialTerm = tier.allowedTerms.includes(8) ? 8 : tier.allowedTerms[0]!;

  return {
    approved: true,
    offer: priceOffer(tier, target, initialTerm, maxPrincipal),
  };
}
