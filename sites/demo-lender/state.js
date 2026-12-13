import { validateSharedSummary } from "./lib/consent.js";
import {
  DEMO_LENDER_NAME,
  DEMO_OFFER_NOTICE,
  LENDER_RULE_TABLE,
  MIN_MONTHS_HISTORY,
  MIN_PRINCIPAL_GHS,
  PRINCIPAL_STEP_GHS,
  makeInitialOffer,
} from "./lib/lender.js";
import {
  MAX_NEGOTIATION_ROUNDS,
  evaluateCounterOffer,
  issueOfferLetter,
} from "./lib/negotiation.js";

export const MOMO_PROOF_URL = "https://momo-proof-oaw.vercel.app/";

export function getPublishedRules() {
  return {
    lenderName: DEMO_LENDER_NAME,
    fictionalDemo: true,
    currency: "GHS",
    minMonthsHistory: MIN_MONTHS_HISTORY,
    minAverageMonthlyInflow: 500,
    minPrincipal: MIN_PRINCIPAL_GHS,
    principalStep: PRINCIPAL_STEP_GHS,
    maxNegotiationRounds: MAX_NEGOTIATION_ROUNDS,
    tiers: LENDER_RULE_TABLE.map((tier) => ({
      id: tier.id,
      label: tier.label,
      minAverageInflow: tier.minAverageInflow,
      minPositiveRatio: tier.minPositiveRatio,
      maxBoostUses: Number.isFinite(tier.maxBoostUses) ? tier.maxBoostUses : "unlimited",
      inflowMultiplier: tier.inflowMultiplier,
      absoluteCap: tier.absoluteCap,
      allowedTerms: [...tier.allowedTerms],
      feeRatePerFourWeeksPercent: tier.feeRatePerFourWeeksPercent,
    })),
    notice: DEMO_OFFER_NOTICE,
    partnerLinks: {
      momoProof: MOMO_PROOF_URL,
    },
  };
}

export function runInitialOfferCalculation(summaryInput, requestedAmount) {
  try {
    const validated = validateSharedSummary(summaryInput);
    const decision = makeInitialOffer(validated, requestedAmount);
    return { ok: true, decision };
  } catch (error) {
    return { ok: false, reason: error.message };
  }
}

export function runCounterOfferEvaluation(summaryInput, proposal, round = 1) {
  try {
    const validated = validateSharedSummary(summaryInput);
    const response = evaluateCounterOffer(validated, proposal, round);
    return { ok: true, response };
  } catch (error) {
    return { ok: false, reason: error.message };
  }
}

export function createLenderStore() {
  let latestSummary = null;
  let latestOffer = null;
  let latestDecision = null;
  let latestCounter = null;
  let latestLetter = null;
  let version = 0;
  const listeners = new Set();

  function notify() {
    for (const listener of listeners) {
      listener();
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    getState() {
      return {
        version,
        rules: getPublishedRules(),
        latestSummary,
        latestOffer,
        latestDecision,
        latestCounter,
        latestLetter,
      };
    },

    calculateOffer(summaryInput, requestedAmount) {
      const result = runInitialOfferCalculation(summaryInput, requestedAmount);
      if (!result.ok) {
        return result;
      }
      latestSummary = validateSharedSummary(summaryInput);
      latestDecision = result.decision;
      latestOffer = result.decision.approved ? result.decision.offer : null;
      latestCounter = null;
      version += 1;
      notify();
      return { ok: true, decision: result.decision, version };
    },

    evaluateCounter(summaryInput, proposal, round = 1) {
      const result = runCounterOfferEvaluation(summaryInput, proposal, round);
      if (!result.ok) {
        return result;
      }
      latestSummary = validateSharedSummary(summaryInput);
      latestCounter = result.response;
      if (result.response.status !== "declined") {
        latestOffer = result.response.offer;
      }
      version += 1;
      notify();
      return { ok: true, response: result.response, version };
    },

    checkIssueLetter({ offer, borrowerAlias, expectedVersion }) {
      if (expectedVersion !== version) {
        return {
          ok: false,
          reason: `Stale state version ${expectedVersion}; current version is ${version}. Read website_get_lender_rules again.`,
        };
      }
      if (!borrowerAlias || !String(borrowerAlias).trim()) {
        return { ok: false, reason: "Borrower alias is required for the offer letter." };
      }
      if (!offer || typeof offer.principal !== "number" || typeof offer.termWeeks !== "number") {
        return { ok: false, reason: "A valid Demo Lender offer is required." };
      }
      if (
        typeof offer.totalFee !== "number" ||
        typeof offer.totalRepayable !== "number" ||
        typeof offer.weeklyPayment !== "number" ||
        offer.termWeeks <= 0
      ) {
        return { ok: false, reason: "Offer must include numeric totalFee, totalRepayable and weeklyPayment." };
      }
      const expectedTotal = Math.round((offer.principal + offer.totalFee) * 100) / 100;
      const expectedWeekly = Math.ceil(Math.round(expectedTotal * 100) / offer.termWeeks) / 100;
      if (
        Math.abs(offer.totalRepayable - expectedTotal) > 0.001 ||
        Math.abs(offer.weeklyPayment - expectedWeekly) > 0.001
      ) {
        return {
          ok: false,
          reason: `Offer math mismatch: expected totalRepayable GHS ${expectedTotal.toFixed(2)} and weeklyPayment GHS ${expectedWeekly.toFixed(2)} for principal GHS ${offer.principal} + fee GHS ${offer.totalFee} over ${offer.termWeeks} weeks.`,
        };
      }
      return { ok: true, offer, borrowerAlias: String(borrowerAlias).trim() };
    },

    issueLetter({ offer, borrowerAlias, expectedVersion, issuedAt }) {
      const check = this.checkIssueLetter({ offer, borrowerAlias, expectedVersion });
      if (!check.ok) {
        return check;
      }
      try {
        const letter = issueOfferLetter(
          offer,
          borrowerAlias,
          issuedAt ?? new Date().toISOString(),
        );
        latestOffer = offer;
        latestLetter = letter;
        version += 1;
        notify();
        return { ok: true, offerLetter: letter, version };
      } catch (error) {
        return { ok: false, reason: error.message };
      }
    },
  };
}

export const lenderStore = createLenderStore();
