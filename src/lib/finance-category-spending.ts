// Agregação consolidada de gastos por categoria (aba inicial).
//
// Regra única, usada pelo painel real e pela demonstração:
// - só despesas realizadas: tipo "despesa", status diferente de "cancelado",
//   e (status "pago" OU compra no cartão ainda não quitada);
// - todos os meios de pagamento juntos (cartão, Pix, dinheiro, transferência,
//   boleto...), sem separar as fatias por forma;
// - pela data da compra (competência), dentro do período selecionado;
// - receitas nunca entram; lançamentos antigos não são reclassificados.
// O gráfico consolidado da aba Cartão usa a mesma regra no fluxo normal:
// compras no cartão são registradas com status "pago" + cartão pendente, por
// isso entram tanto na consulta dele (status "pago") quanto aqui. A única
// diferença é que aqui também conta a compra no cartão registrada como
// "pendente" (pagamento a prazo informado no cadastro), que a consulta do
// cartão, filtrada só por status "pago", não alcança.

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

/** Verdadeiro quando o lançamento conta no total de gastos por categoria. */
export function isCountedCategoryExpense(entry: FinanceCategorySpendingEntry): boolean {
  if (entry.type !== "despesa") return false;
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
  for (const entry of entries) {
    if (!isCountedCategoryExpense(entry)) continue;
    const date = entry.date.slice(0, 10);
    if (date < period.from || date > period.to) continue;
    const id = entry.categoryId || UNCATEGORIZED_ID;
    const name = entry.categoryName || "Sem categoria";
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
      categoryId: id,
      categoryName: name,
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
 * Prepara as fatias do gráfico: as maiores categorias, e o restante agrupado
 * em "Outras" quando houver mais categorias do que o limite. A soma das
 * fatias é sempre igual ao total — nada fica escondido fora do gráfico.
 */
export function groupCategorySpendingForChart(
  categories: readonly FinanceCategorySpending[],
  maxShown: number = FINANCE_CATEGORY_CHART_MAX_SLICES,
): { totalCents: number; entries: FinanceCategoryChartEntry[] } {
  const totalCents = categories.reduce((total, category) => total + category.amountCents, 0);
  if (categories.length <= maxShown) {
    return {
      totalCents,
      entries: categories.map((category) => ({ ...category, categoryIds: [category.id] })),
    };
  }
  const shown = categories.slice(0, maxShown);
  const rest = categories.slice(maxShown);
  const othersItems = rest.flatMap((category) => category.items).sort(byNewestFirst);
  const othersAmountCents = rest.reduce((total, category) => total + category.amountCents, 0);
  return {
    totalCents,
    entries: [
      ...shown.map((category) => ({ ...category, categoryIds: [category.id] })),
      {
        id: OTHERS_CATEGORY_ID,
        name: OTHERS_CATEGORY_NAME,
        color: "#94A3B8",
        amountCents: othersAmountCents,
        share: totalCents ? Math.round((othersAmountCents / totalCents) * 100) : 0,
        items: othersItems,
        categoryIds: rest.map((category) => category.id),
      },
    ],
  };
}
