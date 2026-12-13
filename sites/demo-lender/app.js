import { getPublishedRules, lenderStore } from "./state.js";

function formatGhs(amount) {
  return `GHS ${Number(amount).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export class DemoLenderPage {
  static start() {
    if (typeof document === "undefined") return;
    const ruleBody = document.querySelector("#rules-body");
    if (!ruleBody) return;

    const rules = getPublishedRules();
    ruleBody.replaceChildren();
    for (const tier of rules.tiers) {
      const row = document.createElement("tr");
      row.append(
        el("td", `Tier ${tier.id} (${tier.label})`),
        el("td", formatGhs(tier.minAverageInflow), "num"),
        el("td", `${Math.round(tier.minPositiveRatio * 100)}%`, "num"),
        el("td", String(tier.maxBoostUses), "num"),
        el("td", `${tier.inflowMultiplier}x (cap ${formatGhs(tier.absoluteCap)})`),
        el("td", `${tier.allowedTerms.join(", ")} wks`),
        el("td", `${tier.feeRatePerFourWeeksPercent}% / 4 wks`, "num"),
      );
      ruleBody.append(row);
    }

    const applyBtn = document.querySelector("#apply-with-momo");
    const applyStatus = document.querySelector("#apply-status");
    applyBtn.addEventListener("click", () => {
      const assistantSection = document.querySelector("#assistant");
      assistantSection?.scrollIntoView({ behavior: "smooth" });
      const chatInput = document.querySelector("#agent-app textarea, #agent-app input[type='text']");
      const prompt =
        "Ask MoMo Proof for my approved cash-flow summary and calculate an initial loan offer.";
      if (chatInput) {
        chatInput.value = prompt;
        chatInput.dispatchEvent(new Event("input", { bubbles: true }));
        chatInput.focus();
        applyStatus.textContent =
          "Prefilled the assistant chat below. Press Send to trigger the MoMo Proof consent card.";
      } else {
        applyStatus.textContent =
          "Open the Demo Lender Assistant below and ask it to request your approved summary from MoMo Proof.";
      }
    });

    const quoteForm = document.querySelector("#manual-quote-form");
    const summaryInput = document.querySelector("#summary-json");
    const requestedInput = document.querySelector("#requested-amount");
    const quoteStatus = document.querySelector("#quote-status");
    const counterForm = document.querySelector("#counter-form");
    const counterPrincipal = document.querySelector("#counter-principal");
    const counterTerm = document.querySelector("#counter-term");
    const counterRound = document.querySelector("#counter-round");
    const letterForm = document.querySelector("#letter-form");
    const aliasInput = document.querySelector("#borrower-alias");

    quoteForm.addEventListener("submit", (event) => {
      event.preventDefault();
      try {
        const parsed = JSON.parse(summaryInput.value);
        const rawReq = requestedInput.value.trim();
        const requested = rawReq === "" ? undefined : Number(rawReq);
        const result = lenderStore.calculateOffer(parsed, requested);
        if (!result.ok) {
          quoteStatus.textContent = result.reason;
          return;
        }
        quoteStatus.textContent = result.decision.approved
          ? `Quoted Tier ${result.decision.offer.tier} offer: ${formatGhs(result.decision.offer.principal)} over ${result.decision.offer.termWeeks} weeks.`
          : `Declined: ${result.decision.reasons.join(" ")}`;
      } catch (error) {
        quoteStatus.textContent = `Could not read summary JSON: ${error.message}`;
      }
    });

    counterForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const state = lenderStore.getState();
      if (!state.latestSummary) {
        quoteStatus.textContent = "Calculate an initial offer from an approved summary first.";
        return;
      }
      const result = lenderStore.evaluateCounter(
        state.latestSummary,
        {
          principal: Number(counterPrincipal.value),
          termWeeks: Number(counterTerm.value),
        },
        Number(counterRound.value),
      );
      if (!result.ok) {
        quoteStatus.textContent = result.reason;
        return;
      }
      quoteStatus.textContent =
        result.response.status === "declined"
          ? `Counter declined: ${result.response.reasons.join(" ")}`
          : `Counter ${result.response.status}: ${result.response.reason}`;
    });

    letterForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const state = lenderStore.getState();
      if (!state.latestOffer) {
        quoteStatus.textContent = "No active offer to turn into a demo offer letter yet.";
        return;
      }
      const result = lenderStore.issueLetter({
        offer: state.latestOffer,
        borrowerAlias: aliasInput.value,
        expectedVersion: state.version,
      });
      quoteStatus.textContent = result.ok
        ? "Issued DEMO_OFFER_ONLY letter below. No money moves and nothing is signed."
        : result.reason;
    });

    lenderStore.subscribe(() => DemoLenderPage.render());
    DemoLenderPage.render();
  }

  static render() {
    const state = lenderStore.getState();
    const offerBox = document.querySelector("#lender-offer-view");
    const letterBox = document.querySelector("#lender-letter-view");
    if (!offerBox || !letterBox) return;

    offerBox.replaceChildren();
    if (state.latestOffer) {
      const offer = state.latestOffer;
      offerBox.append(
        el("p", `FICTIONAL QUOTE - Tier ${offer.tier}`, "badge badge-slate"),
        el(
          "p",
          `Principal ${formatGhs(offer.principal)} (cap ${formatGhs(offer.maxPrincipal)}) over ${offer.termWeeks} weeks`,
        ),
        el(
          "p",
          `Fee (${offer.feeRatePercent}%): ${formatGhs(offer.totalFee)} | Total repayable: ${formatGhs(offer.totalRepayable)} | Weekly payment: ${formatGhs(offer.weeklyPayment)}`,
          "num-line",
        ),
        el("p", `Allowed terms for Tier ${offer.tier}: ${offer.allowedTerms.join(", ")} weeks`, "muted"),
        el("p", offer.notice, "muted"),
      );
    } else if (state.latestDecision && !state.latestDecision.approved) {
      offerBox.append(
        el("p", "DECLINED BY RULE TABLE", "badge badge-warn"),
        el("p", state.latestDecision.reasons.join(" ")),
      );
    } else {
      offerBox.append(
        el(
          "p",
          "No active quote yet. Click Apply with MoMo Proof above or paste an approved summary JSON.",
          "muted",
        ),
      );
    }

    letterBox.replaceChildren();
    if (state.latestLetter) {
      const letter = state.latestLetter;
      letterBox.append(
        el("p", `${letter.status} - ${letter.lenderName}`, "badge badge-warn"),
        el("p", `Issued at: ${letter.issuedAt} | Borrower alias: ${letter.borrowerAlias}`),
        el(
          "p",
          `Tier ${letter.tier} | Principal ${formatGhs(letter.principal)} | Term ${letter.termWeeks} weeks | Weekly payment ${formatGhs(letter.weeklyPayment)} | Total repayable ${formatGhs(letter.totalRepayable)}`,
          "num-line",
        ),
        el("p", letter.disclaimer, "muted"),
      );
    } else {
      letterBox.append(
        el("p", "No demo offer letter issued yet.", "muted"),
      );
    }
  }
}

DemoLenderPage.start();
