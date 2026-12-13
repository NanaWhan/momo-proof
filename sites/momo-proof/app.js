import { DEMO_PERIOD, DEMO_SMS_TEXT, DEMO_STATEMENT_TEXT } from "./demo-sample.js";
import { extractTextFromPdfBuffer } from "./pdf-reader.js";
import { proofStore } from "./state.js";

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

export class MoMoProofPage {
  static start() {
    if (typeof document === "undefined") return;
    const form = document.querySelector("#parse-form");
    if (!form) return;

    const statementInput = document.querySelector("#statement-text");
    const smsInput = document.querySelector("#sms-text");
    const fileInput = document.querySelector("#statement-file");
    const fileStatus = document.querySelector("#file-status");
    const fromInput = document.querySelector("#period-from");
    const toInput = document.querySelector("#period-to");
    const weeklyInput = document.querySelector("#weekly-limit");
    const demoBtn = document.querySelector("#load-demo");
    const approveBtn = document.querySelector("#approve-summary");
    const revokeBtn = document.querySelector("#revoke-summary");
    const parseStatus = document.querySelector("#parse-status");

    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      fileStatus.textContent = `Reading ${file.name} locally in this browser...`;
      try {
        if (file.name.toLowerCase().endsWith(".pdf")) {
          const text = await extractTextFromPdfBuffer(await file.arrayBuffer());
          statementInput.value = text;
          fileStatus.textContent = `Extracted text from ${file.name} locally. Nothing was uploaded.`;
        } else {
          statementInput.value = await file.text();
          fileStatus.textContent = `Loaded ${file.name} locally. Nothing was uploaded.`;
        }
      } catch (error) {
        fileStatus.textContent = error.message;
      }
    });

    demoBtn.addEventListener("click", () => {
      statementInput.value = DEMO_STATEMENT_TEXT;
      smsInput.value = DEMO_SMS_TEXT;
      fromInput.value = DEMO_PERIOD.from;
      toInput.value = DEMO_PERIOD.to;
      weeklyInput.value = String(DEMO_PERIOD.maxWeeklyPayment);
      fileStatus.textContent = "Loaded synthetic Ghana MoMo demo statement and Boost SMS.";
      MoMoProofPage.runParse(statementInput, smsInput, fromInput, toInput, weeklyInput, parseStatus);
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      MoMoProofPage.runParse(statementInput, smsInput, fromInput, toInput, weeklyInput, parseStatus);
    });

    weeklyInput.addEventListener("change", () => {
      const value = Number(weeklyInput.value);
      if (Number.isFinite(value) && value > 0) {
        proofStore.setMaxWeeklyPayment(value);
      }
    });

    approveBtn.addEventListener("click", () => {
      const result = proofStore.approveSummary();
      parseStatus.textContent = result.ok
        ? "Approved aggregate summary is ready to share with Demo Lender (Fictional). Raw messages remain private in this tab."
        : result.reason;
    });

    revokeBtn.addEventListener("click", () => {
      proofStore.revokeApprovedSummary();
      parseStatus.textContent = "Revoked shared summary. Demo Lender (Fictional) can no longer read it.";
    });

    proofStore.subscribe(() => MoMoProofPage.render());
    MoMoProofPage.render();
  }

  static runParse(statementInput, smsInput, fromInput, toInput, weeklyInput, parseStatus) {
    try {
      const from = fromInput.value.trim();
      const to = toInput.value.trim();
      const state = proofStore.loadSources({
        statementText: statementInput.value,
        smsText: smsInput.value,
        from,
        to,
      });
      const weekly = Number(weeklyInput.value);
      if (Number.isFinite(weekly) && weekly > 0) {
        proofStore.setMaxWeeklyPayment(weekly);
      }
      parseStatus.textContent = `Parsed ${state.transactionCount} transactions locally (${state.unreadCount} unread lines flagged). Review the consent card below before sharing.`;
    } catch (error) {
      parseStatus.textContent = error.message;
    }
  }

  static render() {
    const state = proofStore.getState();
    const local = proofStore.getLocalView();

    const summaryGrid = document.querySelector("#summary-metrics");
    const monthlyBody = document.querySelector("#monthly-body");
    const txBody = document.querySelector("#tx-body");
    const txEmpty = document.querySelector("#tx-empty");
    const unreadList = document.querySelector("#unread-list");
    const consentPreview = document.querySelector("#consent-preview");
    const consentBadge = document.querySelector("#consent-badge");
    const approveBtn = document.querySelector("#approve-summary");
    const revokeBtn = document.querySelector("#revoke-summary");
    const offerBox = document.querySelector("#offer-view");

    if (!summaryGrid) return;

    summaryGrid.replaceChildren();
    monthlyBody.replaceChildren();
    if (state.summary) {
      const negativeCount = state.summary.months.filter((m) => m.endedNegative).length;
      const boostCount = state.summary.months.reduce((acc, m) => acc + m.boostUses, 0);
      const metrics = [
        ["Period", `${state.summary.from} to ${state.summary.to}`],
        ["Avg monthly inflow", formatGhs(state.summary.averageMonthlyInflow)],
        ["Positive months", `${state.summary.monthsPositive} of ${state.summary.months.length}`],
        ["Months with income", `${state.summary.monthsWithIncome} of ${state.summary.months.length}`],
        ["Negative months", String(negativeCount)],
        ["MoMo Boost uses", String(boostCount)],
      ];
      for (const [label, value] of metrics) {
        const card = el("div", undefined, "metric-card");
        card.append(el("span", label, "metric-label"), el("strong", value, "metric-value"));
        summaryGrid.append(card);
      }
      for (const month of state.summary.months) {
        const row = document.createElement("tr");
        row.append(
          el("td", month.month),
          el("td", formatGhs(month.totalIn), "num"),
          el("td", formatGhs(month.totalOut), "num"),
          el("td", formatGhs(month.fees), "num"),
          el("td", String(month.boostUses), "num"),
          el("td", month.endedNegative ? "Negative" : "Positive"),
        );
        monthlyBody.append(row);
      }
    } else {
      summaryGrid.append(
        el("p", "Load a local statement or click Load demo sample to compute your cash-flow summary.", "muted"),
      );
    }

    txBody.replaceChildren();
    txEmpty.hidden = local.transactions.length > 0;
    for (const tx of local.transactions) {
      const row = document.createElement("tr");
      row.append(
        el("td", tx.at ? tx.at.slice(0, 10) : "Unknown"),
        el("td", tx.kind),
        el("td", tx.counterparty || "-"),
        el("td", `${tx.direction === "in" ? "+" : "-"}${formatGhs(tx.amount)}`, "num"),
        el("td", formatGhs(tx.fee), "num"),
        el("td", tx.boostFee ? formatGhs(tx.boostFee) : "-", "num"),
        el("td", tx.source),
      );
      txBody.append(row);
    }

    unreadList.replaceChildren();
    if (local.unread.length === 0) {
      unreadList.append(el("li", "No unread lines.", "muted"));
    } else {
      for (const item of local.unread) {
        unreadList.append(el("li", `${item.reason}: ${item.raw.slice(0, 100)}`));
      }
    }

    approveBtn.disabled = !state.hasLoadedData;
    revokeBtn.disabled = state.approvedSummary === null;
    if (state.approvedSummary) {
      consentBadge.textContent = "Approved for Demo Lender (Fictional)";
      consentBadge.className = "badge badge-approved";
      consentPreview.textContent = JSON.stringify(state.approvedSummary, null, 2);
    } else {
      consentBadge.textContent = "Not shared yet";
      consentBadge.className = "badge badge-private";
      consentPreview.textContent =
        "Nothing is shared yet. Only the 10 aggregate summary fields will appear here once you click Approve summary.";
    }

    offerBox.replaceChildren();
    if (state.acceptedOffer) {
      const letter = state.acceptedOffer;
      offerBox.append(
        el("p", `${letter.status} - ${letter.lenderName}`, "badge badge-approved"),
        el(
          "p",
          `Borrower alias: ${letter.borrowerAlias} | Tier ${letter.tier} | Principal ${formatGhs(letter.principal)} over ${letter.termWeeks} weeks`,
        ),
        el(
          "p",
          `Total fee (${letter.feeRatePercent}%): ${formatGhs(letter.totalFee)} | Total repayable: ${formatGhs(letter.totalRepayable)} | Weekly payment: ${formatGhs(letter.weeklyPayment)}`,
          "num-line",
        ),
        el("p", letter.disclaimer, "muted"),
      );
    } else if (state.activeOffer) {
      const offer = state.activeOffer;
      offerBox.append(
        el("p", `Active quote from ${offer.lenderName} (Tier ${offer.tier})`, "badge badge-private"),
        el(
          "p",
          `Principal ${formatGhs(offer.principal)} over ${offer.termWeeks} weeks | Weekly payment ${formatGhs(offer.weeklyPayment)} | Total repayable ${formatGhs(offer.totalRepayable)}`,
          "num-line",
        ),
        el("p", offer.notice, "muted"),
      );
    } else {
      offerBox.append(
        el(
          "p",
          "No loan offer yet. Approve your summary, then ask the MoMo Proof assistant below to request an offer from Demo Lender (Fictional).",
          "muted",
        ),
      );
    }
  }
}

MoMoProofPage.start();
