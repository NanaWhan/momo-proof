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
      const tierWrap = el("span", undefined, "tier-cell");
      tierWrap.append(el("span", tier.id, "tier-mark"), el("span", tier.label, "tier-label"));
      tierCell.append(tierWrap);
      const capCell = document.createElement("td");
      capCell.append(
        el("span", `Up to ${formatGhs(tier.absoluteCap)}`, "cap-main"),
        el("span", `${tier.inflowMultiplier}\u00d7 monthly money in`, "cap-sub"),
      );
      row.append(
        tierCell,
        el("td", formatGhs(tier.minAverageInflow), "num"),
        el("td", `${Math.round(tier.minPositiveRatio * 100)}%`, "num"),
        el("td", String(tier.maxBoostUses), "num"),
        capCell,
        el("td", `${tier.allowedTerms.join(", ")} wks`, "nowrap"),
        el("td", `${tier.feeRatePerFourWeeksPercent}% per 4 wks`, "num"),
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
          "The request is in the assistant's chat. Press Send, then allow the call to MoMo Proof.";
      } else {
        applyStatus.textContent =
          "Add your AI key in the assistant panel, then ask it to fetch your approved summary from MoMo Proof.";
      }
    });

    if (fillSampleBtn) {
      fillSampleBtn.addEventListener("click", () => {
        summaryInput.value = JSON.stringify(SAMPLE_APPROVED_SUMMARY, null, 2);
        requestedInput.value = "2000";
        const result = lenderStore.calculateOffer(SAMPLE_APPROVED_SUMMARY, 2000);
        if (result.ok && result.decision.approved) {
          applyStatus.textContent = `Sample summary quoted at Tier ${result.decision.offer.tier}: ${formatGhs(result.decision.offer.principal)} over ${result.decision.offer.termWeeks} weeks.`;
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
      const result = lenderStore.evaluateCounter(state.latestSummary, {
        principal: Number(counterPrincipal.value),
        termWeeks: Number(counterTerm.value),
      });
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
        quoteStatus.textContent = "Get a quote first. The letter is written from the current quote.";
        return;
      }
      const result = lenderStore.issueLetter({
        offer: state.latestOffer,
        borrowerAlias: aliasInput.value,
        expectedVersion: state.version,
      });
      quoteStatus.textContent = result.ok
        ? "Letter issued above. It is a demo: no money moves and nothing is signed."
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

    const roundsLeft = document.querySelector("#counter-rounds-left");
    if (roundsLeft) {
      roundsLeft.textContent =
        state.roundsLeft === 0
          ? "No rounds left for this summary. The last quote stands."
          : `${state.roundsLeft} of ${state.rules.maxNegotiationRounds} rounds left for this summary.`;
    }

    offerBox.replaceChildren();
    if (state.latestOffer) {
      const offer = state.latestOffer;
      const head = el("div", undefined, "quote-head");
      head.append(el("span", `Tier ${offer.tier}`, "quote-tier"), el("span", `${offer.termWeeks} weeks`, "quote-term"));
      const big = el("p", undefined, "quote-figure");
      big.append(el("strong", formatGhs(offer.weeklyPayment)), el("span", " a week"));
      const facts = el("dl", undefined, "quote-facts");
      for (const [k, v] of [
        ["Amount", `${formatGhs(offer.principal)}`],
        ["Most for this tier", formatGhs(offer.maxPrincipal)],
        [`Fee (${offer.feeRatePercent}%)`, formatGhs(offer.totalFee)],
        ["Total to repay", formatGhs(offer.totalRepayable)],
        ["Terms allowed", `${offer.allowedTerms.join(", ")} weeks`],
      ]) {
        const row = el("div");
        row.append(el("dt", k), el("dd", v));
        facts.append(row);
      }
      offerBox.append(head, big, facts, el("p", offer.notice, "muted"));
    } else if (state.latestDecision && !state.latestDecision.approved) {
      offerBox.append(
        el("p", "Declined by the rate card", "quote-declined"),
        el("p", state.latestDecision.reasons.join(" ")),
      );
    } else {
      offerBox.append(
        el("p", "No quote yet. Apply with MoMo Proof, or try the sample summary to see how the rate card works.", "muted"),
      );
    }

    letterBox.replaceChildren();
    const sheet = el("article", undefined, state.latestLetter ? "letter" : "letter is-empty");
    const letterhead = el("header", undefined, "letter-head");
    letterhead.append(el("span", "Demo Lender", "letter-org"), el("span", "Fictional", "letter-stamp"));
    sheet.append(letterhead);
    if (state.latestLetter) {
      const letter = state.latestLetter;
      sheet.setAttribute("aria-label", "Demo offer letter");
      sheet.append(
        el("p", `Issued ${new Date(letter.issuedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`, "letter-date"),
        el("p", `To ${letter.borrowerAlias},`, "letter-salute"),
        el(
          "p",
          `Based on the summary you approved, we offer ${formatGhs(letter.principal)} over ${letter.termWeeks} weeks at Tier ${letter.tier}.`,
          "letter-body",
        ),
      );
      const terms = el("dl", undefined, "letter-terms");
      for (const [k, v] of [
        ["Weekly payment", formatGhs(letter.weeklyPayment)],
        ["Total to repay", formatGhs(letter.totalRepayable)],
        ["Status", letter.status],
      ]) {
        const row = el("div");
        row.append(el("dt", k), el("dd", v));
        terms.append(row);
      }
      sheet.append(terms, el("p", letter.disclaimer, "letter-fine"));
    } else {
      sheet.append(
        el("p", "No letter yet. Once a quote is accepted, the letter is written here.", "letter-body muted"),
      );
    }
    letterBox.append(sheet);
  }
}

DemoLenderPage.start();
