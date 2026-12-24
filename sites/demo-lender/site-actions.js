import { lenderStore } from "./state.js";

export const SHARED_SUMMARY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "periodFrom",
    "periodTo",
    "monthCount",
    "averageMonthlyInflow",
    "monthsPositive",
    "monthsWithIncome",
    "monthsEndedNegative",
    "boostUsesTotal",
    "unreadCount",
    "unverifiedSelfReported",
  ],
  properties: {
    periodFrom: { type: "string", maxLength: 32 },
    periodTo: { type: "string", maxLength: 32 },
    monthCount: { type: "integer", minimum: 1, maximum: 60 },
    averageMonthlyInflow: { type: "number", minimum: 0 },
    monthsPositive: { type: "integer", minimum: 0, maximum: 60 },
    monthsWithIncome: { type: "integer", minimum: 0, maximum: 60 },
    monthsEndedNegative: { type: "integer", minimum: 0, maximum: 60 },
    boostUsesTotal: { type: "integer", minimum: 0, maximum: 500 },
    unreadCount: { type: "integer", minimum: 0, maximum: 5000 },
    unverifiedSelfReported: { type: "boolean" },
  },
};

const LOAN_OFFER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "lenderName",
    "currency",
    "tier",
    "principal",
    "termWeeks",
    "feeRatePercent",
    "totalFee",
    "totalRepayable",
    "weeklyPayment",
    "maxPrincipal",
    "allowedTerms",
    "notice",
  ],
  properties: {
    lenderName: { type: "string", maxLength: 120 },
    currency: { type: "string", enum: ["GHS"] },
    tier: { type: "string", enum: ["A", "B", "C"] },
    principal: { type: "number", minimum: 100, maximum: 5000 },
    termWeeks: { type: "integer", minimum: 4, maximum: 16 },
    feeRatePercent: { type: "number", minimum: 0, maximum: 100 },
    totalFee: { type: "number", minimum: 0 },
    totalRepayable: { type: "number", minimum: 100 },
    weeklyPayment: { type: "number", minimum: 1 },
    maxPrincipal: { type: "number", minimum: 100, maximum: 5000 },
    allowedTerms: {
      type: "array",
      minItems: 1,
      maxItems: 6,
      items: { type: "integer", minimum: 4, maximum: 16 },
    },
    notice: { type: "string", maxLength: 400 },
  },
};

export function registerActions(actions, store = lenderStore) {
  actions.register({
    name: "get_lender_rules",
    description:
      "Read Demo Lender (Fictional) published tiers, fee rates, caps, minimum eligibility rules, MoMo Proof link and current page state version.",
    effect: "read",
    availability: "local-only",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    execute() {
      return store.getState();
    },
  });

  actions.register({
    name: "calculate_loan_offer",
    description:
      "Deterministically compute an initial fictional GHS loan offer (or explicit decline reasons) from an approved aggregate SharedProofSummary. Rejects any raw transactions or extra keys.",
    effect: "read",
    availability: "local-only",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["summary"],
      properties: {
        summary: SHARED_SUMMARY_SCHEMA,
        requestedAmount: {
          type: "number",
          minimum: 100,
          maximum: 5000,
          description: "Optional requested principal in GHS.",
        },
      },
    },
    execute(args) {
      return store.calculateOffer(args.summary, args.requestedAmount);
    },
  });

  actions.register({
    name: "evaluate_counter_offer",
    description:
      "Evaluate a borrower counter-offer (principal and termWeeks) against the published Demo Lender rule table. Stays strictly within tier bounds and enforces the 3-round negotiation cap, which this site counts itself. Returns round and roundsLeft.",
    effect: "read",
    availability: "local-only",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["summary", "principal", "termWeeks"],
      properties: {
        summary: SHARED_SUMMARY_SCHEMA,
        principal: { type: "number", minimum: 1, maximum: 100000 },
        termWeeks: { type: "integer", minimum: 1, maximum: 104 },
      },
    },
    execute(args) {
      return store.evaluateCounter(args.summary, {
        principal: args.principal,
        termWeeks: args.termWeeks,
      });
    },
  });

  actions.register({
    name: "issue_offer_letter",
    description:
      "Issue a clearly labelled DEMO_OFFER_ONLY letter for an accepted fictional offer that Demo Lender quoted on this page. Requires expectedVersion from website_get_lender_rules. The browser asks the visitor to confirm first. No money moves and nothing is signed.",
    effect: "irreversible",
    availability: "local-only",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["offer", "borrowerAlias", "expectedVersion"],
      properties: {
        offer: LOAN_OFFER_SCHEMA,
        borrowerAlias: {
          type: "string",
          maxLength: 80,
          description: "Name or alias to print on the demo offer letter.",
        },
        expectedVersion: {
          type: "integer",
          minimum: 0,
          description: "Current state version from website_get_lender_rules.",
        },
      },
    },
    execute(args) {
      return store.issueLetter(args);
    },
  });
}
