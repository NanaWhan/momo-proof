import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, describe, it } from "node:test";

import { DEMO_STATEMENT_TEXT } from "../sites/momo-proof/demo-sample.js";
import { extractTextFromPdfBuffer } from "../sites/momo-proof/pdf-reader.js";
import { readPdfText } from "../sites/momo-proof/pdf-text.js";
import * as pdfjs from "../sites/momo-proof/vendor/pdfjs/pdf.min.mjs";
import * as pdfjsWorker from "../sites/momo-proof/vendor/pdfjs/pdf.worker.min.mjs";
import { parseStatement } from "../src/statement.ts";

globalThis.pdfjsWorker = pdfjsWorker;

const site = new URL("../sites/momo-proof/", import.meta.url);
const fixture = async (name) => new Uint8Array(await readFile(new URL(`fixtures/${name}`, import.meta.url)));
const read = async (name) => readPdfText(pdfjs, await fixture(name));

describe("statement PDFs made by ordinary software", () => {
  it("gives the same rows as the same statement pasted as text", async () => {
    const fromPdf = parseStatement(await read("statement-small.pdf"));
    assert.deepEqual(fromPdf, parseStatement(DEMO_STATEMENT_TEXT));
    assert.equal(fromPdf.transactions.length, 9);
  });

  it("reads all 430 rows of a 90-day table with wrapped cells, repeated headers and page footers", async () => {
    const { transactions, unread } = parseStatement(await read("statement-430-rows.pdf"));
    assert.deepEqual(unread, []);
    assert.equal(transactions.length, 430);
    assert.equal(new Set(transactions.map((row) => row.id)).size, 430);
    const cameIn = transactions.filter((row) => row.direction === "in").reduce((sum, row) => sum + row.amount, 0);
    assert.equal(cameIn.toFixed(2), "114964.50");
  });

  it("reports a page with no readable text instead of leaving it out quietly", async () => {
    const { transactions, unread } = parseStatement(await read("statement-with-scanned-page.pdf"));
    assert.equal(transactions.length, 9);
    assert.equal(transactions.at(-1).reference, parseStatement(DEMO_STATEMENT_TEXT).transactions.at(-1).reference);
    assert.equal(unread.length, 1);
    assert.match(unread[0].reason, /no readable text/);
  });

  it("never loses a row without saying so, however the table header and dates wrap", () => {
    const [title, ...rows] = DEMO_STATEMENT_TEXT.split("\n");
    const header = "Date & Time\nPayment\nType\nTo/From\nAccount\nName\nAmount\nTransaction\nID\nFees Tax Balance Reference";
    const all = parseStatement(DEMO_STATEMENT_TEXT).transactions;
    const statement = (first) => [title, "Some new heading", header, first, ...rows.slice(1)].join("\n");
    for (const first of [rows[0], rows[0].replace(" 09:15", "\n09:15"), rows[0].replace("09:15", "09:\n15"), rows[0].replace("4 Aug", "4\nAug")]) {
      assert.deepEqual(parseStatement(statement(first)), { transactions: all, unread: [] });
    }
    for (const text of [statement(rows[0].replace("4 Aug 2026", "4/8/2026")), [title, rows[0].replace("4 Aug 2026", "4/8/2026"), ...rows.slice(1, 4), header, ...rows.slice(4)].join("\n")]) {
      const read = parseStatement(text);
      assert.equal(read.transactions.length, 8);
      assert.ok(read.unread.some((line) => line.raw.includes("1,450.00")));
    }
    const middle = parseStatement(DEMO_STATEMENT_TEXT.replace("14 Aug 2026", "14/8/2026"));
    assert.equal(middle.transactions.length, 8);
    assert.equal(middle.unread.length, 1);
    const numbersOverTwoLines = parseStatement([
      "4 Aug 2026 09:15 DEBIT SAMPLE SHOP -10.00 40000000001 GHS 0.00 GHS 0.00 GHS 90.00 -",
      "5/8/2026 09:15 DEBIT SAMPLE SHOP -5.00", "40000000002 GHS 0.00 GHS 0.00 GHS 85.00 -",
    ].join("\n"));
    assert.deepEqual(numbersOverTwoLines.transactions, []);
    assert.match(numbersOverTwoLines.unread[0].reason, /ran together/);
    const footer = `${rows[0].replace("4 Aug 2026", "4/8/2026")}\n${rows.slice(1, 4).join("\n")}`;
    const afterFooter = parseStatement([title, ...rows.slice(4), "Page 1 of 2", footer].join("\n"));
    assert.equal(afterFooter.transactions.length, 8);
    assert.ok(afterFooter.unread.some((line) => line.raw.includes("1,450.00")));
  });

  it("reads the layout MTN prints: account details first, a split table header and PAYMENT rows", () => {
    const text = [
      "Account details", "Account holder: ", "AMA", "TESTER", "Mobile number: +233 200000000", "Address: ", "SAMPLE TOWN",
      "Statement Details", "From date: 1 Aug 2026", "To date: 31 Aug 2026", "Duration: 1 month",
      "Transaction details Available balance: GHS 900.00",
      "Date &", "Time ", "Payment", "Type ", "To/From ", "Account", "Name ", "Amount ", "Transaction", "ID ", "Fees Tax Balance Reference",
      "4 Aug 2026", "09:15 ", "PAYMENT 233200000001", "SAMPLE", "FOODS", "LIMITED", "+1000.00 40000000001 GHS0.00 GHS0.00 GHS1000.00 -",
      "5 Aug 2026 10:20 PAYMENT 233200000002", "SAMPLE SHOP ", "-60.00 ", "40000000002 ", "GHS", "0.00", "GHS", "0.00", "GHS", "940.00 ", "stock",
      "6 Aug 2026", "11:05", "MOMO", "USER ", "233200000003", "KOFI", "SAMPLE", "-40.00 40000000003 GHS0.00 GHS0.00 GHS900.00 -",
      "Page 1 of 1", "Disclaimer", "Some small print.",
    ].join("\n");
    const { transactions, unread } = parseStatement(text);
    assert.deepEqual(unread, []);
    assert.deepEqual(
      transactions.map(({ kind, direction, amount, counterparty, reference }) => [kind, direction, amount, counterparty, reference]),
      [
        ["receive", "in", 1000, "SAMPLE FOODS LIMITED", ""],
        ["merchant", "out", 60, "SAMPLE SHOP", "stock"],
        ["send", "out", 40, "KOFI SAMPLE", ""],
      ],
    );
  });

  it("reads balances printed without trailing zeros", () => {
    const { transactions, unread } = parseStatement([
      "4 Aug 2026 09:15 MOMO USER +233 20 00", "00 00 1", "AMA TESTER -10.00 40000000001 GHS 0.00 GHS 0.00 GHS 36.5 -",
      "4 Aug 2026 10:15 MOMO USER +233 20 00", "00 00 1", "AMA TESTER +3.50 40000000002 GHS 0.00 GHS 0.00 GHS 40 7 bags",
      "4 Aug 2026 11:15 DEBIT MTN BUNDLE -41 40000000003 GHS 0 GHS 0 GHS -1 -",
      "4 Aug 2026 12:15 MOMO USER +233 20 00", "00 00 1", "AMA TESTER +1,201.00 40000000004 GHS 0.00 GHS 0.00 GHS 1,200 -",
    ].join("\n"));
    assert.deepEqual(unread, []);
    assert.deepEqual(transactions.map((row) => [row.amount, row.balanceAfter, row.reference]), [[10, 36.5, ""], [3.5, 40, "7 bags"], [41, -1, ""], [1201, 1200, ""]]);
  });

  it("joins a row that a page break cuts in two", () => {
    const pageBreak = ["Page 1 of 2", "Disclaimer", "Small print with 5 lines.", "Date &", "Time", "Payment", "Type", "To/From Account", "Name", "Amount Transaction ID Fees Tax Balance Reference"];
    const next = "4 Aug 2026 10:15 DEBIT SAMPLE SHOP -5.00 40000000002 GHS 0.00 GHS 0.00 GHS 85.00 -";
    const afterNumbers = parseStatement(["4 Aug 2026 09:15 MOMO USER +233 20 00", "AMA -10.00 40000000001 GHS 0.00 GHS 0.00 GHS 90.00 rice", ...pageBreak, "00 00 1", "TESTER", next].join("\n"));
    assert.deepEqual(afterNumbers.unread, []);
    assert.deepEqual(afterNumbers.transactions.map((row) => row.amount), [10, 5]);
    const beforeNumbers = parseStatement(["4 Aug 2026 09:15 MOMO USER +233 20 00", ...pageBreak, "00 00 1", "AMA TESTER -10.00 40000000001 GHS 0.00 GHS 0.00 GHS 90.00 rice", next].join("\n"));
    assert.deepEqual(beforeNumbers.unread, []);
    assert.deepEqual(beforeNumbers.transactions.map((row) => row.amount), [10, 5]);
    const badDate = parseStatement([next, ...pageBreak, "5/8/2026 09:15 DEBIT SAMPLE SHOP -5.00 40000000003 GHS 0.00 GHS 0.00 GHS 80 -"].join("\n"));
    assert.deepEqual(badDate.transactions.map((row) => row.amount), [5]);
    assert.equal(badDate.unread.length, 1);
  });

  it("says why a PDF cannot be read", async () => {
    await assert.rejects(() => read("statement-locked.pdf"), /locked with a password/);
    await assert.rejects(() => read("no-text.pdf"), /No readable text was found/);
    const cut = (await fixture("statement-small.pdf")).slice(0, 60);
    await assert.rejects(() => readPdfText(pdfjs, cut), /could not be read/);
  });
});

describe("the page hands the PDF to a locked worker", () => {
  const realWorker = globalThis.Worker;
  afterEach(() => {
    globalThis.Worker = realWorker;
  });

  function workerThat(act) {
    const made = [];
    globalThis.Worker = class {
      constructor(url, options) {
        Object.assign(this, { url: String(url), options, stopped: false });
        made.push(this);
      }
      postMessage(data) {
        setTimeout(() => act(this, data), 0);
      }
      terminate() {
        this.stopped = true;
      }
    };
    return made;
  }

  const pdf = () => new TextEncoder().encode("%PDF-1.7 x").buffer;

  it("returns the text and stops the worker", async () => {
    const made = workerThat((worker) => {
      worker.onmessage({ data: { targetName: "main", action: "ready" } });
      worker.onmessage({ data: { statementText: "rows" } });
    });
    assert.equal(await extractTextFromPdfBuffer(pdf()), "rows");
    assert.match(made[0].url, /\/pdf-worker\.js$/);
    assert.equal(made[0].options.type, "module");
    assert.equal(made[0].stopped, true);
  });

  it("passes on the reason, and reports a worker that breaks or hangs", async () => {
    let made = workerThat((worker) => worker.onmessage({ data: { statementError: "locked" } }));
    await assert.rejects(() => extractTextFromPdfBuffer(pdf()), /^Error: locked$/);
    assert.equal(made[0].stopped, true);
    made = workerThat((worker) => worker.onerror({ preventDefault() {} }));
    await assert.rejects(() => extractTextFromPdfBuffer(pdf()), /PDF reader did not start/);
    assert.equal(made[0].stopped, true);
    made = workerThat(() => {});
    await assert.rejects(() => extractTextFromPdfBuffer(pdf(), 5), /took too long/);
    assert.equal(made[0].stopped, true);
  });

  it("refuses a file that is not a PDF without starting the worker", async () => {
    const made = workerThat(() => {});
    await assert.rejects(() => extractTextFromPdfBuffer(new TextEncoder().encode("not a pdf").buffer), /does not look like a PDF/);
    assert.deepEqual(made, []);
  });

  it("gives the worker no network access and keeps the PDF library off the page", async () => {
    const config = JSON.parse(await readFile(new URL("vercel.json", site), "utf8"));
    const rule = config.headers.find((entry) => entry.source === "/pdf-worker\\.js");
    assert.equal(rule.headers[0].value, "default-src 'none'; script-src 'self'; connect-src 'none'; worker-src 'none'");
    for (const file of ["index.html", "app.js", "site.js", "pdf-reader.js"]) {
      assert.doesNotMatch(await readFile(new URL(file, site), "utf8"), /vendor\/pdfjs/);
    }
  });
});
