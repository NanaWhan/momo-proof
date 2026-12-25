import { afterEach, describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ActionRegistry } from "../sites/momo-proof/runtime/actions.js";
import { DEMO_PERIOD, DEMO_SMS_TEXT, DEMO_STATEMENT_TEXT } from "../sites/momo-proof/demo-sample.js";
import { MoMoProofPage } from "../sites/momo-proof/app.js";
import { AssistantMount as MomoAssistant } from "../sites/momo-proof/site.js";
import {
  APPROVED_SUMMARY_STORAGE_KEY,
  createProofStore,
  proofStore,
} from "../sites/momo-proof/state.js";
import { registerActions as registerMomoSiteActions } from "../sites/momo-proof/site-actions.js";
import * as proofState from "../sites/momo-proof/state.js";
import * as lenderState from "../sites/demo-lender/state.js";
import {
  SHARED_SUMMARY_SCHEMA,
  registerActions as registerLenderSiteActions,
} from "../sites/demo-lender/site-actions.js";
import { registerActions as registerLenderBridgeActions } from "../sites/demo-lender/bridge/bridge-actions.js";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { createLenderStore } = lenderState;

const SAMPLE_SUMMARY = {
  periodFrom: "2026-08",
  periodTo: "2026-10",
  monthCount: 3,
  averageMonthlyInflow: 2833.33,
  monthsPositive: 3,
  monthsWithIncome: 3,
  monthsEndedNegative: 0,
  boostUsesTotal: 1,
  unreadCount: 1,
  unverifiedSelfReported: true,
};

const FIRST_QUOTE = {
  lenderName: "Demo Lender (Fictional)",
  currency: "GHS",
  tier: "A",
  principal: 2000,
  termWeeks: 8,
  feeRatePercent: 8,
  totalFee: 160,
  totalRepayable: 2160,
  weeklyPayment: 270,
  maxPrincipal: 4200,
  allowedTerms: [4, 8, 12, 16],
  notice: "Fictional demo offer only.",
};

const COUNTER_QUOTE = {
  ...FIRST_QUOTE,
  termWeeks: 12,
  feeRatePercent: 12,
  totalFee: 240,
  totalRepayable: 2240,
  weeklyPayment: 186.67,
};

const INVENTED_OFFER = {
  ...COUNTER_QUOTE,
  feeRatePercent: 1,
  totalFee: 20,
  totalRepayable: 2020,
  weeklyPayment: 168.34,
};

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

function loadSample(store, weekly = DEMO_PERIOD.maxWeeklyPayment) {
  store.loadSources({
    statementText: DEMO_STATEMENT_TEXT,
    smsText: DEMO_SMS_TEXT,
    from: DEMO_PERIOD.from,
    to: DEMO_PERIOD.to,
  });
  if (weekly !== null) store.setMaxWeeklyPayment(weekly);
  return store;
}

function approvedStore(weekly) {
  const store = loadSample(createProofStore(), weekly);
  assert.equal(store.approveSummary().ok, true);
  return store;
}

function makeRunner(register, base) {
  const registry = new ActionRegistry();
  const scope = { origin: base, base: `${base}/`, network: "net" };
  register({ register: (definition) => registry.register(scope, definition) });
  const run = async (name, args = {}) => {
    const plan = registry.prepare({ kind: "action", action: `${base}/net#${name}`, arguments: args });
    const [receipt] = await registry.execute(plan, async () => true, `trust-${name}`);
    assert.equal(receipt.status, "succeeded", receipt.error);
    return receipt.result;
  };
  return { registry, scope, run };
}

const momoRunner = (store) =>
  makeRunner((actions) => registerMomoSiteActions(actions, store), "http://127.0.0.1:8080");
const lenderRunner = (store) =>
  makeRunner((actions) => registerLenderSiteActions(actions, store), "http://localhost:8081");
const bridgeRunner = (ledger) =>
  makeRunner((actions) => registerLenderBridgeActions(actions, ledger), "http://localhost:8081");

const LENDER = "https://demo-lender-oaw.vercel.app";

function lenderCalls(store, register = registerLenderBridgeActions, { base = LENDER, network = "demo_lender" } = {}) {
  const registry = new ActionRegistry();
  MomoAssistant.recordLenderAnswers({ actions: registry }, store);
  const scope = { origin: base, base, network };
  register({ register: (definition) => registry.register(scope, definition) });
  return async (name, args) => {
    const plan = registry.prepare({ kind: "action", action: `${base}/${network}#${name}`, arguments: args });
    const [receipt] = await registry.execute(plan, async () => true, `lender-${name}`);
    return receipt;
  };
}

const askQuote = (call, summary = SAMPLE_SUMMARY) =>
  call("calculate_loan_offer", { summary, requestedAmount: 2000 });
const askTwelveWeeks = (call, summary = SAMPLE_SUMMARY) =>
  call("evaluate_counter_offer", { summary, principal: 2000, termWeeks: 12 });

function accept(store, offer) {
  const { version } = store.getState();
  return store.acceptOffer({ offer, borrowerAlias: "Sample Trader", expectedVersion: version });
}

const SAMPLE_FIGURES = /2833\.33|2,833\.33|2750|2850|2900|1410|4200|2026-08|2026-09|2026-10/;
const COUNTERPARTIES = /AMA|BOATENG|KOFI|MENSAH|ACCRA FABRIC|9000000200\d/;

class FakeNode {
  constructor(text) {
    this.children = [];
    this.ownText = text ?? "";
    this.dataset = {};
    this.style = {};
    this.attributes = {};
    this.className = "";
    this.classList = { toggle() {}, add() {}, remove() {} };
  }
  set textContent(value) {
    this.children = [];
    this.ownText = String(value);
  }
  get textContent() {
    return this.ownText + this.children.map((child) => child.textContent).join("");
  }
  append(...nodes) {
    this.children.push(...nodes.map((node) => (node instanceof FakeNode ? node : new FakeNode(node))));
  }
  replaceChildren(...nodes) {
    this.ownText = "";
    this.children = [];
    this.append(...nodes);
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  addEventListener() {}
}

function renderPage() {
  const nodes = new Map();
  globalThis.document = {
    createElement: () => new FakeNode(),
    createTextNode: (text) => new FakeNode(text),
    querySelectorAll: () => [],
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, new FakeNode());
      return nodes.get(selector);
    },
  };
  try {
    MoMoProofPage.render();
  } finally {
    delete globalThis.document;
  }
  return (selector) => nodes.get(selector) ?? new FakeNode();
}

describe("the assistant sees nothing from the statement until the visitor approves", () => {
  it("returns no figures, months, counts, reasons, limit or offers from any action before approval", async () => {
    const store = loadSample(createProofStore());
    const { run } = momoRunner(store);
    const state = await run("get_proof_state");
    const results = [
      state,
      await run("get_approved_summary"),
      await run("evaluate_borrower_offer", { offer: FIRST_QUOTE, maxWeeklyPayment: 200 }),
      await run("accept_offer", {
        offer: COUNTER_QUOTE,
        borrowerAlias: "Sample Trader",
        expectedVersion: state.version,
      }),
    ];
    for (const result of results) {
      const text = JSON.stringify(result);
      assert.doesNotMatch(text, SAMPLE_FIGURES);
      assert.doesNotMatch(text, COUNTERPARTIES);
      assert.doesNotMatch(text, /transactionCount|unreadCount|unreadReasons|Unrecogni[sz]ed|"months"/);
    }
    assert.equal(state.hasLoadedData, true);
    assert.equal(state.approved, false);
    assert.equal(state.maxWeeklyPayment, null);
    assert.match(state.nextStep, /Approve and share/);
    for (const refused of results.slice(1)) {
      assert.equal(refused.ok, false);
      assert.match(refused.reason, /approve/i);
    }
  });

  it("asks for a statement first when nothing is loaded", async () => {
    const state = await momoRunner(createProofStore()).run("get_proof_state");
    assert.equal(state.hasLoadedData, false);
    assert.match(state.nextStep, /No statement is loaded/);
  });

  it("gives the assistant the 10 approved fields and the weekly limit after approval, never the monthly totals", async () => {
    const state = await momoRunner(approvedStore()).run("get_proof_state");
    assert.equal(state.approved, true);
    assert.deepEqual(state.approvedSummary, SAMPLE_SUMMARY);
    assert.equal(state.maxWeeklyPayment, 200);
    const text = JSON.stringify(state);
    assert.doesNotMatch(text, /2750|2850|2900|1410|"months"|"summary"|transactionCount|unreadReasons/);
    assert.doesNotMatch(text, COUNTERPARTIES);
  });

  it("keeps the full summary and transactions on the page itself before approval", () => {
    const store = loadSample(createProofStore());
    assert.equal(store.getState().summary.averageMonthlyInflow, 2833.33);
    assert.equal(store.getState().transactionCount, 9);
    assert.equal(store.getLocalView().transactions.length, 9);
    assert.deepEqual(store.getLocalView().sharePreview, SAMPLE_SUMMARY);
    assert.equal(createProofStore().getLocalView().sharePreview, null);
  });

  it("hides the summary, limit and earlier offers from the assistant again after revoking", async () => {
    const store = approvedStore();
    const { run } = momoRunner(store);
    await run("evaluate_borrower_offer", { offer: FIRST_QUOTE, maxWeeklyPayment: 200 });
    await askTwelveWeeks(lenderCalls(store));
    const before = await run("get_proof_state");
    assert.equal(before.lenderConfirmedOffers.length, 1);
    const accepted = await run("accept_offer", {
      offer: COUNTER_QUOTE,
      borrowerAlias: "Sample Trader",
      expectedVersion: before.version,
    });
    assert.equal(accepted.ok, true, accepted.reason);
    store.revokeApprovedSummary();
    const after = await run("get_proof_state");
    assert.equal(after.approved, false);
    assert.equal(after.approvedSummary, null);
    assert.equal(after.maxWeeklyPayment, null);
    assert.equal(after.activeOffer, null);
    assert.equal(after.acceptedOffer, null);
    assert.equal(after.lenderConfirmedOffers, null);
    assert.equal(after.suggestedOfferConfirmed, false);
    assert.doesNotMatch(JSON.stringify(after), SAMPLE_FIGURES);
    assert.equal(store.getState().acceptedOffer.weeklyPayment, 186.67);
  });

  it("tells every MoMo Proof agent to ask for approval first", async () => {
    const network = JSON.parse(
      await readFile(path.join(appDir, "sites/momo-proof/momo_proof.network.json"), "utf8"),
    );
    for (const name of ["momo_advocate", "statement_reader", "cashflow_summariser"]) {
      const agent = network.tools.find((tool) => tool.name === name);
      const rules = network.commondefs.replacement_strings.grounding_rules;
      const instructions = agent.instructions.replace("{grounding_rules}", rules);
      assert.match(instructions, /If approved is false, you have no cash-flow numbers/, name);
      assert.match(instructions, /press Approve and share/, name);
    }
  });

  it("puts no sample figures or months in the instructions sent to the AI provider", async () => {
    for (const file of ["momo-proof/momo_proof", "demo-lender/demo_lender"]) {
      const network = await readFile(path.join(appDir, `sites/${file}.network.json`), "utf8");
      assert.doesNotMatch(network, SAMPLE_FIGURES, file);
      assert.doesNotMatch(network, /\b20\d\d-\d\d\b|avg=\d/, file);
    }
  });

  it("keeps the request to Demo Lender under 140 characters with the largest allowed values", () => {
    const store = approvedStore();
    assert.equal(
      store.getAssistantView().lenderSummaryLine,
      "2026-08..2026-10 3mo avg=2833.33 pos=3 inc=3 neg=0 boost=1 unread=1 unverified=true",
    );
    const line = proofState.formatLenderSummaryLine({
      periodFrom: "2026-01-01",
      periodTo: "2030-12-31",
      monthCount: 60,
      averageMonthlyInflow: 99999999.99,
      monthsPositive: 60,
      monthsWithIncome: 60,
      monthsEndedNegative: 60,
      boostUsesTotal: 500,
      unreadCount: 5000,
    });
    assert.ok(`Counter GHS 5000 over 16 weeks: ${line}`.length < 140, line);
  });
});

describe("revoking in one tab counts in every tab", () => {
  afterEach(() => {
    delete globalThis.localStorage;
  });

  it("stops sharing when another tab revoked, and clears the assistant's chat memory before its next turn", async () => {
    Object.defineProperty(globalThis, "localStorage", {
      value: makeMemoryStorage(),
      configurable: true,
      writable: true,
    });
    const store = approvedStore();
    const { run } = momoRunner(store);
    assert.equal((await run("get_approved_summary")).ok, true);

    const sent = [];
    const engine = {
      history: [],
      resetHistory() {
        this.history = [];
      },
      async runTurn(text) {
        sent.push([...this.history]);
        this.history.push(`answer about ${text}: GHS 2833.33`);
        return { text };
      },
    };
    MomoAssistant.forgetAfterRevoke(engine, store);
    await engine.runTurn("first");
    await engine.runTurn("second");
    assert.equal(sent[1].length, 1);

    globalThis.localStorage.removeItem(APPROVED_SUMMARY_STORAGE_KEY);
    assert.equal((await run("get_approved_summary")).ok, false);
    assert.equal((await run("get_proof_state")).approved, false);
    await engine.runTurn("third");
    assert.deepEqual(sent[2], []);
    await engine.runTurn("fourth");
    assert.equal(sent[3].length, 1);
  });

  function twoTabs() {
    Object.defineProperty(globalThis, "localStorage", {
      value: makeMemoryStorage(),
      configurable: true,
      writable: true,
    });
    const store = approvedStore();
    return { store, other: loadSample(createProofStore()) };
  }

  function loadOtherNumbers(store) {
    store.loadSources({
      statementText: [
        "5 Aug 2026 09:00 MOMO USER +233 24 00 00 00 1",
        "CLIENT",
        "ONE",
        "+2,600.00 90000001001 GHS 0.00 GHS 0.00 GHS 2,600.00 invoice",
        "12 Sep 2026 11:00 MOMO USER +233 24 00 00 00 2",
        "CLIENT",
        "TWO",
        "+2,800.00 90000001002 GHS 0.00 GHS 0.00 GHS 5,400.00 invoice",
        "18 Oct 2026 14:30 MOMO USER +233 24 00 00 00 3",
        "CLIENT",
        "THREE",
        "+3,000.00 90000001003 GHS 0.00 GHS 0.00 GHS 8,400.00 invoice",
      ].join("\n"),
      from: "2026-08",
      to: "2026-10",
    });
    store.setMaxWeeklyPayment(200);
  }

  it("forgets Demo Lender's answers when another tab revokes and approves the same numbers before this one looks", async () => {
    const { store, other } = twoTabs();
    store.approveSummary();
    await askTwelveWeeks(lenderCalls(store));
    const { version } = store.getState();
    const withdrawals = store.getWithdrawals();
    assert.equal(store.getAssistantView().lenderConfirmedOffers.length, 1);
    other.revokeApprovedSummary();
    other.approveSummary();
    const unseen = store.checkAcceptOffer({ offer: COUNTER_QUOTE, borrowerAlias: "Sample Trader", expectedVersion: version });
    assert.equal(unseen.ok, false);
    const after = store.getAssistantView();
    assert.deepEqual(after.approvedSummary, SAMPLE_SUMMARY);
    assert.deepEqual(after.lenderConfirmedOffers, []);
    assert.equal(store.getWithdrawals(), withdrawals + 1);
    const stale = store.acceptOffer({ offer: COUNTER_QUOTE, borrowerAlias: "Sample Trader", expectedVersion: version });
    assert.equal(stale.ok, false);
  });

  it("drops offers and the letter once another tab approves different numbers, and keeps them for the same numbers", async () => {
    const { store, other } = twoTabs();
    store.approveSummary();
    await askTwelveWeeks(lenderCalls(store));
    assert.equal(accept(store, COUNTER_QUOTE).ok, true);

    other.revokeApprovedSummary();
    assert.equal(store.getAssistantView().acceptedOffer, null);
    assert.equal(store.getState().acceptedOffer.weeklyPayment, 186.67);
    other.approveSummary();
    assert.equal(store.getAssistantView().acceptedOffer.weeklyPayment, 186.67);

    loadOtherNumbers(other);
    assert.equal(store.getState().acceptedOffer.weeklyPayment, 186.67);
    other.approveSummary();
    const view = store.getAssistantView();
    assert.equal(view.approved, true);
    assert.notDeepEqual(view.approvedSummary, SAMPLE_SUMMARY);
    assert.equal(view.acceptedOffer, null);
    assert.equal(view.activeOffer, null);
    assert.equal(store.getState().acceptedOffer, null);
  });

  it("starts clean when this tab approves its own numbers over another tab's", async () => {
    const { store, other } = twoTabs();
    loadOtherNumbers(other);
    other.approveSummary();
    const shared = store.getAssistantView().approvedSummary;
    await askTwelveWeeks(lenderCalls(store), shared);
    assert.equal(store.getAssistantView().lenderConfirmedOffers.length, 1);
    store.approveSummary();
    const view = store.getAssistantView();
    assert.deepEqual(view.approvedSummary, SAMPLE_SUMMARY);
    assert.deepEqual(view.lenderConfirmedOffers, []);
    assert.equal(view.activeOffer, null);
  });

  it("forgets the chat when new data replaces an approved summary", async () => {
    const store = approvedStore();
    const engine = {
      resets: 0,
      resetHistory() {
        this.resets += 1;
      },
      async runTurn() {},
    };
    MomoAssistant.forgetAfterRevoke(engine, store);
    loadSample(store);
    store.approveSummary();
    await engine.runTurn("after a new statement");
    assert.equal(engine.resets, 1);
  });
});

describe("MoMo Proof accepts only offers Demo Lender's rate card allows", () => {
  it("refuses made-up offers whose sums add up", () => {
    const cases = [
      [INVENTED_OFFER, /does not match Demo Lender's rate card/],
      [{ ...COUNTER_QUOTE, feeRatePercent: 1 }, /does not match Demo Lender's rate card/],
      [{ ...COUNTER_QUOTE, tier: "B" }, /Tier A, not Tier B/],
      [
        { ...COUNTER_QUOTE, principal: 5000, totalFee: 600, totalRepayable: 5600, weeklyPayment: 466.67 },
        /GHS 100 to GHS 4200/,
      ],
      [
        { ...COUNTER_QUOTE, principal: 2010, totalFee: 241.2, totalRepayable: 2251.2, weeklyPayment: 187.6 },
        /steps of GHS 50/,
      ],
      [
        { ...COUNTER_QUOTE, termWeeks: 10, feeRatePercent: 10, totalFee: 200, totalRepayable: 2200, weeklyPayment: 220 },
        /10 weeks is not a term/,
      ],
    ];
    for (const [offer, reason] of cases) {
      const store = approvedStore();
      const result = accept(store, offer);
      assert.equal(result.ok, false);
      assert.match(result.reason, reason);
      assert.equal(store.getState().acceptedOffer, null);
    }
  });

  it("refuses an offer over the visitor's weekly limit, or when no limit is saved", async () => {
    const over = accept(approvedStore(), FIRST_QUOTE);
    assert.equal(over.ok, false);
    assert.match(over.reason, /GHS 270 .*over your GHS 200 weekly limit/);
    const noLimit = accept(approvedStore(null), COUNTER_QUOTE);
    assert.equal(noLimit.ok, false);
    assert.match(noLimit.reason, /weekly repayment limit/);
    const fits = approvedStore(270);
    await askQuote(lenderCalls(fits));
    assert.equal(accept(fits, FIRST_QUOTE).ok, true);
  });

  it("refuses any offer without an approved summary", () => {
    const result = accept(loadSample(createProofStore()), COUNTER_QUOTE);
    assert.equal(result.ok, false);
    assert.match(result.reason, /approve/i);
  });

  it("never shows a made-up offer as a quote, and does not compare above the saved limit", () => {
    const store = approvedStore();
    const invented = store.evaluateOffer(INVENTED_OFFER, 200);
    assert.equal(invented.ok, false);
    assert.match(invented.reason, /does not match Demo Lender's rate card/);
    const raised = store.evaluateOffer(FIRST_QUOTE, 300);
    assert.equal(raised.ok, false);
    assert.match(raised.reason, /weekly limit on this page is GHS 200/);
    assert.equal(store.getState().activeOffer, null);
  });

  it("keeps the counter-offer flow and takes the lender name, notice and caps from the rate card", async () => {
    const store = approvedStore();
    const first = store.evaluateOffer({ ...FIRST_QUOTE, maxPrincipal: 5000, notice: "Guaranteed" }, 200);
    assert.equal(first.ok, true);
    assert.deepEqual(first.evaluation.proposal, { principal: 2000, termWeeks: 12 });
    assert.equal(store.getState().activeOffer.maxPrincipal, 4200);
    assert.match(store.getState().activeOffer.notice, /^Fictional demo offer only/);
    await askTwelveWeeks(lenderCalls(store));
    const accepted = accept(store, COUNTER_QUOTE);
    assert.equal(accepted.ok, true);
    assert.equal(accepted.offerLetter.weeklyPayment, 186.67);
  });
});

describe("accepting the terms the page suggested", () => {
  function suggestedStore() {
    const store = approvedStore();
    return { store, result: store.evaluateOffer(FIRST_QUOTE) };
  }

  it("keeps the full rate-card terms of its suggestion, so the assistant never works out a fee", async () => {
    const { store, result } = suggestedStore();
    const suggested = store.getAssistantView().suggestedOffer;
    assert.equal(result.evaluation.decision, "counter");
    assert.deepEqual(result.evaluation.offer, suggested);
    assert.deepEqual(
      [suggested.principal, suggested.termWeeks, suggested.feeRatePercent, suggested.totalFee, suggested.totalRepayable, suggested.weeklyPayment],
      [2000, 12, 12, 240, 2240, 186.67],
    );
    await askTwelveWeeks(lenderCalls(store));
    const accepted = accept(store, suggested);
    assert.equal(accepted.ok, true);
    assert.equal(accepted.offerLetter.weeklyPayment, 186.67);
    assert.equal(store.getAssistantView().suggestedOffer, null);
  });

  it("names the right figures when the first quote's fee is reused for the longer term", () => {
    const { store } = suggestedStore();
    const refused = store.checkAcceptOffer({
      offer: { ...FIRST_QUOTE, termWeeks: 12, weeklyPayment: 186.67 },
      borrowerAlias: "Sample Trader",
      expectedVersion: store.getState().version,
    });
    assert.equal(refused.ok, false);
    assert.match(refused.reason, /fee of GHS 240, GHS 2240 to repay in total and GHS 186\.67 a week/);
    assert.doesNotMatch(refused.reason, /180/);
  });

  it("hides the suggestion after a revoke and drops it when the data or the quote changes", () => {
    const { store } = suggestedStore();
    store.revokeApprovedSummary();
    assert.equal(store.getAssistantView().suggestedOffer, null);
    store.approveSummary();
    assert.equal(store.getAssistantView().suggestedOffer, null);
    store.evaluateOffer(FIRST_QUOTE);
    assert.notEqual(store.getAssistantView().suggestedOffer, null);
    store.setMaxWeeklyPayment(300);
    store.evaluateOffer(FIRST_QUOTE);
    assert.equal(store.getAssistantView().suggestedOffer, null);
  });

  it("tells the assistant to get Demo Lender's yes first and never to credit it with its own suggestion", async () => {
    const network = JSON.parse(
      await readFile(path.join(appDir, "sites/momo-proof/momo_proof.network.json"), "utf8"),
    );
    const { instructions } = network.tools.find((tool) => tool.name === "momo_advocate");
    assert.match(instructions, /worked out from Demo Lender's published rate card/);
    assert.match(instructions, /suggestedOfferConfirmed is false/);
    assert.match(instructions, /"Counter GHS <amount> over <weeks> weeks: <lenderSummaryLine>"/);
    assert.match(instructions, /matching offer from lenderConfirmedOffers unchanged/);
    assert.match(instructions, /did not confirm .*do not accept/);
    assert.match(
      instructions,
      /still not in lenderConfirmedOffers and you already asked demo_lender for this visitor message, do not ask again.*reply.*next message/,
    );
  });

  it("tells Demo Lender's agent to answer an amount with a number of weeks as a counter-offer", async () => {
    const network = JSON.parse(
      await readFile(path.join(appDir, "sites/demo-lender/demo_lender.network.json"), "utf8"),
    );
    const { instructions } = network.tools.find((tool) => tool.name === "lender_underwriter");
    assert.match(instructions, /names both an amount and a number of weeks is a counter-offer/);
    assert.match(instructions, /website_evaluate_counter_offer with those exact terms/);
  });
});

describe("accepting needs Demo Lender's own answer", () => {
  const NOT_CONFIRMED = /Demo Lender has not confirmed GHS 2000 over 12 weeks.*Ask Demo Lender for those exact terms/;

  function fakeLender(results) {
    return (actions) => {
      for (const [name, result] of Object.entries(results)) {
        actions.register({
          name,
          description: "Stand-in lender action.",
          effect: "read",
          availability: "bridge",
          inputSchema: {
            type: "object",
            properties: { summary: SHARED_SUMMARY_SCHEMA, principal: { type: "number" }, termWeeks: { type: "integer" } },
          },
          execute: typeof result === "function" ? result : () => result,
        });
      }
    };
  }

  it("refuses the page's own suggestion until Demo Lender returns it, without making the version stale", async () => {
    const store = approvedStore();
    const call = lenderCalls(store);
    const quote = (await askQuote(call)).result.decision.offer;
    store.evaluateOffer(quote);
    const before = store.getAssistantView();
    assert.equal(before.suggestedOffer.termWeeks, 12);
    assert.equal(before.suggestedOfferConfirmed, false);
    assert.deepEqual(before.lenderConfirmedOffers.map((offer) => offer.termWeeks), [8]);
    const refused = accept(store, before.suggestedOffer);
    assert.equal(refused.ok, false);
    assert.match(refused.reason, NOT_CONFIRMED);
    assert.equal(store.getState().acceptedOffer, null);

    const receipt = await askTwelveWeeks(call);
    assert.equal(receipt.result.response.status, "accepted");
    assert.equal(receipt.result.roundsLeft, 2);
    const after = store.getAssistantView();
    assert.equal(after.version, before.version);
    assert.equal(after.suggestedOfferConfirmed, true);
    assert.deepEqual(after.lenderConfirmedOffers.map((offer) => offer.termWeeks), [8, 12]);
    const accepted = accept(store, after.lenderConfirmedOffers[1]);
    assert.equal(accepted.ok, true, accepted.reason);
    assert.equal(accepted.offerLetter.totalRepayable, 2240);
  });

  it("accepts a first quote that fits the limit without a second call", async () => {
    const store = approvedStore(300);
    const quote = (await askQuote(lenderCalls(store))).result.decision.offer;
    assert.equal(store.evaluateOffer(quote).evaluation.decision, "accept");
    assert.equal(accept(store, quote).ok, true);
  });

  it("ignores an answer about another summary", async () => {
    const store = approvedStore();
    await askTwelveWeeks(lenderCalls(store), { ...SAMPLE_SUMMARY, averageMonthlyInflow: 2833.34 });
    assert.deepEqual(store.getAssistantView().lenderConfirmedOffers, []);
    assert.match(accept(store, COUNTER_QUOTE).reason, NOT_CONFIRMED);
  });

  it("ignores declines, junk and terms off the rate card, and passes each answer on untouched", async () => {
    const answers = [
      { ok: true, response: { status: "declined", reasons: ["No."], offer: COUNTER_QUOTE } },
      { ok: false, reason: "Refused.", response: { status: "accepted", offer: COUNTER_QUOTE } },
      { ok: true, response: { status: "accepted" } },
      { ok: true, response: { status: "accepted", offer: INVENTED_OFFER } },
      { ok: true },
      "accepted",
    ];
    for (const answer of answers) {
      const store = approvedStore();
      const receipt = await askTwelveWeeks(lenderCalls(store, fakeLender({ evaluate_counter_offer: answer })));
      assert.equal(receipt.status, "succeeded", receipt.error);
      assert.deepEqual(receipt.result, answer);
      assert.deepEqual(store.getAssistantView().lenderConfirmedOffers, []);
    }
  });

  it("does not confirm anything when all 3 rounds are used, and keeps the first quote", async () => {
    const store = approvedStore(300);
    const call = lenderCalls(store);
    await askQuote(call);
    for (const termWeeks of [16, 16, 16, 12]) {
      await call("evaluate_counter_offer", { summary: SAMPLE_SUMMARY, principal: 2000, termWeeks });
    }
    assert.match(accept(store, COUNTER_QUOTE).reason, NOT_CONFIRMED);
    assert.equal(accept(store, FIRST_QUOTE).ok, true);
  });

  it("forgets Demo Lender's answers after a revoke or new data", async () => {
    for (const end of [(store) => store.revokeApprovedSummary(), (store) => loadSample(store)]) {
      const store = approvedStore();
      await askTwelveWeeks(lenderCalls(store));
      assert.equal(store.getAssistantView().lenderConfirmedOffers.length, 1);
      end(store);
      store.approveSummary();
      assert.deepEqual(store.getAssistantView().lenderConfirmedOffers, []);
      assert.match(accept(store, COUNTER_QUOTE).reason, NOT_CONFIRMED);
    }
  });

  it("drops an answer that arrives after a revoke, even when the same summary is approved again", async () => {
    const store = approvedStore();
    const answer = { ok: true, response: { status: "accepted", offer: COUNTER_QUOTE } };
    const slow = fakeLender({
      evaluate_counter_offer: async () => {
        store.revokeApprovedSummary();
        store.approveSummary();
        return answer;
      },
    });
    assert.deepEqual((await askTwelveWeeks(lenderCalls(store, slow))).result, answer);
    assert.deepEqual(store.getAssistantView().lenderConfirmedOffers, []);
  });

  it("accepts the terms Demo Lender adjusted to, not the ones it was asked for", async () => {
    const store = approvedStore();
    store.approveSummary();
    const { result: answer } = await lenderCalls(store)("evaluate_counter_offer", {
      summary: SAMPLE_SUMMARY,
      principal: 2000,
      termWeeks: 11,
    });
    assert.equal(answer.response.status, "countered_within_table");
    assert.equal(answer.response.offer.termWeeks, 12);
    assert.deepEqual(
      store.getAssistantView().lenderConfirmedOffers.map((offer) => offer.termWeeks),
      [12],
    );
    assert.equal(accept(store, answer.response.offer).ok, true);
  });

  it("records only Demo Lender's own site and network", async () => {
    for (const scope of [
      { base: "https://demo-lender-oaw.vercel.app.example.com" },
      { base: "http://demo-lender-oaw.vercel.app" },
      { network: "other_network" },
    ]) {
      const store = approvedStore();
      const receipt = await askTwelveWeeks(lenderCalls(store, registerLenderBridgeActions, scope));
      assert.equal(receipt.result.response.status, "accepted");
      assert.deepEqual(store.getAssistantView().lenderConfirmedOffers, []);
    }
  });

  it("passes a failed call on as a failure and confirms nothing", async () => {
    const store = approvedStore();
    const broken = fakeLender({
      evaluate_counter_offer() {
        throw new Error("Bridge closed");
      },
    });
    const receipt = await askTwelveWeeks(lenderCalls(store, broken));
    assert.equal(receipt.status, "unknown");
    assert.match(receipt.error, /Bridge closed/);
    assert.deepEqual(store.getAssistantView().lenderConfirmedOffers, []);
  });
});

describe("Demo Lender writes letters only for its own quotes", () => {
  const issue = (store, offer) =>
    store.issueLetter({ offer, borrowerAlias: "Sample Trader", expectedVersion: store.getState().version });

  it("refuses a letter before any quote, for invented terms and for terms it never quoted", () => {
    const empty = issue(createLenderStore(), COUNTER_QUOTE);
    assert.equal(empty.ok, false);
    assert.match(empty.reason, /No quote yet/);

    const store = createLenderStore();
    store.calculateOffer(SAMPLE_SUMMARY, 2000);
    const unquoted = issue(store, COUNTER_QUOTE);
    assert.equal(unquoted.ok, false);
    assert.match(unquoted.reason, /has not quoted GHS 2000 over 12 weeks/);

    store.evaluateCounter(SAMPLE_SUMMARY, { principal: 2000, termWeeks: 12 });
    const invented = issue(store, INVENTED_OFFER);
    assert.equal(invented.ok, false);
    assert.match(invented.reason, /does not match the quote/);
    assert.equal(store.getState().latestLetter, null);
  });

  it("writes a letter for the first quote or the agreed counter, and drops quotes when the summary changes", () => {
    const store = createLenderStore();
    store.calculateOffer(SAMPLE_SUMMARY, 2000);
    store.evaluateCounter(SAMPLE_SUMMARY, { principal: 2000, termWeeks: 12 });
    assert.equal(issue(store, COUNTER_QUOTE).ok, true);
    assert.equal(issue(store, FIRST_QUOTE).ok, true);
    store.calculateOffer({ ...SAMPLE_SUMMARY, averageMonthlyInflow: 1300 }, 1000);
    assert.equal(issue(store, COUNTER_QUOTE).ok, false);
  });
});

describe("Demo Lender counts the 3 rounds itself", () => {
  const proposal = { principal: 2000, termWeeks: 12 };

  it("declines the 4th counter on the page whatever round the caller claims, and re-quoting does not reset it", () => {
    const store = createLenderStore();
    store.calculateOffer(SAMPLE_SUMMARY, 2000);
    for (const expected of [1, 2, 3]) {
      const reply = store.evaluateCounter(SAMPLE_SUMMARY, proposal, 1);
      assert.equal(reply.response.status, "accepted");
      assert.equal(reply.round, expected);
      assert.equal(reply.roundsLeft, 3 - expected);
    }
    const fourth = store.evaluateCounter(SAMPLE_SUMMARY, proposal, 1);
    assert.equal(fourth.response.status, "declined");
    assert.match(fourth.response.reasons[0], /Negotiation limit of 3 rounds/);
    store.calculateOffer(SAMPLE_SUMMARY, 1500);
    assert.equal(store.evaluateCounter(SAMPLE_SUMMARY, proposal, 1).response.status, "declined");
    const other = { ...SAMPLE_SUMMARY, averageMonthlyInflow: 2900 };
    assert.equal(store.evaluateCounter(other, proposal, 1).response.status, "accepted");
    assert.equal(store.evaluateCounter(SAMPLE_SUMMARY, proposal, 1).response.status, "declined");
  });

  it("does not use up a round on a proposal it could not read", () => {
    const store = createLenderStore();
    assert.equal(store.evaluateCounter(SAMPLE_SUMMARY, { principal: 2000, termWeeks: 1.5 }).ok, false);
    assert.equal(store.evaluateCounter(SAMPLE_SUMMARY, proposal).round, 1);
  });

  it("offers no round argument to agents on the page or the bridge", () => {
    for (const { registry, scope } of [lenderRunner(createLenderStore()), bridgeRunner()]) {
      const action = registry.catalog(scope).find((item) => item.name === "evaluate_counter_offer");
      assert.equal("round" in action.inputSchema.properties, false);
    }
  });

  it("keeps counting across bridge frames in one tab, without storing the summary", async () => {
    const storage = makeMemoryStorage();
    const writes = [];
    const spied = {
      getItem: storage.getItem,
      setItem(key, value) {
        writes.push(value);
        storage.setItem(key, value);
      },
    };
    const args = { summary: SAMPLE_SUMMARY, ...proposal };
    for (const expected of [1, 2, 3]) {
      const reply = await bridgeRunner(lenderState.createRoundLedger(spied)).run("evaluate_counter_offer", args);
      assert.equal(reply.response.status, "accepted");
      assert.equal(reply.round, expected);
    }
    const fourth = await bridgeRunner(lenderState.createRoundLedger(spied)).run("evaluate_counter_offer", args);
    assert.equal(fourth.response.status, "declined");
    assert.doesNotMatch(writes.join(" "), /2833|2026/);
  });

  it("falls back to memory when browser storage is blocked or holds junk", () => {
    const blocked = lenderState.createRoundLedger({
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    });
    const junk = makeMemoryStorage();
    junk.setItem(lenderState.ROUND_STORAGE_KEY, "not json");
    for (const ledger of [blocked, lenderState.createRoundLedger(junk)]) {
      assert.equal(ledger.used(SAMPLE_SUMMARY), 0);
      ledger.record(SAMPLE_SUMMARY);
      assert.equal(ledger.used(SAMPLE_SUMMARY), 1);
    }
  });
});

describe("What the lender can see", () => {
  it("shows the real values before approval, marked as not shared, then as shared", () => {
    let get = renderPage();
    assert.equal(get("#consent-slip").dataset.state, "locked");
    assert.doesNotMatch(get("#consent-fields").textContent, SAMPLE_FIGURES);

    loadSample(proofStore);
    get = renderPage();
    assert.match(get("#consent-fields").textContent, /Average money in a monthGHS 2,833\.33/);
    assert.match(get("#consent-preview").textContent, /"averageMonthlyInflow": 2833\.33/);
    assert.equal(get("#consent-badge").textContent, "Not shared yet");
    assert.match(
      get("#consent-edge").textContent,
      /^Not shared yet\. If you approve.*Demo Lender.*AI provider.*weekly limit/,
    );
    assert.equal(get("#consent-slip").dataset.state, "ready");
    assert.equal(get("#approve-summary").disabled, false);

    proofStore.approveSummary();
    get = renderPage();
    assert.match(get("#consent-fields").textContent, /GHS 2,833\.33/);
    assert.equal(get("#consent-badge").textContent, "Shared");
    assert.doesNotMatch(get("#consent-edge").textContent, /Not shared/);
    assert.match(get("#consent-edge").textContent, /AI provider.*weekly limit/);

    proofStore.revokeApprovedSummary();
    get = renderPage();
    assert.equal(get("#consent-badge").textContent, "Revoked");
    assert.match(
      get("#consent-edge").textContent,
      /already sent can't be taken back\. If you approve again.*Demo Lender.*AI provider.*weekly limit/,
    );
    assert.equal(get("#consent-slip").dataset.state, "ready");

    loadSample(proofStore);
    get = renderPage();
    assert.equal(get("#consent-badge").textContent, "Not shared yet");
  });

  it("says on the page and in the dialog who stands behind the terms", async () => {
    loadSample(proofStore);
    proofStore.approveSummary();
    proofStore.evaluateOffer(COUNTER_QUOTE);
    assert.match(renderPage()("#offer-view").textContent, /^Not confirmed by Demo Lender yet, Tier A\./);

    await askTwelveWeeks(lenderCalls(proofStore));
    assert.match(
      renderPage()("#offer-view").textContent,
      /^Demo Lender \(Fictional\) offered these terms, Tier A\. Not accepted yet\./,
    );
    const args = {
      offer: COUNTER_QUOTE,
      borrowerAlias: "Sample Trader",
      expectedVersion: proofStore.getState().version,
    };
    assert.equal(
      MomoAssistant.reviewDetails("accept_offer", args)["Terms confirmed by"],
      "Demo Lender (Fictional)",
    );
    assert.equal(proofStore.acceptOffer(args).ok, true);
    const accepted = renderPage()("#offer-view").textContent;
    assert.match(accepted, /^Accepted\. Demo Lender \(Fictional\) confirmed these terms\. This page made the demo letter for Sample Trader\./);
    assert.doesNotMatch(accepted, /issued/);
    loadSample(proofStore);
  });

  it("is switched on when the assistant starts", async () => {
    const registry = new ActionRegistry();
    const engine = { actions: registry, byokKey: "test", runTurn() {}, resetHistory() {} };
    const { loadRuntime } = MomoAssistant;
    const status = new FakeNode();
    loadSample(proofStore);
    proofStore.approveSummary();
    MomoAssistant.loadRuntime = async () => ({ boot: async () => ({ engine }) });
    globalThis.document = { querySelector: (selector) => (selector === "#assistant-status" ? status : null) };
    try {
      assert.equal(await MomoAssistant.start(), engine);
      assert.equal(status.textContent, "Ready");
      const scope = { origin: LENDER, base: LENDER, network: "demo_lender" };
      registerLenderBridgeActions({
        register: ({ execute, ...definition }) => registry.register(scope, definition, execute),
      });
      const plan = registry.prepare({
        kind: "action",
        action: `${LENDER}/demo_lender#evaluate_counter_offer`,
        arguments: { summary: SAMPLE_SUMMARY, principal: 2000, termWeeks: 12 },
      });
      await registry.execute(plan, async () => true, "start");
      assert.equal(proofStore.getAssistantView().lenderConfirmedOffers.length, 1);
    } finally {
      delete globalThis.document;
      MomoAssistant.loadRuntime = loadRuntime;
      proofStore.revokeApprovedSummary();
    }
  });
});
