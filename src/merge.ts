import type { Transaction } from "./types.ts";

function cloneTransaction(tx: Transaction): Transaction {
  const copy: Transaction = {
    id: tx.id,
    at: tx.at,
    direction: tx.direction,
    amount: tx.amount,
    fee: tx.fee,
    tax: tx.tax,
    kind: tx.kind,
    counterparty: tx.counterparty,
    reference: tx.reference,
    balanceAfter: tx.balanceAfter,
    source: tx.source,
  };
  if (tx.boostFee !== undefined) {
    copy.boostFee = tx.boostFee;
  }
  return copy;
}

function mergePair(existing: Transaction, incoming: Transaction): Transaction {
  if (existing.kind === "boost_use" && incoming.kind !== "boost_use") {
    const boostFee = incoming.boostFee ?? existing.boostFee ?? existing.fee;
    const merged = cloneTransaction(incoming);
    merged.at = incoming.at ?? existing.at;
    merged.boostFee = boostFee;
    return merged;
  }

  if (existing.kind !== "boost_use" && incoming.kind === "boost_use") {
    const boostFee = existing.boostFee ?? incoming.boostFee ?? incoming.fee;
    const merged = cloneTransaction(existing);
    merged.at = existing.at ?? incoming.at;
    merged.boostFee = boostFee;
    return merged;
  }

  if (existing.kind === "boost_use" && incoming.kind === "boost_use") {
    const boostFee = existing.boostFee ?? incoming.boostFee;
    const merged = cloneTransaction(existing);
    merged.at = existing.at ?? incoming.at;
    if (boostFee !== undefined) {
      merged.boostFee = boostFee;
    }
    return merged;
  }

  const preferIncoming =
    incoming.source === "statement" && existing.source !== "statement";
  const primary = preferIncoming ? incoming : existing;
  const secondary = preferIncoming ? existing : incoming;
  const boostFee = primary.boostFee ?? secondary.boostFee;

  const merged = cloneTransaction(primary);
  merged.at = primary.at ?? secondary.at;
  merged.balanceAfter = primary.balanceAfter ?? secondary.balanceAfter;
  merged.counterparty =
    primary.counterparty !== "" ? primary.counterparty : secondary.counterparty;
  merged.reference =
    primary.reference !== "" ? primary.reference : secondary.reference;
  if (boostFee !== undefined) {
    merged.boostFee = boostFee;
  }
  return merged;
}

export function deduplicateTransactions(
  transactions: readonly Transaction[],
): Transaction[] {
  const byId = new Map<string, Transaction>();
  const order: string[] = [];

  for (const tx of transactions) {
    const id = tx.id.trim();
    if (id.length === 0) {
      throw new Error("Transaction id must be non-empty");
    }
    const existing = byId.get(id);
    if (existing === undefined) {
      byId.set(id, cloneTransaction(tx));
      order.push(id);
    } else {
      byId.set(id, mergePair(existing, tx));
    }
  }

  return order.map((id) => byId.get(id)!);
}

export function mergeSources(
  a: readonly Transaction[],
  b: readonly Transaction[],
): Transaction[] {
  return deduplicateTransactions([...a, ...b]);
}
