import type { SharedProofSummary } from "./consent.ts";
import {
  DEMO_LENDER_NAME,
  DEMO_OFFER_NOTICE,
  LENDER_RULE_TABLE,
  MIN_PRINCIPAL_GHS,
  PRINCIPAL_STEP_GHS,
  priceOffer,
  resolveTierAllowance,
  type LoanOffer,
} from "./lender.ts";

export const MAX_NEGOTIATION_ROUNDS = 3;

export interface CounterProposal {
  principal: number;
  termWeeks: number;
}

export type BorrowerEvaluation =
  | { decision: "accept"; reason: string }
  | {
      decision: "counter";
      proposal: CounterProposal;
      offer: LoanOffer;
      expectedWeeklyPayment: number;
      reason: string;
    }
  | { decision: "walk_away"; reason: string };

export type LenderCounterResponse =
  | { status: "accepted"; offer: LoanOffer; reason: string }
  | { status: "countered_within_table"; offer: LoanOffer; reason: string }
  | { status: "declined"; reasons: string[] };

export type OfferRuleCheck = { ok: true; offer: LoanOffer } | { ok: false; reason: string };

export interface OfferLetter {
  status: "DEMO_OFFER_ONLY";
  lenderName: string;
  borrowerAlias: string;
  issuedAt: string;
  currency: "GHS";
  tier: LoanOffer["tier"];
  principal: number;
  termWeeks: number;
  feeRatePercent: number;
  totalFee: number;
  totalRepayable: number;
  weeklyPayment: number;
  disclaimer: string;
}

function tierById(id: LoanOffer["tier"]) {
  const tier = LENDER_RULE_TABLE.find((entry) => entry.id === id);
  if (tier === undefined) {
    throw new Error(`Unknown tier: ${id}`);
  }
  return tier;
}

function floorToStep(amount: number, step: number): number {
  return Math.floor(amount / step) * step;
}

export function evaluateOfferForBorrower(
  offer: LoanOffer,
  maxWeeklyPayment: number,
): BorrowerEvaluation {
  if (!Number.isFinite(maxWeeklyPayment) || maxWeeklyPayment <= 0) {
    throw new Error("Maximum weekly payment must be a positive finite number");
  }

  if (offer.weeklyPayment <= maxWeeklyPayment) {
    return {
      decision: "accept",
      reason: `Weekly payment of GHS ${offer.weeklyPayment} fits within your GHS ${maxWeeklyPayment} weekly limit.`,
    };
  }

  const tier = tierById(offer.tier);
  const sortedTerms = [...offer.allowedTerms].sort((a, b) => a - b);

  for (const term of sortedTerms) {
    if (term <= offer.termWeeks) {
      continue;
    }
    const candidate = priceOffer(tier, offer.principal, term, offer.maxPrincipal);
    if (candidate.weeklyPayment <= maxWeeklyPayment) {
      return {
        decision: "counter",
        proposal: { principal: candidate.principal, termWeeks: candidate.termWeeks },
        offer: candidate,
        expectedWeeklyPayment: candidate.weeklyPayment,
        reason: `Extending to ${candidate.termWeeks} weeks lowers the weekly payment to GHS ${candidate.weeklyPayment}.`,
      };
    }
  }

  const longestTerm = sortedTerms[sortedTerms.length - 1]!;
  for (
    let principal = floorToStep(offer.principal, PRINCIPAL_STEP_GHS);
    principal >= MIN_PRINCIPAL_GHS;
    principal -= PRINCIPAL_STEP_GHS
  ) {
    const candidate = priceOffer(tier, principal, longestTerm, offer.maxPrincipal);
    if (candidate.weeklyPayment <= maxWeeklyPayment) {
      return {
        decision: "counter",
        proposal: { principal: candidate.principal, termWeeks: candidate.termWeeks },
        offer: candidate,
        expectedWeeklyPayment: candidate.weeklyPayment,
        reason: `Reducing principal to GHS ${candidate.principal} over ${candidate.termWeeks} weeks brings the weekly payment to GHS ${candidate.weeklyPayment}.`,
      };
    }
  }

  return {
    decision: "walk_away",
    reason: `Even the minimum loan of GHS ${MIN_PRINCIPAL_GHS} over ${longestTerm} weeks exceeds your GHS ${maxWeeklyPayment} weekly limit.`,
  };
}

export function sameOfferTerms(left: LoanOffer, right: LoanOffer): boolean {
  return (
    left.tier === right.tier &&
    left.principal === right.principal &&
    left.termWeeks === right.termWeeks &&
    Math.abs(left.feeRatePercent - right.feeRatePercent) <= 0.001 &&
    Math.abs(left.totalFee - right.totalFee) <= 0.001 &&
    Math.abs(left.totalRepayable - right.totalRepayable) <= 0.001 &&
    Math.abs(left.weeklyPayment - right.weeklyPayment) <= 0.001
  );
}

export function checkOfferAgainstRules(
  summary: SharedProofSummary,
  offer: LoanOffer,
): OfferRuleCheck {
  const eligibility = resolveTierAllowance(summary);
  if (!eligibility.eligible) {
    return {
      ok: false,
      reason: `Demo Lender's rate card has no offer for this summary. ${eligibility.reasons.join(" ")}`,
    };
  }

  const { tier, maxPrincipal } = eligibility.allowance;
  if (offer.tier !== tier.id) {
    return {
      ok: false,
      reason: `The approved summary is Tier ${tier.id}, not Tier ${offer.tier}, on Demo Lender's rate card.`,
    };
  }
  if (!(offer.principal >= MIN_PRINCIPAL_GHS && offer.principal <= maxPrincipal)) {
    return {
      ok: false,
      reason: `GHS ${offer.principal} is outside the GHS ${MIN_PRINCIPAL_GHS} to GHS ${maxPrincipal} that Tier ${tier.id} allows for this summary.`,
    };
  }
  if (offer.principal % PRINCIPAL_STEP_GHS !== 0) {
    return {
      ok: false,
      reason: `GHS ${offer.principal} is not an amount Demo Lender lends. Amounts go in steps of GHS ${PRINCIPAL_STEP_GHS}.`,
    };
  }
  if (!tier.allowedTerms.includes(offer.termWeeks)) {
    return {
      ok: false,
      reason: `${offer.termWeeks} weeks is not a term on the rate card. Tier ${tier.id} allows ${tier.allowedTerms.join(", ")} weeks.`,
    };
  }

  const priced = priceOffer(tier, offer.principal, offer.termWeeks, maxPrincipal);
  if (!sameOfferTerms(priced, offer)) {
    return {
      ok: false,
      reason: `Offer does not match Demo Lender's rate card. GHS ${priced.principal} over ${priced.termWeeks} weeks at Tier ${tier.id} has a ${priced.feeRatePercent}% fee of GHS ${priced.totalFee}, GHS ${priced.totalRepayable} to repay in total and GHS ${priced.weeklyPayment} a week.`,
    };
  }
  return { ok: true, offer: priced };
}

export function evaluateCounterOffer(
  summary: SharedProofSummary,
  proposal: CounterProposal,
  round = 1,
): LenderCounterResponse {
  if (!Number.isInteger(round) || round < 1) {
    throw new Error("Negotiation round must be a positive integer");
  }
  if (round > MAX_NEGOTIATION_ROUNDS) {
    return {
      status: "declined",
      reasons: [`Negotiation limit of ${MAX_NEGOTIATION_ROUNDS} rounds reached.`],
    };
  }
  if (!Number.isFinite(proposal.principal) || proposal.principal <= 0) {
    throw new Error("Counter proposal principal must be a positive finite number");
  }
  if (!Number.isInteger(proposal.termWeeks) || proposal.termWeeks <= 0) {
    throw new Error("Counter proposal termWeeks must be a positive integer");
  }

  const eligibility = resolveTierAllowance(summary);
  if (!eligibility.eligible) {
    return { status: "declined", reasons: eligibility.reasons };
  }

  const { tier, maxPrincipal } = eligibility.allowance;
  const sortedTerms = [...tier.allowedTerms].sort((a, b) => a - b);

  const clampedPrincipal = Math.max(
    MIN_PRINCIPAL_GHS,
    Math.min(maxPrincipal, floorToStep(proposal.principal, PRINCIPAL_STEP_GHS)),
  );
  const nearestAllowedTerm = sortedTerms.reduce((best, term) => {
    const bestDiff = Math.abs(best - proposal.termWeeks);
    const currDiff = Math.abs(term - proposal.termWeeks);
    if (currDiff < bestDiff) return term;
    if (currDiff === bestDiff && term > best) return term;
    return best;
  }, sortedTerms[0]!);

  const principalInBounds =
    proposal.principal >= MIN_PRINCIPAL_GHS &&
    proposal.principal <= maxPrincipal &&
    proposal.principal % PRINCIPAL_STEP_GHS === 0;
  const termInBounds = tier.allowedTerms.includes(proposal.termWeeks);

  const offer = priceOffer(tier, clampedPrincipal, nearestAllowedTerm, maxPrincipal);

  if (principalInBounds && termInBounds) {
    return {
      status: "accepted",
      offer,
      reason: `Counter-offer of GHS ${offer.principal} over ${offer.termWeeks} weeks is within Tier ${tier.id} rules.`,
    };
  }

  const adjustments: string[] = [];
  if (!principalInBounds) {
    adjustments.push(
      `principal adjusted to GHS ${offer.principal} (Tier ${tier.id} allows GHS ${MIN_PRINCIPAL_GHS} to GHS ${maxPrincipal} in GHS ${PRINCIPAL_STEP_GHS} steps)`,
    );
  }
  if (!termInBounds) {
    adjustments.push(
      `term adjusted to ${offer.termWeeks} weeks (Tier ${tier.id} allows ${tier.allowedTerms.join(", ")} weeks)`,
    );
  }

  return {
    status: "countered_within_table",
    offer,
    reason: `Adjusted to stay within published rules: ${adjustments.join("; ")}.`,
  };
}

export function issueOfferLetter(
  offer: LoanOffer,
  borrowerAlias: string,
  issuedAt: string,
): OfferLetter {
  const alias = borrowerAlias.trim();
  if (alias === "") {
    throw new Error("Borrower alias is required for the offer letter");
  }
  if (Number.isNaN(Date.parse(issuedAt))) {
    throw new Error(`Invalid issuedAt timestamp: ${issuedAt}`);
  }

  return {
    status: "DEMO_OFFER_ONLY",
    lenderName: DEMO_LENDER_NAME,
    borrowerAlias: alias,
    issuedAt,
    currency: offer.currency,
    tier: offer.tier,
    principal: offer.principal,
    termWeeks: offer.termWeeks,
    feeRatePercent: offer.feeRatePercent,
    totalFee: offer.totalFee,
    totalRepayable: offer.totalRepayable,
    weeklyPayment: offer.weeklyPayment,
    disclaimer: DEMO_OFFER_NOTICE,
  };
}
