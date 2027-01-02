/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

function validateCompany(input: { companyId: string }) {
  const companyId = String(input?.companyId || "").trim();
  if (!companyId) throw new Error("Conta não informada.");
  return { companyId };
}

async function authorize(context: any, companyId: string) {
  const { requireCompanyMemberAccess } = await import("./company-admin-access.server");
  await requireCompanyMemberAccess(context.supabase, context.userId, companyId);
  const { assertCompanyPlanFeature } = await import("./plan-limits.server");
  await assertCompanyPlanFeature(
    companyId,
    "automacoes",
    "O WhatsApp financeiro está disponível no plano Pro.",
  );
}

export const getFinanceWhatsappIdentity = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(validateCompany)
  .handler(async ({ context, data }) => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: identity, error } = await (supabaseAdmin as any)
      .from("fin_whatsapp_identity")
      .select("phone_e164,display_name,verified_at,last_used_at,active")
      .eq("company_id", data.companyId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return { identity: identity || null };
  });

export const getFinanceWhatsappChannel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(validateCompany)
  .handler(async ({ context, data }) => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const result = await (supabaseAdmin as any)
      .from("platform_support_channel")
      .select("provider,active_provider,status,instance_name,phone_e164,last_error")
      .eq("id", true)
      .maybeSingle();
    if (result.error) throw new Error(result.error.message);
    const { isActiveChannelConnected } = await import("./purchase-onboarding-rules");
    const connected = isActiveChannelConnected(result.data);
    return {
      connected,
      provider: result.data?.active_provider || null,
      phone: connected ? result.data?.phone_e164 || null : null,
      status: connected ? "connected" : result.data?.status === "connected" ? "disconnected" : result.data?.status || "disconnected",
      lastError: result.data?.last_error || null,
    };
  });

export const createFinanceWhatsappPairing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(validateCompany)
  .handler(async ({ context, data }) => {
    await authorize(context, data.companyId);
    throw new Error("O WhatsApp financeiro foi desativado. Use o Telegram ou o aplicativo.");
  });

export const revokeFinanceWhatsappIdentity = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(validateCompany)
  .handler(async ({ context, data }) => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const result = await (supabaseAdmin as any)
      .from("fin_whatsapp_identity")
      .update({ active: false })
      .eq("company_id", data.companyId)
      .eq("user_id", context.userId);
    if (result.error) throw new Error(result.error.message);
    return { ok: true };
  });
