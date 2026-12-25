import type { SharedProofSummary } from "./consent.ts";
import type { LoanOffer, UnderwritingDecision } from "./lender.ts";
import type { BorrowerEvaluation, LenderCounterResponse, OfferLetter } from "./negotiation.ts";
import type { Fetch } from "./resend.ts";

export const SAMPLE_ROUTER = "https://sample-run.invalid/v1";
export const SAMPLE_MODEL = "scripted-sample-run";

export const SAMPLE_STEPS = [
  { label: "Explain my numbers", request: "Explain my approved cash-flow numbers." },
  { label: "Get a loan quote", request: "Ask Demo Lender for a quote of GHS 2,000." },
  { label: "Accept terms that fit", request: "Get terms that fit my weekly limit and accept them." },
] as const;

interface ToolSpec {
  function: { name: string; parameters?: { properties?: Record<string, unknown> } };
}

interface ToolCall {
  index: number;
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: string;
  content?: unknown;
  tool_call_id?: string;
  tool_calls?: { id: string; function: { name: string } }[];
}

export interface SampleReply {
  content?: string;
  tool_calls?: ToolCall[];
}

interface PageState {
  version: number;
  approved: boolean;
  nextStep: string;
  approvedSummary: SharedProofSummary | null;
  lenderSummaryLine: string;
  maxWeeklyPayment: number | null;
  activeOffer: LoanOffer | null;
  suggestedOffer: LoanOffer | null;
  suggestedOfferConfirmed: boolean;
  lenderConfirmedOffers: LoanOffer[] | null;
  acceptedOffer: OfferLetter | null;
  partnerLinks: { demoLender: string };
}

const STATE = "website_get_proof_state";
const CHECK = "website_evaluate_borrower_offer";
const TAKE = "website_accept_offer";
const QUOTE = "website_calculate_loan_offer";
const COUNTER = "website_evaluate_counter_offer";
const EXPLAINER = "cashflow_summariser";
const LENDER_ANSWER = "Demo Lender's answer: ";
const NO_LIMIT = "Set your weekly limit under Import statement, then ask again.";

let calls = 0;

function call(name: string, args: object): SampleReply {
  calls += 1;
  return {
    tool_calls: [
      {
        index: 0,
        id: `sample_${calls}`,
        type: "function",
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
  };
}

const say = (content: string): SampleReply => ({ content });

function ghs(amount: number): string {
  const digits = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return `GHS ${amount.toLocaleString("en-US", digits)}`;
}

const terms = (offer: LoanOffer): string =>
  `${ghs(offer.principal)} over ${offer.termWeeks} weeks at ${ghs(offer.weeklyPayment)} a week`;

type Terms = Pick<LoanOffer, "principal" | "termWeeks">;

const sameTerms = (a: Terms, b: Terms): boolean =>
  a.principal === b.principal && a.termWeeks === b.termWeeks;

function unwrap<T>(content: string): { status: string; result: T | null } {
  try {
    const receipt = JSON.parse(content);
    return { status: receipt?.status ?? "unknown", result: receipt?.result ?? null };
  } catch {
    return { status: "unknown", result: null };
  }
}

class Turn {
  readonly request: string;
  readonly results: { name: string; content: string }[] = [];

  constructor(messages: ChatMessage[]) {
    const start = messages.findLastIndex((message) => message.role === "user");
    const text = messages[start]?.content;
    this.request = typeof text === "string" ? text : JSON.stringify(text ?? "");
    const names = new Map<string, string>();
    for (const message of messages.slice(start + 1)) {
      for (const made of message.tool_calls ?? []) names.set(made.id, made.function.name);
      if (message.role === "tool") {
        this.results.push({
          name: names.get(message.tool_call_id ?? "") ?? "",
          content: String(message.content ?? ""),
        });
      }
    }
  }

  asks(step: (typeof SAMPLE_STEPS)[number]): boolean {
    return this.request.trim() === step.request;
  }

  last(name: string): string | null {
    return this.results.findLast((result) => result.name === name)?.content ?? null;
  }

  count(name: string): number {
    return this.results.filter((result) => result.name === name).length;
  }

  state(): PageState | null {
    const content = this.last(STATE);
    return content === null ? null : unwrap<PageState>(content).result;
  }
}

function explain(state: PageState): string {
  const summary = state.approvedSummary;
  if (!state.approved || !summary) return state.nextStep;
  const lines = summary.unreadCount === 1 ? "1 line" : `${summary.unreadCount} lines`;
  return [
    `On average ${ghs(summary.averageMonthlyInflow)} came in each month from ${summary.periodFrom} to ${summary.periodTo}.`,
    `${summary.monthsPositive} of ${summary.monthCount} months ended with more in than out, and Boost was used ${summary.boostUsesTotal} time${summary.boostUsesTotal === 1 ? "" : "s"}.`,
    `${lines} could not be read and stayed out of every total. These numbers are self-reported and not verified.`,
  ].join(" ");
}

function lenderReason(content: string | null): string {
  const found = content?.split(LENDER_ANSWER)[1]?.match(/^[^"\\\n]+/)?.[0];
  return found ? `${LENDER_ANSWER}${found.trim()}` : "Nothing on the page changed.";
}

function describeQuote(state: PageState, turn: Turn): SampleReply {
  const offer = state.activeOffer;
  if (!offer || !turn.last("partner")?.includes(`${LENDER_ANSWER}GHS `)) return say(`No quote came back. ${lenderReason(turn.last("partner"))}`);
  if (state.maxWeeklyPayment === null) {
    return say(
      `[Demo Lender](${state.partnerLinks.demoLender}) quotes ${terms(offer)}. ${NO_LIMIT}`,
    );
  }
  const checked = turn.last(CHECK);
  if (checked === null) {
    return call(CHECK, { offer, maxWeeklyPayment: state.maxWeeklyPayment });
  }
  const answer = unwrap<{ evaluation?: BorrowerEvaluation; reason?: string }>(checked).result;
  const evaluation = answer?.evaluation;
  const quote = `[Demo Lender](${state.partnerLinks.demoLender}) quotes ${terms(offer)}, ${ghs(offer.totalRepayable)} in total.`;
  const limit = `your ${ghs(state.maxWeeklyPayment)} weekly limit`;
  if (evaluation?.decision === "accept") {
    return say(`${quote}\n\nThat fits ${limit}. The next step accepts it.`);
  }
  if (evaluation?.decision === "counter") {
    const confirmed = state.lenderConfirmedOffers?.some((made) => sameTerms(made, evaluation.offer));
    const next = state.acceptedOffer && sameTerms(state.acceptedOffer, evaluation.offer)
      ? "You already accepted those terms. The demo letter is under Offer."
      : confirmed
      ? "Demo Lender already confirmed those terms. The next step accepts them."
      : "Demo Lender has not confirmed that yet. The next step asks for it.";
    return say(
      `${quote}\n\nThat is over ${limit}. By Demo Lender's published rate card, ${terms(evaluation.offer)} would fit. ${next}`,
    );
  }
  return say(`${quote}\n\nThat is over ${limit}, and no terms on the rate card fit it. ${answer?.reason ?? ""}`.trim());
}

function takeOffer(state: PageState, turn: Turn, partner: string): SampleReply {
  const receipt = turn.last(TAKE);
  if (receipt !== null) {
    const { status, result } = unwrap<{ ok: boolean; reason?: string }>(receipt);
    if (status === "succeeded" && result?.ok) {
      const offer = state.suggestedOffer ?? state.activeOffer;
      return say(
        `Accepted${offer ? `: ${terms(offer)}` : ""}. Demo Lender confirmed these terms first. The demo letter is under Offer. No money moves and nothing is signed.`,
      );
    }
    const reason = result?.reason ?? (status === "cancelled" ? "The offer is still there if you change your mind." : receipt);
    return say(`Nothing was accepted. ${reason}`);
  }
  const wanted = state.suggestedOffer ?? state.activeOffer;
  if (!wanted) return say("There is nothing to accept yet. Get a loan quote first.");
  if (state.acceptedOffer && sameTerms(state.acceptedOffer, wanted)) {
    return say("You already accepted an offer for these numbers. The demo letter is under Offer.");
  }
  if (state.maxWeeklyPayment === null) return say(`Nothing was accepted. ${NO_LIMIT}`);
  if (wanted.weeklyPayment > state.maxWeeklyPayment) {
    if (turn.last(CHECK) === null) {
      return call(CHECK, { offer: wanted, maxWeeklyPayment: state.maxWeeklyPayment });
    }
    return say(
      `Nothing was accepted. ${terms(wanted)} is over your ${ghs(state.maxWeeklyPayment)} weekly limit, and no terms on the rate card fit it.`,
    );
  }
  const confirmed = state.lenderConfirmedOffers?.find((offer) => sameTerms(offer, wanted));
  if (confirmed) {
    return call(TAKE, {
      offer: confirmed,
      borrowerAlias: "Sample borrower",
      expectedVersion: state.version,
    });
  }
  if (turn.count("partner") > 0) {
    return say(`Demo Lender did not confirm ${terms(wanted)}, so nothing was accepted. ${lenderReason(turn.last("partner"))}`);
  }
  return call(partner, {
    request: `Counter GHS ${wanted.principal} over ${wanted.termWeeks} weeks: ${state.lenderSummaryLine}`,
  });
}

function advocate(turn: Turn, partner: string): SampleReply {
  const [explaining, quoting, accepting] = SAMPLE_STEPS;
  if (![explaining, quoting, accepting].some((step) => turn.asks(step))) {
    return say(
      "This is the sample run, so my replies are scripted and I can only do the three steps above. To ask your own questions, add an AI key under AI model settings.",
    );
  }
  const asked = turn.results.findLastIndex((result) => result.name === "partner");
  const read = turn.results.findLastIndex((result) => result.name === STATE);
  const state = turn.state();
  if (!state) {
    return read < 0 ? call(STATE, {}) : say("The page could not be read. Reload it and try again.");
  }
  if (!state.approved) return say(state.nextStep);
  if (turn.asks(explaining)) {
    const explained = turn.last(EXPLAINER);
    return explained === null
      ? call(EXPLAINER, { request: "Explain the approved cash-flow summary." })
      : say(explain(state));
  }
  const checked = turn.results.findLastIndex((result) => result.name === CHECK);
  if (asked > read || (turn.asks(accepting) && checked > read)) return call(STATE, {});
  if (turn.asks(accepting)) return takeOffer(state, turn, partner);
  return asked < 0
    ? call(partner, { request: `Quote GHS 2000: ${state.lenderSummaryLine}` })
    : describeQuote(state, turn);
}

function readSummaryLine(line: string): SharedProofSummary | null {
  const period = line.match(/(\S+)\.\.(\S+) (\d+)mo /);
  const value = (key: string) => Number(line.match(new RegExp(`${key}=([\\d.]+)`))?.[1]);
  if (!period) return null;
  return {
    periodFrom: period[1] ?? "",
    periodTo: period[2] ?? "",
    monthCount: Number(period[3]),
    averageMonthlyInflow: value("avg"),
    monthsPositive: value("pos"),
    monthsWithIncome: value("inc"),
    monthsEndedNegative: value("neg"),
    boostUsesTotal: value("boost"),
    unreadCount: value("unread"),
    unverifiedSelfReported: true,
  };
}

function lender(turn: Turn): SampleReply {
  const quoted = turn.last(QUOTE);
  const countered = turn.last(COUNTER);
  const content = quoted ?? countered;
  if (content === null) {
    const summary = readSummaryLine(turn.request);
    const counter = turn.request.match(/Counter GHS (\d+) over (\d+) weeks/);
    const quote = turn.request.match(/Quote GHS (\d+)/);
    if (!summary || (!counter && !quote)) {
      return say(`${LENDER_ANSWER}the request had no amount or no summary.`);
    }
    return counter
      ? call(COUNTER, { summary, principal: Number(counter[1]), termWeeks: Number(counter[2]) })
      : call(QUOTE, { summary, requestedAmount: Number(quote?.[1]) });
  }
  const result = unwrap<{
    reason?: string;
    decision?: UnderwritingDecision;
    response?: LenderCounterResponse;
  }>(content).result;
  const answer = result?.decision ?? result?.response;
  if (answer && "offer" in answer) {
    return say(`${LENDER_ANSWER}${terms(answer.offer)}. Fictional demo offer, no money moves.`);
  }
  const reasons = answer && "reasons" in answer ? answer.reasons.join(" ") : result?.reason;
  return say(`${LENDER_ANSWER}declined. ${reasons ?? "No reason was given."}`);
}

export function sampleReply(messages: ChatMessage[], tools: ToolSpec[]): SampleReply {
  const names = tools.map((tool) => tool.function.name);
  const turn = new Turn(messages);
  if (names.includes(QUOTE)) return lender(turn);
  const partner = names.find((name) => name.includes("demo_lender"));
  if (partner) {
    for (const result of turn.results) if (result.name === partner) result.name = "partner";
    return partnerArgument(advocate(turn, partner), partner, tools);
  }
  if (!names.includes(STATE)) {
    return say("This is the sample run, so my replies are scripted. Add an AI key to ask your own questions.");
  }
  const state = turn.state();
  if (state) return say(explain(state));
  return turn.count(STATE) === 0 ? call(STATE, {}) : say("The page could not be read.");
}

function partnerArgument(reply: SampleReply, partner: string, tools: ToolSpec[]): SampleReply {
  const made = reply.tool_calls?.[0];
  if (made?.function.name !== partner) return reply;
  const spec = tools.find((tool) => tool.function.name === partner);
  const [key = "request"] = Object.keys(spec?.function.parameters?.properties ?? {});
  const { request } = JSON.parse(made.function.arguments);
  return call(partner, { [key]: request });
}

export function answerSampleCalls(send: Fetch): Fetch {
  return async (input, init) => {
    if (input !== `${SAMPLE_ROUTER}/chat/completions` || typeof init?.body !== "string") {
      return send(input, init);
    }
    init.signal?.throwIfAborted();
    const { messages, tools } = JSON.parse(init.body);
    const delta = sampleReply(messages, tools ?? []);
    const chunk = {
      model: SAMPLE_MODEL,
      choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? "tool_calls" : "stop" }],
    };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
      headers: { "Content-Type": "text/event-stream" },
    });
  };
}
