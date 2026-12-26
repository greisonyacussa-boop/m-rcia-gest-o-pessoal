/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute } from "@tanstack/react-router";

/**
 * Webhook do bot de Telegram da MárcIA.
 *
 * Segurança: o Telegram envia o header X-Telegram-Bot-Api-Secret-Token
 * com o secret configurado no setWebhook; aqui ele é comparado (tempo
 * constante) com TELEGRAM_WEBHOOK_SECRET. Token do bot
 * (TELEGRAM_BOT_TOKEN) e secret vivem só nas variáveis do servidor
 * (Vercel), nunca no código nem no chat. Sem as variáveis, responde 500
 * e nada roda.
 */
async function sendTelegramMessage(chatId: number, text: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN não configurado.");
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  if (!response.ok) {
    throw new Error(`Telegram sendMessage falhou (${response.status}).`);
  }
}

async function handleTelegramWebhook(request: Request) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || !process.env.TELEGRAM_BOT_TOKEN) {
    console.error("[telegram-webhook] variáveis do bot não configuradas.");
    return new Response("bot not configured", { status: 500 });
  }
  const provided = request.headers.get("x-telegram-bot-api-secret-token") || "";
  const { createHash, timingSafeEqual } = await import("node:crypto");
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
  if (!timingSafeEqual(digest(provided), digest(secret))) {
    return new Response("invalid webhook", { status: 401 });
  }

  const update: any = await request.json().catch(() => ({}));
  const message = update?.message;
  const chatId = Number(message?.chat?.id);
  const text = String(message?.text || message?.caption || "").trim();
  // Só conversa privada; grupo é ignorado. Foto e documento-imagem
  // (PNG/JPG/WebP até 5 MB) entram como comprovante; o download só
  // acontece dentro do handler, depois de confirmar o vínculo do chat.
  if (!Number.isSafeInteger(chatId) || message?.chat?.type !== "private") {
    return Response.json({ ok: true, ignored: true });
  }
  const { pickTelegramPhoto, telegramDocumentImage } =
    await import("@/lib/finance-telegram.server");
  const image = pickTelegramPhoto(message?.photo) || telegramDocumentImage(message?.document);
  if (!text && !image) {
    if (message?.document || message?.photo) {
      try {
        await sendTelegramMessage(
          chatId,
          "Essa foto não deu para usar. Manda como foto ou imagem JPG, PNG ou WebP de até 5 MB, ou escreve o lançamento (ex.: 20 escola).",
        );
      } catch {
        // Aviso é best-effort; update sem texto/foto válida é ignorado.
      }
    }
    return Response.json({ ok: true, ignored: true });
  }

  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { handleFinanceTelegram } = await import("@/lib/finance-telegram.server");
    const from = message.from || {};
    const result = await handleFinanceTelegram({
      db: supabaseAdmin as any,
      chatId,
      username: typeof from.username === "string" ? from.username : null,
      displayName:
        [from.first_name, from.last_name].filter(Boolean).join(" ").trim() || null,
      message: text,
      image,
    });
    await sendTelegramMessage(chatId, result.reply);
  } catch (error: any) {
    // Log com etapa e causa; no chat vai só o código da etapa, sem detalhe
    // interno, para o print identificar a camada que falhou.
    const stage = String(error?.stage || "webhook").replace(/[^a-z0-9-]/gi, "");
    console.error(`[telegram-webhook:${stage}]`, error?.message || error);
    try {
      await sendTelegramMessage(
        chatId,
        `Deu um erro aqui e nada foi salvo (código: ${stage}). Tenta de novo ou abre o painel: https://marcia.ultraviews.com.br/app/marcia`,
      );
    } catch {
      // Se nem o aviso sai, o log acima já registra a falha.
    }
  }
  // Telegram reenvia update sem 200; erro de negócio já foi avisado no chat.
  return Response.json({ ok: true });
}

export const Route = createFileRoute("/api/public/telegram-webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => handleTelegramWebhook(request),
    },
  },
});
