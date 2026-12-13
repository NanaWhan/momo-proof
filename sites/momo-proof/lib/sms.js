import { deduplicateTransactions } from "./merge.js";
const MTN_IGNORED_PATTERNS = [
    /^Y'ello\s*!\s*You have purchased\s+(?:GHc|GHS)\s*[\d,.]+\s+.*Data Bundle/i,
    /^Congrats!\s*you have purchased a Mashup\b/i,
    /^Enjoy live TV\b/i,
];
const PAYMENT_RECEIVED_RE = /^Payment received for GHS\s*([\d,]+\.\d{2}) from (.+?)(?:\s+\.\s+|\s+)Current Balance:\s*GHS\s*([\d,]+\.\d{2})\s*\.\s*Available Balance:\s*GHS\s*([\d,]+\.\d{2})\.\s*Reference:\s*(.*?)\.\s*Transaction ID:\s*(\d+)\.\s*TRANSACTION FEE:\s*(?:GHS\s*)?([\d,]+\.\d{2})\.?$/;
const PAYMENT_MADE_RE = /^Payment made for GHS\s*([\d,]+\.\d{2}) to (.+?)(?:\s+\.\s+|\s+)Current Balance:\s*GHS\s*([\d,]+\.\d{2})\s*\.\s*Available Balance:\s*GHS\s*([\d,]+\.\d{2})\.\s*Reference:\s*(.*?)\.\s*Transaction ID:\s*(\d+)\.\s*Fee charged:\s*GHS\s*([\d,]+\.\d{2})\s+Tax charged:\s*(?:GHS\s*)?([\d,]+(?:\.\d{1,2})?|-)\.?(?:\s*Download the MoMo App.*)?$/;
const MERCHANT_PAYMENT_RE = /^Your payment of GHS\s*([\d,]+\.\d{2}) to (.+?) has been completed at (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\.\s*Your new balance:\s*GHS\s*([\d,]+\.\d{2})\.\s*Fee was GHS\s*([\d,]+\.\d{2})\s+Tax was GHS\s*([\d,]+(?:\.\d{1,2})?|-)\.\s*Reference:\s*(.*?)\.\s*Financial Transaction Id:\s*(\d+)\.\s*External Transaction Id:\s*([^.]+)\.?(?:\s*Download the MoMo App.*)?$/;
const CASH_OUT_RE = /^Cash Out made for GHS\s*([\d,]+\.\d{2}) to (.+?)\.\s*Current Balance:\s*GHS\s*([\d,]+\.\d{2})\.?\s+Financial Transaction Id:\s*(\d+)\.\s*.*?Fee charged:\s*GHS\s*([\d,]+\.\d{2})\.?$/;
const BOOST_A_RE = /^You have used ([\d,]+\.\d{2}) GHS on FRI:[^\s/]+\/MM with access fee ([\d,]+\.\d{2}) GHS on (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) from MoMo\s*Boost\.\s*Your available overdraft balance is [\d,]+\.\d{2} GHS\.\s*Financial transaction id:\s*(\d+)\.?$/i;
const BOOST_B_RE = /^GHS\s*([\d,]+\.\d{2}) has been used on FRI:[^\s/]+\/MM with access fee GHS\s*([\d,]+\.\d{2}) on (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z) from MoMo\s*Boost\.\s*Available balance [\d,]+\.\d{2},?\s*Financial Transaction ID:?\s*(\d+)\.?$/i;
function parseMoney(raw) {
    const cleaned = raw.replace(/,/g, "");
    const value = Number(cleaned);
    if (!Number.isFinite(value) || value < 0) {
        return null;
    }
    const rounded = Math.round(value * 100) / 100;
    return rounded === 0 ? 0 : rounded;
}
function parseOptionalMoney(raw) {
    if (raw.trim() === "-") {
        return 0;
    }
    return parseMoney(raw);
}
function normalizeReference(raw) {
    const trimmed = raw.trim();
    return trimmed === "-" ? "" : trimmed;
}
function isValidCalendarDate(year, month, day, hour, minute, second) {
    if (month < 1 ||
        month > 12 ||
        day < 1 ||
        day > 31 ||
        hour < 0 ||
        hour > 23 ||
        minute < 0 ||
        minute > 59 ||
        second < 0 ||
        second > 59) {
        return false;
    }
    const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    return (date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day &&
        date.getUTCHours() === hour &&
        date.getUTCMinutes() === minute &&
        date.getUTCSeconds() === second);
}
function parseSpaceDateTimeToIso(raw) {
    const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(raw);
    if (match === null) {
        return null;
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    if (!isValidCalendarDate(year, month, day, hour, minute, second)) {
        return null;
    }
    return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`;
}
function parseIsoUtcTimestamp(raw) {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/.exec(raw);
    if (match === null) {
        return null;
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    if (!isValidCalendarDate(year, month, day, hour, minute, second)) {
        return null;
    }
    return raw;
}
function classifyMerchantKind(merchant) {
    if (/\bAIRTIME\b/i.test(merchant)) {
        return "airtime";
    }
    if (/\bBUNDLE\b/i.test(merchant)) {
        return "bundle";
    }
    return "merchant";
}
function isIgnoredMtnMessage(line) {
    return MTN_IGNORED_PATTERNS.some((pattern) => pattern.test(line));
}
function failureReasonForLine(line) {
    if (/^Payment received\b/i.test(line)) {
        return "Malformed Payment received SMS";
    }
    if (/^Payment made\b/i.test(line)) {
        return "Malformed Payment made SMS";
    }
    if (/^Your payment of\b/i.test(line)) {
        return "Malformed merchant payment SMS";
    }
    if (/^Cash Out made\b/i.test(line)) {
        return "Malformed Cash Out SMS";
    }
    if (/^(?:You have used|GHS\s*[\d,.]+\s+has been used)\b/i.test(line)) {
        return "Malformed MoMo Boost SMS";
    }
    return "Unrecognized SMS format";
}
function parseSingleSms(line) {
    const receivedMatch = PAYMENT_RECEIVED_RE.exec(line);
    if (receivedMatch !== null) {
        const amount = parseMoney(receivedMatch[1]);
        const balance = parseMoney(receivedMatch[3]);
        const fee = parseMoney(receivedMatch[7]);
        if (amount === null || amount <= 0) {
            return { ok: false, reason: "Invalid amount in Payment received SMS" };
        }
        if (balance === null || fee === null) {
            return {
                ok: false,
                reason: "Invalid balance or fee in Payment received SMS",
            };
        }
        return {
            ok: true,
            transaction: {
                id: receivedMatch[6],
                at: null,
                direction: "in",
                amount,
                fee,
                tax: 0,
                kind: "receive",
                counterparty: receivedMatch[2].trim(),
                reference: normalizeReference(receivedMatch[5]),
                balanceAfter: balance,
                source: "sms",
            },
        };
    }
    const madeMatch = PAYMENT_MADE_RE.exec(line);
    if (madeMatch !== null) {
        const amount = parseMoney(madeMatch[1]);
        const balance = parseMoney(madeMatch[3]);
        const fee = parseMoney(madeMatch[7]);
        const tax = parseOptionalMoney(madeMatch[8]);
        if (amount === null || amount <= 0) {
            return { ok: false, reason: "Invalid amount in Payment made SMS" };
        }
        if (balance === null || fee === null || tax === null) {
            return {
                ok: false,
                reason: "Invalid balance, fee, or tax in Payment made SMS",
            };
        }
        return {
            ok: true,
            transaction: {
                id: madeMatch[6],
                at: null,
                direction: "out",
                amount,
                fee,
                tax,
                kind: "send",
                counterparty: madeMatch[2].trim(),
                reference: normalizeReference(madeMatch[5]),
                balanceAfter: balance,
                source: "sms",
            },
        };
    }
    const merchantMatch = MERCHANT_PAYMENT_RE.exec(line);
    if (merchantMatch !== null) {
        const amount = parseMoney(merchantMatch[1]);
        const at = parseSpaceDateTimeToIso(merchantMatch[3]);
        const balance = parseMoney(merchantMatch[4]);
        const fee = parseMoney(merchantMatch[5]);
        const tax = parseOptionalMoney(merchantMatch[6]);
        if (amount === null || amount <= 0) {
            return { ok: false, reason: "Invalid amount in merchant payment SMS" };
        }
        if (at === null) {
            return { ok: false, reason: "Invalid timestamp in merchant payment SMS" };
        }
        if (balance === null || fee === null || tax === null) {
            return {
                ok: false,
                reason: "Invalid balance, fee, or tax in merchant payment SMS",
            };
        }
        const merchant = merchantMatch[2].trim();
        return {
            ok: true,
            transaction: {
                id: merchantMatch[8],
                at,
                direction: "out",
                amount,
                fee,
                tax,
                kind: classifyMerchantKind(merchant),
                counterparty: merchant,
                reference: normalizeReference(merchantMatch[7]),
                balanceAfter: balance,
                source: "sms",
            },
        };
    }
    const cashOutMatch = CASH_OUT_RE.exec(line);
    if (cashOutMatch !== null) {
        const amount = parseMoney(cashOutMatch[1]);
        const balance = parseMoney(cashOutMatch[3]);
        const fee = parseMoney(cashOutMatch[5]);
        if (amount === null || amount <= 0) {
            return { ok: false, reason: "Invalid amount in Cash Out SMS" };
        }
        if (balance === null || fee === null) {
            return { ok: false, reason: "Invalid balance or fee in Cash Out SMS" };
        }
        return {
            ok: true,
            transaction: {
                id: cashOutMatch[4],
                at: null,
                direction: "out",
                amount,
                fee,
                tax: 0,
                kind: "cash_out",
                counterparty: cashOutMatch[2].trim(),
                reference: "",
                balanceAfter: balance,
                source: "sms",
            },
        };
    }
    const boostAMatch = BOOST_A_RE.exec(line);
    if (boostAMatch !== null) {
        const amount = parseMoney(boostAMatch[1]);
        const boostFee = parseMoney(boostAMatch[2]);
        const at = parseSpaceDateTimeToIso(boostAMatch[3]);
        if (amount === null || amount <= 0) {
            return { ok: false, reason: "Invalid amount in MoMo Boost SMS" };
        }
        if (boostFee === null) {
            return { ok: false, reason: "Invalid access fee in MoMo Boost SMS" };
        }
        if (at === null) {
            return { ok: false, reason: "Invalid timestamp in MoMo Boost SMS" };
        }
        return {
            ok: true,
            transaction: {
                id: boostAMatch[4],
                at,
                direction: "out",
                amount,
                fee: 0,
                tax: 0,
                kind: "boost_use",
                counterparty: "MoMo Boost",
                reference: "",
                balanceAfter: null,
                source: "sms",
                boostFee,
            },
        };
    }
    const boostBMatch = BOOST_B_RE.exec(line);
    if (boostBMatch !== null) {
        const amount = parseMoney(boostBMatch[1]);
        const boostFee = parseMoney(boostBMatch[2]);
        const at = parseIsoUtcTimestamp(boostBMatch[3]);
        if (amount === null || amount <= 0) {
            return { ok: false, reason: "Invalid amount in MoMo Boost SMS" };
        }
        if (boostFee === null) {
            return { ok: false, reason: "Invalid access fee in MoMo Boost SMS" };
        }
        if (at === null) {
            return { ok: false, reason: "Invalid timestamp in MoMo Boost SMS" };
        }
        return {
            ok: true,
            transaction: {
                id: boostBMatch[4],
                at,
                direction: "out",
                amount,
                fee: 0,
                tax: 0,
                kind: "boost_use",
                counterparty: "MoMo Boost",
                reference: "",
                balanceAfter: null,
                source: "sms",
                boostFee,
            },
        };
    }
    return { ok: false, reason: failureReasonForLine(line) };
}
export function parseSms(text) {
    const rawLines = text.replace(/\r\n?/g, "\n").split("\n");
    const parsed = [];
    const unread = [];
    for (const rawLine of rawLines) {
        const line = rawLine.trim();
        if (line.length === 0) {
            continue;
        }
        if (isIgnoredMtnMessage(line)) {
            continue;
        }
        const result = parseSingleSms(line);
        if (result.ok) {
            parsed.push(result.transaction);
        }
        else {
            unread.push({ raw: line, reason: result.reason });
        }
    }
    return {
        transactions: deduplicateTransactions(parsed),
        unread,
    };
}
