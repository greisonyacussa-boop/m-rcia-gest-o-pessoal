// Private outbound-only bridge for a single self-hosted Evolution instance.
import { timingSafeEqual } from "node:crypto";

const PHONE = /^[1-9][0-9]{9,14}$/;
export function localWhatsappConfig() {
  const token = process.env.MARCIA_LOCAL_WHATSAPP_TOKEN || "";
  const phone = process.env.MARCIA_LOCAL_WHATSAPP_ALLOWED_PHONE || "";
  const bot = process.env.MARCIA_LOCAL_WHATSAPP_BOT_PHONE || "";
  const companyId = process.env.MARCIA_LOCAL_WHATSAPP_COMPANY_ID || "";
  if (token.length < 40 || !PHONE.test(phone) || !PHONE.test(bot) || phone === bot ||
      !/^[0-9a-f-]{36}$/i.test(companyId)) return null;
  return { token, phone, bot, companyId };
}

function equal(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function response(status: string, code = 200, reply?: string) {
  return Response.json({ status, ...(reply ? { reply } : {}) }, { status: code });
}

export async function handleLocalWhatsapp(request: Request) {
  const cfg = localWhatsappConfig();
  if (!cfg || !equal(request.headers.get("x-marcia-local-worker") || "", cfg.token))
    return response("unauthorized", 401);
  // Central Meta/QR remains exclusive. The private bridge never changes its state.
  const { getOrCreateSupportChannel } = await import("./master-whatsapp.server");
  const central = await getOrCreateSupportChannel();
  if (central.active_provider) return response("central_active", 409);
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 3_800_000) return response("too_large", 413);
  const raw = await request.text();
  if (raw.length > 3_800_000) return response("too_large", 413);
  let data;
  try { data = JSON.parse(raw); } catch { return response("invalid", 400); }
  if (request.headers.get("x-marcia-local-check") === "1") {
    if (data?.instance !== "MarciaFinance" || data?.phone !== cfg.phone || data?.bot !== cfg.bot)
      return response("configuration_mismatch", 403);
    if (data?.heartbeat === true) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { error } = await (supabaseAdmin as any).from("fin_local_worker_status").upsert({
        company_id: cfg.companyId, last_seen_at: new Date().toISOString(),
      });
      if (error) return response("heartbeat_unavailable", 503);
    }
    return response("ready");
  }
  if (!data || data.instance !== "MarciaFinance" || data.phone !== cfg.phone || data.bot !== cfg.bot ||
      typeof data.id !== "string" || !/^[A-Za-z0-9_-]{6,150}$/.test(data.id))
    return response("ignored");
  if (typeof data.message !== "string" || !data.message.trim() || data.message.length > 4000)
    return response("invalid", 400);
  const image = data.imageDataUrl ?? null;
  if (image !== null && (typeof image !== "string" ||
      !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(image) ||
      image.length > 3_600_000)) return response("invalid_media", 400);
  const { processCentralFinanceWhatsapp } = await import("./central-finance-whatsapp.server");
  let reply = "";
  try {
    const result = await processCentralFinanceWhatsapp({
      phone: cfg.phone, message: data.message.trim(), providerMessageId: data.id,
      imageDataUrl: image, localCompanyId: cfg.companyId,
      sendText: async (text) => { reply = text; },
    });
    return response(result.status, 200, reply);
  } catch {
    // The inbound ID may already have been claimed; never repeat a financial action blindly.
    return response("processing_uncertain", 200,
      "Não consegui concluir com segurança. Confira o aplicativo antes de repetir o registro.");
  }
}
