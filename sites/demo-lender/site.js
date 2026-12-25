import { resendSlowAnswers } from "./lib/resend.js";
import { lenderStore } from "./state.js";

export class AssistantMount {
  static GREETING =
    "I am the Demo Lender (Fictional) underwriter. I quote deterministic GHS offers from our published rule table using only your approved cash-flow summary from MoMo Proof. No money moves and nothing is signed.";

  static DIALOGS = {
    issue_offer_letter: {
      title: "Issue this DEMO_OFFER_ONLY letter?",
      sentence:
        "This creates a fictional demo offer letter in this browser tab. No money moves, no repayment is collected, and nothing is signed.",
      confirm: "Issue demo offer letter",
      decline: "Cancel",
    },
  };

  static loadRuntime() {
    return import("./runtime/index.js");
  }

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      globalThis.fetch = resendSlowAnswers(globalThis.fetch);
      const { boot } = await AssistantMount.loadRuntime();
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = needsKey
        ? "Add your AI key below to chat"
        : "Ready";
      if (needsKey) {
        const hint = document.querySelector("#sample-hint");
        if (hint) hint.hidden = false;
      } else {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      status.textContent =
        "The assistant could not load. You can still inspect the published rule table and test quotes directly on this page.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  static needsKey(engine) {
    return (
      !engine.mockLLM &&
      !engine.publisherFundedLLM &&
      (!engine.byokKey || engine.byokKey === "demo")
    );
  }

  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(
            `Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation.`,
          );
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        throw new Error(content.refusal);
      }
      confirmed = await new Promise((resolve) => AssistantMount.openDialog(content, resolve));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  static async consent(info) {
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    return decision;
  }

  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) return;
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    title.tabIndex = -1;
    title.focus();
  }

  static dialogContent(item) {
    const details = AssistantMount.reviewDetails(item.action, item.arguments);
    return {
      ...AssistantMount.DIALOGS[item.action],
      details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  static formatGhs(amount) {
    return `GHS ${Number(amount).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  static reviewDetails(action, args) {
    if (action !== "issue_offer_letter") return {};
    const check = lenderStore.checkIssueLetter(args);
    if (!check.ok) return { refusal: check.reason };
    const offer = check.offer;
    return {
      Status: "DEMO_OFFER_ONLY (Fictional)",
      "Borrower alias": check.borrowerAlias,
      Tier: offer.tier,
      Principal: AssistantMount.formatGhs(offer.principal),
      Term: `${offer.termWeeks} weeks`,
      "Weekly payment": AssistantMount.formatGhs(offer.weeklyPayment),
      "Total repayable": AssistantMount.formatGhs(offer.totalRepayable),
    };
  }

  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    const heading = document.createElement("h2");
    heading.textContent = content.title;
    heading.tabIndex = -1;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    const list = document.createElement("dl");
    for (const [label, value] of Object.entries(content.details)) {
      if (label === "refusal") continue;
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = String(value);
      list.append(dt, dd);
    }
    const tech = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Technical details";
    const pre = document.createElement("pre");
    pre.textContent = content.exact;
    tech.append(summary, pre);

    const actions = document.createElement("div");
    actions.className = "dialog-actions";
    const yes = document.createElement("button");
    yes.type = "button";
    yes.className = "btn-primary";
    yes.textContent = content.confirm;
    const no = document.createElement("button");
    no.type = "button";
    no.className = "btn-secondary";
    no.textContent = content.decline;
    const finish = (value) => {
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    yes.onclick = () => finish(true);
    no.onclick = () => finish(false);
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      finish(false);
    });
    actions.append(yes, no);
    dialog.append(heading, sentence, list, tech, actions);
    document.body.append(dialog);
    dialog.showModal();
    heading.focus();
  }

  static keepFocusInChat() {
    const input = document.querySelector("#agent-app textarea, #agent-app input[type='text']");
    if (input) input.focus();
  }
}

if (typeof document !== "undefined") {
  AssistantMount.start();
}
