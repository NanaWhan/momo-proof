import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

import { DEMO_PERIOD, DEMO_SMS_TEXT, DEMO_STATEMENT_TEXT } from "../sites/momo-proof/demo-sample.js";
import { extractTextFromPdfBuffer } from "../sites/momo-proof/pdf-reader.js";
import { createProofStore, proofStore } from "../sites/momo-proof/state.js";
import { AssistantMount as MomoAssistant } from "../sites/momo-proof/site.js";
import { lenderStore } from "../sites/demo-lender/state.js";
import { AssistantMount as LenderAssistant } from "../sites/demo-lender/site.js";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function buildSyntheticPdf(streamBody, compress) {
  const rawBytes = Buffer.from(streamBody, "latin1");
  const payload = compress ? deflateSync(rawBytes) : rawBytes;
  const header = Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Length ${payload.length}${compress ? " /Filter /FlateDecode" : ""} >>\nstream\n`,
    "latin1",
  );
  const footer = Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1");
  return Buffer.concat([header, payload, footer]);
}

describe("UI helpers, local PDF reader and confirmation dialogs", () => {
  it("extracts text from both uncompressed and FlateDecode PDF streams locally and rejects non-PDFs", async () => {
    const content = "BT (3 Nov 2026 10:12 MOMO USER) Tj [(+150.00) ( 90000000101)] TJ ET";
    const plainPdf = buildSyntheticPdf(content, false);
    const plainText = await extractTextFromPdfBuffer(
      plainPdf.buffer.slice(plainPdf.byteOffset, plainPdf.byteOffset + plainPdf.byteLength),
    );
    assert.match(plainText, /3 Nov 2026 10:12 MOMO USER/);
    assert.match(plainText, /\+150\.00 90000000101/);

    const flatePdf = buildSyntheticPdf(content, true);
    const flateText = await extractTextFromPdfBuffer(
      flatePdf.buffer.slice(flatePdf.byteOffset, flatePdf.byteOffset + flatePdf.byteLength),
    );
    assert.equal(flateText, plainText);

    await assert.rejects(
      () => extractTextFromPdfBuffer(new TextEncoder().encode("not a pdf").buffer),
      /does not look like a PDF/,
    );
    const emptyPdf = buildSyntheticPdf("BT ET", false);
    await assert.rejects(
      () =>
        extractTextFromPdfBuffer(
          emptyPdf.buffer.slice(emptyPdf.byteOffset, emptyPdf.byteOffset + emptyPdf.byteLength),
        ),
      /No readable text was found/,
    );
  });

  it("parses the built-in synthetic Ghana MoMo sample cleanly with Boost merged", () => {
    const store = createProofStore();
    const state = store.loadSources({
      statementText: DEMO_STATEMENT_TEXT,
      smsText: DEMO_SMS_TEXT,
      from: DEMO_PERIOD.from,
      to: DEMO_PERIOD.to,
    });
    assert.equal(state.transactionCount, 9);
    assert.equal(state.unreadCount, 1);
    const approved = store.approveSummary();
    assert.equal(approved.ok, true);
    assert.equal(approved.approvedSummary.monthCount, 3);
    assert.equal(approved.approvedSummary.monthsPositive, 3);
    assert.equal(approved.approvedSummary.monthsEndedNegative, 0);
    assert.equal(approved.approvedSummary.boostUsesTotal, 1);
    assert.equal(approved.approvedSummary.averageMonthlyInflow, 2833.33);
    assert.equal(approved.approvedSummary.unverifiedSelfReported, true);
  });

  it("pre-checks irreversible confirmation dialogs and refuses stale versions or blank aliases", () => {
    const sampleOffer = {
      lenderName: "Demo Lender (Fictional)",
      currency: "GHS",
      tier: "A",
      principal: 2000,
      termWeeks: 12,
      feeRatePercent: 12,
      totalFee: 240,
      totalRepayable: 2240,
      weeklyPayment: 186.67,
      maxPrincipal: 4200,
      allowedTerms: [4, 8, 12, 16],
      notice: "Fictional demo offer only.",
    };

    proofStore.loadSources({
      statementText: DEMO_STATEMENT_TEXT,
      smsText: DEMO_SMS_TEXT,
      from: DEMO_PERIOD.from,
      to: DEMO_PERIOD.to,
    });
    proofStore.setMaxWeeklyPayment(DEMO_PERIOD.maxWeeklyPayment);
    const { approvedSummary } = proofStore.approveSummary();
    lenderStore.calculateOffer(approvedSummary, 2000);
    const counter = lenderStore.evaluateCounter(approvedSummary, { principal: 2000, termWeeks: 12 });
    const momoArguments = {
      offer: sampleOffer,
      borrowerAlias: "Sample Trader",
      expectedVersion: proofStore.getState().version,
    };
    assert.match(
      MomoAssistant.reviewDetails("accept_offer", momoArguments).refusal ?? "",
      /Demo Lender has not confirmed GHS 2000 over 12 weeks/,
    );
    proofStore.recordLenderResult({
      action: "evaluate_counter_offer",
      args: { summary: approvedSummary, principal: 2000, termWeeks: 12 },
      result: counter,
    });

    const momoVersion = proofStore.getState().version;
    const momoOk = MomoAssistant.dialogContent({
      action: "accept_offer",
      origin: "http://127.0.0.1:8080",
      effect: "irreversible",
      arguments: {
        offer: sampleOffer,
        borrowerAlias: "Sample Trader",
        expectedVersion: momoVersion,
      },
    });
    assert.equal(momoOk.refusal, undefined);
    assert.equal(momoOk.details.Principal, "GHS 2,000.00");
    assert.equal(momoOk.details["Weekly payment"], "GHS 186.67");
    assert.equal(momoOk.details["Total repayable"], "GHS 2,240.00");

    const momoStale = MomoAssistant.dialogContent({
      action: "accept_offer",
      origin: "http://127.0.0.1:8080",
      effect: "irreversible",
      arguments: {
        offer: sampleOffer,
        borrowerAlias: "Sample Trader",
        expectedVersion: momoVersion + 5,
      },
    });
    assert.match(momoStale.refusal ?? "", /Stale state version/);

    const lenderVersion = lenderStore.getState().version;
    const lenderOk = LenderAssistant.dialogContent({
      action: "issue_offer_letter",
      origin: "http://localhost:8081",
      effect: "irreversible",
      arguments: {
        offer: sampleOffer,
        borrowerAlias: "Sample Trader",
        expectedVersion: lenderVersion,
      },
    });
    assert.equal(lenderOk.refusal, undefined);
    assert.equal(lenderOk.details.Status, "DEMO_OFFER_ONLY (Fictional)");
    assert.equal(lenderOk.details.Principal, "GHS 2,000.00");
    assert.equal(lenderOk.details["Weekly payment"], "GHS 186.67");
    assert.equal(lenderOk.details["Total repayable"], "GHS 2,240.00");

    const lenderBlank = LenderAssistant.dialogContent({
      action: "issue_offer_letter",
      origin: "http://localhost:8081",
      effect: "irreversible",
      arguments: {
        offer: sampleOffer,
        borrowerAlias: "   ",
        expectedVersion: lenderVersion,
      },
    });
    assert.match(lenderBlank.refusal ?? "", /Borrower alias is required/);

    const staleMathOffer = { ...sampleOffer, totalRepayable: 2160 };
    const momoMismatch = MomoAssistant.dialogContent({
      action: "accept_offer",
      origin: "http://127.0.0.1:8080",
      effect: "irreversible",
      arguments: {
        offer: staleMathOffer,
        borrowerAlias: "Sample Trader",
        expectedVersion: momoVersion,
      },
    });
    assert.match(momoMismatch.refusal ?? "", /does not match Demo Lender's rate card.*GHS 2240 to repay in total/);

    const lenderMismatch = LenderAssistant.dialogContent({
      action: "issue_offer_letter",
      origin: "http://localhost:8081",
      effect: "irreversible",
      arguments: {
        offer: staleMathOffer,
        borrowerAlias: "Sample Trader",
        expectedVersion: lenderVersion,
      },
    });
    assert.match(lenderMismatch.refusal ?? "", /Offer math mismatch/);
  });

  it("keeps both HTML pages free of external third-party scripts and includes all runtime mount slots", async () => {
    const momoHtml = await readFile(path.join(appDir, "sites/momo-proof/index.html"), "utf8");
    const lenderHtml = await readFile(path.join(appDir, "sites/demo-lender/index.html"), "utf8");

    for (const html of [momoHtml, lenderHtml]) {
      assert.equal(/<script[^>]+src=["']https?:\/\//i.test(html), false);
      assert.match(html, /id="agent-app"/);
      assert.match(html, /data-ns-slot="header"/);
      assert.match(html, /data-ns-slot="agents"/);
      assert.match(html, /data-ns-slot="settings"/);
      assert.match(html, /data-ns-slot="chat"/);
    }

    assert.match(momoHtml, /Honest limit: the summary is self-reported and not verified/);
    assert.match(lenderHtml, /Fictional lender for a demo. No money moves/);
    assert.equal(/fonts\.googleapis\.com/.test(momoHtml + lenderHtml), false);
  });
});
