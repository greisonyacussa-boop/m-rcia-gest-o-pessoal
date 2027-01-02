/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isFinanceCompanyId } from "./finance-category-rules";
import { isTrustedPushEndpoint } from "./push-endpoint";

export const testFinancePush = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { companyId: string; endpoint: string }) => {
    if (!isFinanceCompanyId(input?.companyId) || !isTrustedPushEndpoint(input?.endpoint))
      throw new Error("Aparelho ou provedor de notificações inválido.");
    return { companyId: input.companyId, endpoint: input.endpoint };
  })
  .handler(async ({ context, data }) => {
    const { requireCompanyMemberAccess } = await import("./company-admin-access.server");
    await requireCompanyMemberAccess(context.supabase, context.userId, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { getVapidConfig, sendWebPush } = await import("./push.server");
    if (!getVapidConfig().configured)
      throw new Error("O envio de notificações ainda não está configurado no servidor.");
    const db = supabaseAdmin as any;
    const { data: subscription, error: lookup } = await db
      .from("marcia_push_subscription")
      .select("id,endpoint,p256dh,auth_secret")
      .eq("company_id", data.companyId)
      .eq("user_id", context.userId)
      .eq("endpoint", data.endpoint)
      .eq("active", true)
      .maybeSingle();
    if (lookup || !subscription)
      throw new Error("Cadastre este aparelho novamente antes de testar.");
    const { data: claimed, error: rateError } = await db.rpc("claim_finance_push_test", {
      _company_id: data.companyId,
      _user_id: context.userId,
    });
    if (rateError) throw new Error("Não foi possível iniciar o teste.");
    if (!claimed) throw new Error("Aguarde um minuto antes de testar novamente.");
    const result = await sendWebPush(
      {
        endpoint: subscription.endpoint,
        p256dh: subscription.p256dh,
        authSecret: subscription.auth_secret,
      },
      {
        title: "Teste de notificações MárciA",
        body: "Este é um aviso de teste do seu aparelho.",
        url: "/app/notificacoes",
        tag: "marcia-test",
      },
    );
    if (!result.ok) {
      if (result.gone) {
        await db
          .from("marcia_push_subscription")
          .update({ active: false })
          .eq("id", subscription.id)
          .eq("company_id", data.companyId)
          .eq("user_id", context.userId);
        throw new Error("A assinatura expirou. Cadastre este aparelho novamente.");
      }
      throw new Error(
        "O provedor não aceitou o envio de teste. Confira as configurações e tente novamente.",
      );
    }
    return { accepted: true };
  });
