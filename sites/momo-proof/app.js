import { DEMO_PERIOD, DEMO_SMS_TEXT, DEMO_STATEMENT_TEXT } from "./demo-sample.js";
import { extractTextFromPdfBuffer } from "./pdf-reader.js";
import { APPROVED_SUMMARY_STORAGE_KEY, proofStore } from "./state.js";

const VIEW_TITLES = {
  overview: "Cash flow",
  import: "Import statement",
  transactions: "Transactions",
  unread: "Unread lines",
  offer: "Offer",
};

const SLIP_FIELDS = [
  ["periodFrom", "From month"],
  ["periodTo", "To month"],
  ["monthCount", "Months covered"],
  ["averageMonthlyInflow", "Average money in a month"],
  ["monthsWithIncome", "Months with income"],
  ["monthsPositive", "Months that ended up"],
  ["monthsEndedNegative", "Months that ended down"],
  ["boostUsesTotal", "MoMo Boost uses"],
  ["unreadCount", "Lines set aside"],
  ["unverifiedSelfReported", "Verified by a bank"],
];

function slipValue(key, value) {
  if (value === undefined || value === null) return "\u2013";
  if (key === "averageMonthlyInflow") return formatGhs(value);
  if (key === "unverifiedSelfReported") return value ? "No, self-reported" : "Yes";
  return String(value);
}

function renderSlip(list, summary) {
  list.replaceChildren();
  for (const [key, label] of SLIP_FIELDS) {
    const row = el("div", undefined, "slip-row");
    row.append(el("dt", label), el("dd", slipValue(key, summary ? summary[key] : undefined)));
    list.append(row);
  }
}

function formatGhs(amount) {
  return `GHS ${Number(amount).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatNum(amount) {
  return Number(amount).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatCompact(amount) {
  return Number(amount).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderHighlightedJson(pre, obj) {
  pre.replaceChildren();
  const entries = Object.entries(obj);
  pre.append(document.createTextNode("{\n"));
  entries.forEach(([key, value], index) => {
    pre.append(document.createTextNode("  "));
    pre.append(el("span", JSON.stringify(key), "tok-key"));
    pre.append(document.createTextNode(": "));
    if (typeof value === "string") {
      pre.append(el("span", JSON.stringify(value), "tok-str"));
    } else if (typeof value === "number") {
      pre.append(el("span", String(value), "tok-num"));
    } else if (typeof value === "boolean") {
      pre.append(el("span", String(value), "tok-bool"));
    } else {
      pre.append(document.createTextNode(JSON.stringify(value)));
    }
    pre.append(document.createTextNode(index < entries.length - 1 ? ",\n" : "\n"));
  });
  pre.append(document.createTextNode("}"));
}

export class MoMoProofPage {
  static setView(viewName) {
    const shell = document.querySelector(".vault-shell");
    if (!shell || !Object.hasOwn(VIEW_TITLES, viewName)) return;
    shell.dataset.activeView = viewName;

    const heading = document.querySelector("#console-heading");
    if (heading) heading.textContent = VIEW_TITLES[viewName];

    for (const btn of document.querySelectorAll("[data-nav]")) {
      const active = btn.dataset.nav === viewName;
      btn.classList.toggle("active", active);
      if (active) {
        btn.setAttribute("aria-current", "page");
      } else {
        btn.removeAttribute("aria-current");
      }
    }
  }

  static start() {
    if (typeof document === "undefined") return;
    const form = document.querySelector("#parse-form");
    if (!form) return;

    const statementInput = document.querySelector("#statement-text");
    const smsInput = document.querySelector("#sms-text");
    const fileInput = document.querySelector("#statement-file");
    const dropzone = document.querySelector("#dropzone");
    const fileStatus = document.querySelector("#file-status");
    const fromInput = document.querySelector("#period-from");
    const toInput = document.querySelector("#period-to");
    const weeklyInput = document.querySelector("#weekly-limit");
    const demoBtn = document.querySelector("#load-demo");
    const openImportBtn = document.querySelector("#open-import");
    const approveBtn = document.querySelector("#approve-summary");
    const revokeBtn = document.querySelector("#revoke-summary");
    const parseStatus = document.querySelector("#parse-status");

    for (const btn of document.querySelectorAll("[data-nav]")) {
      btn.addEventListener("click", () => {
        MoMoProofPage.setView(btn.dataset.nav);
      });
    }

    if (openImportBtn) {
      openImportBtn.addEventListener("click", () => {
        MoMoProofPage.setView("import");
      });
    }

    function loadSample() {
      statementInput.value = DEMO_STATEMENT_TEXT;
      smsInput.value = DEMO_SMS_TEXT;
      fromInput.value = DEMO_PERIOD.from;
      toInput.value = DEMO_PERIOD.to;
      weeklyInput.value = String(DEMO_PERIOD.maxWeeklyPayment);
      fileStatus.textContent = "Loaded the made-up sample statement and Boost SMS in this tab.";
      MoMoProofPage.runParse(statementInput, smsInput, fromInput, toInput, weeklyInput, parseStatus);
      MoMoProofPage.setView("overview");
    }

    document.addEventListener("click", (event) => {
      const trigger = event.target.closest("[data-trigger]");
      if (!trigger) return;
      if (trigger.dataset.trigger === "demo") {
        loadSample();
      } else if (trigger.dataset.trigger === "import") {
        MoMoProofPage.setView("import");
      }
    });

    async function handleFile(file) {
      if (!file) return;
      fileStatus.textContent = `Reading ${file.name} in this tab\u2026`;
      try {
        if (file.name.toLowerCase().endsWith(".pdf")) {
          const text = await extractTextFromPdfBuffer(await file.arrayBuffer());
          statementInput.value = text;
          fileStatus.textContent = `Read ${file.name} in this tab. Nothing was uploaded.`;
        } else {
          statementInput.value = await file.text();
          fileStatus.textContent = `Read ${file.name} in this tab. Nothing was uploaded.`;
        }
      } catch (error) {
        fileStatus.textContent = error.message;
      }
    }

    fileInput.addEventListener("change", async () => {
      await handleFile(fileInput.files?.[0]);
    });

    if (dropzone) {
      dropzone.addEventListener("dragover", (event) => {
        event.preventDefault();
        dropzone.classList.add("drag-over");
      });
      dropzone.addEventListener("dragleave", () => {
        dropzone.classList.remove("drag-over");
      });
      dropzone.addEventListener("drop", async (event) => {
        event.preventDefault();
        dropzone.classList.remove("drag-over");
        await handleFile(event.dataTransfer?.files?.[0]);
      });
    }

    demoBtn.addEventListener("click", loadSample);

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const ok = MoMoProofPage.runParse(
        statementInput,
        smsInput,
        fromInput,
        toInput,
        weeklyInput,
        parseStatus,
      );
      if (ok) MoMoProofPage.setView("overview");
    });

    function saveWeeklyLimit() {
      const value = Number(weeklyInput.value);
      if (Number.isFinite(value) && value > 0) {
        proofStore.setMaxWeeklyPayment(value);
      }
    }

    weeklyInput.addEventListener("change", saveWeeklyLimit);
    saveWeeklyLimit();

    approveBtn.addEventListener("click", () => {
      const result = proofStore.approveSummary();
      parseStatus.textContent = result.ok
        ? "Approved. Demo Lender and the assistant's AI provider can now read these 10 numbers. Your transactions stay here."
        : result.reason;
    });

    revokeBtn.addEventListener("click", () => {
      proofStore.revokeApprovedSummary();
      parseStatus.textContent =
        "Revoked. No new reads, and the assistant forgets this chat. Anything already sent can't be taken back.";
    });

    window.addEventListener("storage", (event) => {
      if (event.key === null || event.key === APPROVED_SUMMARY_STORAGE_KEY) {
        proofStore.refreshApproval();
      }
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
      parseStatus.textContent = `Read ${state.transactionCount} transactions in this tab. ${state.unreadCount} ${state.unreadCount === 1 ? "line was" : "lines were"} set aside.`;
      return true;
    } catch (error) {
      parseStatus.textContent = error.message;
      return false;
    }
  }

  static render() {
    const state = proofStore.getState();
    const local = proofStore.getLocalView();

    const summaryGrid = document.querySelector("#summary-metrics");
    const monthlyVisual = document.querySelector("#monthly-visual");
    const monthlyBody = document.querySelector("#monthly-body");
    const txBody = document.querySelector("#tx-body");
    const txEmpty = document.querySelector("#tx-empty");
    const txCountPill = document.querySelector("#tx-count-pill");
    const unreadList = document.querySelector("#unread-list");
    const consentPreview = document.querySelector("#consent-preview");
    const consentBadge = document.querySelector("#consent-badge");
    const approveBtn = document.querySelector("#approve-summary");
    const revokeBtn = document.querySelector("#revoke-summary");
    const offerBox = document.querySelector("#offer-view");
    const step1 = document.querySelector("#step-1");
    const step2 = document.querySelector("#step-2");
    const step3 = document.querySelector("#step-3");
    const navSourceState = document.querySelector("#nav-source-state");
    const navTxCount = document.querySelector("#nav-tx-count");
    const navUnreadCount = document.querySelector("#nav-unread-count");
    const navOfferBadge = document.querySelector("#nav-offer-badge");

    if (!summaryGrid) return;

    if (step1 && step2 && step3) {
      step1.className = state.hasLoadedData ? "step-item done" : "step-item active";
      step2.className = state.approvedSummary
        ? "step-item done"
        : state.hasLoadedData
          ? "step-item active"
          : "step-item";
      step3.className = state.acceptedOffer
        ? "step-item done"
        : state.approvedSummary
          ? "step-item active"
          : "step-item";
    }

    if (navSourceState) {
      navSourceState.textContent = state.hasLoadedData ? "Done" : "";
      navSourceState.className = "nav-count";
    }
    if (navTxCount) {
      navTxCount.textContent = String(local.transactions.length);
      navTxCount.className = "nav-count";
    }
    if (navUnreadCount) {
      navUnreadCount.textContent = String(local.unread.length);
      navUnreadCount.className = local.unread.length > 0 ? "nav-count is-warn" : "nav-count";
    }
    if (navOfferBadge) {
      if (state.acceptedOffer) {
        navOfferBadge.textContent = "Accepted";
        navOfferBadge.className = "nav-count is-ok";
      } else if (state.activeOffer) {
        navOfferBadge.textContent = `Tier ${state.activeOffer.tier}`;
        navOfferBadge.className = "nav-count";
      } else {
        navOfferBadge.textContent = "";
        navOfferBadge.className = "nav-count";
      }
    }

    summaryGrid.replaceChildren();
    monthlyBody.replaceChildren();
    if (monthlyVisual) monthlyVisual.replaceChildren();

    const weeklyCap = state.maxWeeklyPayment ?? 200;
    if (state.summary) {
      const negativeCount = state.summary.months.filter((m) => m.endedNegative).length;
      const boostCount = state.summary.months.reduce((acc, m) => acc + m.boostUses, 0);
      const totalFees = state.summary.months.reduce((acc, m) => acc + m.fees, 0);

      const cells = [
        {
          label: "Money in per month",
          value: formatGhs(state.summary.averageMonthlyInflow),
          sub: `${state.summary.from} to ${state.summary.to}`,
          tone: "is-key",
        },
        {
          label: "Months ended up",
          value: `${state.summary.monthsPositive} / ${state.summary.months.length}`,
          sub: `${negativeCount} ended down`,
          tone: "",
        },
        {
          label: "MoMo Boost",
          value: `${boostCount} ${boostCount === 1 ? "use" : "uses"}`,
          sub: `${formatGhs(totalFees)} in fees`,
          tone: "",
        },
        {
          label: "Weekly repayment limit",
          value: `GHS ${formatCompact(weeklyCap)}`,
          sub: "Change it on Import statement",
          tone: "",
          clickable: true,
        },
      ];

      for (const item of cells) {
        const cell = el("div", undefined, item.clickable ? "kpi-cell is-clickable" : "kpi-cell");
        cell.append(
          el("span", item.label, "kpi-label"),
          el("strong", item.value, item.tone ? `kpi-value ${item.tone}` : "kpi-value"),
          el("small", item.sub, "kpi-sub"),
        );
        if (item.clickable) {
          cell.addEventListener("click", () => {
            MoMoProofPage.setView("import");
            document.querySelector("#weekly-limit")?.focus();
          });
        }
        summaryGrid.append(cell);
      }

      const maxVolume = Math.max(
        1,
        ...state.summary.months.map((m) => Math.max(0, m.totalIn) + Math.max(0, m.totalOut)),
      );

      for (const month of state.summary.months) {
        const row = document.createElement("tr");
        row.append(
          el("td", month.month, "mono-cell"),
          el("td", formatGhs(month.totalIn), "num amt-in"),
          el("td", formatGhs(month.totalOut), "num"),
          el("td", formatGhs(month.fees), "num"),
          el("td", String(month.boostUses), month.boostUses > 0 ? "num amt-boost" : "num"),
          el("td", month.endedNegative ? "Down" : "Up"),
        );
        monthlyBody.append(row);

        if (monthlyVisual) {
          const tile = el("div", undefined, "month-tile");
          const top = el("div", undefined, "month-top");
          top.append(el("span", month.month, "month-id"));
          const tagText = month.endedNegative
            ? "Ended down"
            : month.boostUses > 0
              ? `Ended up, ${month.boostUses} Boost`
              : "Ended up";
          const tagClass = month.endedNegative
            ? "month-tag is-neg"
            : month.boostUses > 0
              ? "month-tag is-warn"
              : "month-tag is-ok";
          top.append(el("span", tagText, tagClass));

          const track = el("div", undefined, "month-track");
          const total = Math.max(1, month.totalIn + month.totalOut);
          const scale = Math.min(1, total / maxVolume);
          const inPct = Math.max(4, Math.round((month.totalIn / total) * 100 * scale));
          const outPct =
            month.totalOut > 0 ? Math.max(3, Math.round((month.totalOut / total) * 100 * scale)) : 0;
          const inSeg = el("div", undefined, "seg-in");
          inSeg.style.width = `${inPct}%`;
          track.append(inSeg);
          if (outPct > 0) {
            const outSeg = el("div", undefined, month.boostUses > 0 && month.totalOut < 50 ? "seg-boost" : "seg-out");
            outSeg.style.width = `${outPct}%`;
            track.append(outSeg);
          }

          const nums = el("div", undefined, "month-nums");
          nums.append(
            el("span", `+${formatCompact(month.totalIn)}`, "n-in"),
            el("span", `\u2212${formatCompact(month.totalOut)}`, "n-out"),
          );

          tile.append(top, track, nums);
          monthlyVisual.append(tile);
        }
      }
    } else {
      const emptyCells = [
        ["Money in per month", "\u2013", "No statement read yet", "is-muted"],
        ["Months ended up", "\u2013", "No statement read yet", "is-muted"],
        ["MoMo Boost", "\u2013", "No statement read yet", "is-muted"],
        ["Weekly repayment limit", `GHS ${formatCompact(weeklyCap)}`, "Change it on Import statement", ""],
      ];
      for (const [label, value, sub, tone] of emptyCells) {
        const cell = el("div", undefined, "kpi-cell");
        cell.append(
          el("span", label, "kpi-label"),
          el("strong", value, tone ? `kpi-value ${tone}` : "kpi-value"),
          el("small", sub, "kpi-sub"),
        );
        summaryGrid.append(cell);
      }

      if (monthlyVisual) {
        const empty = el("div", undefined, "months-empty");
        empty.append(
          el("p", "Each month's money in and out shows here once a statement is read."),
        );
        monthlyVisual.append(empty);
      }
    }

    if (txCountPill) {
      txCountPill.textContent = `${local.transactions.length} transactions, ${local.unread.length} set aside`;
    }

    txBody.replaceChildren();
    txEmpty.hidden = local.transactions.length > 0;
    const orderedTx = [...local.transactions].reverse();
    for (const tx of orderedTx) {
      const row = document.createElement("tr");
      const isBoost = Boolean(tx.boostFee);
      const kindTd = document.createElement("td");
      kindTd.append(el("span", isBoost ? `${tx.kind}, Boost` : tx.kind, isBoost ? "kind is-boost" : "kind"));

      row.append(
        el("td", tx.at ? tx.at.slice(0, 10) : "Unknown", "mono-cell"),
        kindTd,
        el("td", tx.counterparty || "-"),
        el(
          "td",
          `${tx.direction === "in" ? "+" : "-"}${formatNum(tx.amount)}`,
          tx.direction === "in" ? "num amt-in" : "num",
        ),
        el("td", formatNum(tx.fee), "num"),
        el("td", tx.boostFee ? formatNum(tx.boostFee) : "\u2013", "num"),
        el("td", tx.source, "mono-cell"),
      );
      txBody.append(row);
    }

    unreadList.replaceChildren();
    if (local.unread.length === 0) {
      unreadList.append(el("li", "Every line was read. Nothing was set aside.", "is-empty"));
    } else {
      for (const item of local.unread) {
        unreadList.append(el("li", `${item.reason}: ${item.raw.slice(0, 120)}`));
      }
    }

    const fieldList = document.querySelector("#consent-fields");
    const slip = document.querySelector("#consent-slip");
    const edge = document.querySelector("#consent-edge");
    approveBtn.disabled = !state.hasLoadedData || state.approvedSummary !== null;
    revokeBtn.disabled = state.approvedSummary === null;
    if (state.approvedSummary) {
      consentBadge.textContent = "Shared";
      consentBadge.className = "state-label is-shared";
      approveBtn.textContent = "Approved";
      renderHighlightedJson(consentPreview, state.approvedSummary);
      if (fieldList) renderSlip(fieldList, state.approvedSummary);
      if (slip) slip.dataset.state = "shared";
      if (edge) edge.textContent = "Demo Lender can read these. The assistant's AI provider gets them too, with your weekly limit.";
    } else {
      consentBadge.textContent = state.hasLoadedData
        ? local.wasRevoked
          ? "Revoked"
          : "Not shared yet"
        : "Locked";
      consentBadge.className = state.hasLoadedData ? "state-label is-ready" : "state-label is-locked";
      approveBtn.textContent = "Approve and share";
      if (local.sharePreview) {
        renderHighlightedJson(consentPreview, local.sharePreview);
      } else {
        consentPreview.textContent = "Nothing to share. Read a statement first.";
      }
      if (fieldList) renderSlip(fieldList, local.sharePreview);
      if (slip) slip.dataset.state = state.hasLoadedData ? "ready" : "locked";
      if (edge) {
        edge.textContent = state.hasLoadedData
          ? local.wasRevoked
            ? "Not shared now. Anything already sent can't be taken back. If you approve again, Demo Lender can read these, and the assistant's AI provider gets them too, with your weekly limit."
            : "Not shared yet. If you approve, Demo Lender can read these, and the assistant's AI provider gets them too, with your weekly limit."
          : "These 10 numbers leave this browser only after you approve.";
      }
    }

    offerBox.replaceChildren();
    if (state.acceptedOffer) {
      const letter = state.acceptedOffer;
      offerBox.append(el("p", `Accepted. ${letter.lenderName} confirmed these terms. This page made the demo letter for ${letter.borrowerAlias}.`, "offer-lead"));
      const grid = el("div", undefined, "offer-grid");
      const pairs = [
        ["Borrower alias", letter.borrowerAlias],
        ["Tier", `Tier ${letter.tier}`],
        ["Principal", formatGhs(letter.principal)],
        ["Term", `${letter.termWeeks} weeks`],
        ["Weekly payment", formatGhs(letter.weeklyPayment)],
        ["Total to repay", `${formatGhs(letter.totalRepayable)} (${letter.feeRatePercent}% fee)`],
      ];
      for (const [k, v] of pairs) {
        const kv = el("div", undefined, "offer-kv");
        kv.append(el("span", k), el("strong", v));
        grid.append(kv);
      }
      offerBox.append(grid, el("p", letter.disclaimer));
    } else if (state.activeOffer) {
      const offer = state.activeOffer;
      const lead = local.activeOfferConfirmed
        ? `${offer.lenderName} offered these terms, Tier ${offer.tier}. Not accepted yet.`
        : `Not confirmed by Demo Lender yet, Tier ${offer.tier}.`;
      offerBox.append(el("p", lead, "offer-lead"));
      const grid = el("div", undefined, "offer-grid");
      const pairs = [
        ["Principal", formatGhs(offer.principal)],
        ["Term", `${offer.termWeeks} weeks`],
        ["Weekly payment", formatGhs(offer.weeklyPayment)],
        ["Total to repay", formatGhs(offer.totalRepayable)],
      ];
      for (const [k, v] of pairs) {
        const kv = el("div", undefined, "offer-kv");
        kv.append(el("span", k), el("strong", v));
        grid.append(kv);
      }
      offerBox.append(grid, el("p", offer.notice));
    } else {
      offerBox.append(
        el(
          "p",
          "No offer yet. Approve your summary on the right, then ask the assistant to get a quote from Demo Lender.",
        ),
      );
    }
  }
}

MoMoProofPage.start();
