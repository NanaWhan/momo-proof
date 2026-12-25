import { buildSharedSummary, validateSharedSummary } from "./lib/consent.js";
import { mergeSources } from "./lib/merge.js";
import {
  checkOfferAgainstRules,
  evaluateOfferForBorrower,
  issueOfferLetter,
  sameOfferTerms,
} from "./lib/negotiation.js";
import { parseSms } from "./lib/sms.js";
import { parseStatement } from "./lib/statement.js";
import { summarise } from "./lib/summary.js";

export const APPROVED_SUMMARY_STORAGE_KEY = "momo-proof-approved-summary-v1";
const APPROVAL_ID_STORAGE_KEY = "momo-proof-approval-id-v1";
export const DEMO_LENDER_URL = "https://demo-lender-oaw.vercel.app/";
export const HONEST_LIMIT_NOTICE =
  "Self-reported and unverified: Demo Lender cannot cryptographically verify that uploaded statements or SMS are genuine. A real system requires a signed provider statement or open data-sharing API.";

const APPROVE_FIRST =
  "The visitor has not approved a cash-flow summary yet. Ask them to check the numbers under What the lender can see and press Approve and share.";
const LOAD_FIRST =
  "No statement is loaded. Ask the visitor to load the sample data or import an MTN MoMo statement, then press Approve and share.";

function returnedOffer(action, result) {
  if (result?.ok !== true) {
    return null;
  }
  if (action === "calculate_loan_offer") {
    return result.decision?.approved === true ? result.decision.offer : null;
  }
  if (action === "evaluate_counter_offer") {
    return ["accepted", "countered_within_table"].includes(result.response?.status)
      ? result.response.offer
      : null;
  }
  return null;
}

export function formatLenderSummaryLine(summary) {
  return [
    `${summary.periodFrom}..${summary.periodTo}`,
    `${summary.monthCount}mo`,
    `avg=${summary.averageMonthlyInflow}`,
    `pos=${summary.monthsPositive}`,
    `inc=${summary.monthsWithIncome}`,
    `neg=${summary.monthsEndedNegative}`,
    `boost=${summary.boostUsesTotal}`,
    `unread=${summary.unreadCount}`,
    "unverified=true",
  ].join(" ");
}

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

function readApprovalId() {
  return globalThis.localStorage?.getItem(APPROVAL_ID_STORAGE_KEY) ?? null;
}

function newApprovalId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function writeApprovedToStorage(summary, approvalId = null) {
  if (typeof globalThis.localStorage === "undefined") {
    return;
  }
  if (summary === null) {
    globalThis.localStorage.removeItem(APPROVED_SUMMARY_STORAGE_KEY);
    globalThis.localStorage.removeItem(APPROVAL_ID_STORAGE_KEY);
    return;
  }
  globalThis.localStorage.setItem(APPROVAL_ID_STORAGE_KEY, approvalId);
  globalThis.localStorage.setItem(APPROVED_SUMMARY_STORAGE_KEY, JSON.stringify(summary));
}

export function createProofStore() {
  let transactions = [];
  let unread = [];
  let summary = null;
  let approvedSummary = readApprovedFromStorage();
  let approvalId = readApprovalId();
  let maxWeeklyPayment = null;
  let activeOffer = null;
  let suggestedOffer = null;
  let acceptedOffer = null;
  let lenderOffers = [];
  let offersMadeFor = null;
  let version = 0;
  let withdrawals = 0;
  let wasRevoked = false;
  const listeners = new Set();

  function notify() {
    for (const listener of listeners) {
      listener();
    }
  }

  function clearApproval() {
    if (approvedSummary !== null) {
      withdrawals += 1;
      wasRevoked = true;
    }
    approvedSummary = null;
    suggestedOffer = null;
    lenderOffers = [];
  }

  function dropOffersForOtherSummary() {
    if (approvedSummary !== null && offersMadeFor !== JSON.stringify(approvedSummary)) {
      activeOffer = null;
      acceptedOffer = null;
      offersMadeFor = null;
    }
  }

  function isConfirmed(offer) {
    return offer !== null && lenderOffers.some((confirmed) => sameOfferTerms(confirmed, offer));
  }

  function syncApproval() {
    if (typeof globalThis.localStorage === "undefined") {
      return;
    }
    const stored = readApprovedFromStorage();
    const storedId = readApprovalId();
    if (
      storedId === approvalId &&
      JSON.stringify(stored) === JSON.stringify(approvedSummary)
    ) {
      return;
    }
    clearApproval();
    approvedSummary = stored;
    approvalId = storedId;
    dropOffersForOtherSummary();
    version += 1;
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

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
      clearApproval();
      wasRevoked = false;
      approvalId = null;
      writeApprovedToStorage(null);
      activeOffer = null;
      acceptedOffer = null;
      version += 1;
      notify();
      return this.getState();
    },

    approveSummary() {
      if (summary === null) {
        return {
          ok: false,
          reason: "Load a MoMo statement or SMS messages before approving a summary.",
        };
      }
      syncApproval();
      const next = buildSharedSummary(summary);
      if (approvedSummary !== null && JSON.stringify(next) !== JSON.stringify(approvedSummary)) {
        clearApproval();
      }
      approvedSummary = next;
      approvalId = newApprovalId();
      dropOffersForOtherSummary();
      writeApprovedToStorage(approvedSummary, approvalId);
      version += 1;
      notify();
      return { ok: true, approvedSummary, version };
    },

    revokeApprovedSummary() {
      clearApproval();
      approvalId = null;
      writeApprovedToStorage(null);
      version += 1;
      notify();
      return { ok: true, version };
    },

    refreshApproval() {
      syncApproval();
      notify();
    },

    getWithdrawals() {
      syncApproval();
      return withdrawals;
    },

    setMaxWeeklyPayment(amount) {
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
        return { ok: false, reason: "Weekly limit must be a positive number in GHS." };
      }
      maxWeeklyPayment = Math.round(amount * 100) / 100;
      version += 1;
      notify();
      return { ok: true, maxWeeklyPayment, version };
    },

    getApprovedSummary() {
      syncApproval();
      if (approvedSummary === null) {
        return {
          ok: false,
          reason:
            "No approved cash-flow summary yet. Review your summary on MoMo Proof and click Approve before sharing with Demo Lender (Fictional).",
        };
      }
      return {
        ok: true,
        summary: validateSharedSummary(approvedSummary),
      };
    },

    evaluateOffer(offer, limitOverride) {
      syncApproval();
      if (approvedSummary === null) {
        return { ok: false, reason: APPROVE_FIRST };
      }
      const limit = limitOverride ?? maxWeeklyPayment;
      if (typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0) {
        return {
          ok: false,
          reason: "Set a positive weekly repayment limit in GHS before evaluating an offer.",
        };
      }
      if (maxWeeklyPayment !== null && limit > maxWeeklyPayment) {
        return {
          ok: false,
          reason: `The visitor's weekly limit on this page is GHS ${maxWeeklyPayment}. They can raise it under Import statement.`,
        };
      }
      try {
        const check = checkOfferAgainstRules(approvedSummary, offer);
        if (!check.ok) {
          return check;
        }
        const evaluation = evaluateOfferForBorrower(check.offer, limit);
        activeOffer = check.offer;
        offersMadeFor = JSON.stringify(approvedSummary);
        suggestedOffer = evaluation.decision === "counter" ? evaluation.offer : null;
        notify();
        return {
          ok: true,
          evaluation,
        };
      } catch (error) {
        return { ok: false, reason: error.message };
      }
    },

    recordLenderResult({ action, args, result }) {
      syncApproval();
      if (approvedSummary === null) {
        return false;
      }
      try {
        const offer = returnedOffer(action, result);
        if (
          !offer ||
          JSON.stringify(validateSharedSummary(args.summary)) !==
            JSON.stringify(validateSharedSummary(approvedSummary))
        ) {
          return false;
        }
        const check = checkOfferAgainstRules(approvedSummary, offer);
        if (!check.ok) {
          return false;
        }
        if (!isConfirmed(check.offer)) {
          lenderOffers.push(check.offer);
        }
        activeOffer = check.offer;
        offersMadeFor = JSON.stringify(approvedSummary);
      } catch {
        return false;
      }
      notify();
      return true;
    },

    checkAcceptOffer({ offer, borrowerAlias, expectedVersion }) {
      syncApproval();
      if (approvedSummary === null) {
        return { ok: false, reason: APPROVE_FIRST };
      }
      if (expectedVersion !== version) {
        return {
          ok: false,
          reason: `Stale state version ${expectedVersion}; current version is ${version}. Read website_get_proof_state again.`,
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
      const check = checkOfferAgainstRules(approvedSummary, offer);
      if (!check.ok) {
        return check;
      }
      if (maxWeeklyPayment === null) {
        return {
          ok: false,
          reason: "No weekly repayment limit is saved. Ask the visitor to set it under Import statement first.",
        };
      }
      if (check.offer.weeklyPayment > maxWeeklyPayment) {
        return {
          ok: false,
          reason: `GHS ${check.offer.weeklyPayment} a week is over your GHS ${maxWeeklyPayment} weekly limit. Ask for a longer term or a smaller amount, or raise the limit under Import statement.`,
        };
      }
      if (!isConfirmed(check.offer)) {
        return {
          ok: false,
          reason: `Demo Lender has not confirmed GHS ${check.offer.principal} over ${check.offer.termWeeks} weeks for this summary yet. Ask Demo Lender for those exact terms, then accept.`,
        };
      }
      return { ok: true, offer: check.offer, borrowerAlias: String(borrowerAlias).trim() };
    },

    acceptOffer({ offer, borrowerAlias, expectedVersion, issuedAt }) {
      const check = this.checkAcceptOffer({ offer, borrowerAlias, expectedVersion });
      if (!check.ok) {
        return check;
      }
      try {
        const letter = issueOfferLetter(
          check.offer,
          check.borrowerAlias,
          issuedAt ?? new Date().toISOString(),
        );
        activeOffer = check.offer;
        offersMadeFor = JSON.stringify(approvedSummary);
        suggestedOffer = null;
        acceptedOffer = letter;
        version += 1;
        notify();
        return { ok: true, offerLetter: letter, version };
      } catch (error) {
        return { ok: false, reason: error.message };
      }
    },

    getLocalView() {
      return {
        transactions: transactions.map((tx) => ({ ...tx })),
        unread: unread.map((item) => ({ ...item })),
        activeOffer,
        activeOfferConfirmed: isConfirmed(activeOffer),
        sharePreview: summary === null ? null : buildSharedSummary(summary),
        wasRevoked,
      };
    },

    getAssistantView() {
      syncApproval();
      const approved = approvedSummary !== null;
      return {
        version,
        hasLoadedData: summary !== null,
        approved,
        nextStep: approved
          ? "The visitor approved these 10 numbers for sharing."
          : summary === null
            ? LOAD_FIRST
            : APPROVE_FIRST,
        approvedSummary,
        lenderSummaryLine: approved ? formatLenderSummaryLine(approvedSummary) : null,
        maxWeeklyPayment: approved ? maxWeeklyPayment : null,
        activeOffer: approved ? activeOffer : null,
        suggestedOffer: approved ? suggestedOffer : null,
        suggestedOfferConfirmed: approved && isConfirmed(suggestedOffer),
        lenderConfirmedOffers: approved ? lenderOffers.map((offer) => ({ ...offer })) : null,
        acceptedOffer: approved ? acceptedOffer : null,
        partnerLinks: {
          demoLender: DEMO_LENDER_URL,
        },
        honestLimitNotice: HONEST_LIMIT_NOTICE,
      };
    },

    getState() {
      syncApproval();
      return {
        version,
        hasLoadedData: summary !== null,
        transactionCount: transactions.length,
        unreadCount: unread.length,
        unreadReasons: unread.map((item) => item.reason),
        summary,
        approvedSummary,
        maxWeeklyPayment,
        activeOffer,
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
