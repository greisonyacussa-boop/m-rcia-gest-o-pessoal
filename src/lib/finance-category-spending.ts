// Agregação consolidada de gastos por categoria (aba inicial).
//
// Regra única, usada pelo painel real e pela demonstração:
// - só despesas realizadas: tipo "despesa", status diferente de "cancelado",
//   e (status "pago" OU compra no cartão ainda não quitada);
// - todos os meios de pagamento juntos (cartão, Pix, dinheiro, transferência,
//   boleto...), sem separar as fatias por forma;
// - pela data da compra (competência), dentro do período selecionado;
// - receitas nunca entram; lançamentos antigos não são reclassificados.
// A aba Cartão usa a mesma regra e o mês selecionado por padrão; o
// histórico completo só aparece quando "Todos os meses" é escolhido.

import { financeCategoryGroupName, financeCategoryGroupId, financeCategoryHierarchyRoots } from "./finance-category-aliases";

export type FinanceCardSettlement = "pending" | "paid" | null;

export type FinanceCategorySpendingEntry = {
  id: string;
  /** Data da compra (competência), em YYYY-MM-DD. */
  date: string;
  description: string;
  categoryId: string | null;
  categoryName: string | null;
  categoryColor: string | null;
  paymentMethod: string | null;
  amountCents: number;
  type: "receita" | "despesa";
  status: string;
  cardSettlement?: FinanceCardSettlement;
  /** Pagamento de fatura: baixa o cartão, não é despesa nem categoria. */
  isCardBillPayment?: boolean;
};

export type FinanceCategorySpendingItem = {
  id: string;
  date: string;
  description: string;
  categoryId: string;
  categoryName: string;
  paymentMethod: string | null;
  amountCents: number;
  cardSettlement: FinanceCardSettlement;
  status: string;
};

export type FinanceCategorySpending = {
  id: string;
  name: string;
  color: string;
  amountCents: number;
  /** Percentual arredondado sobre o total do período. */
  share: number;
  /** Gastos da categoria, do mais recente para o mais antigo. */
  items: FinanceCategorySpendingItem[];
};

export const UNCATEGORIZED_ID = "uncategorized";
export const OTHERS_CATEGORY_ID = "__outras__";
export const OTHERS_CATEGORY_NAME = "Outras";
/** Fatias mostradas no gráfico antes de agrupar o restante em "Outras". */
export const FINANCE_CATEGORY_CHART_MAX_SLICES = 5;

/**
 * Cores de reserva para as fatias do gráfico, usadas só quando a cor da
 * categoria está ausente ou repetida — assim cada fatia fica distinguível
 * mesmo com muitas categorias. A cor cadastrada da categoria é sempre
 * preservada quando ela ainda não foi usada por outra fatia.
 */
export const FINANCE_CATEGORY_CHART_PALETTE = [
  "#8B5CF6",
  "#3B82F6",
  "#10B981",
  "#F59E0B",
  "#F43F5E",
  "#14B8A6",
  "#F97316",
  "#84CC16",
  "#6366F1",
  "#EC4899",
  "#06B6D4",
  "#A855F7",
] as const;

/**
 * Garante uma cor distinta por fatia, preservando a cor da categoria quando
 * possível. Categorias sem cor cadastrada (cinza padrão) ou com a mesma cor
 * de outra fatia recebem a próxima cor livre da paleta, em ordem.
 */
export function ensureDistinctChartColors<T extends { color: string }>(
  entries: readonly T[],
): (T & { color: string })[] {
  const used = new Set<string>();
  let paletteIndex = 0;
  return entries.map((entry) => {
    const wanted = entry.color.trim().toLowerCase();
    if (wanted && !used.has(wanted)) {
      used.add(wanted);
      return { ...entry, color: entry.color };
    }
    // Procura uma cor livre na paleta, no máximo uma volta completa: com
    // mais categorias do que cores na paleta, as cores voltam a se repetir
    // (a legenda continua distinguindo cada categoria pelo nome e valor).
    let color =
      FINANCE_CATEGORY_CHART_PALETTE[paletteIndex % FINANCE_CATEGORY_CHART_PALETTE.length];
    paletteIndex += 1;
    for (
      let attempt = 0;
      attempt < FINANCE_CATEGORY_CHART_PALETTE.length && used.has(color.toLowerCase());
      attempt += 1
    ) {
      color = FINANCE_CATEGORY_CHART_PALETTE[paletteIndex % FINANCE_CATEGORY_CHART_PALETTE.length];
      paletteIndex += 1;
    }
    used.add(color.toLowerCase());
    return { ...entry, color };
  });
}

/** Verdadeiro quando o lançamento conta no total de gastos por categoria. */
export function isCountedCategoryExpense(entry: FinanceCategorySpendingEntry): boolean {
  if (entry.type !== "despesa" || entry.isCardBillPayment) return false;
  if (entry.status === "cancelado") return false;
  // Compra no cartão ainda não quitada conta pela data da compra, mesmo
  // sem ter reduzido o saldo da conta (a baixa só acontece na quitação).
  return entry.status === "pago" || entry.cardSettlement === "pending";
}

function byNewestFirst(
  first: FinanceCategorySpendingItem,
  second: FinanceCategorySpendingItem,
): number {
  return second.date.localeCompare(first.date) || second.id.localeCompare(first.id);
}

/**
 * Agrupa as despesas do período por categoria, somando todos os meios de
 * pagamento juntos. Devolve as categorias ordenadas do maior para o menor
 * gasto, cada uma com o extrato dos seus gastos (mais recente primeiro) e o
 * total do período. A soma dos itens de uma categoria é sempre igual ao
 * total dela, e a soma de todas as categorias é sempre igual ao total.
 */
export function buildCategorySpending(
  entries: readonly FinanceCategorySpendingEntry[],
  period: { from: string; to: string },
): { totalCents: number; categories: FinanceCategorySpending[] } {
  const byId = new Map<string, FinanceCategorySpending>();
  const roots = financeCategoryHierarchyRoots(entries.map(entry => entry.categoryName));
  for (const entry of entries) {
    if (!isCountedCategoryExpense(entry)) continue;
    const date = entry.date.slice(0, 10);
    if (date < period.from || date > period.to) continue;
    const originalId = entry.categoryId || UNCATEGORIZED_ID;
    const originalName = entry.categoryName || "Sem categoria";
    // Categorias parecidas juntas na exibição (Combustível/Automóvel ->
    // Transporte, Alimentação/mercado -> Mercado; iFood separado).
    // Lançamento antigo não é migrado nem apagado.
    const name = entry.categoryId ? financeCategoryGroupName(originalName) : originalName;
    const id = entry.categoryId ? financeCategoryGroupId(originalName, originalId, roots) : originalId;
    const color = entry.categoryColor || "#94A3B8";
    let category = byId.get(id);
    if (!category) {
      category = { id, name, color, amountCents: 0, share: 0, items: [] };
      byId.set(id, category);
    }
    category.amountCents += entry.amountCents;
    category.items.push({
      id: entry.id,
      date,
      description: entry.description,
      categoryId: originalId,
      categoryName: originalName,
      paymentMethod: entry.paymentMethod,
      amountCents: entry.amountCents,
      cardSettlement: entry.cardSettlement ?? null,
      status: entry.status,
    });
  }
  const categories = Array.from(byId.values()).sort(
    (first, second) =>
      second.amountCents - first.amountCents || first.name.localeCompare(second.name, "pt-BR"),
  );
  const totalCents = categories.reduce((total, category) => total + category.amountCents, 0);
  for (const category of categories) {
    category.items.sort(byNewestFirst);
    category.share = totalCents ? Math.round((category.amountCents / totalCents) * 100) : 0;
  }
  return { totalCents, categories };
}

export type FinanceCategoryChartEntry = FinanceCategorySpending & {
  /** Categorias reunidas nesta fatia (uma só, exceto em "Outras"). */
  categoryIds: string[];
};

/**
 * Prepara as fatias do gráfico. Por padrão, mostra as maiores categorias e
 * agrupa o restante em "Outras" quando houver mais categorias do que o
 * limite. Com `{ showAll: true }`, mostra todas as categorias
 * individualmente, sem agrupar — cada uma com a sua própria fatia, cor,
 * percentual e extrato. Nos dois casos a soma das fatias é sempre igual ao
 * total, e cada fatia fica com uma cor distinta das demais.
 */
export function groupCategorySpendingForChart(
  categories: readonly FinanceCategorySpending[],
  maxShown: number = FINANCE_CATEGORY_CHART_MAX_SLICES,
  options?: { showAll?: boolean },
): { totalCents: number; entries: FinanceCategoryChartEntry[] } {
  const totalCents = categories.reduce((total, category) => total + category.amountCents, 0);
  const toEntry = (category: FinanceCategorySpending): FinanceCategoryChartEntry => ({
    ...category,
    categoryIds: [category.id],
  });
  if (options?.showAll || categories.length <= maxShown) {
    return {
      totalCents,
      entries: ensureDistinctChartColors(categories.map(toEntry)),
    };
  }
  const shown = categories.slice(0, maxShown);
  const rest = categories.slice(maxShown);
  const othersItems = rest.flatMap((category) => category.items).sort(byNewestFirst);
  const othersAmountCents = rest.reduce((total, category) => total + category.amountCents, 0);
  return {
    totalCents,
    entries: ensureDistinctChartColors([
      ...shown.map(toEntry),
      {
        id: OTHERS_CATEGORY_ID,
        name: OTHERS_CATEGORY_NAME,
        color: "#94A3B8",
        amountCents: othersAmountCents,
        share: totalCents ? Math.round((othersAmountCents / totalCents) * 100) : 0,
        items: othersItems,
        categoryIds: rest.map((category) => category.id),
      },
    ]),
  };
}

export type FinanceCategoryMonthEntry = {
  date: string;
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  amountCents: number;
};

/** Totais por categoria de um único mês (YYYY-MM); "all" = histórico. */
export function buildCategoryTotalsForMonth(
  entries: readonly FinanceCategoryMonthEntry[],
  month: string,
): Array<{ id: string; name: string; color: string; amountCents: number; count: number }> {
  const roots = financeCategoryHierarchyRoots(entries.map(entry => entry.categoryName));
  const totals = new Map<string, { id: string; name: string; color: string; amountCents: number; count: number }>();
  for (const entry of entries) {
    if (month !== "all" && entry.date.slice(0, 7) !== month) continue;
    const name = entry.categoryId && entry.categoryId !== UNCATEGORIZED_ID
      ? financeCategoryGroupName(entry.categoryName) : entry.categoryName;
    const id = entry.categoryId === UNCATEGORIZED_ID ? entry.categoryId
      : financeCategoryGroupId(entry.categoryName, entry.categoryId, roots);
    const current = totals.get(id) || {
      id, name, color: entry.categoryColor, amountCents: 0, count: 0,
    };
    current.amountCents += entry.amountCents;
    current.count += 1;
    totals.set(id, current);
  }
  return Array.from(totals.values()).sort((a, b) => b.amountCents - a.amountCents);
}
