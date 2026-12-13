import { createFileRoute } from "@tanstack/react-router";

// Cron diário de alertas financeiros (vencimento, orçamento e limite de
// cartão), para o aviso chegar por push mesmo com o app fechado.
//
// Agendamento: vercel.json → crons, "0 11 * * *" (cron da Vercel roda em
// UTC; 11:00 UTC = 08:00 em America/Sao_Paulo, e no plano Hobby pode
// disparar em qualquer momento dentro dessa hora, uma vez por dia).
//
// Segurança: a Vercel chama com `Authorization: Bearer <CRON_SECRET>`
// quando a variável CRON_SECRET existe no projeto. A conferência é a
// mesma dos demais crons (src/integrations/supabase/cron-auth.ts, que
// também aceita o legado LOVABLE_CRON_SECRET para agendadores antigos —
// mas a Vercel só envia automaticamente o CRON_SECRET, então é ele que
// precisa estar cadastrado). Sem o segredo, responde 401 e nada roda;
// sem a variável no servidor, responde 500 e nada roda.
async function handleCronRequest(request: Request) {
  const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
  const unauthorized = await authenticateCronRequest(request);
  if (unauthorized) return unauthorized;

  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { syncFinanceRemindersForAllCompanies } =
      await import("@/lib/finance-reminders.server");
    const result = await syncFinanceRemindersForAllCompanies({ db: supabaseAdmin });
    return Response.json(
      { ok: true, ...result },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Cron de alertas financeiros falhou:", error);
    return Response.json(
      { ok: false, error: "Falha ao gerar alertas." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export const Route = createFileRoute("/api/cron/finance-alerts")({
  server: {
    handlers: {
      // A Vercel dispara cron com GET; POST fica para teste manual com o
      // mesmo segredo no header Authorization.
      GET: async ({ request }) => handleCronRequest(request),
      POST: async ({ request }) => handleCronRequest(request),
    },
  },
});
