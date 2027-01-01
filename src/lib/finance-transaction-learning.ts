import {
  canonicalizeFinancePaymentMethod,
  detectExplicitFinancePaymentMethod,
  type FinancePaymentMethod,
} from "./finance-payment-method";
import type { LocalFinanceCategory } from "./finance-local-parse";

/** Only already saved transactions belonging to the current user/company. */
export type FinanceHistoryRow = {
  id?: string | null;
  created_at?: string | null;
  descricao?: string | null;
  categoria_id?: string | null;
  tipo?: string | null;
  forma_pagamento?: string | null;
  status?: string | null;
};

export function counterpartyKey(value: string | null | undefined): string {
  const normalized = String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^(?:comprovante (?:de )?)?(?:pix|transferencia|pagamento)(?: (?:enviado|recebido|realizado|efetuado))? (?:para|de|a) /, "")
    .replace(/^(?:destinatario|favorecido|remetente|estabelecimento|para) /, "")
    .trim();
  // Don't learn from generic descriptions or conflate different numbered stores.
  if (normalized.length < 3 || /^(?:pix|transferencia|pagamento|compra|gasto|despesa|receita|entrada|saida|boleto|comprovante(?: de pix| pix| de pagamento| de transferencia)?|outros?|sem categoria|cartao|dinheiro)(?: (?:recebido|enviado|realizado|efetuado))?$/.test(normalized)) return "";
  return normalized;
}

type Movement = "receita" | "despesa";
type Preferences = {
  matched: boolean;
  category: LocalFinanceCategory | null;
  categoryConflict: boolean;
  payment: FinancePaymentMethod | null;
};

export function findTransactionPreferences(
  history: readonly FinanceHistoryRow[],
  summary: string | null | undefined,
  type: Movement,
  categories: readonly LocalFinanceCategory[],
): Preferences {
  const key = counterpartyKey(summary);
  const unique = new Set<string>();
  const matches = key ? history.filter((row) => {
    if (row.tipo !== type || row.status === "cancelado" || counterpartyKey(row.descricao) !== key) return false;
    if (row.id && unique.has(row.id)) return false;
    if (row.id) unique.add(row.id);
    return true;
  }).sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))) : [];
  const categoryValues = matches.map((row) => row.categoria_id).filter(Boolean);
  const categoryIds = new Set(categoryValues);
  // If the latest two confirmations agree, a changed habit supersedes old conflicts.
  const id = categoryIds.size === 1 ? categoryValues[0] :
    categoryValues.length >= 2 && categoryValues[0] === categoryValues[1] ? categoryValues[0] : null;
  const category = categories.find((row) => row.type === type && row.id === id) || null;
  const paymentValues = matches.filter((row) => row.status === "pago")
    .map((row) => canonicalizeFinancePaymentMethod(row.forma_pagamento))
    .filter((method): method is FinancePaymentMethod => method !== "unknown");
  const payments = new Set(paymentValues);
  const payment = payments.size === 1 ? paymentValues[0] :
    paymentValues.length >= 2 && paymentValues[0] === paymentValues[1] ? paymentValues[0] : null;
  return {
    matched: matches.length > 0,
    category,
    categoryConflict: categoryIds.size > 0 && !category,
    payment,
  };
}

/** Explicit user input > visible receipt > trusted current draft > saved history. */
export function chooseTransactionPayment(input: {
  message: string;
  imageMethod?: string | null;
  imageEvidence?: string | null;
  previous?: FinancePaymentMethod | null;
  remembered?: FinancePaymentMethod | null;
}): { method: FinancePaymentMethod | null; prefilled: boolean } {
  const explicit = detectExplicitFinancePaymentMethod(input.message);
  if (explicit !== null) return { method: explicit === "unknown" ? null : explicit, prefilled: false };
  const evidence = detectExplicitFinancePaymentMethod(input.imageEvidence || "");
  if (evidence === "unknown") return { method: null, prefilled: false };
  if (evidence) return { method: evidence, prefilled: true };
  // A naked model suggestion is not reliable evidence; use only a legible
  // payment label, an explicit user reply, or their confirmed history.
  const fallback = input.previous || input.remembered || null;
  return { method: fallback, prefilled: Boolean(fallback) };
}

/** A category expressly requested by the user must win over the remembered one. */
export function hasExplicitCategoryRequest(message: string): boolean {
  return /\b(categoria|classificar|classifica|classificacao|categorizar)\b/.test(
    String(message || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(),
  );
}

export function isSimpleRecordedExpense(message: string): boolean {
  return !/\b(recorrente|recorrencia|parcelad[oa]|parcelas|fix[oa]|mensal|todo mes|toda semana|todo ano)\b|\b\d+\s*x\b/.test(
    String(message || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(),
  );
}
