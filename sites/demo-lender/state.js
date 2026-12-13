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

export const MOMO_PROOF_URL = "http://127.0.0.1:8080/";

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
  let latestLetter = null;
  let version = 0;

  return {
    getState() {
      return {
        version,
        rules: getPublishedRules(),
        latestSummary,
        latestOffer,
        latestLetter,
      };
    },

    calculateOffer(summaryInput, requestedAmount) {
      const result = runInitialOfferCalculation(summaryInput, requestedAmount);
      if (!result.ok) {
        return result;
      }
      latestSummary = validateSharedSummary(summaryInput);
      latestOffer = result.decision.approved ? result.decision.offer : null;
      version += 1;
      return { ok: true, decision: result.decision, version };
    },

    evaluateCounter(summaryInput, proposal, round = 1) {
      const result = runCounterOfferEvaluation(summaryInput, proposal, round);
      if (!result.ok) {
        return result;
      }
      latestSummary = validateSharedSummary(summaryInput);
      if (result.response.status !== "declined") {
        latestOffer = result.response.offer;
      }
      version += 1;
      return { ok: true, response: result.response, version };
    },

    issueLetter({ offer, borrowerAlias, expectedVersion, issuedAt }) {
      if (expectedVersion !== version) {
        return {
          ok: false,
          reason: `Stale state version ${expectedVersion}; current version is ${version}. Read website_get_lender_rules again.`,
        };
      }
      try {
        const letter = issueOfferLetter(
          offer,
          borrowerAlias,
          issuedAt ?? new Date().toISOString(),
        );
        latestLetter = letter;
        version += 1;
        return { ok: true, offerLetter: letter, version };
      } catch (error) {
        return { ok: false, reason: error.message };
      }
    },
  };
}

export const lenderStore = createLenderStore();
