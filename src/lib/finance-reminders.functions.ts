/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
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

/**
 * Gera os alertas financeiros do usuário na central de avisos e, quando o
 * push estiver configurado no servidor (VAPID), envia também para os
 * aparelhos cadastrados. Chamado pelo app ao abrir e de hora em hora;
 * cada alerta tem chave estável, então repetir a chamada não duplica.
 * Não cria nem altera nenhum lançamento financeiro.
 */
export const syncFinanceReminders = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { companyId: string }) => {
    const companyId = String(input?.companyId || "").trim();
    if (!/^[0-9a-f-]{36}$/i.test(companyId)) throw new Error("Empresa inválida.");
    return { companyId };
  })
  .handler(async ({ context, data }) => {
    const { requireCompanyMemberAccess } = await import("./company-admin-access.server");
    await requireCompanyMemberAccess(context.supabase, context.userId, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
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
        .eq("company_id", data.companyId)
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
        .eq("company_id", data.companyId)
        .eq("tipo", "despesa")
        .eq("ativo", true)
        .order("proxima_data"),
      db
        .from("fin_orcamento")
        .select("id,categoria_id,limite_cents,alerta_percentual")
        .eq("company_id", data.companyId)
        .eq("competencia", monthStart),
      db.from("fin_categoria").select("id,nome").eq("company_id", data.companyId),
      db
        .from("fin_lancamento")
        .select("categoria_id,valor_cents,status,forma_pagamento,metadata")
        .eq("company_id", data.companyId)
        .eq("tipo", "despesa")
        .neq("status", "cancelado")
        .gte("competencia", monthStart)
        .lt("competencia", nextMonthStart),
      db
        .from("fin_cartao")
        .select("id,nome,limite_cents")
        .eq("company_id", data.companyId)
        .eq("ativo", true),
      db
        .from("fin_fatura")
        .select("cartao_id,total_cents,status")
        .eq("company_id", data.companyId)
        .in("status", ["aberta", "fechada", "atrasada"]),
      db.from("company").select("finance_profile").eq("id", data.companyId).maybeSingle(),
      db
        .from("marcia_notification")
        .select("type,entity_type,entity_id,data")
        .eq("company_id", data.companyId)
        .eq("recipient_user_id", context.userId)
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
          company_id: data.companyId,
          recipient_user_id: context.userId,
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
          companyId: data.companyId,
          userId: context.userId,
          payload: {
            title: row.title,
            body: row.body || "",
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
  });
