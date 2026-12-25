import { proofStore } from "./state.js";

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

export function registerActions(actions, store = proofStore) {
  actions.register({
    name: "get_proof_state",
    description:
      "Read MoMo Proof state: version, whether a statement is loaded, whether the visitor approved sharing, the next step, Demo Lender link and honest limit notice. Only after approval, also the 10 approved summary fields, the ready-made lenderSummaryLine, the weekly payment limit, demo offers, suggestedOffer (the full rate-card terms of the last suggested change), suggestedOfferConfirmed, and lenderConfirmedOffers, the offers Demo Lender itself returned for this summary. Never returns transactions, monthly totals, unread lines, SMS text or counterparty names.",
    effect: "read",
    availability: "local-only",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    execute() {
      return store.getAssistantView();
    },
  });

  actions.register({
    name: "get_approved_summary",
    description:
      "Read only the borrower-approved aggregate SharedProofSummary fields (never raw transactions or SMS), or return ok false when nothing has been approved yet.",
    effect: "read",
    availability: "local-only",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    execute() {
      return store.getApprovedSummary();
    },
  });

  actions.register({
    name: "evaluate_borrower_offer",
    description:
      "Check a Demo Lender offer against the published rate card and the approved summary, then compare it with the borrower's maximum weekly payment in GHS. Returns accept, a counter with the full rate-card terms in offer (also kept as suggestedOffer in website_get_proof_state), or walk_away. Refuses until the visitor approves a summary.",
    effect: "read",
    availability: "local-only",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["offer", "maxWeeklyPayment"],
      properties: {
        offer: LOAN_OFFER_SCHEMA,
        maxWeeklyPayment: {
          type: "number",
          minimum: 1,
          description:
            "Maximum weekly repayment in GHS, from maxWeeklyPayment in website_get_proof_state. It cannot be above the limit saved on the page.",
        },
      },
    },
    execute(args) {
      return store.evaluateOffer(args.offer, args.maxWeeklyPayment);
    },
  });

  actions.register({
    name: "accept_offer",
    description:
      "Record the borrower's acceptance of a fictional demo offer and generate a DEMO_OFFER_ONLY letter. Requires an approved summary, the current version from website_get_proof_state, terms that match the published rate card and that Demo Lender itself returned for this summary (lenderConfirmedOffers), and a weekly payment within the visitor's saved limit. The browser asks the visitor to confirm first. No money moves and nothing is signed.",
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
          description: "Name or alias the visitor wants printed on the demo offer letter.",
        },
        expectedVersion: {
          type: "integer",
          minimum: 0,
          description: "Current state version from website_get_proof_state.",
        },
      },
    },
    execute(args) {
      return store.acceptOffer(args);
    },
  });
}
