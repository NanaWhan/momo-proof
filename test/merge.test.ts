import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { mergeSources } from "../src/merge.ts";
import { parseSms } from "../src/sms.ts";
import { parseStatement } from "../src/statement.ts";
import type { Transaction } from "../src/types.ts";

function makeTx(overrides: Partial<Transaction>): Transaction {
  return {
    id: "90000000001",
    at: "2026-11-10T10:00:00Z",
    direction: "out",
    amount: 10,
    fee: 0,
    tax: 0,
    kind: "airtime",
    counterparty: "MTN AIRTIME",
    reference: "",
    balanceAfter: 0,
    source: "statement",
    ...overrides,
  };
}

describe("mergeSources", () => {
  it("merges statement payment with SMS MoMo Boost messages into one transaction with boostFee", () => {
    const statement = parseStatement(
      "22 Nov 2026 19:05 AIRTIME\nMTNONLINEAIRTIMEVENDOR\n-4.00 90000000006 GHS 0.00 GHS 0.00 GHS 0.00 -",
    );
    const boostOnlySms = parseSms(
      [
        "You have used 4.00 GHS on FRI:100000001/MM with access fee 0.20 GHS on 2026-11-22 19:05:10 from MoMo Boost. Your available overdraft balance is 30.00 GHS. Financial transaction id: 90000000006",
        "GHS4.00 has been used on FRI:100000001/MM with access fee GHS 0.20 on 2026-11-22T19:05:10.120Z from MoMoBoost. Available balance 26.00, Financial Transaction ID 90000000006",
      ].join("\n"),
    );

    const merged = mergeSources(statement.transactions, boostOnlySms.transactions);
    assert.equal(merged.length, 1);
    assert.deepEqual(merged[0], {
      id: "90000000006",
      at: "2026-11-22T19:05:00Z",
      direction: "out",
      amount: 4,
      fee: 0,
      tax: 0,
      kind: "airtime",
      counterparty: "MTNONLINEAIRTIMEVENDOR",
      reference: "",
      balanceAfter: 0,
      source: "statement",
      boostFee: 0.2,
    });

    const mergedReversed = mergeSources(
      boostOnlySms.transactions,
      statement.transactions,
    );
    assert.deepEqual(mergedReversed, merged);
  });

  it("merges three-message Boost event passed as separate transactions", () => {
    const boostA = makeTx({
      id: "90000000006",
      kind: "boost_use",
      amount: 4,
      fee: 0,
      boostFee: 0.2,
      counterparty: "MoMo Boost",
      balanceAfter: null,
      source: "sms",
    });
    const boostB = makeTx({
      id: "90000000006",
      kind: "boost_use",
      amount: 4,
      fee: 0,
      boostFee: 0.2,
      counterparty: "MoMo Boost",
      balanceAfter: null,
      source: "sms",
    });
    const payment = makeTx({
      id: "90000000006",
      kind: "airtime",
      amount: 4,
      fee: 0,
      counterparty: "MTN AIRTIME",
      balanceAfter: 0,
      source: "sms",
    });

    const merged = mergeSources([boostA, boostB], [payment]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0]?.kind, "airtime");
    assert.equal(merged[0]?.amount, 4);
    assert.equal(merged[0]?.boostFee, 0.2);
  });

  it("deduplicates by ID preferring statement and preserving boostFee and non-empty metadata", () => {
    const smsTx = makeTx({
      id: "90000000104",
      at: null,
      direction: "in",
      amount: 1200,
      kind: "receive",
      counterparty: "BIGPAY GHANA",
      reference: "BigPay",
      balanceAfter: 1287.1,
      source: "sms",
      boostFee: 0.5,
    });
    const statementTx = makeTx({
      id: "90000000104",
      at: "2026-11-05T17:22:00Z",
      direction: "in",
      amount: 1200,
      kind: "pull_in",
      counterparty: "",
      reference: "",
      balanceAfter: 1287.1,
      source: "statement",
    });

    const merged = mergeSources([smsTx], [statementTx]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0]?.source, "statement");
    assert.equal(merged[0]?.kind, "pull_in");
    assert.equal(merged[0]?.at, "2026-11-05T17:22:00Z");
    assert.equal(merged[0]?.counterparty, "BIGPAY GHANA");
    assert.equal(merged[0]?.reference, "BigPay");
    assert.equal(merged[0]?.boostFee, 0.5);
  });

  it("does not mutate input transactions", () => {
    const a = [makeTx({ id: "90000000050", at: null, source: "sms" })];
    const b = [makeTx({ id: "90000000050", at: "2026-11-10T10:00:00Z", source: "statement" })];
    const merged = mergeSources(a, b);
    assert.equal(a[0]?.at, null);
    assert.equal(merged[0]?.at, "2026-11-10T10:00:00Z");
  });

  it("throws when a transaction has an empty id", () => {
    const invalid = makeTx({ id: "   " });
    assert.throws(
      () => mergeSources([invalid], []),
      /Transaction id must be non-empty/,
    );
  });
});
