import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import type { SharedProofSummary } from "../src/consent.ts";
import {
  DEMO_LENDER_NAME,
  DEMO_OFFER_NOTICE,
  LENDER_RULE_TABLE,
  makeInitialOffer,
  priceOffer,
  resolveTierAllowance,
} from "../src/lender.ts";

function makeShared(overrides: Partial<SharedProofSummary> = {}): SharedProofSummary {
  return {
    periodFrom: "2026-08",
    periodTo: "2026-11",
    monthCount: 4,
    averageMonthlyInflow: 2800,
    monthsPositive: 3,
    monthsWithIncome: 4,
    monthsEndedNegative: 1,
    boostUsesTotal: 1,
    unreadCount: 0,
    unverifiedSelfReported: true,
    ...overrides,
  };
}

describe("demo lender rule table", () => {
  it("produces deterministic Tier A offers with exact integer-cents pricing", () => {
    const summary = makeShared({ averageMonthlyInflow: 2800, monthsPositive: 3, boostUsesTotal: 1 });
    const first = makeInitialOffer(summary);
    const second = makeInitialOffer(summary);

    assert.deepEqual(first, second);
    assert.equal(first.approved, true);
    if (!first.approved) return;

    assert.equal(first.offer.lenderName, DEMO_LENDER_NAME);
    assert.equal(first.offer.currency, "GHS");
    assert.equal(first.offer.tier, "A");
    assert.equal(first.offer.maxPrincipal, 4200);
    assert.equal(first.offer.principal, 4200);
    assert.equal(first.offer.termWeeks, 8);
    assert.equal(first.offer.feeRatePercent, 8);
    assert.equal(first.offer.totalFee, 336);
    assert.equal(first.offer.totalRepayable, 4536);
    assert.equal(first.offer.weeklyPayment, 567);
    assert.deepEqual(first.offer.allowedTerms, [4, 8, 12, 16]);
    assert.equal(first.offer.notice, DEMO_OFFER_NOTICE);
  });

  it("caps Tier A at the absolute ceiling and floors fractional multipliers to 50 GHS steps", () => {
    const highInflow = makeInitialOffer(makeShared({ averageMonthlyInflow: 5000 }));
    assert.equal(highInflow.approved, true);
    if (highInflow.approved) {
      assert.equal(highInflow.offer.tier, "A");
      assert.equal(highInflow.offer.maxPrincipal, 5000);
    }

    const oddInflow = makeInitialOffer(makeShared({ averageMonthlyInflow: 2530 }));
    assert.equal(oddInflow.approved, true);
    if (oddInflow.approved) {
      assert.equal(oddInflow.offer.tier, "A");
      assert.equal(oddInflow.offer.maxPrincipal, 3750);
    }
  });

  it("downgrades from Tier A to Tier B and Tier C when Boost use or positive ratio drops", () => {
    const tierBByBoost = makeInitialOffer(
      makeShared({ averageMonthlyInflow: 2800, monthsPositive: 3, boostUsesTotal: 2 }),
    );
    assert.equal(tierBByBoost.approved, true);
    if (tierBByBoost.approved) {
      assert.equal(tierBByBoost.offer.tier, "B");
      assert.equal(tierBByBoost.offer.maxPrincipal, 2800);
      assert.equal(tierBByBoost.offer.feeRatePercent, 10);
      assert.deepEqual(tierBByBoost.offer.allowedTerms, [4, 8, 12]);
    }

    const tierCByBoost = makeInitialOffer(
      makeShared({ averageMonthlyInflow: 2800, monthsPositive: 3, boostUsesTotal: 5 }),
    );
    assert.equal(tierCByBoost.approved, true);
    if (tierCByBoost.approved) {
      assert.equal(tierCByBoost.offer.tier, "C");
      assert.equal(tierCByBoost.offer.maxPrincipal, 1200);
      assert.equal(tierCByBoost.offer.feeRatePercent, 12);
      assert.deepEqual(tierCByBoost.offer.allowedTerms, [4, 8]);
    }

    const tierCByInflow = makeInitialOffer(
      makeShared({ averageMonthlyInflow: 700, monthsPositive: 2, monthsEndedNegative: 1, boostUsesTotal: 0 }),
    );
    assert.equal(tierCByInflow.approved, true);
    if (tierCByInflow.approved) {
      assert.equal(tierCByInflow.offer.tier, "C");
      assert.equal(tierCByInflow.offer.maxPrincipal, 400);
    }
  });

  it("clamps requestedAmount down to 50 GHS steps and never exceeds the tier cap", () => {
    const summary = makeShared({ averageMonthlyInflow: 1500, monthsPositive: 2, boostUsesTotal: 2 });

    const floored = makeInitialOffer(summary, 975);
    assert.equal(floored.approved, true);
    if (floored.approved) {
      assert.equal(floored.offer.tier, "B");
      assert.equal(floored.offer.maxPrincipal, 1500);
      assert.equal(floored.offer.principal, 950);
    }

    const capped = makeInitialOffer(summary, 4000);
    assert.equal(capped.approved, true);
    if (capped.approved) {
      assert.equal(capped.offer.principal, 1500);
    }
  });

  it("declines with explicit reasons when history, income months, negative months or inflow fail", () => {
    const shortHistory = makeInitialOffer(
      makeShared({ monthCount: 2, monthsPositive: 2, monthsWithIncome: 2, monthsEndedNegative: 0 }),
    );
    assert.equal(shortHistory.approved, false);
    if (!shortHistory.approved) {
      assert.match(shortHistory.reasons[0] ?? "", /At least 3 months/);
    }

    const lowIncomeMonths = makeInitialOffer(
      makeShared({ monthCount: 4, monthsPositive: 2, monthsWithIncome: 2, monthsEndedNegative: 1 }),
    );
    assert.equal(lowIncomeMonths.approved, false);
    if (!lowIncomeMonths.approved) {
      assert.match(lowIncomeMonths.reasons.join(" "), /Income must appear in at least 3 of 4 months/);
    }

    const tooManyNegative = makeInitialOffer(
      makeShared({ monthCount: 4, monthsPositive: 1, monthsWithIncome: 4, monthsEndedNegative: 3 }),
    );
    assert.equal(tooManyNegative.approved, false);
    if (!tooManyNegative.approved) {
      assert.match(tooManyNegative.reasons.join(" "), /Too many months ended negative/);
    }

    const lowInflow = makeInitialOffer(makeShared({ averageMonthlyInflow: 499.99 }));
    assert.equal(lowInflow.approved, false);
    if (!lowInflow.approved) {
      assert.match(lowInflow.reasons.join(" "), /at least GHS 500/);
    }
  });

  it("rounds weekly payments up to whole pesewas and rejects invalid principal or term inputs", () => {
    const tierB = LENDER_RULE_TABLE[1]!;
    const offer = priceOffer(tierB, 1000, 12, 1500);
    assert.equal(offer.feeRatePercent, 15);
    assert.equal(offer.totalFee, 150);
    assert.equal(offer.totalRepayable, 1150);
    assert.equal(offer.weeklyPayment, 95.84);

    assert.throws(() => priceOffer(tierB, 50, 8, 1500), /outside allowed range/);
    assert.throws(() => priceOffer(tierB, 2000, 8, 1500), /outside allowed range/);
    assert.throws(() => priceOffer(tierB, 1000, 16, 1500), /Term 16 weeks is not allowed/);

    assert.throws(() => makeInitialOffer(makeShared(), 50), /at least GHS 100/);
    assert.throws(() => makeInitialOffer(makeShared(), Number.NaN), /at least GHS 100/);

    const ineligible = resolveTierAllowance(makeShared({ averageMonthlyInflow: 200 }));
    assert.equal(ineligible.eligible, false);
  });
});
