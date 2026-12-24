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
  sameOfferTerms,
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

export const ROUND_STORAGE_KEY = "demo-lender-rounds-v1";

function summaryKey(summary) {
  let hash = 2166136261;
  for (const char of JSON.stringify(validateSharedSummary(summary))) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function tabStorage() {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function createRoundLedger(storage = null) {
  const memory = new Map();

  function readStored() {
    try {
      const parsed = JSON.parse(storage?.getItem(ROUND_STORAGE_KEY) ?? "{}");
      return typeof parsed === "object" && parsed !== null ? parsed : {};
    } catch {
      return {};
    }
  }

  function used(summary) {
    const key = summaryKey(summary);
    const stored = readStored()[key];
    return Math.max(memory.get(key) ?? 0, Number.isInteger(stored) ? stored : 0);
  }

  return {
    used,
    record(summary) {
      const key = summaryKey(summary);
      const next = used(summary) + 1;
      memory.set(key, next);
      try {
        storage?.setItem(ROUND_STORAGE_KEY, JSON.stringify({ ...readStored(), [key]: next }));
      } catch {}
      return next;
    },
  };
}

export function runCounterOfferEvaluation(summaryInput, proposal, ledger) {
  try {
    const validated = validateSharedSummary(summaryInput);
    const round = ledger.used(validated) + 1;
    const response = evaluateCounterOffer(validated, proposal, round);
    if (round <= MAX_NEGOTIATION_ROUNDS) {
      ledger.record(validated);
    }
    return {
      ok: true,
      response,
      round: Math.min(round, MAX_NEGOTIATION_ROUNDS),
      roundsLeft: Math.max(0, MAX_NEGOTIATION_ROUNDS - round),
    };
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
  let quotes = [];
  const rounds = createRoundLedger();
  const listeners = new Set();

  function useSummary(summaryInput) {
    const next = validateSharedSummary(summaryInput);
    if (JSON.stringify(next) !== JSON.stringify(latestSummary)) {
      quotes = [];
    }
    latestSummary = next;
  }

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
        roundsLeft:
          latestSummary === null
            ? MAX_NEGOTIATION_ROUNDS
            : Math.max(0, MAX_NEGOTIATION_ROUNDS - rounds.used(latestSummary)),
      };
    },

    calculateOffer(summaryInput, requestedAmount) {
      const result = runInitialOfferCalculation(summaryInput, requestedAmount);
      if (!result.ok) {
        return result;
      }
      useSummary(summaryInput);
      latestDecision = result.decision;
      latestOffer = result.decision.approved ? result.decision.offer : null;
      if (latestOffer !== null) {
        quotes.push(latestOffer);
      }
      latestCounter = null;
      version += 1;
      notify();
      return { ok: true, decision: result.decision, version };
    },

    evaluateCounter(summaryInput, proposal) {
      const result = runCounterOfferEvaluation(summaryInput, proposal, rounds);
      if (!result.ok) {
        return result;
      }
      useSummary(summaryInput);
      latestCounter = result.response;
      if (result.response.status !== "declined") {
        latestOffer = result.response.offer;
        quotes.push(latestOffer);
      }
      version += 1;
      notify();
      return { ...result, version };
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
      if (quotes.length === 0) {
        return {
          ok: false,
          reason: "No quote yet on this page. Get a quote from an approved summary first.",
        };
      }
      const quoted = quotes.filter(
        (quote) => quote.principal === offer.principal && quote.termWeeks === offer.termWeeks,
      );
      if (quoted.length === 0) {
        return {
          ok: false,
          reason: `Demo Lender has not quoted GHS ${offer.principal} over ${offer.termWeeks} weeks for this summary. Ask for a quote or counter-offer on those terms first.`,
        };
      }
      const match = quoted.find((quote) => sameOfferTerms(quote, offer));
      if (match === undefined) {
        return {
          ok: false,
          reason: `Offer does not match the quote: Tier ${quoted[0].tier}, GHS ${quoted[0].totalFee} fee, GHS ${quoted[0].totalRepayable} to repay in total and GHS ${quoted[0].weeklyPayment} a week.`,
        };
      }
      return { ok: true, offer: match, borrowerAlias: String(borrowerAlias).trim() };
    },

    issueLetter({ offer, borrowerAlias, expectedVersion, issuedAt }) {
      const check = this.checkIssueLetter({ offer, borrowerAlias, expectedVersion });
      if (!check.ok) {
        return check;
      }
      try {
        const letter = issueOfferLetter(
          check.offer,
          check.borrowerAlias,
          issuedAt ?? new Date().toISOString(),
        );
        latestOffer = check.offer;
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
