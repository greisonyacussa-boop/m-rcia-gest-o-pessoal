/* eslint-disable @typescript-eslint/no-explicit-any */
// Núcleo dos alertas financeiros (vencimento, orçamento e limite de
// cartão): grava na central de avisos e envia push aos aparelhos
// cadastrados. Usado em dois caminhos, com a MESMA chave de dedupe
// (storedAlertKey), então um alerta gerado por um caminho não é
// duplicado pelo outro:
// - ao abrir o app (syncFinanceReminders, com login do usuário);
// - no cron diário da Vercel (syncFinanceRemindersForAllCompanies),
//   para o alerta chegar mesmo com o app fechado.
// Não cria nem altera nenhum lançamento financeiro.

import {
  buildBudgetAlerts,
  buildCardLimitAlerts,
  buildDueAlerts,
  storedAlertKey,
  type FinanceAlertCandidate,
} from "./finance-alerts";

const saoPauloDate = (date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);

const addDays = (date: string, amount: number) => {
  const next = new Date(`${date}T12:00:00-03:00`);
  next.setDate(next.getDate() + amount);
  return saoPauloDate(next);
};

export type FinanceRemindersResult = {
  created: number;
  pushed: number;
  checkedAt: string;
};

/**
 * Gera os alertas de um usuário em uma empresa. `db` precisa ser o
 * cliente administrativo (service role): quem chama é responsável por
 * já ter autorizado o acesso (login + vínculo, ou segredo do cron).
 */
export async function syncFinanceRemindersForUser(input: {
  db: any;
  companyId: string;
  userId: string;
}): Promise<FinanceRemindersResult> {
  const { db, companyId, userId } = input;
  const today = saoPauloDate();
  const from = addDays(today, -30);
  const until = addDays(today, 3);
  const month = today.slice(0, 7);
  const monthStart = `${month}-01`;
  const nextMonthStart = addDays(`${month}-28`, 7).slice(0, 7) + "-01";

  const [
    billsResult,
    recurrencesResult,
    budgetsResult,
    categoriesResult,
    monthSpendResult,
    cardsResult,
    invoicesResult,
    companyResult,
    existingResult,
  ] = await Promise.all([
    db
      .from("fin_lancamento")
      .select("id,descricao,valor_cents,vencimento,status")
      .eq("company_id", companyId)
      .eq("tipo", "despesa")
      .in("status", ["pendente", "atrasado"])
      .gte("vencimento", from)
      .lte("vencimento", until)
      .order("vencimento"),
    // Sem filtro de data: a proxima_data nunca é avançada no banco, então
    // uma conta fixa antiga continua gerando ocorrências (expandidas em
    // buildDueAlerts). Filtrar por proxima_data >= hoje fazia o alerta
    // sumir para sempre depois do primeiro vencimento.
    db
      .from("fin_recorrencia")
      .select("id,descricao,valor_cents,proxima_data,frequencia,termina_em")
      .eq("company_id", companyId)
      .eq("tipo", "despesa")
      .eq("ativo", true)
      .order("proxima_data"),
    db
      .from("fin_orcamento")
      .select("id,categoria_id,limite_cents,alerta_percentual")
      .eq("company_id", companyId)
      .eq("competencia", monthStart),
    db.from("fin_categoria").select("id,nome").eq("company_id", companyId),
    db
      .from("fin_lancamento")
      .select("categoria_id,valor_cents,status,forma_pagamento,metadata")
      .eq("company_id", companyId)
      .eq("tipo", "despesa")
      .neq("status", "cancelado")
      .gte("competencia", monthStart)
      .lt("competencia", nextMonthStart),
    db
      .from("fin_cartao")
      .select("id,nome,limite_cents")
      .eq("company_id", companyId)
      .eq("ativo", true),
    db
      .from("fin_fatura")
      .select("cartao_id,total_cents,status")
      .eq("company_id", companyId)
      .in("status", ["aberta", "fechada", "atrasada"]),
    db.from("company").select("finance_profile").eq("id", companyId).maybeSingle(),
    db
      .from("marcia_notification")
      .select("type,entity_type,entity_id,data")
      .eq("company_id", companyId)
      .eq("recipient_user_id", userId)
      .in("type", ["finance.due", "finance.budget", "finance.card_limit"])
      .gte("created_at", `${from}T00:00:00-03:00`),
  ]);

  for (const result of [
    billsResult,
    recurrencesResult,
    budgetsResult,
    categoriesResult,
    monthSpendResult,
    cardsResult,
    invoicesResult,
    existingResult,
  ]) {
    if (result.error) throw new Error(result.error.message);
  }

  const categoryName = new Map(
    (categoriesResult.data || []).map((row: any) => [row.id, row.nome] as const),
  );
  // Mesma regra do gráfico de categorias: despesa realizada (paga ou
  // compra no cartão ainda não quitada), pela competência do mês.
  const spentByCategory = new Map<string, number>();
  for (const row of monthSpendResult.data || []) {
    const realized =
      row.status === "pago" ||
      (row.forma_pagamento === "cartao" && row.metadata?.card_settlement === "pending");
    if (!realized || !row.categoria_id) continue;
    spentByCategory.set(
      row.categoria_id,
      (spentByCategory.get(row.categoria_id) || 0) + Number(row.valor_cents || 0),
    );
  }
  const invoiceByCard = new Map<string, number>();
  for (const row of invoicesResult.data || []) {
    invoiceByCard.set(
      row.cartao_id,
      (invoiceByCard.get(row.cartao_id) || 0) + Number(row.total_cents || 0),
    );
  }
  const alertPercent = Number(companyResult.data?.finance_profile?.alert_budget_percent) || 80;

  const candidates: FinanceAlertCandidate[] = [
    ...buildDueAlerts({
      today,
      from,
      until,
      bills: (billsResult.data || []).map((row: any) => ({
        id: row.id,
        description: row.descricao,
        amountCents: Number(row.valor_cents || 0),
        dueDate: row.vencimento,
      })),
      recurrences: (recurrencesResult.data || []).map((row: any) => ({
        id: row.id,
        description: row.descricao,
        amountCents: Number(row.valor_cents || 0),
        nextDate: row.proxima_data,
        frequency: row.frequencia || "mensal",
        endsOn: row.termina_em,
      })),
    }),
    ...buildBudgetAlerts({
      month,
      budgets: (budgetsResult.data || []).map((row: any) => ({
        id: row.id,
        categoryName: categoryName.get(row.categoria_id) || "Categoria",
        limitCents: Number(row.limite_cents || 0),
        spentCents: spentByCategory.get(row.categoria_id) || 0,
        alertPercent: row.alerta_percentual ?? alertPercent,
      })),
    }),
    ...buildCardLimitAlerts({
      month,
      alertPercent,
      cards: (cardsResult.data || []).map((row: any) => ({
        id: row.id,
        name: row.nome,
        limitCents: row.limite_cents == null ? null : Number(row.limite_cents),
        usedCents: invoiceByCard.get(row.id) || 0,
      })),
    }),
  ];

  const existing = new Set((existingResult.data || []).map((row: any) => storedAlertKey(row)));
  const fresh = candidates.filter((candidate) => !existing.has(candidate.dedupeKey)).slice(0, 50);
  if (!fresh.length) return { created: 0, pushed: 0, checkedAt: new Date().toISOString() };

  const inserted = await db
    .from("marcia_notification")
    .insert(
      fresh.map((candidate) => ({
        company_id: companyId,
        recipient_user_id: userId,
        type: candidate.type,
        title: candidate.title,
        body: candidate.body,
        entity_type: candidate.entityType,
        entity_id: candidate.entityId,
        data: candidate.data,
      })),
    )
    .select("id,title,body,data");
  if (inserted.error) throw new Error(inserted.error.message);

  // Push é melhor esforço: sem VAPID configurado ou sem aparelho
  // cadastrado, os avisos ficam só na central interna.
  let pushed = 0;
  try {
    const { sendPushToUser } = await import("./push.server");
    for (const row of inserted.data || []) {
      const result = await sendPushToUser({
        db,
        companyId,
        userId,
        payload: {
          title: row.title,
          // Não expor valores ou descrições financeiras na tela bloqueada.
          body: "Abra o MárciA para conferir os detalhes do seu alerta financeiro.",
          url: typeof row.data?.route === "string" ? row.data.route : "/app/notificacoes",
          tag: row.id,
          notificationId: row.id,
        },
      });
      pushed += result.sent;
    }
  } catch {
    // A central interna já foi gravada; falha de push não desfaz o alerta.
  }

  return { created: fresh.length, pushed, checkedAt: new Date().toISOString() };
}

export type CronMembership = { companyId: string; userId: string };

/** Remove vínculos repetidos e linhas incompletas da lista do cron. */
export function dedupeCronMemberships(
  rows: Array<{ company_id?: unknown; user_id?: unknown }>,
): CronMembership[] {
  const seen = new Set<string>();
  const memberships: CronMembership[] = [];
  for (const row of rows || []) {
    const companyId = typeof row?.company_id === "string" ? row.company_id : "";
    const userId = typeof row?.user_id === "string" ? row.user_id : "";
    if (!companyId || !userId) continue;
    const key = `${companyId}:${userId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    memberships.push({ companyId, userId });
  }
  return memberships;
}

export type FinanceRemindersCronResult = {
  companies: number;
  users: number;
  created: number;
  pushed: number;
  errors: number;
  checkedAt: string;
};

/**
 * Varredura diária do cron: todos os vínculos ativos (empresa × usuário),
 * um de cada vez para não sobrecarregar o banco nem os serviços de push.
 * Erro em um vínculo não impede os demais. Teto de segurança de vínculos
 * por execução; acima disso, paginar em execuções futuras.
 */
export async function syncFinanceRemindersForAllCompanies(input: {
  db: any;
  maxMemberships?: number;
}): Promise<FinanceRemindersCronResult> {
  const maxMemberships = input.maxMemberships ?? 500;
  const { data, error } = await input.db
    .from("company_user")
    .select("company_id,user_id")
    .eq("ativo", true)
    .order("company_id")
    .limit(maxMemberships);
  if (error) throw new Error(error.message);

  const memberships = dedupeCronMemberships(data || []);
  const companies = new Set(memberships.map((membership) => membership.companyId));
  let created = 0;
  let pushed = 0;
  let errors = 0;
  for (const membership of memberships) {
    try {
      const result = await syncFinanceRemindersForUser({ db: input.db, ...membership });
      created += result.created;
      pushed += result.pushed;
    } catch {
      // Um tenant com problema não pode travar o alerta dos outros.
      errors += 1;
    }
  }

  return {
    companies: companies.size,
    users: memberships.length,
    created,
    pushed,
    errors,
    checkedAt: new Date().toISOString(),
  };
}
