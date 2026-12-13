export type Direction = "in" | "out";

export type TransactionKind =
  | "receive"
  | "send"
  | "send_other_network"
  | "send_bank"
  | "merchant"
  | "airtime"
  | "bundle"
  | "cash_in"
  | "cash_out"
  | "pull_in"
  | "boost_use";

export type TransactionSource = "statement" | "sms";

export interface Transaction {
  id: string;
  at: string | null;
  direction: Direction;
  amount: number;
  fee: number;
  tax: number;
  kind: TransactionKind;
  counterparty: string;
  reference: string;
  balanceAfter: number | null;
  source: TransactionSource;
  boostFee?: number;
}

export interface Unread {
  raw: string;
  reason: string;
}

export interface ParseResult {
  transactions: Transaction[];
  unread: Unread[];
}

export interface MonthlySummary {
  month: string;
  totalIn: number;
  totalOut: number;
  fees: number;
  boostUses: number;
  boostFees: number;
  endedNegative: boolean;
}

export interface SummaryOptions {
  from: string;
  to: string;
  unreadCount?: number;
}

export interface Summary {
  from: string;
  to: string;
  months: MonthlySummary[];
  averageMonthlyInflow: number;
  monthsPositive: number;
  monthsWithIncome: number;
  unreadCount: number;
}
