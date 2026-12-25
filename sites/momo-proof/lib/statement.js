const MONTHS = {
    jan: 1,
    feb: 2,
    mar: 3,
    apr: 4,
    may: 5,
    jun: 6,
    jul: 7,
    aug: 8,
    sep: 9,
    oct: 10,
    nov: 11,
    dec: 12,
};
const ROW_START_RE = /^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{2}):(\d{2})(?:\s+(.*))?$/;
const MONEY = "(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d{1,2})?";
const ROW_TAIL_RE = new RegExp(`\\s+([+-])(${MONEY})\\s+(\\d{11})\\s+GHS\\s*(${MONEY})\\s+GHS\\s*(${MONEY})\\s+GHS\\s*(-?${MONEY})(?:\\s+(.*))?$`);
const PAGE_FOOTER_RE = /^Page\s+\d+\s+of\s+\d+\b/i;
const DISCLAIMER_START_RE = /^(?:Disclaimer\b|This statement is\b|Please note\b|NOTE:|MTN MobileMoney Limited accepts\b)/i;
const TABLE_HEADER_RE = /^Date\s*&\s*Time\b/i;
const WRAPPED_DATE_RE = /^[ \t]*(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\s+(\d{2}):\s*(\d{2})(?=\s|$)/gim;
const SPLIT_TABLE_HEADER_RE = /^[ \t]*Date\s*&\s*Time\b/gim;
const HEADER_WORDS_RE = /^(?:(?:Date|&|Time|Payment|Type|To|\/|From|Account|Name|Amount|Transaction|ID|Fees?|Tax|Balance|Reference)\s*)+$/i;
const ROW_NUMBERS_RE = /(?:^|\s)[+-]\d[\d,]*(?:\.\d{1,2})?\s+\d{11}(?=\s|$)/;
const UNREADABLE_PAGE_RE = /^\[PDF page \d+ has no readable text\]$/;
const STATEMENT_HEADER_RE = /^(?:MTN\s+MobileMoney\b|Account\s+Statement\b|Account\s+Holder\s*:|Wallet\s+Number\s*:|KYC\s+Profile\s*:|Date\s+Range\s*:|Duration\s*:|Available\s+Balance\s*:)/i;
const SPACED_PHONE_PREFIX_RE = /^\+?\d[\d\s]{7,20}\d(?=\s|$)/;
function parseMoney(raw, allowNegative) {
    const cleaned = raw.replace(/,/g, "");
    const value = Number(cleaned);
    if (!Number.isFinite(value)) {
        return null;
    }
    if (!allowNegative && value < 0) {
        return null;
    }
    const rounded = Math.round(value * 100) / 100;
    return rounded === 0 ? 0 : rounded;
}
function pad2(n) {
    return String(n).padStart(2, "0");
}
function buildStatementIso(dayStr, monthStr, yearStr, hourStr, minuteStr) {
    const month = MONTHS[monthStr.toLowerCase()];
    if (month === undefined) {
        return {
            ok: false,
            reason: `Invalid month in statement row: ${monthStr}`,
        };
    }
    const day = Number(dayStr);
    const year = Number(yearStr);
    const hour = Number(hourStr);
    const minute = Number(minuteStr);
    if (day < 1 ||
        day > 31 ||
        hour < 0 ||
        hour > 23 ||
        minute < 0 ||
        minute > 59) {
        return { ok: false, reason: "Invalid date or time in statement row" };
    }
    const date = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
    if (date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day ||
        date.getUTCHours() !== hour ||
        date.getUTCMinutes() !== minute) {
        return { ok: false, reason: "Invalid calendar date in statement row" };
    }
    return {
        ok: true,
        iso: `${yearStr}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:00Z`,
    };
}
function stripLeadingPhone(text) {
    return text.replace(SPACED_PHONE_PREFIX_RE, "").trim();
}
function parsePaymentHeader(prefix, direction, reference) {
    const collapsed = prefix.replace(/\s+/g, " ").trim();
    const interopMatch = /^MOMO USER ([A-Z\s]*?PULL OVA)(?:\s+(.*))?$/i.exec(collapsed);
    if (interopMatch !== null &&
        interopMatch[1].replace(/\s+/g, "").toUpperCase() ===
            "INTEROPERABILITYPULLOVA") {
        return {
            ok: true,
            kind: "pull_in",
            counterparty: stripLeadingPhone(interopMatch[2] ?? ""),
        };
    }
    const momoUserMatch = /^MOMO USER(?:\s+(.*))?$/i.exec(collapsed);
    if (momoUserMatch !== null) {
        return {
            ok: true,
            kind: direction === "in" ? "receive" : "send",
            counterparty: stripLeadingPhone(momoUserMatch[1] ?? ""),
        };
    }
    const otherNetworksMatch = /^OTHER NETWORKS(?:\s+(.*))?$/i.exec(collapsed);
    if (otherNetworksMatch !== null) {
        return {
            ok: true,
            kind: "send_other_network",
            counterparty: stripLeadingPhone(otherNetworksMatch[1] ?? ""),
        };
    }
    const otherBanksMatch = /^OTHER BANKS(?:\s+(.*))?$/i.exec(collapsed);
    if (otherBanksMatch !== null) {
        return {
            ok: true,
            kind: "send_bank",
            counterparty: stripLeadingPhone(otherBanksMatch[1] ?? ""),
        };
    }
    const cashOutMatch = /^CASH OUT(?:\s+(.*))?$/i.exec(collapsed);
    if (cashOutMatch !== null) {
        return {
            ok: true,
            kind: "cash_out",
            counterparty: stripLeadingPhone(cashOutMatch[1] ?? ""),
        };
    }
    const cashInMatch = /^CASH IN(?:\s+(.*))?$/i.exec(collapsed);
    if (cashInMatch !== null) {
        return {
            ok: true,
            kind: "cash_in",
            counterparty: stripLeadingPhone(cashInMatch[1] ?? ""),
        };
    }
    const airtimeMatch = /^AIRTIME(?:\s+(.*))?$/i.exec(collapsed);
    if (airtimeMatch !== null) {
        return {
            ok: true,
            kind: "airtime",
            counterparty: stripLeadingPhone(airtimeMatch[1] ?? ""),
        };
    }
    const paymentMatch = /^PAYMENT(?:\s+(.*))?$/i.exec(collapsed);
    if (paymentMatch !== null) {
        return {
            ok: true,
            kind: direction === "in" ? "receive" : "merchant",
            counterparty: stripLeadingPhone(paymentMatch[1] ?? ""),
        };
    }
    const debitMatch = /^DEBIT(?:\s+(.*))?$/i.exec(collapsed);
    if (debitMatch !== null) {
        const counterparty = stripLeadingPhone(debitMatch[1] ?? "");
        const isBundle = /\bBUNDLE\b/i.test(counterparty) || /\bBUNDLE\b/i.test(reference);
        return {
            ok: true,
            kind: isBundle ? "bundle" : "merchant",
            counterparty,
        };
    }
    return {
        ok: false,
        reason: `Unknown statement payment type: ${collapsed}`,
    };
}
function parseRowBlock(lines) {
    const firstLine = lines[0];
    const startMatch = ROW_START_RE.exec(firstLine);
    if (startMatch === null) {
        return { ok: false, reason: "Missing date prefix in statement row" };
    }
    const dateResult = buildStatementIso(startMatch[1], startMatch[2], startMatch[3], startMatch[4], startMatch[5]);
    if (!dateResult.ok) {
        return dateResult;
    }
    const bodyParts = [];
    if (startMatch[6] !== undefined && startMatch[6].trim().length > 0) {
        bodyParts.push(startMatch[6].trim());
    }
    for (let i = 1; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        if (trimmed.length > 0) {
            bodyParts.push(trimmed);
        }
    }
    const body = bodyParts.join(" ");
    const tailMatch = ROW_TAIL_RE.exec(body);
    if (tailMatch === null) {
        return {
            ok: false,
            reason: "Malformed statement row: missing expected numeric tail",
        };
    }
    const direction = tailMatch[1] === "+" ? "in" : "out";
    const amount = parseMoney(tailMatch[2], false);
    const id = tailMatch[3];
    const fee = parseMoney(tailMatch[4], false);
    const tax = parseMoney(tailMatch[5], false);
    const balanceAfter = parseMoney(tailMatch[6], true);
    const rawReference = (tailMatch[7] ?? "").trim();
    if (ROW_NUMBERS_RE.test(rawReference)) {
        return { ok: false, reason: "Two statement rows ran together: the date between them could not be read" };
    }
    const reference = rawReference === "-" ? "" : rawReference;
    if (amount === null || amount <= 0) {
        return { ok: false, reason: "Invalid amount in statement row" };
    }
    if (fee === null || tax === null || balanceAfter === null) {
        return { ok: false, reason: "Invalid fee, tax, or balance in statement row" };
    }
    const prefix = body.slice(0, tailMatch.index).trim();
    const headerResult = parsePaymentHeader(prefix, direction, reference);
    if (!headerResult.ok) {
        return headerResult;
    }
    return {
        ok: true,
        transaction: {
            id,
            at: dateResult.iso,
            direction,
            amount,
            fee,
            tax,
            kind: headerResult.kind,
            counterparty: headerResult.counterparty,
            reference,
            balanceAfter,
            source: "statement",
        },
    };
}
export function parseStatement(text) {
    const rawLines = text
        .replace(/\r\n?/g, "\n")
        .replace(WRAPPED_DATE_RE, "$1 $2 $3 $4:$5")
        .replace(SPLIT_TABLE_HEADER_RE, "Date & Time")
        .split("\n");
    const transactions = [];
    const unread = [];
    let currentRowLines = null;
    let skippingFooter = false;
    let inTableHeader = false;
    let seenAnyRow = false;
    const flushCurrentRow = () => {
        if (currentRowLines === null) {
            return;
        }
        const result = parseRowBlock(currentRowLines);
        if (result.ok) {
            transactions.push(result.transaction);
        }
        else {
            unread.push({
                raw: currentRowLines.join("\n"),
                reason: result.reason,
            });
        }
        currentRowLines = null;
    };
    for (const rawLine of rawLines) {
        const trimmed = rawLine.trim();
        if (ROW_START_RE.test(trimmed)) {
            flushCurrentRow();
            skippingFooter = false;
            inTableHeader = false;
            seenAnyRow = true;
            currentRowLines = [trimmed];
            continue;
        }
        if (trimmed.length === 0) {
            continue;
        }
        if (PAGE_FOOTER_RE.test(trimmed) || DISCLAIMER_START_RE.test(trimmed)) {
            skippingFooter = true;
            continue;
        }
        if (TABLE_HEADER_RE.test(trimmed)) {
            skippingFooter = false;
            inTableHeader = true;
            if (!seenAnyRow) {
                const kept = unread.filter((line) => ROW_NUMBERS_RE.test(line.raw) || UNREADABLE_PAGE_RE.test(line.raw));
                unread.splice(0, unread.length, ...kept);
            }
            continue;
        }
        if (inTableHeader && HEADER_WORDS_RE.test(trimmed)) {
            continue;
        }
        inTableHeader = false;
        if (UNREADABLE_PAGE_RE.test(trimmed)) {
            flushCurrentRow();
            unread.push({ raw: trimmed, reason: "This page has no readable text. It may be a scan or a blank page" });
            continue;
        }
        if (skippingFooter) {
            if (ROW_NUMBERS_RE.test(trimmed)) {
                unread.push({ raw: trimmed, reason: "Statement row without a readable date" });
            }
            continue;
        }
        if (!seenAnyRow) {
            if (STATEMENT_HEADER_RE.test(trimmed)) {
                continue;
            }
            unread.push({
                raw: trimmed,
                reason: "Unrecognized statement line before transaction rows",
            });
            continue;
        }
        if (currentRowLines !== null &&
            ROW_NUMBERS_RE.test(trimmed) &&
            ROW_TAIL_RE.test(currentRowLines.join(" "))) {
            unread.push({ raw: trimmed, reason: "Statement row without a readable date" });
        }
        else if (currentRowLines !== null) {
            currentRowLines.push(trimmed);
        }
        else {
            unread.push({
                raw: trimmed,
                reason: "Unrecognized statement line outside transaction row",
            });
        }
    }
    flushCurrentRow();
    return { transactions, unread };
}
