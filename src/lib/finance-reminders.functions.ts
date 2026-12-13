import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Gera os alertas financeiros do usuário na central de avisos e, quando o
 * push estiver configurado no servidor (VAPID), envia também para os
 * aparelhos cadastrados. Chamado pelo app ao abrir e de hora em hora;
 * o cron diário da Vercel (/api/cron/finance-alerts) faz a mesma geração
 * com o app fechado, e a chave de dedupe é a mesma nos dois caminhos,
 * então repetir a chamada não duplica. Não cria nem altera nenhum
 * lançamento financeiro.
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
    const { syncFinanceRemindersForUser } = await import("./finance-reminders.server");
    return syncFinanceRemindersForUser({
      db: supabaseAdmin,
      companyId: data.companyId,
      userId: context.userId,
    });
  });
