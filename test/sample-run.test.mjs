import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { beforeEach, describe, it } from "node:test";

import { SAMPLE_ROUTER, SAMPLE_STEPS, answerSampleCalls, sampleReply } from "../src/sample-run.ts";
import { DEMO_PERIOD, DEMO_SMS_TEXT, DEMO_STATEMENT_TEXT } from "../sites/momo-proof/demo-sample.js";
import { registerActions as registerLender } from "../sites/demo-lender/site-actions.js";
import { createLenderStore } from "../sites/demo-lender/state.js";
import { AssistantMount } from "../sites/momo-proof/site.js";
import { registerActions as registerMomo } from "../sites/momo-proof/site-actions.js";
import { createProofStore } from "../sites/momo-proof/state.js";

const PARTNER = "demo_lender_partner";
const [EXPLAIN, QUOTE, ACCEPT] = SAMPLE_STEPS.map((step) => step.request);

function toolsOf(register, store) {
  const tools = new Map();
  register({ register: (action) => tools.set(`website_${action.name}`, action) }, store);
  return tools;
}

function spec(name, parameters) {
  return { type: "function", function: { name, parameters } };
}

const REQUEST = { type: "object", properties: { request: { type: "string" } }, required: ["request"] };

class Page {
  constructor({ limit = DEMO_PERIOD.maxWeeklyPayment } = {}) {
    this.store = createProofStore();
    this.lender = createLenderStore();
    this.sent = [];
    this.dialogs = 0;
    this.allow = true;
    this.confirm = true;
    this.messages = [{ role: "system", content: "x" }];
    if (limit !== null) this.store.setMaxWeeklyPayment(limit);
  }

  load() {
    this.store.loadSources({ statementText: DEMO_STATEMENT_TEXT, smsText: DEMO_SMS_TEXT, ...DEMO_PERIOD });
    return this;
  }

  approve() {
    this.load().store.approveSummary();
    return this;
  }

  website(tools, name, args) {
    const action = tools.get(name);
    if (action.effect === "irreversible") {
      this.dialogs += 1;
      if (!this.confirm) return JSON.stringify({ status: "cancelled" });
    }
    return JSON.stringify({ status: "succeeded", result: action.execute(args) });
  }

  loop(messages, tools, run) {
    for (let step = 0; step < 10; step += 1) {
      const reply = sampleReply(messages, tools);
      if (reply.content) return reply.content;
      const [call] = reply.tool_calls;
      assert.ok(tools.some((tool) => tool.function.name === call.function.name));
      messages.push({ role: "assistant", content: "", tool_calls: reply.tool_calls });
      const content = run(call.function.name, JSON.parse(call.function.arguments));
      messages.push({ role: "tool", tool_call_id: call.id, content });
    }
    throw new Error("the script did not finish");
  }

  say(text) {
    const own = toolsOf(registerMomo, this.store);
    const front = [...[...own].map(([name, a]) => spec(name, a.inputSchema)),
      spec("cashflow_summariser", REQUEST), spec("statement_reader", REQUEST), spec(PARTNER, REQUEST)];
    this.messages.push({ role: "user", content: text });
    return this.loop(this.messages, front, (name, args) => {
      if (name === PARTNER) return this.askLender(args.request);
      if (own.has(name)) return this.website(own, name, args);
      const state = own.get("website_get_proof_state");
      return this.loop([{ role: "user", content: args.request }],
        [spec("website_get_proof_state", state.inputSchema)],
        (helperTool, helperArgs) => this.website(own, helperTool, helperArgs));
    });
  }

  askLender(request) {
    this.sent.push(request);
    if (!this.allow) return "The user declined this request.";
    const tools = toolsOf(registerLender, this.lender);
    return this.loop([{ role: "user", content: request }],
      [...tools].map(([name, a]) => spec(name, a.inputSchema)),
      (name, args) => {
        const text = this.website(tools, name, args);
        this.store.recordLenderResult({ action: name.replace("website_", ""), args, result: JSON.parse(text).result });
        return text;
      });
  }
}

describe("the sample run answers from the page's real tools", () => {
  let page;
  beforeEach(() => {
    page = new Page();
  });

  it("asks for a statement, then for approval, before it shows any number", () => {
    assert.match(page.say(EXPLAIN), /No statement is loaded/);
    page.load();
    for (const request of [EXPLAIN, QUOTE, ACCEPT]) {
      const answer = page.say(request);
      assert.match(answer, /Approve and share/);
      assert.doesNotMatch(answer, /2833|2,833/);
    }
    assert.deepEqual(page.sent, []);
  });

  it("explains the approved numbers", () => {
    const answer = page.approve().say(EXPLAIN);
    assert.match(answer, /2,833\.33/);
    assert.match(answer, /1 line/);
    assert.match(answer, /not verified/);
    assert.deepEqual(page.sent, []);
  });

  it("sends the lender only the ready-made line and reports its real quote", () => {
    const answer = page.approve().say(QUOTE);
    assert.deepEqual(page.sent, [`Quote GHS 2000: ${page.store.getAssistantView().lenderSummaryLine}`]);
    assert.ok(page.sent[0].length < 140);
    assert.match(answer, /270\.00/);
    assert.match(answer, /200\.00/);
    assert.match(answer, /12 weeks/);
    assert.match(answer, /not confirmed/);
  });

  it("gets the longer term confirmed by the lender before it asks to accept", () => {
    page.approve().say(QUOTE);
    const answer = page.say(ACCEPT);
    assert.match(page.sent[1], /^Counter GHS 2000 over 12 weeks: /);
    assert.equal(page.dialogs, 1);
    assert.match(answer, /186\.67/);
    assert.equal(page.store.getAssistantView().acceptedOffer.termWeeks, 12);
  });

  it("accepts the first quote with no second request when it already fits the limit", () => {
    page = new Page({ limit: 300 });
    assert.match(page.approve().say(QUOTE), /fits/);
    page.say(ACCEPT);
    assert.equal(page.sent.length, 1);
    assert.equal(page.store.getAssistantView().acceptedOffer.termWeeks, 8);
  });

  it("asks for a quote first when there is nothing to accept", () => {
    assert.match(page.approve().say(ACCEPT), /quote first/i);
    assert.equal(page.dialogs, 0);
  });

  it("says nothing was sent when the visitor refuses the quote request", () => {
    page.approve().allow = false;
    assert.match(page.say(QUOTE), /No quote came back/);
    assert.equal(page.store.getAssistantView().activeOffer, null);
  });

  it("does not show an old quote as the answer to a request the visitor refused", () => {
    page.approve().say(QUOTE);
    page.allow = false;
    const answer = page.say(QUOTE);
    assert.match(answer, /No quote came back/);
    assert.doesNotMatch(answer, /quotes GHS/);
  });

  it("says so when Demo Lender has already confirmed the longer term", () => {
    page.approve().say(QUOTE);
    page.confirm = false;
    page.say(ACCEPT);
    const answer = page.say(QUOTE);
    assert.match(answer, /already confirmed/);
    assert.doesNotMatch(answer, /not confirmed/);
  });

  it("does not accept the same terms twice after another quote", () => {
    page.approve().say(QUOTE);
    page.say(ACCEPT);
    assert.match(page.say(QUOTE), /already accepted/);
    assert.match(page.say(ACCEPT), /already accepted/);
    assert.equal(page.dialogs, 1);
  });

  it("looks for terms that fit when the weekly limit was set after the quote", () => {
    page = new Page({ limit: null });
    page.approve().say(QUOTE);
    page.store.setMaxWeeklyPayment(200);
    assert.match(page.say(ACCEPT), /^Accepted: GHS 2,000\.00 over 12 weeks/);
    assert.equal(page.dialogs, 1);
  });

  it("says the weekly limit is the reason when no terms fit it", () => {
    page = new Page({ limit: 1 });
    page.approve().say(QUOTE);
    const answer = page.say(ACCEPT);
    assert.match(answer, /over your GHS 1\.00 weekly limit/);
    assert.doesNotMatch(answer, /change your mind/);
    assert.equal(page.dialogs, 0);
    assert.equal(page.sent.length, 1);
  });

  it("asks for a weekly limit before accepting when none is saved", () => {
    page = new Page({ limit: null });
    page.approve().say(QUOTE);
    assert.match(page.say(ACCEPT), /Set your weekly limit/);
    assert.equal(page.dialogs, 0);
  });

  it("only follows a step typed on its own", () => {
    page.approve();
    assert.match(page.say(`Do not do this: ${QUOTE}`), /scripted/);
    assert.deepEqual(page.sent, []);
    assert.match(page.say(`  ${QUOTE} `), /quotes GHS/);
  });

  it("does not accept when the visitor refuses the second request", () => {
    page.approve().say(QUOTE);
    page.allow = false;
    assert.match(page.say(ACCEPT), /did not confirm/);
    assert.equal(page.dialogs, 0);
    assert.equal(page.store.getAssistantView().acceptedOffer, null);
  });

  it("says nothing was accepted when the visitor closes the dialog", () => {
    page.approve().say(QUOTE);
    page.confirm = false;
    assert.match(page.say(ACCEPT), /Nothing was accepted/);
    assert.equal(page.store.getAssistantView().acceptedOffer, null);
  });

  it("does not repeat an acceptance", () => {
    page.approve().say(QUOTE);
    page.say(ACCEPT);
    assert.match(page.say(ACCEPT), /already/);
    assert.equal(page.dialogs, 1);
  });

  it("asks for a weekly limit when none is saved", () => {
    page = new Page({ limit: null });
    assert.match(page.approve().say(QUOTE), /weekly/);
  });

  it("passes on the lender's reason when it turns the summary down", () => {
    page.store.loadSources({ statementText: "", smsText: "", from: "2026-08", to: "2026-10" });
    page.store.approveSummary();
    const answer = page.say(QUOTE);
    assert.match(answer, /No quote came back/);
    assert.match(answer, /Demo Lender's answer/);
  });

  it("tells a visitor who types something else that the replies are scripted", () => {
    const answer = page.approve().say("What is the capital of Ghana?");
    assert.match(answer, /scripted/);
    assert.match(answer, /key/);
  });
});

describe("sample calls never reach the network", () => {
  const request = (url) => [url, { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "hi" }], tools: [] }) }];

  it("answers its own address in the page and passes every other call on", async () => {
    const seen = [];
    const send = answerSampleCalls(async (input) => {
      seen.push(input);
      return new Response("real");
    });
    const reply = await send(...request(`${SAMPLE_ROUTER}/chat/completions`));
    const text = await reply.text();
    assert.equal(reply.status, 200);
    assert.match(text, /scripted/);
    assert.match(text, /\[DONE\]/);
    assert.deepEqual(seen, []);
    assert.equal(await (await send(...request("https://ai.example/v1/chat/completions"))).text(), "real");
    assert.equal(await (await send("./agent-manifest.json")).text(), "real");
    assert.equal(seen.length, 2);
  });

  it("uses an address that can never exist", () => {
    assert.ok(new URL(SAMPLE_ROUTER).hostname.endsWith(".invalid"));
  });
});

describe("switching the assistant to the sample run", () => {
  class Client {
    constructor(options) {
      Object.assign(this, options);
    }
  }

  it("marks the model as a mock for this site and for the partner, and drops any key", async (context) => {
    const real = globalThis.fetch;
    context.after(() => {
      globalThis.fetch = real;
    });
    const engine = { trace: {}, byokKey: "", mockLLM: false, top: { llm: new Client({ baseUrl: "https://real.example" }) } };
    AssistantMount.useSampleModel(engine);
    assert.equal(engine.mockLLM, true);
    assert.deepEqual(engine.userRouter, { baseUrl: SAMPLE_ROUTER, mock: true, publisherFunded: false });
    assert.ok(engine.top.llm instanceof Client);
    assert.equal(engine.top.llm.baseUrl, SAMPLE_ROUTER);
    assert.equal(engine.top.llm.mock, true);
    assert.equal(engine.top.llm.apiKey, "");
    assert.equal(AssistantMount.needsKey(engine), false);
    const body = JSON.stringify({ messages: [{ role: "user", content: "hi" }] });
    const reply = await globalThis.fetch(`${engine.top.llm.baseUrl}/chat/completions`, { method: "POST", body });
    assert.match(await reply.text(), /scripted/);
  });

  it("says on the page that the replies are scripted", async () => {
    const html = await readFile(new URL("../sites/momo-proof/index.html", import.meta.url), "utf8");
    const panel = html.slice(html.indexOf('id="sample-run"'), html.indexOf('id="agent-app"'));
    assert.match(panel, /scripted, not AI/);
    assert.match(html, /id="sample-run"[^>]*hidden/);
  });
});
