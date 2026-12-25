export const SILENCE_LIMIT_MS = 20_000;
const OWN_COMPUTER = /^(?:(?:.+\.)?localhost\.?|127\.\d+\.\d+\.\d+|\[::1\]|\[::ffff:7f[\da-f]{2}:[\da-f]+\])$/;
const ANSWER_LINE = /^(?!:|event:|id:|retry:|data:\s*(?:\[DONE\]|\{\s*"type"\s*:\s*"ping"|[\r\n])).*\S/m;
const wrapped = new WeakSet();
function isModelCall(input, init) {
    if (input instanceof Request || init?.method !== "POST" || typeof init.body !== "string") {
        return false;
    }
    try {
        const url = new URL(input, globalThis.location?.href);
        return url.pathname.endsWith("/chat/completions") && !OWN_COMPUTER.test(url.hostname);
    }
    catch {
        return false;
    }
}
async function untilAnswer(response) {
    if (!response.body)
        return { ok: false, response };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const held = [];
    let text = "";
    let ended = false;
    let answered = false;
    while (!ended && !answered) {
        const next = await reader.read();
        if (next.done) {
            ended = true;
        }
        else {
            held.push(next.value);
            text += decoder.decode(next.value, { stream: true });
        }
        const complete = ended ? text : text.slice(0, text.lastIndexOf("\n") + 1);
        answered = ANSWER_LINE.test(complete);
    }
    const body = new ReadableStream({
        start(controller) {
            for (const chunk of held)
                controller.enqueue(chunk);
            if (ended)
                controller.close();
        },
        async pull(controller) {
            const next = await reader.read();
            if (next.done)
                controller.close();
            else
                controller.enqueue(next.value);
        },
        cancel(reason) {
            return reader.cancel(reason);
        },
    });
    return {
        ok: answered,
        response: new Response(body, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
        }),
    };
}
function attempt(send, input, init) {
    const controller = new AbortController();
    const caller = init.signal;
    const forward = () => controller.abort(caller?.reason);
    caller?.addEventListener("abort", forward, { once: true });
    const outcome = (async () => {
        try {
            const response = await send(input, { ...init, signal: controller.signal });
            if (!response.ok)
                return { ok: false, response };
            return await untilAnswer(response);
        }
        catch (error) {
            return { ok: false, error };
        }
    })();
    return {
        outcome,
        stop() {
            caller?.removeEventListener("abort", forward);
            controller.abort();
        },
    };
}
function settle(outcome) {
    if (outcome.response)
        return outcome.response;
    throw outcome.error;
}
async function sendWithOneResend(send, input, init, silenceMs) {
    init.signal?.throwIfAborted();
    const first = attempt(send, input, init);
    let timer;
    const silence = new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), silenceMs);
    });
    const early = await Promise.race([first.outcome, silence]);
    clearTimeout(timer);
    if (early)
        return settle(early);
    init.signal?.throwIfAborted();
    const second = attempt(send, input, init);
    const [quicker, other] = await Promise.race([
        first.outcome.then(() => [first, second]),
        second.outcome.then(() => [second, first]),
    ]);
    const result = await quicker.outcome;
    if (result.ok) {
        other.stop();
        return settle(result);
    }
    const last = await other.outcome;
    if (last.ok) {
        quicker.stop();
        return settle(last);
    }
    const [original, resent] = await Promise.all([first.outcome, second.outcome]);
    if (original.response?.ok) {
        first.stop();
        return settle(resent);
    }
    second.stop();
    return settle(original);
}
export function resendSlowAnswers(send, silenceMs = SILENCE_LIMIT_MS) {
    if (wrapped.has(send))
        return send;
    const resending = (input, init) => isModelCall(input, init) ? sendWithOneResend(send, input, init, silenceMs) : send(input, init);
    wrapped.add(resending);
    return resending;
}
