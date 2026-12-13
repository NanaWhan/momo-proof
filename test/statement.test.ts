import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { parseStatement } from "../src/statement.ts";

const SAMPLE_STATEMENT_BLOCK = [
  "3 Nov 2026 10:12 MOMO USER +233 24 00 00 00 1",
  "KOFI",
  "MENSAH",
  "+150.00 90000000101 GHS 0.00 GHS 0.00 GHS 162.40 school fees",
  "3 Nov 2026 11:40 DEBIT",
  " ",
  "Paystack Ghana ",
  "Limited ",
  "-45.00 90000000102 GHS 0.00 GHS 0.00 GHS 117.40 Sample Data payment",
  "4 Nov 2026 09:05 OTHER NETWORKS +233 20 00 00 00 2 TELECEL PUSH",
  "-30.00 90000000103 GHS 0.30 GHS 0.00 GHS 87.10 AMA",
  "5 Nov 2026 17:22 MOMO USER  INTEROPERABILI",
  "TY PULL OVA",
  "+1,200.00 90000000104 GHS 0.00 GHS 0.00 GHS 1,287.10 BigPay ",
  "6 Nov 2026 08:00 CASH OUT +233 55 00 00 00 3",
  "SAMPLE AGENT VENTURES",
  "-200.00 90000000105 GHS 2.00 GHS 0.00 GHS 1,085.10 -",
].join("\n");

describe("parseStatement", () => {
  it("parses all invented sample rows including commas, wrapped names, and split INTEROPERABILITY", () => {
    const result = parseStatement(SAMPLE_STATEMENT_BLOCK);

    assert.equal(result.unread.length, 0);
    assert.equal(result.transactions.length, 5);

    assert.deepEqual(result.transactions[0], {
      id: "90000000101",
      at: "2026-11-03T10:12:00Z",
      direction: "in",
      amount: 150,
      fee: 0,
      tax: 0,
      kind: "receive",
      counterparty: "KOFI MENSAH",
      reference: "school fees",
      balanceAfter: 162.4,
      source: "statement",
    });

    assert.deepEqual(result.transactions[1], {
      id: "90000000102",
      at: "2026-11-03T11:40:00Z",
      direction: "out",
      amount: 45,
      fee: 0,
      tax: 0,
      kind: "merchant",
      counterparty: "Paystack Ghana Limited",
      reference: "Sample Data payment",
      balanceAfter: 117.4,
      source: "statement",
    });

    assert.deepEqual(result.transactions[2], {
      id: "90000000103",
      at: "2026-11-04T09:05:00Z",
      direction: "out",
      amount: 30,
      fee: 0.3,
      tax: 0,
      kind: "send_other_network",
      counterparty: "TELECEL PUSH",
      reference: "AMA",
      balanceAfter: 87.1,
      source: "statement",
    });

    assert.deepEqual(result.transactions[3], {
      id: "90000000104",
      at: "2026-11-05T17:22:00Z",
      direction: "in",
      amount: 1200,
      fee: 0,
      tax: 0,
      kind: "pull_in",
      counterparty: "",
      reference: "BigPay",
      balanceAfter: 1287.1,
      source: "statement",
    });

    assert.deepEqual(result.transactions[4], {
      id: "90000000105",
      at: "2026-11-06T08:00:00Z",
      direction: "out",
      amount: 200,
      fee: 2,
      tax: 0,
      kind: "cash_out",
      counterparty: "SAMPLE AGENT VENTURES",
      reference: "",
      balanceAfter: 1085.1,
      source: "statement",
    });
  });

  it("handles all remaining statement payment types", () => {
    const text = [
      "7 Nov 2026 09:00 MOMO USER +233 24 00 00 00 4",
      "YAW MENSAH",
      "-25.00 90000000106 GHS 0.25 GHS 0.00 GHS 1,059.85 lunch",
      "7 Nov 2026 11:15 OTHER BANKS @mmibkpush",
      "-500.00 90000000107 GHS 5.00 GHS 0.00 GHS 554.85 rent",
      "8 Nov 2026 12:30 AIRTIME",
      "MTNONLINEAIRTIMEVENDOR",
      "-10.00 90000000108 GHS 0.00 GHS 0.00 GHS 544.85 -",
      "8 Nov 2026 14:45 CASH IN +233 55 00 00 00 3",
      "SAMPLE AGENT VENTURES",
      "+100.00 90000000109 GHS 0.00 GHS 0.00 GHS 644.85 deposit",
      "9 Nov 2026 08:20 DEBIT",
      "MTN BUNDLE",
      "-15.00 90000000110 GHS 0.00 GHS 0.00 GHS 629.85 data",
    ].join("\n");

    const result = parseStatement(text);
    assert.equal(result.unread.length, 0);
    assert.equal(result.transactions.length, 5);
    assert.equal(result.transactions[0]?.kind, "send");
    assert.equal(result.transactions[0]?.direction, "out");
    assert.equal(result.transactions[1]?.kind, "send_bank");
    assert.equal(result.transactions[1]?.counterparty, "@mmibkpush");
    assert.equal(result.transactions[2]?.kind, "airtime");
    assert.equal(result.transactions[2]?.counterparty, "MTNONLINEAIRTIMEVENDOR");
    assert.equal(result.transactions[3]?.kind, "cash_in");
    assert.equal(result.transactions[3]?.direction, "in");
    assert.equal(result.transactions[4]?.kind, "bundle");
    assert.equal(result.transactions[4]?.counterparty, "MTN BUNDLE");
  });

  it("skips statement header, page footers, repeated column headers, and disclaimers", () => {
    const text = [
      "MTN MobileMoney Statement",
      "Account Holder: Sample Person",
      "Wallet Number: +233 24 00 00 00 0",
      "KYC Profile: Enhanced",
      "Date Range: 01 Sep 2026 - 30 Nov 2026",
      "Duration: 90 Days",
      "Available Balance: GHS 1,085.10",
      "Date & Time Payment Type To/From Account Name Amount Transaction ID Fees Tax Balance Reference",
      "3 Nov 2026 10:12 MOMO USER +233 24 00 00 00 1",
      "KOFI MENSAH",
      "+150.00 90000000101 GHS 0.00 GHS 0.00 GHS 162.40 school fees",
      "Page 1 of 21",
      "Disclaimer: This statement is generated electronically by MTN MobileMoney Limited.",
      "Any discrepancies must be reported within 30 days of statement generation.",
      "Date & Time Payment Type To/From Account Name Amount Transaction ID Fees Tax Balance Reference",
      "6 Nov 2026 08:00 CASH OUT +233 55 00 00 00 3",
      "SAMPLE AGENT VENTURES",
      "-200.00 90000000105 GHS 2.00 GHS 0.00 GHS 1,085.10 -",
      "Page 2 of 21",
      "MTN MobileMoney Limited accepts no liability for unauthorized sharing.",
    ].join("\n");

    const result = parseStatement(text);
    assert.equal(result.unread.length, 0);
    assert.equal(result.transactions.length, 2);
    assert.equal(result.transactions[0]?.reference, "school fees");
    assert.equal(result.transactions[1]?.reference, "");
    assert.doesNotMatch(JSON.stringify(result.transactions), /Sample Person|Enhanced|Page 1|Disclaimer/);
  });

  it("sends malformed rows, invalid dates, unknown types, and unrecognized lines to unread", () => {
    const text = [
      "Random unrecognized prelude line",
      "7 Nov 2026 10:00 MOMO USER KOFI MENSAH missing numeric tail",
      "31 Feb 2026 10:00 MOMO USER KOFI MENSAH +10.00 90000000201 GHS 0.00 GHS 0.00 GHS 10.00 ref",
      "5 Foo 2026 10:00 MOMO USER KOFI MENSAH +10.00 90000000202 GHS 0.00 GHS 0.00 GHS 10.00 ref",
      "5 Nov 2026 10:00 UNKNOWN TYPE ACME -10.00 90000000203 GHS 0.00 GHS 0.00 GHS 10.00 ref",
      "5 Nov 2026 10:00 MOMO USER KOFI +0.00 90000000204 GHS 0.00 GHS 0.00 GHS 10.00 ref",
    ].join("\n");

    const result = parseStatement(text);
    assert.equal(result.transactions.length, 0);
    assert.equal(result.unread.length, 6);
    assert.match(result.unread[0]!.reason, /Unrecognized statement line/);
    assert.match(result.unread[1]!.reason, /missing expected numeric tail/);
    assert.match(result.unread[2]!.reason, /Invalid calendar date/);
    assert.match(result.unread[3]!.reason, /Invalid month/);
    assert.match(result.unread[4]!.reason, /Unknown statement payment type/);
    assert.match(result.unread[5]!.reason, /Invalid amount/);
  });

  it("returns empty results for blank input", () => {
    assert.deepEqual(parseStatement("  \r\n  "), { transactions: [], unread: [] });
  });
});
