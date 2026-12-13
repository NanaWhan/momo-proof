import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { buildSharedSummary, validateSharedSummary } from "../src/consent.ts";
import type { Summary } from "../src/types.ts";

function makeSummary(overrides: Partial<Summary> = {}): Summary {
  return {
    from: "2026-08",
    to: "2026-11",
    months: [
      {
        month: "2026-08",
        totalIn: 2400,
        totalOut: 1800,
        fees: 12,
        boostUses: 0,
        boostFees: 0,
        endedNegative: false,
      },
      {
        month: "2026-09",
        totalIn: 2600,
        totalOut: 1900,
        fees: 15,
        boostUses: 1,
        boostFees: 2.5,
        endedNegative: false,
      },
      {
        month: "2026-10",
        totalIn: 2100,
        totalOut: 2300,
        fees: 18,
        boostUses: 2,
        boostFees: 5,
        endedNegative: true,
      },
      {
        month: "2026-11",
        totalIn: 2900,
        totalOut: 2000,
        fees: 14,
        boostUses: 0,
        boostFees: 0,
        endedNegative: false,
      },
    ],
    averageMonthlyInflow: 2500,
    monthsPositive: 3,
    monthsWithIncome: 4,
    unreadCount: 1,
    ...overrides,
  };
}

describe("consent boundary", () => {
  it("projects a Summary down to aggregate fields only with unverifiedSelfReported set", () => {
    const shared = buildSharedSummary(makeSummary());

    assert.deepEqual(shared, {
      periodFrom: "2026-08",
      periodTo: "2026-11",
      monthCount: 4,
      averageMonthlyInflow: 2500,
      monthsPositive: 3,
      monthsWithIncome: 4,
      monthsEndedNegative: 1,
      boostUsesTotal: 3,
      unreadCount: 1,
      unverifiedSelfReported: true,
    });
    assert.equal("months" in shared, false);
    assert.equal("transactions" in shared, false);
  });

  it("rejects empty month arrays when building a shared summary", () => {
    assert.throws(
      () => buildSharedSummary(makeSummary({ months: [], monthsPositive: 0, monthsWithIncome: 0 })),
      /at least one month/,
    );
  });

  it("rejects unexpected private fields such as raw transactions, messages or counterparties", () => {
    const base = buildSharedSummary(makeSummary());

    assert.throws(
      () => validateSharedSummary({ ...base, transactions: [] }),
      /Unexpected field in shared summary: transactions/,
    );
    assert.throws(
      () => validateSharedSummary({ ...base, messages: ["raw sms"] }),
      /Unexpected field in shared summary: messages/,
    );
    assert.throws(
      () => validateSharedSummary({ ...base, counterparty: "SAMPLE MERCHANT" }),
      /Unexpected field in shared summary: counterparty/,
    );
  });

  it("rejects invalid shapes, counts and unverifiedSelfReported values", () => {
    const base = buildSharedSummary(makeSummary());

    assert.throws(() => validateSharedSummary(null), /must be an object/);
    assert.throws(() => validateSharedSummary([]), /must be an object/);
    assert.throws(
      () => validateSharedSummary({ ...base, periodFrom: "   " }),
      /Invalid 'periodFrom'/,
    );
    assert.throws(
      () => validateSharedSummary({ ...base, monthCount: 0 }),
      /Invalid 'monthCount': must be at least 1/,
    );
    assert.throws(
      () => validateSharedSummary({ ...base, averageMonthlyInflow: -10 }),
      /Invalid 'averageMonthlyInflow'/,
    );
    assert.throws(
      () => validateSharedSummary({ ...base, monthsPositive: 5 }),
      /'monthsPositive' cannot exceed 'monthCount'/,
    );
    assert.throws(
      () => validateSharedSummary({ ...base, monthsWithIncome: 5 }),
      /'monthsWithIncome' cannot exceed 'monthCount'/,
    );
    assert.throws(
      () => validateSharedSummary({ ...base, monthsEndedNegative: 5 }),
      /'monthsEndedNegative' cannot exceed 'monthCount'/,
    );
    assert.throws(
      () => validateSharedSummary({ ...base, monthsPositive: 3, monthsEndedNegative: 2 }),
      /'monthsPositive' plus 'monthsEndedNegative' cannot exceed 'monthCount'/,
    );
    assert.throws(
      () => validateSharedSummary({ ...base, unverifiedSelfReported: false }),
      /'unverifiedSelfReported' must be true/,
    );
  });
});
