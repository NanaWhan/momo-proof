import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { buildSharedSummary, type SharedProofSummary } from "../src/consent.ts";
import {
  DEMO_LENDER_NAME,
  DEMO_OFFER_NOTICE,
  makeInitialOffer,
  type LoanOffer,
} from "../src/lender.ts";
import {
  MAX_NEGOTIATION_ROUNDS,
  checkOfferAgainstRules,
  evaluateCounterOffer,
  evaluateOfferForBorrower,
  issueOfferLetter,
} from "../src/negotiation.ts";
import { summarise } from "../src/summary.ts";
import type { Transaction } from "../src/types.ts";

function makeShared(overrides: Partial<SharedProofSummary> = {}): SharedProofSummary {
  return {
    periodFrom: "2026-08",
    periodTo: "2026-11",
    monthCount: 4,
    averageMonthlyInflow: 2000,
    monthsPositive: 3,
    monthsWithIncome: 4,
    monthsEndedNegative: 1,
    boostUsesTotal: 1,
    unreadCount: 0,
    unverifiedSelfReported: true,
    ...overrides,
  };
}

describe("borrower and lender negotiation", () => {
  it("passes every offer Demo Lender can make and refuses each one with a changed figure", () => {
    let checked = 0;
    for (const averageMonthlyInflow of [500, 833.33, 1200, 1999.99, 2500, 2833.33, 9000]) {
      const summary = makeShared({ averageMonthlyInflow });
      for (let principal = 100; principal <= 5000; principal += 350) {
        for (const termWeeks of [4, 8, 12, 16]) {
          const reply = evaluateCounterOffer(summary, { principal, termWeeks });
          assert.notEqual(reply.status, "declined");
          if (reply.status === "declined") continue;
          assert.deepEqual(checkOfferAgainstRules(summary, reply.offer), { ok: true, offer: reply.offer });
          for (const field of ["feeRatePercent", "totalFee", "totalRepayable", "weeklyPayment"] as const) {
            const changed: LoanOffer = { ...reply.offer, [field]: reply.offer[field] - 0.01 };
            assert.equal(checkOfferAgainstRules(summary, changed).ok, false, field);
          }
          checked += 1;
        }
      }
    }
    assert.equal(checked, 7 * 15 * 4);
  });

  it("refuses any offer for a summary the rate card declines", () => {
    const decision = makeInitialOffer(makeShared(), 1000);
    assert.equal(decision.approved, true);
    if (!decision.approved) return;
    const check = checkOfferAgainstRules(makeShared({ averageMonthlyInflow: 200 }), decision.offer);
    assert.equal(check.ok, false);
    if (check.ok) return;
    assert.match(check.reason, /no offer for this summary.*GHS 500/);
  });

  it("accepts an initial offer when the weekly payment fits the borrower limit", () => {
    const decision = makeInitialOffer(makeShared(), 1000);
    assert.equal(decision.approved, true);
    if (!decision.approved) return;

    const evalResult = evaluateOfferForBorrower(decision.offer, 150);
    assert.equal(evalResult.decision, "accept");
  });

  it("counters by extending the term first, then reducing principal in 50 GHS steps, or walks away", () => {
    const decision = makeInitialOffer(makeShared(), 1200);
    assert.equal(decision.approved, true);
    if (!decision.approved) return;

    const extendResult = evaluateOfferForBorrower(decision.offer, 120);
    assert.equal(extendResult.decision, "counter");
    if (extendResult.decision === "counter") {
      assert.deepEqual(extendResult.proposal, { principal: 1200, termWeeks: 12 });
      assert.equal(extendResult.expectedWeeklyPayment, 115);
    }

    const reduceResult = evaluateOfferForBorrower(decision.offer, 80);
    assert.equal(reduceResult.decision, "counter");
    if (reduceResult.decision === "counter") {
      assert.deepEqual(reduceResult.proposal, { principal: 800, termWeeks: 12 });
      assert.equal(reduceResult.expectedWeeklyPayment, 76.67);
    }

    const walkResult = evaluateOfferForBorrower(decision.offer, 5);
    assert.equal(walkResult.decision, "walk_away");

    assert.throws(() => evaluateOfferForBorrower(decision.offer, 0), /positive finite number/);
    assert.throws(() => evaluateOfferForBorrower(decision.offer, -20), /positive finite number/);
  });

  it("accepts an in-table counter-offer and clamps out-of-table counters strictly inside the rule table", () => {
    const summary = makeShared({ averageMonthlyInflow: 2000, monthsPositive: 3, boostUsesTotal: 1 });

    const accepted = evaluateCounterOffer(summary, { principal: 1200, termWeeks: 12 }, 1);
    assert.equal(accepted.status, "accepted");
    if (accepted.status === "accepted") {
      assert.equal(accepted.offer.principal, 1200);
      assert.equal(accepted.offer.termWeeks, 12);
      assert.equal(accepted.offer.tier, "B");
    }

    const clamped = evaluateCounterOffer(summary, { principal: 4500, termWeeks: 20 }, 1);
    assert.equal(clamped.status, "countered_within_table");
    if (clamped.status === "countered_within_table") {
      assert.equal(clamped.offer.tier, "B");
      assert.equal(clamped.offer.principal, 2000);
      assert.equal(clamped.offer.termWeeks, 12);
      assert.equal(clamped.offer.allowedTerms.includes(clamped.offer.termWeeks), true);
      assert.equal(clamped.offer.principal <= clamped.offer.maxPrincipal, true);
    }

    const oddStep = evaluateCounterOffer(summary, { principal: 975, termWeeks: 10 }, 2);
    assert.equal(oddStep.status, "countered_within_table");
    if (oddStep.status === "countered_within_table") {
      assert.equal(oddStep.offer.principal, 950);
      assert.equal(oddStep.offer.termWeeks, 12);
    }
  });

  it("enforces the round cap, declines ineligible summaries, and rejects invalid counter inputs", () => {
    const summary = makeShared();

    const tooManyRounds = evaluateCounterOffer(
      summary,
      { principal: 1000, termWeeks: 12 },
      MAX_NEGOTIATION_ROUNDS + 1,
    );
    assert.equal(tooManyRounds.status, "declined");
    if (tooManyRounds.status === "declined") {
      assert.match(tooManyRounds.reasons[0] ?? "", /Negotiation limit of 3 rounds/);
    }

    const ineligible = evaluateCounterOffer(
      makeShared({ averageMonthlyInflow: 300 }),
      { principal: 200, termWeeks: 4 },
      1,
    );
    assert.equal(ineligible.status, "declined");

    assert.throws(
      () => evaluateCounterOffer(summary, { principal: 1000, termWeeks: 8 }, 0),
      /positive integer/,
    );
    assert.throws(
      () => evaluateCounterOffer(summary, { principal: -500, termWeeks: 8 }, 1),
      /positive finite number/,
    );
    assert.throws(
      () => evaluateCounterOffer(summary, { principal: 1000, termWeeks: 0 }, 1),
      /positive integer/,
    );
  });

  it("issues a clearly marked DEMO_OFFER_ONLY letter and rejects blank aliases or invalid dates", () => {
    const decision = makeInitialOffer(makeShared(), 1000);
    assert.equal(decision.approved, true);
    if (!decision.approved) return;

    const letter = issueOfferLetter(decision.offer, "  Sample Trader  ", "2026-12-13T03:00:00Z");
    assert.equal(letter.status, "DEMO_OFFER_ONLY");
    assert.equal(letter.lenderName, DEMO_LENDER_NAME);
    assert.equal(letter.borrowerAlias, "Sample Trader");
    assert.equal(letter.principal, 1000);
    assert.equal(letter.disclaimer, DEMO_OFFER_NOTICE);

    assert.throws(
      () => issueOfferLetter(decision.offer, "   ", "2026-12-13T03:00:00Z"),
      /Borrower alias is required/,
    );
    assert.throws(
      () => issueOfferLetter(decision.offer, "Sample Trader", "not-a-timestamp"),
      /Invalid issuedAt timestamp/,
    );
  });

  it("runs end to end from raw transactions through consent summary, initial offer, counter and demo letter", () => {
    const transactions: Transaction[] = [
      {
        id: "1",
        at: "2026-08-10T10:00:00Z",
        direction: "in",
        amount: 2600,
        fee: 0,
        tax: 0,
        kind: "receive",
        counterparty: "CLIENT A",
        reference: "inv-1",
        balanceAfter: 2600,
        source: "statement",
      },
      {
        id: "2",
        at: "2026-08-18T10:00:00Z",
        direction: "out",
        amount: 1400,
        fee: 10,
        tax: 0,
        kind: "merchant",
        counterparty: "SUPPLIER A",
        reference: "",
        balanceAfter: 1190,
        source: "statement",
      },
      {
        id: "3",
        at: "2026-09-12T10:00:00Z",
        direction: "in",
        amount: 2800,
        fee: 0,
        tax: 0,
        kind: "receive",
        counterparty: "CLIENT B",
        reference: "inv-2",
        balanceAfter: 3990,
        source: "statement",
      },
      {
        id: "4",
        at: "2026-09-20T10:00:00Z",
        direction: "out",
        amount: 1900,
        fee: 12,
        tax: 0,
        kind: "merchant",
        counterparty: "SUPPLIER B",
        reference: "",
        balanceAfter: 2078,
        source: "statement",
      },
      {
        id: "5",
        at: "2026-10-14T10:00:00Z",
        direction: "in",
        amount: 3000,
        fee: 0,
        tax: 0,
        kind: "receive",
        counterparty: "CLIENT C",
        reference: "inv-3",
        balanceAfter: 5078,
        source: "statement",
      },
      {
        id: "6",
        at: "2026-10-25T10:00:00Z",
        direction: "out",
        amount: 2100,
        fee: 15,
        tax: 0,
        kind: "merchant",
        counterparty: "SUPPLIER C",
        reference: "",
        balanceAfter: 2963,
        source: "statement",
      },
    ];

    const summary = summarise(transactions, { from: "2026-08", to: "2026-10" });
    const shared = buildSharedSummary(summary);
    const initial = makeInitialOffer(shared, 2000);
    assert.equal(initial.approved, true);
    if (!initial.approved) return;

    assert.equal(initial.offer.tier, "A");
    assert.equal(initial.offer.weeklyPayment, 270);

    const borrowerReply = evaluateOfferForBorrower(initial.offer, 200);
    assert.equal(borrowerReply.decision, "counter");
    if (borrowerReply.decision !== "counter") return;

    const lenderReply = evaluateCounterOffer(shared, borrowerReply.proposal, 1);
    assert.equal(lenderReply.status, "accepted");
    if (lenderReply.status !== "accepted") return;

    assert.equal(lenderReply.offer.termWeeks, 12);
    assert.equal(lenderReply.offer.weeklyPayment, 186.67);

    const finalEval = evaluateOfferForBorrower(lenderReply.offer, 200);
    assert.equal(finalEval.decision, "accept");

    const letter = issueOfferLetter(lenderReply.offer, "Accra Tailor Demo", "2026-12-13T03:05:00Z");
    assert.equal(letter.status, "DEMO_OFFER_ONLY");
    assert.equal(letter.totalRepayable, 2240);
  });
});
