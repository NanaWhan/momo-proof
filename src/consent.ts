import type { Summary } from "./types.ts";

export interface SharedProofSummary {
  periodFrom: string;
  periodTo: string;
  monthCount: number;
  averageMonthlyInflow: number;
  monthsPositive: number;
  monthsWithIncome: number;
  monthsEndedNegative: number;
  boostUsesTotal: number;
  unreadCount: number;
  unverifiedSelfReported: true;
}

const ALLOWED_SHARED_KEYS = new Set<string>([
  "periodFrom",
  "periodTo",
  "monthCount",
  "averageMonthlyInflow",
  "monthsPositive",
  "monthsWithIncome",
  "monthsEndedNegative",
  "boostUsesTotal",
  "unreadCount",
  "unverifiedSelfReported",
]);

function round2(value: number): number {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function assertNonNegativeInt(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid '${field}': expected a non-negative integer`);
  }
  return value;
}

function assertNonNegativeMoney(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid '${field}': expected a non-negative finite number`);
  }
  return round2(value);
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Invalid '${field}': expected a non-empty string`);
  }
  return value.trim();
}

export function buildSharedSummary(summary: Summary): SharedProofSummary {
  if (!Array.isArray(summary.months) || summary.months.length === 0) {
    throw new Error("Summary must contain at least one month");
  }

  let monthsEndedNegative = 0;
  let boostUsesTotal = 0;

  for (const month of summary.months) {
    if (month.endedNegative) {
      monthsEndedNegative += 1;
    }
    boostUsesTotal += assertNonNegativeInt(month.boostUses, "month.boostUses");
  }

  return validateSharedSummary({
    periodFrom: summary.from,
    periodTo: summary.to,
    monthCount: summary.months.length,
    averageMonthlyInflow: summary.averageMonthlyInflow,
    monthsPositive: summary.monthsPositive,
    monthsWithIncome: summary.monthsWithIncome,
    monthsEndedNegative,
    boostUsesTotal,
    unreadCount: summary.unreadCount,
    unverifiedSelfReported: true,
  });
}

export function validateSharedSummary(input: unknown): SharedProofSummary {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("Shared summary must be an object");
  }

  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_SHARED_KEYS.has(key)) {
      throw new Error(`Unexpected field in shared summary: ${key}`);
    }
  }

  const periodFrom = assertNonEmptyString(record.periodFrom, "periodFrom");
  const periodTo = assertNonEmptyString(record.periodTo, "periodTo");
  const monthCount = assertNonNegativeInt(record.monthCount, "monthCount");
  if (monthCount === 0) {
    throw new Error("Invalid 'monthCount': must be at least 1");
  }

  const averageMonthlyInflow = assertNonNegativeMoney(
    record.averageMonthlyInflow,
    "averageMonthlyInflow",
  );
  const monthsPositive = assertNonNegativeInt(record.monthsPositive, "monthsPositive");
  const monthsWithIncome = assertNonNegativeInt(record.monthsWithIncome, "monthsWithIncome");
  const monthsEndedNegative = assertNonNegativeInt(
    record.monthsEndedNegative,
    "monthsEndedNegative",
  );
  const boostUsesTotal = assertNonNegativeInt(record.boostUsesTotal, "boostUsesTotal");
  const unreadCount = assertNonNegativeInt(record.unreadCount, "unreadCount");

  if (monthsPositive > monthCount) {
    throw new Error("'monthsPositive' cannot exceed 'monthCount'");
  }
  if (monthsWithIncome > monthCount) {
    throw new Error("'monthsWithIncome' cannot exceed 'monthCount'");
  }
  if (monthsEndedNegative > monthCount) {
    throw new Error("'monthsEndedNegative' cannot exceed 'monthCount'");
  }
  if (monthsPositive + monthsEndedNegative > monthCount) {
    throw new Error("'monthsPositive' plus 'monthsEndedNegative' cannot exceed 'monthCount'");
  }
  if (record.unverifiedSelfReported !== true) {
    throw new Error("'unverifiedSelfReported' must be true");
  }

  return {
    periodFrom,
    periodTo,
    monthCount,
    averageMonthlyInflow,
    monthsPositive,
    monthsWithIncome,
    monthsEndedNegative,
    boostUsesTotal,
    unreadCount,
    unverifiedSelfReported: true,
  };
}
