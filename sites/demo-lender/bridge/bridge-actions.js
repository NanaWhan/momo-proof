import { SHARED_SUMMARY_SCHEMA } from "../site-actions.js";
import {
  getPublishedRules,
  runCounterOfferEvaluation,
  runInitialOfferCalculation,
} from "../state.js";

export const CALLERS = ["https://momo-proof-oaw.vercel.app"];

export function registerActions(actions) {
  actions.register({
    name: "get_lender_rules",
    description:
      "Read Demo Lender (Fictional) published tiers, fee rates, caps, minimum eligibility rules and MoMo Proof link.",
    effect: "read",
    availability: "bridge",
    callerOrigins: CALLERS,
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    execute() {
      return {
        rules: getPublishedRules(),
      };
    },
  });

  actions.register({
    name: "calculate_loan_offer",
    description:
      "Deterministically compute an initial fictional GHS loan offer (or explicit decline reasons) from an approved aggregate SharedProofSummary. Rejects extra or raw fields.",
    effect: "read",
    availability: "bridge",
    callerOrigins: CALLERS,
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
      return runInitialOfferCalculation(args.summary, args.requestedAmount);
    },
  });

  actions.register({
    name: "evaluate_counter_offer",
    description:
      "Evaluate a borrower counter-offer (principal and termWeeks) strictly within the published Demo Lender rule table and 3-round cap.",
    effect: "read",
    availability: "bridge",
    callerOrigins: CALLERS,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["summary", "principal", "termWeeks"],
      properties: {
        summary: SHARED_SUMMARY_SCHEMA,
        principal: { type: "number", minimum: 1, maximum: 100000 },
        termWeeks: { type: "integer", minimum: 1, maximum: 104 },
        round: { type: "integer", minimum: 1, maximum: 10 },
      },
    },
    execute(args) {
      return runCounterOfferEvaluation(
        args.summary,
        { principal: args.principal, termWeeks: args.termWeeks },
        args.round ?? 1,
      );
    },
  });
}
