/* eslint-disable @typescript-eslint/no-explicit-any */
import { counterpartyKey, findTransactionPreferences, type FinanceHistoryRow } from "./finance-transaction-learning";
import type { LocalFinanceCategory } from "./finance-local-parse";

/** Company AND author scope; read-only and best-effort. No additional storage. */
export async function loadFinanceLearningHistory(db: any, companyId: string, userId: string): Promise<FinanceHistoryRow[]> {
  if (!companyId || !userId) return [];
  try {
    const result = await db.from("fin_lancamento")
      .select("id,created_at,descricao,categoria_id,tipo,forma_pagamento,status")
      .eq("company_id", companyId)
      .eq("created_by", userId)
      .neq("status", "cancelado")
      .order("created_at", { ascending: false })
      .limit(500);
    return result.error ? [] : result.data || [];
  } catch {
    return [];
  }
}

/** Indexed normalized counterpart searches older records beyond the recent window. */
export async function loadOlderFinanceLearningHistory(
  db: any, companyId: string, userId: string, summary: string | null | undefined, type: "receita" | "despesa",
): Promise<FinanceHistoryRow[]> {
  const key = counterpartyKey(summary);
  if (!companyId || !userId || !key || !summary?.trim()) return [];
  // Indexed all-time normalized history uses the same author/tenant scope.
  // The JS matcher independently validates every result. Old installs retain
  // their exact-description fallback until the migration is available.
  try {
    if (typeof db.rpc === "function") {
      const result = await db.rpc("find_finance_learning_history", {
        _company_id: companyId, _user_id: userId, _kind: type, _key: key,
      });
      if (!result.error) return result.data || [];
    }
  } catch { /* fall back to the previous query */ }
  try {
    // Escape SQL LIKE wildcards: this is an exact case-insensitive description match.
    const pattern = summary.trim().replace(/[\\%_]/g, "\\$&");
    const result = await db.from("fin_lancamento")
      .select("id,created_at,descricao,categoria_id,tipo,forma_pagamento,status")
      .eq("company_id", companyId)
      .eq("created_by", userId)
      .eq("tipo", type)
      .neq("status", "cancelado")
      .ilike("descricao", pattern)
      .order("created_at", { ascending: false })
      .limit(500);
    return result.error ? [] : result.data || [];
  } catch {
    return [];
  }
}

export async function lookupFinancePreferences(
  db: any, companyId: string, userId: string, history: readonly FinanceHistoryRow[],
  summary: string | null | undefined, type: "receita" | "despesa", categories: readonly LocalFinanceCategory[],
) {
  const older = counterpartyKey(summary)
    ? await loadOlderFinanceLearningHistory(db, companyId, userId, summary, type)
    : [];
  return findTransactionPreferences([...history, ...older], summary, type, categories);
}
