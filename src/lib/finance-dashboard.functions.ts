/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { addDays, daysBetween, isIsoDate, sanitizeRange, toIsoDate, previousFinancePeriod } from "./finance-period";
import {
  calculateFinanceBalance,
  financeBalanceEntryFromRow,
  financeEffectiveCashAmounts,
  financeCardTransactionMetadata,
  getFinanceCashDate,
  isFinanceCardBillPayment,
  loadFinanceRows,
  readFinanceCardSettlement,
  type FinanceBalanceEntry,
  type FinanceCardSettlement,
} from "./finance-balance";
import { buildCategorySpending } from "./finance-category-spending";
import { financeCategoryLearningKey } from "./finance-local-parse";
import { financeCategoryGroupName, foldCategoryName, resolveUnifiedCategoryId } from "./finance-category-aliases";
import { nextRecurrenceDate } from "./finance-recurrence";

export type FinanceDashboardSnapshot = {
  month: string;
  period: { from: string; to: string };
  totals: {
    balanceCents: number;
    openingBalanceCents: number;
    availableCents: number;
    receivedCents: number;
    spentCents: number;
    cardExpenseCents: number;
    cardPendingCents: number;
    categorySpendCents: number;
    netCents: number;
    pendingIncomeCents: number;
    pendingExpenseCents: number;
    projectedCents: number;
    leftoverCents: number;
  };
  comparison?: { period: { from: string; to: string }; receivedCents: number; spentCents: number; cardExpenseCents: number };
  forecast?: Array<{ days: number; date: string; incomeCents: number; expenseCents: number; cardCents?: number; undatedCardCents?: number; balanceCents: number }>;
  cashflow: Array<{
    date: string;
    label: string;
    incomeCents: number;
    expenseCents: number;
    cardExpenseCents: number;
    netCents: number;
  }>;
  categories: Array<{
    id: string;
    name: string;
    color: string;
    amountCents: number;
    share: number;
    /** Gastos da categoria no período, do mais recente para o mais antigo. */
    items: Array<{
      id: string;
      date: string;
      description: string;
      categoryId: string;
      categoryName: string;
      paymentMethod: string | null;
      amountCents: number;
      cardSettlement: FinanceCardSettlement;
      status: string;
    }>;
  }>;
  /** Categorias ativas para editar a categoria de um lançamento na tela. */
  categoryOptions: Array<{ id: string; name: string; color: string | null; type: string }>;
  budgets: Array<{
    id: string;
    categoryId: string;
    name: string;
    color: string;
    limitCents: number;
    spentCents: number;
    percentage: number;
  }>;
  accounts: Array<{
    id: string;
    name: string;
    institution: string | null;
    type: string;
    balanceCents: number;
    color: string;
  }>;
  cards: Array<{
    id: string;
    name: string;
    lastFour: string | null;
    color: string;
    limitCents: number | null;
    invoiceCents: number;
    dueDate: string | null;
  }>;
  goals: Array<{
    id: string;
    name: string;
    targetCents: number;
    savedCents: number;
    deadline: string | null;
    color: string;
    percentage: number;
  }>;
  upcoming: Array<{
    id: string;
    description: string;
    type: "receita" | "despesa";
    amountCents: number;
    dueDate: string;
    status: string;
  }>;
  latest: Array<{
    id: string;
    description: string;
    type: "receita" | "despesa";
    amountCents: number;
    date: string;
    status: string;
    cardSettlement?: FinanceCardSettlement;
    category: string | null;
    categoryColor: string | null;
    source: string;
  }>;
  insight: { title: string; body: string; tone: "positive" | "attention" | "neutral" };
};

export type FinanceCalendarItem = {
  id: string;
  date: string;
  title: string;
  amountCents: number;
  type: "receita" | "despesa";
  status: string;
  cardSettlement?: FinanceCardSettlement;
  recurring: boolean;
};

/** Linha detalhada do extrato (Movimentações). */
export type FinanceTransactionDetail = {
  id: string;
  date: string;
  occurredDate?: string | null;
  time: string | null;
  type: "receita" | "despesa";
  description: string;
  merchant: string | null;
  category: string | null;
  categoryId?: string | null;
  categoryColor: string | null;
  amountCents: number;
  paymentMethod: string | null;
  account: string | null;
  card: string | null;
  cardLinked?: boolean;
  source: string;
  hasAttachment: boolean;
  status: string;
  dueDate: string | null;
  paidAt: string | null;
  cardSettlement?: FinanceCardSettlement;
  note: string | null;
  originalInput: string | null;
  installment: string | null;
};

/** Item do calendário de Planejamento. */
export type FinancePlannerItem = {
  id: string;
  date: string;
  time: string | null;
  title: string;
  amountCents: number;
  type: "receita" | "despesa";
  status: string;
  cardSettlement?: FinanceCardSettlement;
  kind: "movimentacao" | "conta" | "recorrencia";
  recurring: boolean;
  category: string | null;
  paymentMethod: string | null;
  source: string | null;
  note: string | null;
};

function monthBounds(reference = new Date()) {
  const year = reference.getFullYear();
  const month = reference.getMonth();
  return {
    key: `${year}-${String(month + 1).padStart(2, "0")}`,
    start: toIsoDate(new Date(year, month, 1)),
    end: toIsoDate(new Date(year, month + 1, 0)),
  };
}

const cents = (value: unknown) => Number(value || 0);

function timeOf(value: unknown): string | null {
  if (!value || typeof value !== "string") return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  // ocorrido_em sem hora real é gravado como 12:00 UTC; não mostre hora inventada.
  if (/T12:00:00(\.000)?(Z|\+00:00)$/.test(value)) return null;
  return date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  });
}

async function authorize(context: any, companyId: string) {
  const { requireCompanyMemberAccess } = await import("./company-admin-access.server");
  const access = await requireCompanyMemberAccess(context.supabase, context.userId, companyId);
  const { assertCompanyOperational } = await import("./plan-limits.server");
  await assertCompanyOperational(companyId, { superAdminBypass: access.isSuperAdmin });
}

export const getFinanceDashboard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      companyId: string;
      month?: string | null;
      from?: string | null;
      to?: string | null;
    }) => {
      const companyId = String(input?.companyId || "").trim();
      if (!companyId) throw new Error("Conta não informada.");
      const month = input?.month && /^\d{4}-\d{2}$/.test(input.month) ? input.month : null;
      const range = sanitizeRange(input?.from, input?.to);
      return { companyId, month, range };
    },
  )
  .handler(async ({ context, data }): Promise<FinanceDashboardSnapshot> => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const monthRef = data.month ? new Date(`${data.month}-15T12:00:00`) : new Date();
    const fallback = monthBounds(monthRef);
    const from = data.range?.from ?? fallback.start;
    const to = data.range?.to ?? fallback.end;
    const budgetMonth = from.slice(0, 7);
    const todayIso = toIsoDate(new Date());
    const next14 = addDays(todayIso, 14);

    const { error: seedError } = await (context.supabase as any).rpc(
      "seed_finance_personal_categories",
      { _company_id: data.companyId },
    );
    if (seedError) throw new Error(seedError.message);

    const [
      transactions,
      historicalTransactions,
      upcomingRows,
      accounts,
      categories,
      budgets,
      cards,
      invoices,
      goals,
      forecastRows,
    ] = await Promise.all([
      loadFinanceRows<any>(({ from: pageFrom, to: pageTo }) =>
        db
          .from("fin_lancamento")
          .select(
            "id,tipo,descricao,valor_cents,status,vencimento,pago_em,competencia,categoria_id,conta_id,forma_pagamento,metadata,fonte,created_at",
          )
          .eq("company_id", data.companyId)
          .neq("status", "cancelado")
          .gte("competencia", from)
          .lte("competencia", to)
          .order("competencia", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(pageFrom, pageTo),
      ),
      loadFinanceRows<any>(({ from: pageFrom, to: pageTo }) =>
        db
          .from("fin_lancamento")
          .select(
            "id,tipo,descricao,valor_cents,status,competencia,pago_em,conta_id,forma_pagamento,metadata,created_at",
          )
          .eq("company_id", data.companyId)
          .eq("status", "pago")
          // Inclui pagamentos antecipados de competências futuras sem duplicar rows.
          .or(`competencia.lt.${from},and(competencia.gt.${to},pago_em.lte.${to})`)
          .order("competencia", { ascending: true })
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(pageFrom, pageTo),
      ),
      db
        .from("fin_lancamento")
        .select("id,tipo,descricao,valor_cents,status,vencimento")
        .eq("company_id", data.companyId)
        .in("status", ["pendente", "atrasado"])
        .lte("vencimento", next14)
        .order("vencimento")
        .limit(8),
      db
        .from("fin_conta")
        .select("id,nome,instituicao,tipo,saldo_cents,cor")
        .eq("company_id", data.companyId)
        .eq("ativo", true)
        .order("nome"),
      db.from("fin_categoria").select("id,nome,tipo,cor,ativo").eq("company_id", data.companyId),
      db
        .from("fin_orcamento")
        .select("id,categoria_id,limite_cents,competencia")
        .eq("company_id", data.companyId)
        .eq("competencia", `${budgetMonth}-01`),
      db
        .from("fin_cartao")
        .select("id,nome,ultimos_quatro,cor,limite_cents")
        .eq("company_id", data.companyId)
        .eq("ativo", true),
      db
        .from("fin_fatura")
        .select("id,cartao_id,total_cents,vencimento_em,status")
        .eq("company_id", data.companyId)
        .in("status", ["aberta", "fechada", "atrasada"]),
      db
        .from("fin_meta")
        .select("id,nome,objetivo_cents,acumulado_cents,prazo,cor,status")
        .eq("company_id", data.companyId)
        .eq("status", "ativa")
        .order("created_at"),
      loadFinanceRows<any>(({ from: pageFrom, to: pageTo }) =>
      db.from("fin_lancamento")
        .select("id,tipo,descricao,valor_cents,status,competencia,pago_em,vencimento,forma_pagamento,metadata")
        .eq("company_id", data.companyId)
        .neq("status", "cancelado")
        .order("id").range(pageFrom, pageTo),
    ),
    ]);

    const failed = [upcomingRows, accounts, categories, budgets, cards, invoices, goals].find(
      (result) => result.error,
    )?.error;
    if (failed) throw new Error(failed.message);

    // Projeção independente do filtro mensal, com saldo realizado até hoje.
    const forecastEntries = forecastRows.map(financeBalanceEntryFromRow);
    const forecastCash = financeEffectiveCashAmounts(forecastEntries);
    const todayBalance = forecastEntries.reduce((sum, entry, index) => {
      const date = getFinanceCashDate(entry);
      return date && date <= todayIso
        ? sum + (entry.type === "receita" ? forecastCash[index] : -forecastCash[index])
        : sum;
    }, 0);
    // A fonte de verdade da quitação é card_settlement, não o status da compra.
    // Não somar fin_fatura aos lançamentos: pode representar a mesma dívida.
    const forecast = [30, 60, 90].map(days => {
      const date = addDays(todayIso, days);
      let incomeCents = 0, expenseCents = 0, cardCents = 0, undatedCardCents = 0;
      for (const row of forecastRows) {
        const settlement = readFinanceCardSettlement(row.metadata);
        if (row.tipo === "despesa" && row.forma_pagamento === "cartao" && settlement === "pending") {
          const due = String(row.vencimento || "").slice(0, 10);
          if (!isIsoDate(due)) undatedCardCents += cents(row.valor_cents);
          else if (due <= date) cardCents += cents(row.valor_cents);
          continue;
        }
        if (settlement === "paid" || !["pendente", "atrasado"].includes(row.status)) continue;
        const due = String(row.vencimento || row.competencia || "").slice(0, 10);
        if (!isIsoDate(due) || due > date) continue;
        if (row.tipo === "receita") incomeCents += cents(row.valor_cents);
        else if (row.tipo === "despesa" && row.forma_pagamento !== "cartao") expenseCents += cents(row.valor_cents);
      }
      return { days, date, incomeCents, expenseCents, cardCents, undatedCardCents, balanceCents: todayBalance + incomeCents - expenseCents - cardCents };
    });

    const rows = transactions;
    const balanceEntries: FinanceBalanceEntry[] = [...historicalTransactions, ...rows].map(
      financeBalanceEntryFromRow,
    );
    const calculatedBalance = calculateFinanceBalance(balanceEntries, { from, to });
    const {
      receivedCents,
      spentCents,
      cardExpenseCents,
      netCents,
      openingBalanceCents,
      availableCents,
      pendingIncomeCents,
      pendingExpenseCents,
      leftoverCents,
    } = calculatedBalance;
    const balanceCents = (accounts.data || []).reduce(
      (sum: number, row: any) => sum + cents(row.saldo_cents),
      0,
    );

    const categoryById = new Map((categories.data || []).map((row: any) => [row.id, row] as const));
    // Gastos por categoria, todos os meios juntos (cartão, Pix, dinheiro...),
    // no período selecionado — mesma regra do gráfico consolidado da aba
    // Cartão, com o extrato de cada categoria junto.
    const categorySpending = buildCategorySpending(
      rows.map((row: any) => {
        const category = categoryById.get(row.categoria_id) as any;
        return {
          id: String(row.id),
          date: String(row.competencia || "").slice(0, 10),
          description: String(row.descricao || "Despesa"),
          categoryId: row.categoria_id || null,
          categoryName: category?.nome || null,
          categoryColor: category?.cor || null,
          paymentMethod: row.forma_pagamento || null,
          amountCents: cents(row.valor_cents),
          type: row.tipo,
          status: row.status,
          cardSettlement: readFinanceCardSettlement(row.metadata),
          isCardBillPayment: isFinanceCardBillPayment({
            description: row.descricao,
            categoryName: category?.nome,
            paymentMethod: row.forma_pagamento,
            metadata: row.metadata,
          }),
        };
      }),
      { from, to },
    );
    const categorySpend = new Map<string, number>();
    for (const group of categorySpending.categories) {
      for (const item of group.items) {
        categorySpend.set(item.categoryId, (categorySpend.get(item.categoryId) || 0) + item.amountCents);
      }
    }
    const categoryTotalSpendCents = categorySpending.totalCents;
    const cardPendingCents = forecastRows.reduce(
      (total: number, row: any) =>
        row.tipo === "despesa" &&
        row.forma_pagamento === "cartao" &&
        readFinanceCardSettlement(row.metadata) === "pending"
          ? total + cents(row.valor_cents)
          : total,
      0,
    );
    const categoryList = categorySpending.categories;

    const totalDays = daysBetween(from, to) + 1;
    const byDay = new Map<string, { income: number; expense: number; cardExpense: number }>();
    rows
      .filter((row: any) => row.tipo === "despesa" && row.forma_pagamento === "cartao")
      .forEach((row: any) => {
        const key = String(row.competencia).slice(0, 10);
        const entry = byDay.get(key) || { income: 0, expense: 0, cardExpense: 0 };
        entry.cardExpense += cents(row.valor_cents);
        byDay.set(key, entry);
      });
    const balanceCash = financeEffectiveCashAmounts(
      balanceEntries.filter((entry) => entry.status !== "cancelado"),
    );
    let balanceCashIndex = 0;
    balanceEntries.forEach((entry) => {
      const effective =
        entry.status !== "cancelado" ? balanceCash[balanceCashIndex++] : cents(entry.amountCents);
      const date = getFinanceCashDate(entry);
      if (!date || date < from || date > to) return;
      const daily = byDay.get(date) || { income: 0, expense: 0, cardExpense: 0 };
      if (entry.type === "receita") daily.income += effective;
      else daily.expense += effective;
      byDay.set(date, daily);
    });
    const cashflow = Array.from({ length: totalDays }, (_, index) => {
      const date = addDays(from, index);
      const entry = byDay.get(date) || { income: 0, expense: 0, cardExpense: 0 };
      return {
        date,
        label: `${date.slice(8, 10)}/${date.slice(5, 7)}`,
        incomeCents: entry.income,
        expenseCents: entry.expense,
        cardExpenseCents: entry.cardExpense,
        netCents: entry.income - entry.expense,
      };
    });

    const budgetList = (budgets.data || []).map((row: any) => {
      const category = categoryById.get(row.categoria_id) as any;
      const spent = category?.nome && !category.nome.includes(" › ")
        ? categorySpending.categories.filter(group =>
            foldCategoryName(group.name) === foldCategoryName(financeCategoryGroupName(category.nome))
          ).reduce((sum, group) => sum + group.amountCents, 0)
        : categorySpend.get(row.categoria_id) || 0;
      const limit = cents(row.limite_cents);
      return {
        id: row.id,
        categoryId: row.categoria_id,
        name: category?.nome || "Categoria",
        color: category?.cor || "#7C3AED",
        limitCents: limit,
        spentCents: spent,
        percentage: limit ? Math.round((spent / limit) * 100) : 0,
      };
    });

    const invoiceByCard = new Map(
      (invoices.data || []).map((row: any) => [row.cartao_id, row] as const),
    );
    const topCategory = categoryList[0];
    const projectedCents = leftoverCents;
    const insight = topCategory
      ? {
          title: `${topCategory.name} lidera seus gastos`,
          body: `${topCategory.share}% dos gastos do período estão nessa categoria. Peça à MárcIA para comparar com outros períodos.`,
          tone: topCategory.share >= 40 ? ("attention" as const) : ("neutral" as const),
        }
      : leftoverCents >= 0
        ? {
            title: "Sua visão financeira está pronta para começar",
            body: "Registre o primeiro gasto por voz, texto ou foto. A visão do mês se atualiza automaticamente.",
            tone: "positive" as const,
          }
        : {
            title: "Há mais compromissos do que entradas no período",
            body: "Revise as próximas contas com a MárcIA antes de assumir uma nova despesa.",
            tone: "attention" as const,
          };

    const comparisonPeriod = previousFinancePeriod({ from, to });
    const previousBalance = calculateFinanceBalance(forecastRows.map(financeBalanceEntryFromRow), comparisonPeriod);
    return {
      month: budgetMonth,
      period: { from, to },
      comparison: { period: comparisonPeriod, receivedCents: previousBalance.receivedCents, spentCents: previousBalance.spentCents, cardExpenseCents: previousBalance.cardExpenseCents },
      totals: {
        balanceCents,
        openingBalanceCents,
        availableCents,
        receivedCents,
        spentCents,
        cardExpenseCents,
        cardPendingCents,
        categorySpendCents: categoryTotalSpendCents,
        netCents,
        pendingIncomeCents,
        pendingExpenseCents,
        projectedCents,
        leftoverCents,
      },
      forecast,
      cashflow,
      categories: categoryList,
      categoryOptions: (categories.data || [])
        .filter((row: any) => row.ativo !== false)
        .map((row: any) => ({ id: row.id, name: row.nome, color: row.cor ?? null, type: row.tipo }))
        .sort((a: any, b: any) => a.name.localeCompare(b.name, "pt-BR")),
      budgets: budgetList,
      accounts: (accounts.data || []).map((row: any) => ({
        id: row.id,
        name: row.nome,
        institution: row.instituicao,
        type: row.tipo,
        balanceCents: cents(row.saldo_cents),
        color: row.cor,
      })),
      cards: (cards.data || []).map((row: any) => {
        const invoice: any = invoiceByCard.get(row.id);
        return {
          id: row.id,
          name: row.nome,
          lastFour: row.ultimos_quatro,
          color: row.cor,
          limitCents: row.limite_cents == null ? null : cents(row.limite_cents),
          invoiceCents: cents(invoice?.total_cents),
          dueDate: invoice?.vencimento_em || null,
        };
      }),
      goals: (goals.data || []).map((row: any) => ({
        id: row.id,
        name: row.nome,
        targetCents: cents(row.objetivo_cents),
        savedCents: cents(row.acumulado_cents),
        deadline: row.prazo,
        color: row.cor,
        percentage: cents(row.objetivo_cents)
          ? Math.min(
              100,
              Math.round((cents(row.acumulado_cents) / cents(row.objetivo_cents)) * 100),
            )
          : 0,
      })),
      upcoming: (upcomingRows.data || []).map((row: any) => ({
        id: row.id,
        description: row.descricao,
        type: row.tipo,
        amountCents: cents(row.valor_cents),
        dueDate: row.vencimento,
        status: row.status,
      })),
      latest: rows.slice(0, 8).map((row: any) => {
        const category = categoryById.get(row.categoria_id) as any;
        return {
          id: row.id,
          description: row.descricao,
          type: row.tipo,
          amountCents: cents(row.valor_cents),
          date: row.competencia,
          status: row.status,
          cardSettlement: readFinanceCardSettlement(row.metadata),
          category: category?.nome || null,
          categoryColor: category?.cor || null,
          source: row.fonte || "manual",
        };
      }),
      insight,
    };
  });

export const listFinanceTransactions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { companyId: string; from: string; to: string }) => {
    const companyId = String(input?.companyId || "").trim();
    if (!companyId) throw new Error("Conta não informada.");
    const range = sanitizeRange(input?.from, input?.to);
    if (!range) throw new Error("Período inválido.");
    return { companyId, ...range };
  })
  .handler(
    async ({
      context,
      data,
    }): Promise<{
      items: FinanceTransactionDetail[];
      categories: Array<{ id: string; name: string; color: string; type: string; active: boolean }>;
      accounts: Array<{ id: string; name: string }>;
      unpaidCardCents: number;
      unpaidCardCount: number;
    }> => {
      await authorize(context, data.companyId);
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const db = supabaseAdmin as any;
      const [rows, categories, accounts, cards, unpaidCardRows] = await Promise.all([
        db
          .from("fin_lancamento")
          .select(
            "id,tipo,descricao,estabelecimento,valor_cents,status,vencimento,pago_em,competencia,ocorrido_em,categoria_id,conta_id,cartao_id,fatura_id,forma_pagamento,metadata,fonte,anexo_url,observacao,original_input,parcela_numero,parcela_total,created_at",
          )
          .eq("company_id", data.companyId)
          .neq("status", "cancelado")
          .gte("competencia", data.from)
          .lte("competencia", data.to)
          .order("competencia", { ascending: false })
          .order("created_at", { ascending: false })
          .limit(2000),
        db
          .from("fin_categoria")
          .select("id,nome,tipo,cor,ativo")
          .eq("company_id", data.companyId)
          .order("nome"),
        db
          .from("fin_conta")
          .select("id,nome")
          .eq("company_id", data.companyId)
          .eq("ativo", true)
          .order("nome"),
        db.from("fin_cartao").select("id,nome,ultimos_quatro").eq("company_id", data.companyId),
        loadFinanceRows<any>(({ from, to }) =>
          db
            .from("fin_lancamento")
            .select("id,valor_cents,created_at")
            .eq("company_id", data.companyId)
            .eq("tipo", "despesa")
            .eq("forma_pagamento", "cartao")
            .eq("metadata->>card_settlement", "pending")
            .neq("status", "cancelado")
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ]);
      const failed = [rows, categories, accounts, cards].find((r) => r.error)?.error;
      if (failed) throw new Error(failed.message);
      const categoryById = new Map((categories.data || []).map((r: any) => [r.id, r] as const));
      const accountById = new Map((accounts.data || []).map((r: any) => [r.id, r] as const));
      const cardById = new Map((cards.data || []).map((r: any) => [r.id, r] as const));
      return {
        items: (rows.data || []).map((row: any): FinanceTransactionDetail => {
          const category = categoryById.get(row.categoria_id) as any;
          const metadata = row.metadata && typeof row.metadata === "object" ? row.metadata : {};
          const account = accountById.get(row.conta_id || metadata.card_paid_account_id) as any;
          const card = cardById.get(row.cartao_id) as any;
          const cardSettlement = readFinanceCardSettlement(row.metadata);
          return {
            id: row.id,
            date: row.competencia,
            occurredDate: typeof row.ocorrido_em === "string" ? row.ocorrido_em.slice(0, 10) : null,
            time: timeOf(row.ocorrido_em) ?? timeOf(row.created_at),
            type: row.tipo,
            description: row.descricao,
            merchant: row.estabelecimento || null,
            category: category?.nome || null,
            categoryId: row.categoria_id || null,
            categoryColor: category?.cor || null,
            amountCents: cents(row.valor_cents),
            paymentMethod: row.forma_pagamento || null,
            account: account?.nome || null,
            card: card
              ? `${card.nome}${card.ultimos_quatro ? ` •${card.ultimos_quatro}` : ""}`
              : null,
            cardLinked: Boolean(row.cartao_id || row.fatura_id || cardSettlement === "paid"),
            cardSettlement,
            source: row.fonte || "manual",
            hasAttachment: Boolean(row.anexo_url),
            status: row.status,
            dueDate: row.vencimento || null,
            paidAt: row.pago_em || null,
            note: row.observacao || null,
            originalInput: row.original_input || null,
            installment:
              row.parcela_total && row.parcela_numero
                ? `${row.parcela_numero}/${row.parcela_total}`
                : null,
          };
        }),
        categories: (categories.data || []).map((r: any) => ({
          id: r.id,
          name: r.nome,
          color: r.cor,
          type: r.tipo,
          active: Boolean(r.ativo),
        })),
        accounts: (accounts.data || []).map((r: any) => ({ id: r.id, name: r.nome })),
        unpaidCardCents: unpaidCardRows.reduce(
          (sum: number, row: any) => sum + cents(row.valor_cents),
          0,
        ),
        unpaidCardCount: unpaidCardRows.length,
      };
    },
  );

function nextOccurrence(date: string, frequency: string, anchorDay?: number): string {
  // Mesmo clamp de fim de mês dos alertas: dia 31 cai no último dia dos
  // meses curtos e volta ao dia 31 (o setMonth puro pulava fevereiro).
  return nextRecurrenceDate(date, frequency, anchorDay);
}

export const getFinancePlanner = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { companyId: string; first: string; last: string }) => {
    const companyId = String(input?.companyId || "").trim();
    if (!companyId) throw new Error("Conta não informada.");
    const range = sanitizeRange(input?.first, input?.last);
    if (!range) throw new Error("Período inválido.");
    return { companyId, first: range.from, last: range.to };
  })
  .handler(async ({ context, data }): Promise<FinancePlannerItem[]> => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const { first, last } = data;
    const [entries, recurrences, categories] = await Promise.all([
      db
        .from("fin_lancamento")
        .select(
          "id,descricao,valor_cents,tipo,status,vencimento,pago_em,competencia,ocorrido_em,categoria_id,forma_pagamento,metadata,fonte,observacao,recorrencia_id",
        )
        .eq("company_id", data.companyId)
        .neq("status", "cancelado")
        .or(
          `and(vencimento.gte.${first},vencimento.lte.${last}),and(competencia.gte.${first},competencia.lte.${last}),and(pago_em.gte.${first},pago_em.lte.${last})`,
        )
        .limit(3000),
      db
        .from("fin_recorrencia")
        .select("id,descricao,valor_cents,tipo,proxima_data,frequencia,termina_em,categoria_id")
        .eq("company_id", data.companyId)
        .eq("ativo", true)
        .lte("proxima_data", last),
      db.from("fin_categoria").select("id,nome").eq("company_id", data.companyId),
    ]);
    const failed = [entries, recurrences, categories].find((r) => r.error)?.error;
    if (failed) throw new Error(failed.message);
    const categoryName = new Map((categories.data || []).map((r: any) => [r.id, r.nome] as const));

    const items: FinancePlannerItem[] = [];
    const recurrenceDates = new Set<string>();
    for (const row of entries.data || []) {
      const cardSettlement = readFinanceCardSettlement(row.metadata);
      const paid = row.status === "pago";
      const date =
        cardSettlement === "pending"
          ? row.competencia
          : paid
            ? row.pago_em || row.competencia
            : row.vencimento;
      if (!date || date < first || date > last) continue;
      if (row.recorrencia_id) recurrenceDates.add(`${row.recorrencia_id}:${date}`);
      items.push({
        id: `entry-${row.id}`,
        date,
        time: paid ? timeOf(row.ocorrido_em) : null,
        title: row.descricao,
        amountCents: cents(row.valor_cents),
        type: row.tipo,
        status: row.status,
        cardSettlement,
        kind: paid ? "movimentacao" : "conta",
        recurring: Boolean(row.recorrencia_id),
        category: (categoryName.get(row.categoria_id) as string) || null,
        paymentMethod: row.forma_pagamento || null,
        source: row.fonte || null,
        note: row.observacao || null,
      });
    }
    for (const row of recurrences.data || []) {
      let date = row.proxima_data as string;
      const anchorDay = Number(String(row.proxima_data).slice(8, 10)) || undefined;
      let guard = 0;
      while (date <= last && guard < 60) {
        guard += 1;
        if (row.termina_em && date > row.termina_em) break;
        if (date >= first && !recurrenceDates.has(`${row.id}:${date}`)) {
          items.push({
            id: `recurrence-${row.id}-${date}`,
            date,
            time: null,
            title: row.descricao,
            amountCents: cents(row.valor_cents),
            type: row.tipo,
            status: "pendente",
            kind: "recorrencia",
            recurring: true,
            category: (categoryName.get(row.categoria_id) as string) || null,
            paymentMethod: null,
            source: "recorrencia",
            note: `Repete ${row.frequencia || "mensal"}`,
          });
        }
        date = nextOccurrence(date, row.frequencia, anchorDay);
      }
    }
    return items.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        String(a.time || "99").localeCompare(String(b.time || "99")),
    );
  });

const PAYMENT_METHODS = new Set(["pix", "cartao", "dinheiro", "transferencia", "boleto", "outro"]);

export const addFinanceTransaction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      companyId: string;
      type: "receita" | "despesa";
      description: string;
      amountCents: number;
      date?: string;
      categoryId?: string | null;
      accountId?: string | null;
      paymentMethod?: string | null;
      merchant?: string | null;
      note?: string | null;
      status?: "pago" | "pendente";
      source?: "manual" | "ia" | "whatsapp";
      originalInput?: string | null;
      aiCommandId?: string | null;
    }) => {
      const companyId = String(input?.companyId || "").trim();
      const description = String(input?.description || "")
        .trim()
        .slice(0, 240);
      const amountCents = Number(input?.amountCents);
      const type = input?.type === "receita" || input?.type === "despesa" ? input.type : null;
      const date = input?.date == null ? null : String(input.date).trim() || null;
      const categoryId = input?.categoryId ? String(input.categoryId).trim() || null : null;
      const accountId = input?.accountId ? String(input.accountId).trim() || null : null;
      const paymentMethod = input?.paymentMethod
        ? String(input.paymentMethod).trim() || null
        : null;
      const cardSettlementPending = type === "despesa" && paymentMethod === "cartao";
      const merchant = input?.merchant ? String(input.merchant).trim().slice(0, 160) || null : null;
      const note = input?.note ? String(input.note).trim().slice(0, 500) || null : null;
      const status =
        input?.status == null
          ? "pago"
          : input.status === "pago" || input.status === "pendente"
            ? input.status
            : null;
      const source =
        input?.source == null
          ? "manual"
          : ["manual", "ia", "whatsapp"].includes(input.source)
            ? input.source
            : null;
      const originalInput = input?.originalInput
        ? String(input.originalInput).trim().slice(0, 1000) || null
        : null;
      const aiCommandId = input?.aiCommandId ? String(input.aiCommandId).trim() || null : null;
      if (!companyId) throw new Error("Conta não informada.");
      if (!type) throw new Error("Tipo de lançamento inválido.");
      if (!description) throw new Error("Descrição não informada.");
      if (!Number.isSafeInteger(amountCents) || amountCents <= 0)
        throw new Error("Informe um valor válido.");
      if (date && !isIsoDate(date)) throw new Error("Data inválida.");
      if (paymentMethod && !PAYMENT_METHODS.has(paymentMethod))
        throw new Error("Forma de pagamento inválida.");
      if (!status) throw new Error("Situação do lançamento inválida.");
      if (!source) throw new Error("Origem do lançamento inválida.");
      return {
        companyId,
        type,
        description,
        amountCents,
        date,
        categoryId,
        accountId: cardSettlementPending ? null : accountId,
        paymentMethod,
        cardSettlementPending,
        merchant,
        note,
        status,
        source,
        originalInput,
        aiCommandId,
      };
    },
  )
  .handler(async ({ context, data }) => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const date =
      data.date ||
      new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

    if (data.categoryId) {
      const { data: category, error: categoryError } = await db
        .from("fin_categoria")
        .select("id,tipo,ativo")
        .eq("id", data.categoryId)
        .eq("company_id", data.companyId)
        .maybeSingle();
      if (categoryError) throw new Error(categoryError.message);
      if (!category || !category.ativo) throw new Error("Escolha uma categoria ativa desta conta.");
      if (category.tipo !== "ambos" && category.tipo !== data.type)
        throw new Error("A categoria não corresponde ao tipo do lançamento.");
    }

    if (data.accountId) {
      const { data: account, error: accountError } = await db
        .from("fin_conta")
        .select("id")
        .eq("id", data.accountId)
        .eq("company_id", data.companyId)
        .eq("ativo", true)
        .maybeSingle();
      if (accountError) throw new Error(accountError.message);
      if (!account) throw new Error("Conta financeira não encontrada ou inativa.");
    }

    const { data: row, error } = await db
      .from("fin_lancamento")
      .insert({
        company_id: data.companyId,
        tipo: data.type,
        descricao: data.description,
        valor_cents: data.amountCents,
        categoria_id: data.categoryId,
        conta_id: data.accountId,
        forma_pagamento: data.paymentMethod,
        metadata: financeCardTransactionMetadata(data.type, data.paymentMethod),
        estabelecimento: data.merchant,
        observacao: data.note,
        status: data.status,
        vencimento: date,
        pago_em: data.cardSettlementPending ? null : data.status === "pago" ? date : null,
        competencia: date,
        ocorrido_em: `${date}T12:00:00.000Z`,
        fonte: data.source,
        original_input: data.originalInput,
        ai_command_id: data.aiCommandId,
        created_by: context.userId,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return row;
  });

export const updateFinanceTransaction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      companyId: string;
      transactionId: string;
      type: "receita" | "despesa";
      description: string;
      amountCents: number;
      date: string;
      categoryId?: string | null;
      paymentMethod?: string | null;
      merchant?: string | null;
      note?: string | null;
    }) => {
      const companyId = String(input?.companyId || "").trim();
      const transactionId = String(input?.transactionId || "").trim();
      const description = String(input?.description || "")
        .trim()
        .slice(0, 240);
      const amountCents = Number(input?.amountCents);
      const date = String(input?.date || "").trim();
      const type = input?.type === "receita" || input?.type === "despesa" ? input.type : null;
      const categoryId = input?.categoryId ? String(input.categoryId).trim() || null : null;
      const paymentMethod = input?.paymentMethod
        ? String(input.paymentMethod).trim() || null
        : null;
      const merchant = input?.merchant ? String(input.merchant).trim().slice(0, 160) || null : null;
      const note = input?.note ? String(input.note).trim().slice(0, 500) || null : null;
      if (!companyId) throw new Error("Conta não informada.");
      if (!transactionId) throw new Error("Lançamento não informado.");
      if (!type) throw new Error("Tipo de lançamento inválido.");
      if (!description) throw new Error("Descrição não informada.");
      if (!Number.isSafeInteger(amountCents) || amountCents <= 0)
        throw new Error("Informe um valor válido.");
      if (!isIsoDate(date)) throw new Error("Data inválida.");
      if (paymentMethod && !PAYMENT_METHODS.has(paymentMethod))
        throw new Error("Forma de pagamento inválida.");
      return {
        companyId,
        transactionId,
        type,
        description,
        amountCents,
        date,
        categoryId,
        paymentMethod,
        merchant,
        note,
      };
    },
  )
  .handler(async ({ context, data }) => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;

    const { data: current, error: currentError } = await db
      .from("fin_lancamento")
      .select(
        "id,status,ocorrido_em,competencia,vencimento,pago_em,categoria_id,conta_id,cartao_id,fatura_id,forma_pagamento,metadata,tipo,valor_cents",
      )
      .eq("id", data.transactionId)
      .eq("company_id", data.companyId)
      .neq("status", "cancelado")
      .maybeSingle();
    if (currentError) throw new Error(currentError.message);
    if (!current) throw new Error("Lançamento não encontrado ou já removido.");
    const cardLinked = Boolean(current.cartao_id || current.fatura_id);
    const cardSettlement = readFinanceCardSettlement(current.metadata);
    const cardAlreadySettled = cardSettlement === "paid";
    if (
      cardSettlement === "pending" &&
      (data.type !== "despesa" || data.paymentMethod !== "cartao")
    ) {
      throw new Error(
        "Este gasto ainda aguarda o pagamento do cartão. Para trocar o tipo ou a forma de pagamento, cancele e registre-o novamente.",
      );
    }
    if (
      (cardLinked || cardAlreadySettled) &&
      (data.amountCents !== cents(current.valor_cents) ||
        data.type !== current.tipo ||
        data.date !== current.competencia ||
        data.paymentMethod !== current.forma_pagamento)
    ) {
      throw new Error(
        cardAlreadySettled
          ? "Este gasto no cartão já foi liquidado. Valor, tipo, competência e forma de pagamento estão bloqueados para preservar o saldo da conta."
          : "Este lançamento está vinculado a uma fatura de cartão. Valor, tipo, competência e forma de pagamento só podem ser alterados pela área do cartão.",
      );
    }

    if (data.categoryId) {
      const { data: category, error: categoryError } = await db
        .from("fin_categoria")
        .select("id,tipo,ativo")
        .eq("id", data.categoryId)
        .eq("company_id", data.companyId)
        .maybeSingle();
      if (categoryError) throw new Error(categoryError.message);
      if (!category) throw new Error("Categoria não encontrada nesta conta.");
      if (category.tipo !== "ambos" && category.tipo !== data.type)
        throw new Error("A categoria não corresponde ao tipo do lançamento.");
      if (!category.ativo && category.id !== current.categoria_id)
        throw new Error("Escolha uma categoria ativa.");
    }

    // Competência, vencimento, pagamento e ocorrência podem ter datas diferentes.
    // Só acompanhe a nova competência quando as datas estavam alinhadas antes da edição.
    const nextDueDate =
      !current.vencimento || current.vencimento === current.competencia
        ? data.date
        : current.vencimento;
    const nextPaidAt =
      current.pago_em && current.pago_em === current.competencia ? data.date : current.pago_em;
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
    }).format(new Date());
    const nextStatus =
      current.status === "atrasado" && nextDueDate && nextDueDate >= today
        ? "pendente"
        : current.status;
    const updates: Record<string, unknown> = {
      tipo: data.type,
      descricao: data.description,
      valor_cents: data.amountCents,
      categoria_id: data.categoryId,
      forma_pagamento: data.paymentMethod,
      estabelecimento: data.merchant,
      observacao: data.note,
      competencia: data.date,
      vencimento: nextDueDate,
      pago_em: nextPaidAt,
      status: nextStatus,
    };
    const nextIsCardPurchase = data.type === "despesa" && data.paymentMethod === "cartao";
    const currentMetadata =
      current.metadata && typeof current.metadata === "object" && !Array.isArray(current.metadata)
        ? { ...current.metadata }
        : {};
    if (nextIsCardPurchase && !cardAlreadySettled) {
      currentMetadata.card_settlement = "pending";
      updates.metadata = currentMetadata;
      updates.conta_id = null;
      updates.pago_em = null;
    } else if (cardSettlement === "pending" && !nextIsCardPurchase) {
      delete currentMetadata.card_settlement;
      updates.metadata = currentMetadata;
    }
    if (
      data.date !== current.competencia &&
      typeof current.ocorrido_em === "string" &&
      current.ocorrido_em.slice(0, 10) === current.competencia
    ) {
      const occurredTime = current.ocorrido_em.match(/T(.+)$/)?.[1] || "12:00:00.000Z";
      updates.ocorrido_em = `${data.date}T${occurredTime}`;
    }
    let updateQuery = db
      .from("fin_lancamento")
      .update(updates)
      .eq("id", data.transactionId)
      .eq("company_id", data.companyId);
    if (cardSettlement === "pending") {
      updateQuery = updateQuery.eq("metadata->>card_settlement", "pending");
    }
    if (!cardLinked) updateQuery = updateQuery.is("cartao_id", null).is("fatura_id", null);
    const { data: updated, error: updateError } = await updateQuery.select("id").maybeSingle();
    if (updateError) throw new Error(updateError.message);
    if (!updated) throw new Error("O lançamento não foi atualizado.");
    return updated;
  });


/**
 * Edita só a categoria de um lançamento (ex.: item "Sem categoria" do
 * extrato importado) e ensina a MárcIA: o lançamento categorizado entra no
 * aprendizado por histórico (remetente/descrição do Pix) usado nas próximas
 * importações e no chat. Outros lançamentos ainda sem categoria com o mesmo
 * remetente/descrição recebem a mesma categoria de uma vez. Nada é apagado;
 * valor, data, conta e cartão não mudam.
 */
export const setFinanceTransactionCategory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { companyId: string; transactionId: string; categoryId?: string | null }) => {
    const companyId = String(input?.companyId || "").trim();
    const transactionId = String(input?.transactionId || "").trim();
    const categoryId = input?.categoryId ? String(input.categoryId).trim() || null : null;
    if (!companyId) throw new Error("Conta não informada.");
    if (!transactionId) throw new Error("Lançamento não informado.");
    return { companyId, transactionId, categoryId };
  })
  .handler(async ({ context, data }) => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const { data: current, error: currentError } = await db
      .from("fin_lancamento")
      .select("id,tipo,descricao,categoria_id,metadata,created_by")
      .eq("id", data.transactionId)
      .eq("company_id", data.companyId)
      .neq("status", "cancelado")
      .maybeSingle();
    if (currentError) throw new Error(currentError.message);
    if (!current) throw new Error("Lançamento não encontrado ou já removido.");

    let categoryName: string | null = null;
    if (data.categoryId) {
      const { data: category, error: categoryError } = await db
        .from("fin_categoria")
        .select("id,nome,tipo,ativo")
        .eq("id", data.categoryId)
        .eq("company_id", data.companyId)
        .maybeSingle();
      if (categoryError) throw new Error(categoryError.message);
      if (!category || !category.ativo) throw new Error("Escolha uma categoria ativa desta conta.");
      if (category.tipo !== "ambos" && category.tipo !== current.tipo)
        throw new Error("A categoria não corresponde ao tipo do lançamento.");
      categoryName = category.nome;
      // Categoria parecida escolhida cai na unificada (ex.: Alimentação ->
      // Mercado, Combustível/Automóvel -> Transporte; iFood separado).
      const { data: allCategories } = await db
        .from("fin_categoria")
        .select("id,nome,tipo")
        .eq("company_id", data.companyId)
        .eq("ativo", true);
      const unifiedId = resolveUnifiedCategoryId(
        data.categoryId,
        (allCategories || []).map((row: any) => ({ id: row.id, name: row.nome, type: row.tipo })),
      );
      if (unifiedId && unifiedId !== data.categoryId) {
        data.categoryId = unifiedId;
        categoryName =
          (allCategories || []).find((row: any) => row.id === unifiedId)?.nome || categoryName;
      }
    }

    const learningKey = financeCategoryLearningKey(
      String(current.metadata?.merchant_original || current.descricao || ""),
    );
    const learnedMetadata = (metadata: any) => ({
      ...(metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : {}),
      category_learning: data.categoryId
        ? { key: learningKey, category_id: data.categoryId, source: "manual_edit", learned_at: new Date().toISOString() }
        : null,
    });

    const { data: updated, error: updateError } = await db
      .from("fin_lancamento")
      .update({ categoria_id: data.categoryId, metadata: learnedMetadata(current.metadata) })
      .eq("id", data.transactionId)
      .eq("company_id", data.companyId)
      .select("id")
      .maybeSingle();
    if (updateError) throw new Error(updateError.message);
    if (!updated) throw new Error("O lançamento não foi atualizado.");

    // Mesmo remetente/descrição ainda sem categoria: aplica junto, para a
    // lista "Sem categoria" limpar de uma vez. Só quem está sem categoria;
    // categoria já escolhida nunca é sobrescrita.
    let alsoUpdated = 0;
    if (data.categoryId && learningKey.length >= 3) {
      const { data: siblings, error: siblingsError } = await db
        .from("fin_lancamento")
        .select("id,descricao,metadata")
        .eq("company_id", data.companyId)
        .eq("tipo", current.tipo)
        .is("categoria_id", null)
        .neq("status", "cancelado")
        .neq("id", data.transactionId)
        .limit(500);
      if (!siblingsError) {
        for (const sibling of siblings || []) {
          const siblingKey = financeCategoryLearningKey(
            String(sibling.metadata?.merchant_original || sibling.descricao || ""),
          );
          if (siblingKey !== learningKey) continue;
          const { error } = await db
            .from("fin_lancamento")
            .update({ categoria_id: data.categoryId, metadata: learnedMetadata(sibling.metadata) })
            .eq("id", sibling.id)
            .eq("company_id", data.companyId)
            .is("categoria_id", null);
          if (!error) alsoUpdated += 1;
        }
      }
    }
    return { id: updated.id, categoryId: data.categoryId, categoryName, alsoUpdated, learningKey };
  });

export const cancelFinanceTransaction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { companyId: string; transactionId: string }) => {
    const companyId = String(input?.companyId || "").trim();
    const transactionId = String(input?.transactionId || "").trim();
    if (!companyId) throw new Error("Conta não informada.");
    if (!transactionId) throw new Error("Lançamento não informado.");
    return { companyId, transactionId };
  })
  .handler(async ({ context, data }) => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const { data: current, error: currentError } = await db
      .from("fin_lancamento")
      .select("id,cartao_id,fatura_id,metadata")
      .eq("id", data.transactionId)
      .eq("company_id", data.companyId)
      .neq("status", "cancelado")
      .maybeSingle();
    if (currentError) throw new Error(currentError.message);
    if (!current) throw new Error("Lançamento não encontrado ou já removido.");
    const cardSettlement = readFinanceCardSettlement(current.metadata);
    if (cardSettlement === "paid") {
      throw new Error(
        "Este gasto no cartão já foi liquidado. O cancelamento exige estornar o pagamento da conta.",
      );
    }
    if (current.cartao_id || current.fatura_id) {
      throw new Error(
        "Este lançamento está vinculado a uma fatura de cartão. Remova-o pela área do cartão para preservar o total da fatura.",
      );
    }
    let cancelQuery = db
      .from("fin_lancamento")
      .update({ status: "cancelado" })
      .eq("id", data.transactionId)
      .eq("company_id", data.companyId)
      .is("cartao_id", null)
      .is("fatura_id", null)
      .neq("status", "cancelado");
    if (cardSettlement === "pending") {
      cancelQuery = cancelQuery.eq("metadata->>card_settlement", "pending");
    }
    const { data: canceled, error } = await cancelQuery.select("id").maybeSingle();
    if (error) throw new Error(error.message);
    if (!canceled)
      throw new Error("O lançamento mudou de estado; atualize a tela e tente novamente.");
    return canceled;
  });

export const finishFinanceOnboarding = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      companyId: string;
      accountName: string;
      balanceCents: number;
      goal: "control" | "save" | "clarity";
    }) => {
      const companyId = String(input?.companyId || "").trim();
      const accountName = String(input?.accountName || "Conta principal")
        .trim()
        .slice(0, 120);
      const balanceCents = Number(input?.balanceCents || 0);
      const goal = ["control", "save", "clarity"].includes(input?.goal) ? input.goal : "control";
      if (!companyId) throw new Error("Conta não informada.");
      if (!Number.isSafeInteger(balanceCents)) throw new Error("Saldo inicial inválido.");
      return {
        companyId,
        accountName: accountName || "Conta principal",
        balanceCents,
        goal,
      };
    },
  )
  .handler(async ({ context, data }) => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;

    const { data: company, error: companyReadError } = await db
      .from("company")
      .select("id,onboarding_completed")
      .eq("id", data.companyId)
      .single();
    if (companyReadError) throw new Error(companyReadError.message);
    if (company?.onboarding_completed) return { completed: true, alreadyCompleted: true };

    const { data: existingAccount, error: accountReadError } = await db
      .from("fin_conta")
      .select("id")
      .eq("company_id", data.companyId)
      .eq("nome", data.accountName)
      .eq("ativo", true)
      .maybeSingle();
    if (accountReadError) throw new Error(accountReadError.message);

    if (!existingAccount) {
      const { error: accountError } = await db.from("fin_conta").insert({
        company_id: data.companyId,
        nome: data.accountName,
        tipo: "corrente",
        fonte: "manual",
        saldo_cents: data.balanceCents,
      });
      if (accountError) throw new Error(accountError.message);
    }

    // This RPC deliberately checks the authenticated actor with auth.uid().
    // Keep the caller-scoped client here; the service-role client has no user
    // identity and would be rejected even after the explicit authorization above.
    const { error: seedError } = await (context.supabase as any).rpc(
      "seed_finance_personal_categories",
      {
        _company_id: data.companyId,
      },
    );
    if (seedError) throw new Error(seedError.message);

    const { error: companyError } = await db
      .from("company")
      .update({
        onboarding_completed: true,
        onboarding_step: 4,
        financeiro_ativo: true,
        finance_profile: { primary_goal: data.goal },
      })
      .eq("id", data.companyId);
    if (companyError) throw new Error(companyError.message);
    return { completed: true, alreadyCompleted: false };
  });

export const getFinanceCalendar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { companyId: string; first: string; last: string }) => {
    const companyId = String(input?.companyId || "").trim();
    const first = String(input?.first || "");
    const last = String(input?.last || "");
    if (!companyId) throw new Error("Conta não informada.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(first) || !/^\d{4}-\d{2}-\d{2}$/.test(last)) {
      throw new Error("Período inválido.");
    }
    return { companyId, first, last };
  })
  .handler(async ({ context, data }): Promise<FinanceCalendarItem[]> => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const [bills, recurrences] = await Promise.all([
      db
        .from("fin_lancamento")
        .select("id,descricao,valor_cents,tipo,status,vencimento,pago_em,competencia,metadata")
        .eq("company_id", data.companyId)
        .neq("status", "cancelado")
        .or(
          `and(vencimento.gte.${data.first},vencimento.lte.${data.last}),and(competencia.gte.${data.first},competencia.lte.${data.last}),and(pago_em.gte.${data.first},pago_em.lte.${data.last})`,
        )
        .order("competencia"),
      db
        .from("fin_recorrencia")
        .select("id,descricao,valor_cents,tipo,proxima_data")
        .eq("company_id", data.companyId)
        .eq("ativo", true)
        .gte("proxima_data", data.first)
        .lte("proxima_data", data.last)
        .order("proxima_data"),
    ]);
    if (bills.error) throw new Error(bills.error.message);
    if (recurrences.error) throw new Error(recurrences.error.message);
    return [
      ...(bills.data || [])
        .map((row: any) => {
          const cardSettlement = readFinanceCardSettlement(row.metadata);
          return {
            id: `bill-${row.id}`,
            date:
              cardSettlement === "pending"
                ? row.competencia
                : row.status === "pago"
                  ? row.pago_em || row.competencia
                  : row.vencimento,
            title: row.descricao,
            amountCents: Number(row.valor_cents || 0),
            type: row.tipo,
            status: row.status,
            cardSettlement,
            recurring: false,
          };
        })
        .filter(
          (item: FinanceCalendarItem) =>
            item.date && item.date >= data.first && item.date <= data.last,
        ),
      ...(recurrences.data || []).map((row: any) => ({
        id: `recurrence-${row.id}`,
        date: row.proxima_data,
        title: row.descricao,
        amountCents: Number(row.valor_cents || 0),
        type: row.tipo,
        status: "programado",
        recurring: true,
      })),
    ].sort((a, b) => a.date.localeCompare(b.date)) as FinanceCalendarItem[];
  });
