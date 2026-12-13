import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { parseSms } from "../src/sms.ts";

const SAMPLE_RECEIVED_1 =
  "Payment received for GHS 450.00 from KOFI ASANTE MENSAH Current Balance: GHS 462.15 . Available Balance: GHS 462.15. Reference: . Transaction ID: 90000000001. TRANSACTION FEE: 0.00";

const SAMPLE_RECEIVED_2 =
  "Payment received for GHS 35.00 from AMA SERWAA OWUSU .   Current Balance: GHS 81.40 . Available Balance: GHS 81.40. Reference: Transfer From Ecobank Mobile. Transaction ID: 90000000002. TRANSACTION FEE: 0.00";

const SAMPLE_RECEIVED_3 =
  "Payment received for GHS 12.00 from YAW BOATENG Current Balance: GHS 0.00 . Available Balance: GHS 0.00. Reference: 7. Transaction ID: 90000000003. TRANSACTION FEE: 0.00";

const SAMPLE_RECEIVED_ZERO_REF =
  "Payment received for GHS 1500.00 from KWAME ADU Current Balance: GHS 1500.00 . Available Balance: GHS 1500.00. Reference: 00. Transaction ID: 90000000008. TRANSACTION FEE: 0.00";

const SAMPLE_MADE =
  "Payment made for GHS 60.00 to EFUA ANSAH Current Balance: GHS 22.40 . Available Balance: GHS 22.40. Reference: . Transaction ID: 90000000004. Fee charged: GHS0.00 Tax charged: 0. Download the MoMo App for a Faster & Easier Experience. Click here: https://example.invalid/momo";

const SAMPLE_MERCHANT_AIRTIME =
  "Your payment of GHS 5.00 to MTN AIRTIME has been completed at 2026-11-20 08:15:42. Your new balance: GHS 17.40. Fee was GHS 0.00 Tax was GHS -. Reference: -. Financial Transaction Id: 90000000005. External Transaction Id: 90000000005.Download the MoMo App for a Faster & Easier Experience Click here: https://example.invalid/momo";

const SAMPLE_BOOST_A =
  "You have used 4.00 GHS on FRI:100000001/MM with access fee 0.20 GHS on 2026-11-22 19:05:10 from MoMo Boost. Your available overdraft balance is 30.00 GHS. Financial transaction id: 90000000006";

const SAMPLE_BOOST_B =
  "GHS4.00 has been used on FRI:100000001/MM with access fee GHS 0.20 on 2026-11-22T19:05:10.120Z from MoMoBoost. Available balance 26.00, Financial Transaction ID 90000000006";

const SAMPLE_BOOST_PAYMENT =
  "Your payment of GHS 4.00 to MTN AIRTIME has been completed at 2026-11-22 19:05:10. Your new balance: GHS 0.00. Fee was GHS 0.00 Tax was GHS -. Reference: -. Financial Transaction Id: 90000000006. External Transaction Id: 90000000006.Download the MoMo App for a Faster & Easier Experience Click here: https://example.invalid/momo";

const SAMPLE_CASH_OUT =
  "Cash Out made for GHS50.00 to KASOA CORNER VENTURES. Current Balance: GHS80.25 Financial Transaction Id: 90000000007. Cash-out fee is charged automatically from your MTN MoMo wallet. Please do not pay any fees to the Agent. Thank you for using MTN MobileMoney. Fee charged: GHS0.75.";

describe("parseSms", () => {
  it("parses all Payment received variants and reference forms", () => {
    const result = parseSms(
      [
        SAMPLE_RECEIVED_1,
        "",
        SAMPLE_RECEIVED_2,
        SAMPLE_RECEIVED_3,
        SAMPLE_RECEIVED_ZERO_REF,
      ].join("\r\n"),
    );

    assert.equal(result.unread.length, 0);
    assert.equal(result.transactions.length, 4);

    assert.deepEqual(result.transactions[0], {
      id: "90000000001",
      at: null,
      direction: "in",
      amount: 450,
      fee: 0,
      tax: 0,
      kind: "receive",
      counterparty: "KOFI ASANTE MENSAH",
      reference: "",
      balanceAfter: 462.15,
      source: "sms",
    });

    assert.deepEqual(result.transactions[1], {
      id: "90000000002",
      at: null,
      direction: "in",
      amount: 35,
      fee: 0,
      tax: 0,
      kind: "receive",
      counterparty: "AMA SERWAA OWUSU",
      reference: "Transfer From Ecobank Mobile",
      balanceAfter: 81.4,
      source: "sms",
    });

    assert.deepEqual(result.transactions[2], {
      id: "90000000003",
      at: null,
      direction: "in",
      amount: 12,
      fee: 0,
      tax: 0,
      kind: "receive",
      counterparty: "YAW BOATENG",
      reference: "7",
      balanceAfter: 0,
      source: "sms",
    });

    assert.deepEqual(result.transactions[3], {
      id: "90000000008",
      at: null,
      direction: "in",
      amount: 1500,
      fee: 0,
      tax: 0,
      kind: "receive",
      counterparty: "KWAME ADU",
      reference: "00",
      balanceAfter: 1500,
      source: "sms",
    });
  });

  it("parses Payment made with no-space GHS fee and bare tax", () => {
    const result = parseSms(SAMPLE_MADE);

    assert.equal(result.unread.length, 0);
    assert.equal(result.transactions.length, 1);
    assert.deepEqual(result.transactions[0], {
      id: "90000000004",
      at: null,
      direction: "out",
      amount: 60,
      fee: 0,
      tax: 0,
      kind: "send",
      counterparty: "EFUA ANSAH",
      reference: "",
      balanceAfter: 22.4,
      source: "sms",
    });
  });

  it("parses merchant/airtime payment with Tax was GHS - and Reference: -", () => {
    const result = parseSms(SAMPLE_MERCHANT_AIRTIME);

    assert.equal(result.unread.length, 0);
    assert.equal(result.transactions.length, 1);
    assert.deepEqual(result.transactions[0], {
      id: "90000000005",
      at: "2026-11-20T08:15:42Z",
      direction: "out",
      amount: 5,
      fee: 0,
      tax: 0,
      kind: "airtime",
      counterparty: "MTN AIRTIME",
      reference: "",
      balanceAfter: 17.4,
      source: "sms",
    });
  });

  it("classifies merchant and bundle payments from merchant name", () => {
    const ecgSms =
      "Your payment of GHS 120.50 to ECG PREPAID has been completed at 2026-11-21 10:00:00. Your new balance: GHS 50.00. Fee was GHS 1.00 Tax was GHS 0.50. Reference: METER-12. Financial Transaction Id: 90000000010. External Transaction Id: EXT-10.";
    const bundleSms =
      "Your payment of GHS 10.00 to MTN DATA BUNDLE has been completed at 2026-11-21 10:05:00. Your new balance: GHS 40.00. Fee was GHS 0.00 Tax was GHS -. Reference: -. Financial Transaction Id: 90000000011. External Transaction Id: 90000000011.";

    const result = parseSms(`${ecgSms}\n${bundleSms}`);
    assert.equal(result.unread.length, 0);
    assert.equal(result.transactions.length, 2);
    assert.equal(result.transactions[0]?.kind, "merchant");
    assert.equal(result.transactions[0]?.tax, 0.5);
    assert.equal(result.transactions[0]?.reference, "METER-12");
    assert.equal(result.transactions[1]?.kind, "bundle");
  });

  it("parses Cash Out sample with no-space GHS amounts and non-zero fee", () => {
    const result = parseSms(SAMPLE_CASH_OUT);

    assert.equal(result.unread.length, 0);
    assert.equal(result.transactions.length, 1);
    assert.deepEqual(result.transactions[0], {
      id: "90000000007",
      at: null,
      direction: "out",
      amount: 50,
      fee: 0.75,
      tax: 0,
      kind: "cash_out",
      counterparty: "KASOA CORNER VENTURES",
      reference: "",
      balanceAfter: 80.25,
      source: "sms",
    });
  });

  it("parses both MoMo Boost templates individually without exposing FRI wallet id", () => {
    const resA = parseSms(SAMPLE_BOOST_A);
    assert.equal(resA.unread.length, 0);
    assert.equal(resA.transactions.length, 1);
    assert.deepEqual(resA.transactions[0], {
      id: "90000000006",
      at: "2026-11-22T19:05:10Z",
      direction: "out",
      amount: 4,
      fee: 0,
      tax: 0,
      kind: "boost_use",
      counterparty: "MoMo Boost",
      reference: "",
      balanceAfter: null,
      source: "sms",
      boostFee: 0.2,
    });
    assert.doesNotMatch(JSON.stringify(resA.transactions[0]), /FRI:|100000001/);

    const resB = parseSms(SAMPLE_BOOST_B);
    assert.equal(resB.unread.length, 0);
    assert.equal(resB.transactions.length, 1);
    assert.deepEqual(resB.transactions[0], {
      id: "90000000006",
      at: "2026-11-22T19:05:10.120Z",
      direction: "out",
      amount: 4,
      fee: 0,
      tax: 0,
      kind: "boost_use",
      counterparty: "MoMo Boost",
      reference: "",
      balanceAfter: null,
      source: "sms",
      boostFee: 0.2,
    });
    assert.doesNotMatch(JSON.stringify(resB.transactions[0]), /FRI:|100000001/);
  });

  it("merges the three-message Boost event into one transaction with boostFee", () => {
    const result = parseSms(
      [SAMPLE_BOOST_A, SAMPLE_BOOST_B, SAMPLE_BOOST_PAYMENT].join("\n"),
    );

    assert.equal(result.unread.length, 0);
    assert.equal(result.transactions.length, 1);
    assert.deepEqual(result.transactions[0], {
      id: "90000000006",
      at: "2026-11-22T19:05:10Z",
      direction: "out",
      amount: 4,
      fee: 0,
      tax: 0,
      kind: "airtime",
      counterparty: "MTN AIRTIME",
      reference: "",
      balanceAfter: 0,
      source: "sms",
      boostFee: 0.2,
    });
  });

  it("ignores MTN-sender bundle, Mashup, and advert messages without marking unread", () => {
    const text = [
      "Y'ello ! You have purchased GHc5 Data Bundle for 250MB to 0240000001. This bundle does not expire.",
      "Congrats! you have purchased a Mashup of Ghc5 valid for 7 days.",
      "Enjoy live TV on MTN Play today!",
      SAMPLE_RECEIVED_1,
    ].join("\n\n");

    const result = parseSms(text);
    assert.equal(result.unread.length, 0);
    assert.equal(result.transactions.length, 1);
    assert.equal(result.transactions[0]?.id, "90000000001");
  });

  it("sends unknown and malformed SMS messages to unread with specific reasons", () => {
    const lines = [
      "Hello friend, please call me back later.",
      "Payment received for GHS 450.00 from KOFI missing fields",
      "Payment received for GHS 0.00 from KOFI ASANTE MENSAH Current Balance: GHS 462.15 . Available Balance: GHS 462.15. Reference: 00. Transaction ID: 90000000091. TRANSACTION FEE: 0.00",
      "Payment made for GHS 0.00 to EFUA ANSAH Current Balance: GHS 22.40 . Available Balance: GHS 22.40. Reference: . Transaction ID: 90000000099. Fee charged: GHS0.00 Tax charged: 0.",
      "Payment made for GHS 10.00 broken",
      "Your payment of GHS 5.00 to MTN AIRTIME has been completed at 2026-02-30 08:15:42. Your new balance: GHS 17.40. Fee was GHS 0.00 Tax was GHS -. Reference: -. Financial Transaction Id: 90000000098. External Transaction Id: 90000000098.",
      "Your payment of GHS 0.00 to MTN AIRTIME has been completed at 2026-11-20 08:15:42. Your new balance: GHS 17.40. Fee was GHS 0.00 Tax was GHS -. Reference: -. Financial Transaction Id: 90000000097. External Transaction Id: 90000000097.",
      "Your payment of GHS 5.00 broken",
      "Cash Out made for GHS0.00 to AGENT. Current Balance: GHS10.00 Financial Transaction Id: 90000000096. Fee charged: GHS0.50.",
      "Cash Out made for GHS50.00 broken",
      "You have used 0.00 GHS on FRI:100000001/MM with access fee 0.20 GHS on 2026-11-22 19:05:10 from MoMo Boost. Your available overdraft balance is 30.00 GHS. Financial transaction id: 90000000092",
      "You have used 4.00 GHS on FRI:100000001/MM with access fee 0.20 GHS on 2026-02-30 19:05:10 from MoMo Boost. Your available overdraft balance is 30.00 GHS. Financial transaction id: 90000000095",
      "GHS0.00 has been used on FRI:100000001/MM with access fee GHS 0.20 on 2026-11-22T19:05:10.120Z from MoMoBoost. Available balance 26.00, Financial Transaction ID 90000000094",
      "GHS4.00 has been used on FRI:100000001/MM with access fee GHS 0.20 on 2026-13-40T19:05:10.120Z from MoMoBoost. Available balance 26.00, Financial Transaction ID 90000000093",
      "You have used 4.00 GHS malformed boost",
    ];

    const result = parseSms(lines.join("\n"));
    assert.equal(result.transactions.length, 0);
    assert.equal(result.unread.length, lines.length);
    assert.equal(result.unread[0]?.reason, "Unrecognized SMS format");
    assert.match(result.unread[1]!.reason, /Malformed Payment received/);
    assert.match(result.unread[2]!.reason, /Invalid amount/);
    assert.match(result.unread[3]!.reason, /Invalid amount/);
    assert.match(result.unread[4]!.reason, /Malformed Payment made/);
    assert.match(result.unread[5]!.reason, /Invalid timestamp/);
    assert.match(result.unread[6]!.reason, /Invalid amount/);
    assert.match(result.unread[7]!.reason, /Malformed merchant payment/);
    assert.match(result.unread[8]!.reason, /Invalid amount/);
    assert.match(result.unread[9]!.reason, /Malformed Cash Out/);
    assert.match(result.unread[10]!.reason, /Invalid amount/);
    assert.match(result.unread[11]!.reason, /Invalid timestamp/);
    assert.match(result.unread[12]!.reason, /Invalid amount/);
    assert.match(result.unread[13]!.reason, /Invalid timestamp/);
    assert.match(result.unread[14]!.reason, /Malformed MoMo Boost/);
  });

  it("returns empty results for blank input", () => {
    assert.deepEqual(parseSms("   \n\n  "), { transactions: [], unread: [] });
  });
});
