import { addDays } from "./finance-period";

export type FinanceCardSettlement = "pending" | "paid" | null;

export type FinanceBalanceEntry = {
  type: "receita" | "despesa";
  status: string;
  amountCents: number;
  competence: string;
  paymentMethod?: string | null;
  cardSettlement?: FinanceCardSettlement;
  paidAt?: string | null;
  /** Saída da conta que pagou a fatura (extrato/manual), não compra nova. */
  isCardBillPayment?: boolean;
};

export type FinanceBalancePeriod = {
  from: string;
  to: string;
};

export type FinanceCashSummaryPeriod = "today" | "week" | "month" | "all";

export type FinanceBalanceRow = {
  descricao?: string | null;
  tipo: "receita" | "despesa";
  status: string;
  valor_cents: number | string | null;
  competencia: string;
  forma_pagamento?: string | null;
  metadata?: unknown;
  pago_em?: string | null;
};

export type FinanceBalanceTotals = {
  openingBalanceCents: number;
  receivedCents: number;
  spentCents: number;
  cardExpenseCents: number;
  netCents: number;
  availableCents: number;
  pendingIncomeCents: number;
  pendingExpenseCents: number;
  leftoverCents: number;
};

export type FinanceCashSummary = FinanceBalanceTotals & {
  cardPendingCents: number;
};

const cents = (value: number) => (Number.isFinite(value) ? value : 0);

export function isFinancePendingStatus(status: string) {
  return status === "pendente" || status === "atrasado";
}

const foldFinanceText = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/**
 * Pagamento da fatura é transferência conta -> cartão: baixa a dívida do
 * cartão e sai do saldo, mas não é despesa nova nem entra em categoria.
 * A despesa já contou na compra (ex.: mercado no cartão).
 */
export function isFinanceCardBillPayment(input: {
  description?: string | null;
  categoryName?: string | null;
  paymentMethod?: string | null;
  metadata?: unknown;
}): boolean {
  if (input.paymentMethod === "cartao") return false;
  const meta = input.metadata && typeof input.metadata === "object" && !Array.isArray(input.metadata)
    ? (input.metadata as Record<string, unknown>) : null;
  if (meta?.card_bill_payment === true || meta?.kind === "card_bill_payment") return true;
  const desc = foldFinanceText(String(input.description || ""));
  const cat = foldFinanceText(String(input.categoryName || ""));
  if (/\b(pgto|pagamento|pag)\b.*\b(fat|fatura)\b/.test(desc)) return true;
  if (/\bfatura\s+(do\s+)?(cartao|c6|credito)\b/.test(desc)) return true;
  if (/^(cartao de credito|fatura do cartao|pagamento de fatura)$/.test(cat) &&
      /\b(pgto|pagamento|pag|fatura|cartao|c6)\b/.test(desc)) return true;
  return false;
}

export function readFinanceCardSettlement(metadata: unknown): FinanceCardSettlement {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const state = (metadata as Record<string, unknown>).card_settlement;
  return state === "pending" || state === "paid" ? state : null;
}

export function financeBalanceEntryFromRow(row: FinanceBalanceRow): FinanceBalanceEntry {
  return {
    type: row.tipo,
    status: row.status,
    amountCents: Number(row.valor_cents || 0),
    competence: String(row.competencia).slice(0, 10),
    paymentMethod: row.forma_pagamento || null,
    cardSettlement: readFinanceCardSettlement(row.metadata),
    paidAt: row.pago_em || null,
    isCardBillPayment: isFinanceCardBillPayment({
      description: row.descricao,
      paymentMethod: row.forma_pagamento,
      metadata: row.metadata,
    }),
  };
}

export function financeCashSummaryRange(
  period: FinanceCashSummaryPeriod,
  now = new Date(),
): FinanceBalancePeriod {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
  if (period === "today") return { from: today, to: today };
  if (period === "week") return { from: addDays(today, -6), to: today };
  if (period === "month") {
    const last = new Date(`${today.slice(0, 7)}-01T12:00:00`);
    last.setMonth(last.getMonth() + 1, 0);
    return { from: `${today.slice(0, 7)}-01`, to: last.toISOString().slice(0, 10) };
  }
  return { from: "0001-01-01", to: today };
}

export function financeCardTransactionMetadata(
  type: string,
  paymentMethod: string | null | undefined,
  metadata: Record<string, unknown> = {},
) {
  if (type !== "despesa" || paymentMethod !== "cartao") return metadata;
  return { ...metadata, card_settlement: "pending" as const };
}

/**
 * O saldo bancário usa a data em que o dinheiro saiu, não a competência da compra.
 * Compras marcadas como pendentes de quitação do cartão só viram saída no clique de pagar.
 * Linhas antigas sem marcador preservam a interpretação anterior.
 */
export function getFinanceCashDate(entry: FinanceBalanceEntry): string | null {
  if (entry.status !== "pago" || entry.cardSettlement === "pending") return null;
  const date = entry.paidAt?.slice(0, 10) || entry.competence;
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

/**
 * Reconciliação conta x cartão, sem apagar nem alterar lançamentos:
 * a saída real do banco é o pagamento da fatura que veio no extrato.
 * Quando depois o usuário marca o cartão como pago, as compras quitadas
 * NÃO podem sair do saldo de novo. Cada pagamento de fatura cobre, em
 * ordem cronológica, compras quitadas com baixa na mesma data ou depois
 * dele; só a parte não coberta (marcar pago sem extrato) vira saída.
 * Retorna o valor de caixa efetivo por índice da lista recebida.
 */
export function financeEffectiveCashAmounts(
  entries: readonly FinanceBalanceEntry[],
): number[] {
  const effective = entries.map((entry) => cents(entry.amountCents));
  const billPayments = entries
    .map((entry, index) => ({ entry, index, date: getFinanceCashDate(entry) }))
    .filter(
      ({ entry, date }) =>
        date != null &&
        entry.type === "despesa" &&
        entry.isCardBillPayment &&
        entry.paymentMethod !== "cartao",
    )
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.index - b.index);
  if (!billPayments.length) return effective;
  const settled = entries
    .map((entry, index) => ({ entry, index, date: getFinanceCashDate(entry) }))
    .filter(
      ({ entry, date }) =>
        date != null &&
        entry.type === "despesa" &&
        entry.paymentMethod === "cartao" &&
        entry.cardSettlement === "paid",
    )
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.index - b.index);
  let billIndex = 0;
  let billRemaining = billPayments[0] ? cents(billPayments[0].entry.amountCents) : 0;
  for (const charge of settled) {
    let uncovered = cents(charge.entry.amountCents);
    while (uncovered > 0 && billIndex < billPayments.length) {
      const bill = billPayments[billIndex];
      // Fatura paga depois da baixa não cobre aquela baixa (pode ser do ciclo seguinte).
      if (String(bill.date) > String(charge.date)) break;
      if (billRemaining <= 0) {
        billIndex += 1;
        billRemaining =
          billIndex < billPayments.length
            ? cents(billPayments[billIndex].entry.amountCents)
            : 0;
        continue;
      }
      const covered = Math.min(uncovered, billRemaining);
      uncovered -= covered;
      billRemaining -= covered;
    }
    effective[charge.index] = uncovered;
  }
  return effective;
}

function sum(entries: FinanceBalanceEntry[], predicate: (entry: FinanceBalanceEntry) => boolean) {
  return entries.filter(predicate).reduce((total, entry) => total + cents(entry.amountCents), 0);
}

/**
 * Separa o caixa realizado do consumo no cartão: gastos são atribuídos à competência da compra,
 * enquanto saldo/entradas/saídas usam a data de pagamento efetiva.
 */
export function calculateFinanceBalance(
  entries: readonly FinanceBalanceEntry[],
  period: FinanceBalancePeriod,
): FinanceBalanceTotals {
  const activeEntries = entries.filter((entry) => entry.status !== "cancelado");
  const effectiveCash = financeEffectiveCashAmounts(activeEntries);
  const effectiveByEntry = new Map(activeEntries.map((entry, index) => [entry, effectiveCash[index]]));
  const cashAmount = (entry: FinanceBalanceEntry) =>
    effectiveByEntry.get(entry) ?? cents(entry.amountCents);
  const openingBalanceCents = activeEntries.reduce((total, entry) => {
    const cashDate = getFinanceCashDate(entry);
    if (!cashDate || cashDate >= period.from) return total;
    return total + (entry.type === "receita" ? cashAmount(entry) : -cashAmount(entry));
  }, 0);
  const periodEntries = activeEntries.filter(
    (entry) => entry.competence >= period.from && entry.competence <= period.to,
  );
  const cashPeriodEntries = activeEntries.filter((entry) => {
    const cashDate = getFinanceCashDate(entry);
    return cashDate != null && cashDate >= period.from && cashDate <= period.to;
  });
  const receivedCents = cashPeriodEntries
    .filter((entry) => entry.type === "receita")
    .reduce((total, entry) => total + cashAmount(entry), 0);
  const spentCents = cashPeriodEntries
    .filter((entry) => entry.type === "despesa")
    .reduce((total, entry) => total + cashAmount(entry), 0);
  const cardExpenseCents = sum(
    periodEntries,
    (entry) => entry.type === "despesa" && entry.paymentMethod === "cartao",
  );
  const pendingIncomeCents = sum(
    periodEntries,
    (entry) => entry.type === "receita" && isFinancePendingStatus(entry.status),
  );
  const pendingExpenseCents = sum(
    periodEntries,
    (entry) =>
      entry.type === "despesa" &&
      isFinancePendingStatus(entry.status) &&
      !(entry.paymentMethod === "cartao" && entry.cardSettlement === "pending"),
  );
  const netCents = receivedCents - spentCents;
  const availableCents = openingBalanceCents + netCents;

  return {
    openingBalanceCents,
    receivedCents,
    spentCents,
    cardExpenseCents,
    netCents,
    availableCents,
    pendingIncomeCents,
    pendingExpenseCents,
    leftoverCents: availableCents + pendingIncomeCents - pendingExpenseCents,
  };
}

export function summarizeFinanceCash(
  entries: readonly FinanceBalanceEntry[],
  period: FinanceBalancePeriod,
): FinanceCashSummary {
  const totals = calculateFinanceBalance(entries, period);
  // A fatura permanece aberta entre competências até o usuário confirmar a quitação.
  const cardPendingCents = entries
    .filter(
      (entry) =>
        entry.status !== "cancelado" &&
        entry.type === "despesa" &&
        entry.cardSettlement === "pending",
    )
    .reduce((total, entry) => total + cents(entry.amountCents), 0);
  return { ...totals, cardPendingCents };
}

export type FinancePageResult<T> = {
  data: T[] | null;
  error: { message: string } | null;
};

/** Lê todas as páginas de uma consulta Supabase ordenada de forma estável. */
export async function loadFinanceRows<T>(
  buildPage: (range: { from: number; to: number }) => PromiseLike<FinancePageResult<T>>,
  pageSize = 1000,
): Promise<T[]> {
  if (!Number.isSafeInteger(pageSize) || pageSize <= 0) {
    throw new Error("Tamanho de página inválido.");
  }

  const rows: T[] = [];
  for (let page = 0; ; page += 1) {
    const result = await buildPage({
      from: page * pageSize,
      to: page * pageSize + pageSize - 1,
    });
    if (result.error) throw new Error(result.error.message);
    const pageRows = result.data || [];
    rows.push(...pageRows);
    if (pageRows.length < pageSize) return rows;
  }
}
