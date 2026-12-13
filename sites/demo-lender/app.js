import { getPublishedRules, lenderStore } from "./state.js";

const SAMPLE_APPROVED_SUMMARY = {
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
      const tierCell = document.createElement("td");
      tierCell.append(
        el("span", `Tier ${tier.id}`, `tier-pill tier-${tier.id}`),
        document.createTextNode(tier.label),
      );
      row.append(
        tierCell,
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
    const fillSampleBtn = document.querySelector("#fill-sample-summary");
    const applyStatus = document.querySelector("#apply-status");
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

    applyBtn.addEventListener("click", () => {
      const assistantSection = document.querySelector("#assistant");
      assistantSection?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      const chatInput = document.querySelector("#agent-app textarea, #agent-app input[type='text']");
      const prompt =
        "Ask MoMo Proof for my approved cash-flow summary and calculate an initial loan offer.";
      if (chatInput) {
        chatInput.value = prompt;
        chatInput.dispatchEvent(new Event("input", { bubbles: true }));
        chatInput.focus();
        applyStatus.textContent =
          "Prefilled the Underwriter Assistant chat. Press Send to trigger the MoMo Proof consent card.";
      } else {
        applyStatus.textContent =
          "Add your AI provider key in the Underwriter Assistant panel, then ask it to fetch your approved summary from MoMo Proof.";
      }
    });

    if (fillSampleBtn) {
      fillSampleBtn.addEventListener("click", () => {
        summaryInput.value = JSON.stringify(SAMPLE_APPROVED_SUMMARY, null, 2);
        requestedInput.value = "2000";
        const result = lenderStore.calculateOffer(SAMPLE_APPROVED_SUMMARY, 2000);
        if (result.ok && result.decision.approved) {
          applyStatus.textContent = `Quoted Tier ${result.decision.offer.tier} sample offer: ${formatGhs(result.decision.offer.principal)} over ${result.decision.offer.termWeeks} weeks.`;
          quoteStatus.textContent = applyStatus.textContent;
        }
      });
    }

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
        ? "Issued DEMO_OFFER_ONLY letter above. No money moves and nothing is signed."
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
      const kpi = el("div", undefined, "quote-kpi");
      kpi.append(
        el("span", `Tier ${offer.tier} Quote`, `tier-pill tier-${offer.tier}`),
        el("strong", `${formatGhs(offer.weeklyPayment)} / wk`),
      );
      offerBox.append(
        kpi,
        el(
          "p",
          `Principal ${formatGhs(offer.principal)} (cap ${formatGhs(offer.maxPrincipal)}) over ${offer.termWeeks} weeks`,
        ),
        el(
          "p",
          `Fee (${offer.feeRatePercent}%): ${formatGhs(offer.totalFee)} | Total repayable: ${formatGhs(offer.totalRepayable)}`,
          "num-line",
        ),
        el("p", `Allowed terms for Tier ${offer.tier}: ${offer.allowedTerms.join(", ")} weeks`, "muted"),
        el("p", offer.notice, "muted"),
      );
    } else if (state.latestDecision && !state.latestDecision.approved) {
      offerBox.append(
        el("span", "DECLINED BY RULE TABLE", "pill pill-warn"),
        el("p", state.latestDecision.reasons.join(" ")),
      );
    } else {
      offerBox.append(
        el(
          "p",
          "No active quote yet. Click Apply with MoMo Proof or Fill sample summary above to test the rule table.",
          "muted",
        ),
      );
    }

    letterBox.replaceChildren();
    if (state.latestLetter) {
      const letter = state.latestLetter;
      letterBox.append(
        el("span", `${letter.status} \u00b7 ${letter.lenderName}`, "pill pill-warn"),
        el("p", `Issued: ${letter.issuedAt} | Alias: ${letter.borrowerAlias}`),
        el(
          "p",
          `Tier ${letter.tier} | ${formatGhs(letter.principal)} over ${letter.termWeeks} wks | ${formatGhs(letter.weeklyPayment)}/wk | Total ${formatGhs(letter.totalRepayable)}`,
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
