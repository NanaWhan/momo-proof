import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { mergeSources } from "../src/merge.ts";
import { parseSms } from "../src/sms.ts";
import { parseStatement } from "../src/statement.ts";
import { summarise } from "../src/summary.ts";
import type { Transaction } from "../src/types.ts";

function tx(overrides: Partial<Transaction>): Transaction {
  return {
    id: "90000000001",
    at: "2026-09-15T10:00:00Z",
    direction: "in",
    amount: 100,
    fee: 0,
    tax: 0,
    kind: "receive",
    counterparty: "SAMPLE",
    reference: "",
    balanceAfter: 100,
    source: "statement",
    ...overrides,
  };
}

describe("summarise", () => {
  it("computes exact hand-checked monthly and overall totals and flags negative months", () => {
    const transactions: Transaction[] = [
      tx({ id: "1", at: "2026-08-31T23:59:59Z", direction: "in", amount: 999 }),
      tx({ id: "2", at: "2026-09-05T09:00:00Z", direction: "in", amount: 500.1 }),
      tx({ id: "3", at: "2026-09-10T12:00:00Z", direction: "in", amount: 200.2 }),
      tx({ id: "4", at: "2026-09-12T15:00:00Z", direction: "out", amount: 300.05, fee: 1.5, kind: "cash_out" }),
      tx({ id: "5", at: "2026-09-20T18:00:00Z", direction: "out", amount: 4, fee: 0, kind: "airtime", boostFee: 0.2 }),
      tx({ id: "6", at: "2026-10-02T08:00:00Z", direction: "in", amount: 100, fee: 0 }),
      tx({ id: "7", at: "2026-10-15T10:00:00Z", direction: "out", amount: 150.5, fee: 0.75, kind: "send_other_network" }),
      tx({ id: "8", at: "2026-10-22T19:00:00Z", direction: "out", amount: 10, fee: 0, kind: "boost_use", boostFee: 0.5 }),
      tx({ id: "9", at: "2026-10-25T19:00:00Z", direction: "out", amount: 5, fee: 0, kind: "airtime", boostFee: 0.25 }),
      tx({ id: "10", at: null, direction: "in", amount: 400 }),
      tx({ id: "11", at: "2026-12-01T00:00:00Z", direction: "in", amount: 888 }),
    ];

    const summary = summarise(transactions, {
      from: "2026-09",
      to: "2026-11",
      unreadCount: 3,
    });

    assert.equal(summary.from, "2026-09");
    assert.equal(summary.to, "2026-11");
    assert.equal(summary.unreadCount, 3);
    assert.equal(summary.monthsPositive, 1);
    assert.equal(summary.monthsWithIncome, 2);
    assert.equal(summary.averageMonthlyInflow, 266.77);

    assert.deepEqual(summary.months, [
      {
        month: "2026-09",
        totalIn: 700.3,
        totalOut: 304.05,
        fees: 1.5,
        boostUses: 1,
        boostFees: 0.2,
        endedNegative: false,
      },
      {
        month: "2026-10",
        totalIn: 100,
        totalOut: 165.5,
        fees: 0.75,
        boostUses: 2,
        boostFees: 0.75,
        endedNegative: true,
      },
      {
        month: "2026-11",
        totalIn: 0,
        totalOut: 0,
        fees: 0,
        boostUses: 0,
        boostFees: 0,
        endedNegative: false,
      },
    ]);
  });

  it("supports YYYY-MM-DD and full ISO date bounds and defaults unreadCount to 0", () => {
    const transactions: Transaction[] = [
      tx({ id: "1", at: "2026-11-01T10:00:00Z", direction: "in", amount: 50 }),
      tx({ id: "2", at: "2026-11-15T10:00:00Z", direction: "in", amount: 100 }),
      tx({ id: "3", at: "2026-11-20T10:00:00Z", direction: "in", amount: 25 }),
    ];

    const byDay = summarise(transactions, {
      from: "2026-11-05",
      to: "2026-11-18",
    });
    assert.equal(byDay.unreadCount, 0);
    assert.equal(byDay.months.length, 1);
    assert.equal(byDay.months[0]?.totalIn, 100);

    const byIso = summarise(transactions, {
      from: "2026-11-01T10:00:00Z",
      to: "2026-11-15T10:00:00Z",
    });
    assert.equal(byIso.months[0]?.totalIn, 150);
  });

  it("summarises merged statement and SMS Boost sources end to end", () => {
    const statementText = [
      "3 Nov 2026 10:12 MOMO USER +233 24 00 00 00 1",
      "KOFI",
      "MENSAH",
      "+150.00 90000000101 GHS 0.00 GHS 0.00 GHS 162.40 school fees",
      "6 Nov 2026 08:00 CASH OUT +233 55 00 00 00 3",
      "SAMPLE AGENT VENTURES",
      "-200.00 90000000105 GHS 2.00 GHS 0.00 GHS 1,085.10 -",
      "22 Nov 2026 19:05 AIRTIME",
      "MTNONLINEAIRTIMEVENDOR",
      "-4.00 90000000006 GHS 0.00 GHS 0.00 GHS 0.00 -",
    ].join("\n");

    const smsText = [
      "You have used 4.00 GHS on FRI:100000001/MM with access fee 0.20 GHS on 2026-11-22 19:05:10 from MoMo Boost. Your available overdraft balance is 30.00 GHS. Financial transaction id: 90000000006",
      "GHS4.00 has been used on FRI:100000001/MM with access fee GHS 0.20 on 2026-11-22T19:05:10.120Z from MoMoBoost. Available balance 26.00, Financial Transaction ID 90000000006",
      "Your payment of GHS 4.00 to MTN AIRTIME has been completed at 2026-11-22 19:05:10. Your new balance: GHS 0.00. Fee was GHS 0.00 Tax was GHS -. Reference: -. Financial Transaction Id: 90000000006. External Transaction Id: 90000000006.Download the MoMo App for a Faster & Easier Experience Click here: https://example.invalid/momo",
      "Unparsed promo text from unknown sender",
    ].join("\n");

    const stmt = parseStatement(statementText);
    const sms = parseSms(smsText);
    const merged = mergeSources(stmt.transactions, sms.transactions);
    const summary = summarise(merged, {
      from: "2026-11",
      to: "2026-11",
      unreadCount: stmt.unread.length + sms.unread.length,
    });

    assert.equal(merged.length, 3);
    assert.deepEqual(summary, {
      from: "2026-11",
      to: "2026-11",
      months: [
        {
          month: "2026-11",
          totalIn: 150,
          totalOut: 204,
          fees: 2,
          boostUses: 1,
          boostFees: 0.2,
          endedNegative: true,
        },
      ],
      averageMonthlyInflow: 150,
      monthsPositive: 0,
      monthsWithIncome: 1,
      unreadCount: 1,
    });
  });

  it("throws specific errors for invalid date ranges, unreadCount, and transaction timestamps", () => {
    assert.throws(
      () => summarise([], { from: "2026-13", to: "2026-12" }),
      /Invalid 'from' month/,
    );
    assert.throws(
      () => summarise([], { from: "2026-02-30", to: "2026-03-01" }),
      /Invalid 'from' date/,
    );
    assert.throws(
      () => summarise([], { from: "not-a-date", to: "2026-11" }),
      /Invalid 'from' date/,
    );
    assert.throws(
      () => summarise([], { from: "2026-09", to: "2026-02-31T00:00:00Z" }),
      /Invalid 'to' timestamp/,
    );
    assert.throws(
      () => summarise([], { from: "2026-11", to: "2026-09" }),
      /'from' date must not be after 'to' date/,
    );
    assert.throws(
      () => summarise([], { from: "2026-09", to: "2026-11", unreadCount: -1 }),
      /'unreadCount' must be a non-negative integer/,
    );
    assert.throws(
      () => summarise([], { from: "2026-09", to: "2026-11", unreadCount: 1.5 }),
      /'unreadCount' must be a non-negative integer/,
    );
    assert.throws(
      () =>
        summarise([tx({ id: "bad-ts", at: "not-a-timestamp" })], {
          from: "2026-09",
          to: "2026-11",
        }),
      /Invalid transaction timestamp for id bad-ts/,
    );
  });
});
