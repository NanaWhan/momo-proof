import type {
  MonthlySummary,
  Summary,
  SummaryOptions,
  Transaction,
} from "./types.ts";

interface MonthBucket {
  totalInCents: number;
  totalOutCents: number;
  feesCents: number;
  boostUses: number;
  boostFeesCents: number;
}

interface ParsedBound {
  ms: number;
  year: number;
  month: number;
}

const YEAR_MONTH_RE = /^(\d{4})-(\d{2})$/;
const YEAR_MONTH_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toCents(amount: number): number {
  return Math.round(amount * 100);
}

function centsToMoney(cents: number): number {
  const value = cents / 100;
  return value === 0 ? 0 : value;
}

function round2(value: number): number {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function isValidYmd(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function parseBound(raw: string, label: "from" | "to"): ParsedBound {
  const trimmed = raw.trim();

  const ymMatch = YEAR_MONTH_RE.exec(trimmed);
  if (ymMatch !== null) {
    const year = Number(ymMatch[1]);
    const month = Number(ymMatch[2]);
    if (month < 1 || month > 12) {
      throw new Error(`Invalid '${label}' month: ${raw}`);
    }
    const ms =
      label === "from"
        ? Date.UTC(year, month - 1, 1, 0, 0, 0, 0)
        : Date.UTC(year, month, 0, 23, 59, 59, 999);
    return { ms, year, month };
  }

  const ymdMatch = YEAR_MONTH_DAY_RE.exec(trimmed);
  if (ymdMatch !== null) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    if (!isValidYmd(year, month, day)) {
      throw new Error(`Invalid '${label}' date: ${raw}`);
    }
    const ms =
      label === "from"
        ? Date.UTC(year, month - 1, day, 0, 0, 0, 0)
        : Date.UTC(year, month - 1, day, 23, 59, 59, 999);
    return { ms, year, month };
  }

  const isoMatch = ISO_DATETIME_RE.exec(trimmed);
  if (isoMatch !== null) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const ms = Date.parse(trimmed);
    if (!isValidYmd(year, month, day) || Number.isNaN(ms)) {
      throw new Error(`Invalid '${label}' timestamp: ${raw}`);
    }
    const utcDate = new Date(ms);
    return {
      ms,
      year: utcDate.getUTCFullYear(),
      month: utcDate.getUTCMonth() + 1,
    };
  }

  throw new Error(`Invalid '${label}' date: ${raw}`);
}

function listMonthKeys(start: ParsedBound, end: ParsedBound): string[] {
  const keys: string[] = [];
  let year = start.year;
  let month = start.month;
  while (year < end.year || (year === end.year && month <= end.month)) {
    keys.push(`${year}-${pad2(month)}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return keys;
}

export function summarise(
  transactions: readonly Transaction[],
  options: SummaryOptions,
): Summary {
  const fromBound = parseBound(options.from, "from");
  const toBound = parseBound(options.to, "to");

  if (fromBound.ms > toBound.ms) {
    throw new Error("'from' date must not be after 'to' date");
  }

  const unreadCount = options.unreadCount ?? 0;
  if (!Number.isInteger(unreadCount) || unreadCount < 0) {
    throw new Error("'unreadCount' must be a non-negative integer");
  }

  const monthKeys = listMonthKeys(fromBound, toBound);
  const buckets = new Map<string, MonthBucket>();
  for (const key of monthKeys) {
    buckets.set(key, {
      totalInCents: 0,
      totalOutCents: 0,
      feesCents: 0,
      boostUses: 0,
      boostFeesCents: 0,
    });
  }

  for (const tx of transactions) {
    if (tx.at === null) {
      continue;
    }
    const txMs = Date.parse(tx.at);
    if (Number.isNaN(txMs)) {
      throw new Error(`Invalid transaction timestamp for id ${tx.id}: ${tx.at}`);
    }
    if (txMs < fromBound.ms || txMs > toBound.ms) {
      continue;
    }
    const utcDate = new Date(txMs);
    const key = `${utcDate.getUTCFullYear()}-${pad2(utcDate.getUTCMonth() + 1)}`;
    const bucket = buckets.get(key);
    if (bucket === undefined) {
      continue;
    }

    if (tx.direction === "in") {
      bucket.totalInCents += toCents(tx.amount);
    } else {
      bucket.totalOutCents += toCents(tx.amount);
    }
    bucket.feesCents += toCents(tx.fee);

    if (tx.kind === "boost_use" || tx.boostFee !== undefined) {
      bucket.boostUses += 1;
      bucket.boostFeesCents += toCents(tx.boostFee ?? 0);
    }
  }

  let grandTotalInCents = 0;
  let monthsPositive = 0;
  let monthsWithIncome = 0;

  const months: MonthlySummary[] = monthKeys.map((month) => {
    const bucket = buckets.get(month)!;
    grandTotalInCents += bucket.totalInCents;
    if (bucket.totalInCents > bucket.totalOutCents) {
      monthsPositive += 1;
    }
    if (bucket.totalInCents > 0) {
      monthsWithIncome += 1;
    }
    return {
      month,
      totalIn: centsToMoney(bucket.totalInCents),
      totalOut: centsToMoney(bucket.totalOutCents),
      fees: centsToMoney(bucket.feesCents),
      boostUses: bucket.boostUses,
      boostFees: centsToMoney(bucket.boostFeesCents),
      endedNegative: bucket.totalInCents < bucket.totalOutCents,
    };
  });

  const averageMonthlyInflow = round2(
    grandTotalInCents / 100 / months.length,
  );

  return {
    from: options.from,
    to: options.to,
    months,
    averageMonthlyInflow,
    monthsPositive,
    monthsWithIncome,
    unreadCount,
  };
}
