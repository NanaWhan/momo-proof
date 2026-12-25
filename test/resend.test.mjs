import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { resendSlowAnswers } from "../src/resend.ts";
import { AssistantMount as LenderAssistant } from "../sites/demo-lender/site.js";
import { AssistantMount as MomoAssistant } from "../sites/momo-proof/site.js";

const URL_CHAT = "https://ai.example/v1/chat/completions";
const WAIT = 40;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const init = (extra = {}) => ({
  method: "POST",
  headers: { Authorization: "Bearer test-value" },
  body: '{"model":"m","stream":true}',
  ...extra,
});

function fakeProvider() {
  const calls = [];
  const send = (input, options) => {
    const call = { input, options, cancelled: false };
    const answered = new Promise((resolve, reject) => {
      call.fail = reject;
      call.reply = (body, status = 200) => resolve(new Response(body, { status, headers: { "X-Test": "kept" } }));
      call.open = () => {
        const stream = new ReadableStream({
          start(controller) {
            call.push = (text) => controller.enqueue(new TextEncoder().encode(text));
            call.end = () => controller.close();
            call.breakBody = (error) => controller.error(error);
          },
          cancel() {
            call.bodyCancelled = true;
          },
        });
        resolve(new Response(stream));
      };
      options?.signal?.addEventListener("abort", () => {
        call.cancelled = true;
        call.breakBody?.(options.signal.reason);
        reject(options.signal.reason);
      });
    });
    calls.push(call);
    return answered;
  };
  return { calls, send, fetch: resendSlowAnswers(send, WAIT) };
}

describe("an AI call that gets no answer is sent once more", () => {
  it("sends one call when the answer starts in time", async () => {
    const ai = fakeProvider();
    const pending = ai.fetch(URL_CHAT, init());
    ai.calls[0].reply("hello");
    const response = await pending;
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Test"), "kept");
    assert.equal(await response.text(), "hello");
    await pause(WAIT * 2);
    assert.equal(ai.calls.length, 1);
    assert.equal(ai.calls[0].cancelled, false);
  });

  it("sends the same call once more when nothing comes back, uses that answer and cancels the first", async () => {
    const ai = fakeProvider();
    const pending = ai.fetch(URL_CHAT, init());
    await pause(WAIT / 4);
    assert.equal(ai.calls.length, 1);
    await pause(WAIT * 1.5);
    assert.equal(ai.calls.length, 2);
    assert.equal(ai.calls[1].input, ai.calls[0].input);
    for (const field of ["method", "headers", "body"]) {
      assert.deepEqual(ai.calls[1].options[field], ai.calls[0].options[field]);
    }
    ai.calls[1].reply("second");
    assert.equal(await (await pending).text(), "second");
    assert.equal(ai.calls[0].cancelled, true);
    assert.equal(ai.calls[1].cancelled, false);
  });

  it("waits 20 seconds on the live sites", async (context) => {
    context.mock.timers.enable({ apis: ["setTimeout"] });
    const ai = fakeProvider();
    const pending = resendSlowAnswers(ai.send)(URL_CHAT, init());
    context.mock.timers.tick(19_999);
    await new Promise(setImmediate);
    assert.equal(ai.calls.length, 1);
    context.mock.timers.tick(1);
    await new Promise(setImmediate);
    assert.equal(ai.calls.length, 2);
    ai.calls[1].reply("ok");
    await pending;
  });

  it("counts a reply with headers but no content as no answer", async () => {
    const ai = fakeProvider();
    const pending = ai.fetch(URL_CHAT, init());
    ai.calls[0].open();
    await pause(WAIT * 2);
    assert.equal(ai.calls.length, 2);
    ai.calls[1].reply("second");
    assert.equal(await (await pending).text(), "second");
    assert.equal(ai.calls[0].cancelled, true);
  });

  it("does not count keep-alive lines as an answer, and still passes them on", async () => {
    const ai = fakeProvider();
    const pending = ai.fetch(URL_CHAT, init());
    ai.calls[0].open();
    ai.calls[0].push(": PROC");
    ai.calls[0].push("ESSING\r\n\r\n: PROCESSING\n\n");
    await pause(WAIT * 2);
    assert.equal(ai.calls.length, 2);
    ai.calls[1].open();
    ai.calls[1].push(": PROCESSING\n\n");
    await pause(5);
    assert.equal(ai.calls[0].cancelled, false);
    ai.calls[0].push("data: hi\n\n");
    ai.calls[0].end();
    assert.equal(await (await pending).text(), ": PROCESSING\r\n\r\n: PROCESSING\n\ndata: hi\n\n");
    assert.equal(ai.calls[1].cancelled, true);

    const quick = fakeProvider();
    const answer = quick.fetch(URL_CHAT, init());
    quick.calls[0].open();
    quick.calls[0].push(": PROCESSING\n\n");
    quick.calls[0].push("data: hi\n\n");
    quick.calls[0].end();
    assert.equal(await (await answer).text(), ": PROCESSING\n\ndata: hi\n\n");
    await pause(WAIT * 2);
    assert.equal(quick.calls.length, 1);
  });

  it("does not count pings, stream settings or a bare end marker as an answer", async () => {
    for (const line of [
      'event: ping\ndata: {"type": "ping"}\n\n',
      "id: 1\nretry: 3000\n\n",
      "data: [DONE]\n\n",
      "da",
    ]) {
      const ai = fakeProvider();
      const pending = ai.fetch(URL_CHAT, init());
      await pause(WAIT * 2);
      ai.calls[0].open();
      ai.calls[0].push(line);
      await pause(5);
      assert.equal(ai.calls[1].cancelled, false, line);
      ai.calls[1].reply("data: real\n\n");
      assert.equal(await (await pending).text(), "data: real\n\n");
      assert.equal(ai.calls[0].cancelled, true);
    }
  });

  it("shows a real error rather than an empty reply when both fail", async () => {
    for (const [empty, busy] of [[0, 1], [1, 0]]) {
      for (const order of [[empty, busy], [busy, empty]]) {
        const ai = fakeProvider();
        const pending = ai.fetch(URL_CHAT, init());
        await pause(WAIT * 2);
        for (const call of order) {
          if (call === empty) ai.calls[call].reply("data: [DONE]\n\n");
          else ai.calls[call].reply("quota used up", 429);
          await pause(5);
        }
        const response = await pending;
        assert.equal(response.status, 429, `empty ${empty}, order ${order}`);
        assert.equal(await response.text(), "quota used up");
      }
    }
  });

  it("does not let an empty reply beat the other call", async () => {
    for (const empty of [(call) => { call.open(); call.end(); }, (call) => call.reply(null)]) {
      const ai = fakeProvider();
      const pending = ai.fetch(URL_CHAT, init());
      await pause(WAIT * 2);
      empty(ai.calls[0]);
      await pause(5);
      assert.equal(ai.calls[1].cancelled, false);
      ai.calls[1].reply("real answer");
      assert.equal(await (await pending).text(), "real answer");

      const early = fakeProvider();
      const alone = early.fetch(URL_CHAT, init());
      empty(early.calls[0]);
      const response = await alone;
      assert.equal(response.status, 200);
      assert.equal(await response.text(), "");
      await pause(WAIT * 2);
      assert.equal(early.calls.length, 1);
    }
  });

  it("still uses the first call when it answers late, and cancels the second", async () => {
    const ai = fakeProvider();
    const pending = ai.fetch(URL_CHAT, init());
    await pause(WAIT * 2);
    assert.equal(ai.calls.length, 2);
    ai.calls[0].reply("first, late");
    assert.equal(await (await pending).text(), "first, late");
    assert.equal(ai.calls[0].cancelled, false);
    assert.equal(ai.calls[1].cancelled, true);
  });

  it("never sends a third call, and the time limit stops both with its own reason", async () => {
    const ai = fakeProvider();
    const limit = new AbortController();
    const pending = ai.fetch(URL_CHAT, init({ signal: limit.signal }));
    const outcome = assert.rejects(pending, /out of time/);
    await pause(WAIT * 4);
    assert.equal(ai.calls.length, 2);
    limit.abort(new Error("out of time"));
    await outcome;
    assert.deepEqual(ai.calls.map((call) => call.cancelled), [true, true]);
  });

  it("sends nothing more once the caller has stopped the call", async () => {
    const ai = fakeProvider();
    const stop = new AbortController();
    const outcome = assert.rejects(ai.fetch(URL_CHAT, init({ signal: stop.signal })), /stopped/);
    stop.abort(new Error("stopped"));
    await outcome;
    await pause(WAIT * 2);
    assert.equal(ai.calls.length, 1);

    await assert.rejects(ai.fetch(URL_CHAT, init({ signal: stop.signal })), /stopped/);
    await pause(WAIT * 2);
    assert.equal(ai.calls.filter((call) => !call.cancelled).length, 0);
  });

  it("shows a quick error at once without sending again", async () => {
    const ai = fakeProvider();
    const busy = ai.fetch(URL_CHAT, init());
    ai.calls[0].reply("quota used up", 429);
    const response = await busy;
    assert.equal(response.status, 429);
    assert.equal(await response.text(), "quota used up");

    const offline = ai.fetch(URL_CHAT, init());
    ai.calls[1].fail(new TypeError("Failed to fetch"));
    await assert.rejects(offline, TypeError);
    await pause(WAIT * 2);
    assert.equal(ai.calls.length, 2);
  });

  it("waits for the other call when one fails after the second was sent", async () => {
    for (const [failing, working] of [[0, 1], [1, 0]]) {
      for (const how of ["status", "network"]) {
        const ai = fakeProvider();
        const pending = ai.fetch(URL_CHAT, init());
        await pause(WAIT * 2);
        if (how === "status") ai.calls[failing].reply("busy", 503);
        else ai.calls[failing].fail(new TypeError("Failed to fetch"));
        await pause(5);
        ai.calls[working].reply("fine");
        assert.equal(await (await pending).text(), "fine", `${how}, call ${failing} failing`);
      }
    }
  });

  it("shows the first call's error when both fail", async () => {
    const ai = fakeProvider();
    const pending = ai.fetch(URL_CHAT, init());
    await pause(WAIT * 2);
    ai.calls[1].reply("second is over quota", 429);
    await pause(5);
    ai.calls[0].reply("first is busy", 503);
    const response = await pending;
    assert.equal(response.status, 503);
    assert.equal(await response.text(), "first is busy");
  });

  it("passes a long answer on piece by piece and can stop it half way", async () => {
    const ai = fakeProvider();
    const stop = new AbortController();
    const pending = ai.fetch(URL_CHAT, init({ signal: stop.signal }));
    ai.calls[0].open();
    ai.calls[0].push("data: one\n");
    const reader = (await pending).body.getReader();
    const read = async () => new TextDecoder().decode((await reader.read()).value);
    assert.equal(await read(), "data: one\n");
    ai.calls[0].push("two");
    assert.equal(await read(), "two");
    await pause(WAIT * 2);
    assert.equal(ai.calls.length, 1);
    const next = assert.rejects(reader.read(), /enough/);
    stop.abort(new Error("enough"));
    await next;
    assert.equal(ai.calls[0].cancelled, true);

    const second = fakeProvider();
    const other = second.fetch(URL_CHAT, init());
    second.calls[0].open();
    second.calls[0].push("data: one\n");
    await (await other).body.cancel();
    assert.equal(second.calls[0].bodyCancelled, true);
  });

  it("leaves every other request alone", async () => {
    const seen = [];
    const answer = new Response("as it was");
    const send = async (...args) => {
      seen.push(args);
      return answer;
    };
    const wrapped = resendSlowAnswers(send, WAIT);
    const options = { cache: "no-store" };
    assert.equal(await wrapped("https://ai.example/v1/models", options), answer);
    assert.equal(await wrapped(URL_CHAT), answer);
    assert.equal(await wrapped("https://ai.example/other", init()), answer);
    assert.equal(seen[0][1], options);
    assert.equal(seen.length, 3);

    const other = fakeProvider();
    const action = other.fetch("https://shop.example/order?next=/chat/completions", init());
    await pause(WAIT * 2);
    assert.equal(other.calls.length, 1);
    other.calls[0].reply("ordered");
    await action;
  });
});

describe("a model on the visitor's own computer", () => {
  it("is never sent a second copy, because slow is normal there", async () => {
    for (const host of ["localhost:11434", "127.0.0.1:1234", "127.0.0.2:1234", "ai.localhost", "LOCALHOST", "localhost.", "[::ffff:127.0.0.1]:8080", "[0:0:0:0:0:0:0:1]:8080"]) {
      const ai = fakeProvider();
      const pending = ai.fetch(`http://${host}/v1/chat/completions`, init());
      await pause(WAIT * 2);
      assert.equal(ai.calls.length, 1, host);
      ai.calls[0].reply("slow but fine");
      assert.equal(await (await pending).text(), "slow but fine");
    }
    const ai = fakeProvider();
    const pending = ai.fetch("https://localhost.example/v1/chat/completions", init());
    await pause(WAIT * 2);
    assert.equal(ai.calls.length, 2);
    ai.calls[1].reply("ok");
    await pending;
  });
});

describe("both sites send a silent AI call once more", () => {
  for (const [name, Assistant] of [["MoMo Proof", MomoAssistant], ["Demo Lender", LenderAssistant]]) {
    it(`${name} switches it on once, before the assistant loads`, async (context) => {
      const original = globalThis.fetch;
      const ai = fakeProvider();
      globalThis.fetch = ai.send;
      const { loadRuntime } = Assistant;
      const errors = console.error;
      const seen = [];
      Assistant.loadRuntime = async () => {
        seen.push(globalThis.fetch);
        throw new Error("stop here");
      };
      globalThis.document = { querySelector: () => ({ textContent: "" }) };
      console.error = () => {};
      try {
        await Assistant.start();
        await Assistant.start();
        assert.equal(seen.length, 2);
        assert.equal(seen[1], seen[0]);
        context.mock.timers.enable({ apis: ["setTimeout"] });
        const pending = seen[0](URL_CHAT, init());
        assert.equal(ai.calls.length, 1);
        context.mock.timers.tick(20_000);
        await new Promise(setImmediate);
        assert.equal(ai.calls.length, 2);
        ai.calls[1].reply("second");
        assert.equal(await (await pending).text(), "second");
        assert.equal(ai.calls[0].cancelled, true);
      } finally {
        console.error = errors;
        delete globalThis.document;
        Assistant.loadRuntime = loadRuntime;
        globalThis.fetch = original;
      }
    });
  }
});
