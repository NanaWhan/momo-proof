import { buildSharedSummary, validateSharedSummary } from "./lib/consent.js";
import { mergeSources } from "./lib/merge.js";
import { evaluateOfferForBorrower, issueOfferLetter } from "./lib/negotiation.js";
import { parseSms } from "./lib/sms.js";
import { parseStatement } from "./lib/statement.js";
import { summarise } from "./lib/summary.js";

export const APPROVED_SUMMARY_STORAGE_KEY = "momo-proof-approved-summary-v1";
export const DEMO_LENDER_URL = "http://localhost:8081/";
export const HONEST_LIMIT_NOTICE =
  "Self-reported and unverified: Demo Lender cannot cryptographically verify that uploaded statements or SMS are genuine. A real system requires a signed provider statement or open data-sharing API.";

function readApprovedFromStorage() {
  if (typeof globalThis.localStorage === "undefined") {
    return null;
  }
  const raw = globalThis.localStorage.getItem(APPROVED_SUMMARY_STORAGE_KEY);
  if (!raw) {
    return null;
  }
  try {
    return validateSharedSummary(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeApprovedToStorage(summary) {
  if (typeof globalThis.localStorage === "undefined") {
    return;
  }
  if (summary === null) {
    globalThis.localStorage.removeItem(APPROVED_SUMMARY_STORAGE_KEY);
    return;
  }
  globalThis.localStorage.setItem(APPROVED_SUMMARY_STORAGE_KEY, JSON.stringify(summary));
}

export function createProofStore() {
  let transactions = [];
  let unread = [];
  let summary = null;
  let approvedSummary = readApprovedFromStorage();
  let maxWeeklyPayment = null;
  let acceptedOffer = null;
  let version = 0;

  return {
    loadSources({ statementText = "", smsText = "", from, to }) {
      const stmt = parseStatement(statementText);
      const sms = parseSms(smsText);
      transactions = mergeSources(stmt.transactions, sms.transactions);
      unread = [...stmt.unread, ...sms.unread];
      summary = summarise(transactions, {
        from,
        to,
        unreadCount: unread.length,
      });
      approvedSummary = null;
      writeApprovedToStorage(null);
      acceptedOffer = null;
      version += 1;
      return this.getState();
    },

    approveSummary() {
      if (summary === null) {
        return {
          ok: false,
          reason: "Load a MoMo statement or SMS messages before approving a summary.",
        };
      }
      approvedSummary = buildSharedSummary(summary);
      writeApprovedToStorage(approvedSummary);
      version += 1;
      return { ok: true, approvedSummary, version };
    },

    revokeApprovedSummary() {
      approvedSummary = null;
      writeApprovedToStorage(null);
      version += 1;
      return { ok: true, version };
    },

    setMaxWeeklyPayment(amount) {
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
        return { ok: false, reason: "Weekly limit must be a positive number in GHS." };
      }
      maxWeeklyPayment = Math.round(amount * 100) / 100;
      version += 1;
      return { ok: true, maxWeeklyPayment, version };
    },

    getApprovedSummary() {
      const current = approvedSummary ?? readApprovedFromStorage();
      if (current === null) {
        return {
          ok: false,
          reason:
            "No approved cash-flow summary yet. Review your summary on MoMo Proof and click Approve before sharing with Demo Lender (Fictional).",
        };
      }
      return {
        ok: true,
        summary: validateSharedSummary(current),
      };
    },

    evaluateOffer(offer, limitOverride) {
      const limit = limitOverride ?? maxWeeklyPayment;
      if (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) {
        return {
          ok: false,
          reason: "Set a positive weekly repayment limit in GHS before evaluating an offer.",
        };
      }
      try {
        return {
          ok: true,
          evaluation: evaluateOfferForBorrower(offer, limit),
        };
      } catch (error) {
        return { ok: false, reason: error.message };
      }
    },

    acceptOffer({ offer, borrowerAlias, expectedVersion, issuedAt }) {
      if (expectedVersion !== version) {
        return {
          ok: false,
          reason: `Stale state version ${expectedVersion}; current version is ${version}. Read website_get_proof_state again.`,
        };
      }
      try {
        const letter = issueOfferLetter(
          offer,
          borrowerAlias,
          issuedAt ?? new Date().toISOString(),
        );
        acceptedOffer = letter;
        version += 1;
        return { ok: true, offerLetter: letter, version };
      } catch (error) {
        return { ok: false, reason: error.message };
      }
    },

    getState() {
      return {
        version,
        hasLoadedData: summary !== null,
        transactionCount: transactions.length,
        unreadCount: unread.length,
        unreadReasons: unread.map((item) => item.reason),
        summary,
        approvedSummary,
        maxWeeklyPayment,
        acceptedOffer,
        partnerLinks: {
          demoLender: DEMO_LENDER_URL,
        },
        honestLimitNotice: HONEST_LIMIT_NOTICE,
      };
    },
  };
}

export const proofStore = createProofStore();
