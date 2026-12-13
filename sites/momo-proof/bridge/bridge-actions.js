import { validateSharedSummary } from "../lib/consent.js";
import { APPROVED_SUMMARY_STORAGE_KEY } from "../state.js";

export const CALLERS = ["https://demo-lender-oaw.vercel.app"];

export function readApprovedSummaryFromStorage(storage = globalThis.localStorage) {
  if (!storage) {
    return {
      ok: false,
      reason:
        "No approved cash-flow summary is available in this browser context. Open MoMo Proof to review and approve your summary first.",
    };
  }
  const raw = storage.getItem(APPROVED_SUMMARY_STORAGE_KEY);
  if (!raw) {
    return {
      ok: false,
      reason:
        "No approved cash-flow summary yet. Open MoMo Proof to review and approve your summary before Demo Lender can read it.",
    };
  }
  try {
    return {
      ok: true,
      summary: validateSharedSummary(JSON.parse(raw)),
    };
  } catch (error) {
    return {
      ok: false,
      reason: `Stored summary failed validation: ${error.message}`,
    };
  }
}

export function registerActions(actions, storage = globalThis.localStorage) {
  actions.register({
    name: "get_approved_summary",
    description:
      "Read only the borrower-approved aggregate cash-flow summary from MoMo Proof. Never returns raw SMS, transaction rows or counterparties.",
    effect: "read",
    availability: "bridge",
    callerOrigins: CALLERS,
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    execute() {
      return readApprovedSummaryFromStorage(storage);
    },
  });
}
