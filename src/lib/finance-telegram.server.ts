/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Bot de Telegram da MárcIA (v1 determinística, sem IA).
 *
 * A pessoa registra pelo Telegram ("20 escola", "250 salário dia 16",
 * "conta de luz 180 dia 25") usando o MESMO caminho rápido do painel
 * (finance-local-parse): categoria pergunta quando incerta, forma de
 * pagamento pergunta quando falta e nada é salvo sem CONFIRMAR.
 * Caso complexo não chama IA nesta v1: o bot pede para abrir o painel.
 *
 * Vínculo: código de uso único gerado no painel logado, enviado ao bot
 * como "/start CODIGO". Sem vínculo, o bot só explica como vincular.
 * Nunca aceita e-mail/senha pelo Telegram.
 */
import { createHash } from "node:crypto";
import { financeCardTransactionMetadata } from "./finance-balance";
import {
  financeCategoryQuestion,
  findFinanceCategoryByName,
  isFinanceCategoryUncertain,
  DEFAULT_FINANCE_CATEGORY_COLOR,
  type FinanceCategoryOption,
} from "./finance-category-confirmation";
import { validateFinanceCategoryDraft } from "./finance-category-rules";
import {
  parseDescriptionOnlyFinanceCommand,
  parseSimpleFinanceCommand,
  type LocalFinanceDraft,
} from "./finance-local-parse";
import {
  financePaymentMethodQuestion,
  needsFinancePaymentMethod,
  resolveExplicitFinancePaymentMethod,
  type FinancePaymentMethod,
} from "./finance-payment-method";
import {
  parseFinancePendingAmountReply,
  parseFinancePendingCategoryReply,
  parseFinancePendingPaymentReply,
} from "./finance-pending-reply";

export const MARCIA_PANEL_URL = "https://marcia.ultraviews.com.br/app/marcia";

type TelegramDraft = LocalFinanceDraft & {
  paymentMethod: FinancePaymentMethod | null;
  channel: "telegram";
  awaitingCategoryName?: boolean;
};

export function hashTelegramPairingCode(code: string): string {
  return createHash("sha256").update(code.trim(), "utf8").digest("hex");
}

/** "/start 12345678", "VINCULAR 12345678" ou só o código de 8 dígitos. */
export function parseTelegramLinkCode(message: unknown): string | null {
  const raw = String(message ?? "").trim().toUpperCase();
  const match = raw.match(/^(?:\/START|VINCULAR)?\s*([0-9]{8})$/);
  return match ? match[1] : null;
}

export function isTelegramStartCommand(message: unknown): boolean {
  return /^\/start\b/i.test(String(message ?? "").trim());
}

const money = (cents: number | null | undefined) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    Number(cents || 0) / 100,
  );

function fold(value: unknown) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

const LINK_HELP =
  "Oi! Eu sou a MárcIA. Para registrar por aqui, primeiro vincule sua conta: abra o painel, entre em Ajustes > Canais > Telegram, gere o código e me envie /start CODIGO (vale por 15 minutos). Nunca me envie e-mail ou senha por aqui.\n\nPainel: " +
  MARCIA_PANEL_URL;

const HELP =
  "Pode mandar do seu jeito, por exemplo:\n• 20 escola\n• 250 salário dia 16\n• conta de luz 180 dia 25\n\nEu confirmo com você antes de salvar. Para o resto, abra o painel: " +
  MARCIA_PANEL_URL;

async function telegramEnabled(_db: any, _companyId: string) {
  // Telegram faz parte do plano único atual: sem gate de automações/Pro.
  return true;
}

/** Erro com etapa, para o log do servidor apontar a camada que falhou. */
export function telegramStageError(stage: string, error: any): Error {
  const detail = String(error?.message || error || "erro desconhecido").slice(0, 300);
  const tagged = new Error(`[telegram:${stage}] ${detail}`) as Error & { stage?: string };
  tagged.stage = stage;
  return tagged;
}

async function loadCategories(db: any, companyId: string) {
  // Seed é best-effort: as categorias já existem para quem usa o painel e
  // uma falha aqui (permissão da função, por exemplo) não pode derrubar o
  // lançamento inteiro. O painel usa seed_fin_categorias; o caminho do
  // WhatsApp, de onde este seed foi copiado, nunca foi ao ar.
  const seeded = await db.rpc("seed_finance_personal_categories", { _company_id: companyId });
  if (seeded.error) {
    console.error("[telegram:seed-categorias]", seeded.error.message);
  }
  const result = await db
    .from("fin_categoria")
    .select("id,nome,tipo,cor")
    .eq("company_id", companyId)
    .eq("ativo", true);
  if (result.error) throw telegramStageError("categorias", result.error);
  return (result.data || []).map((row: any) => ({
    id: row.id,
    name: row.nome,
    color: row.cor ?? null,
    type: row.tipo,
  })) as FinanceCategoryOption[];
}

function preview(draft: TelegramDraft) {
  const kind =
    draft.intent === "record_income"
      ? "Receita"
      : draft.intent === "create_bill"
        ? "Conta a pagar"
        : "Despesa";
  const lines = [
    `Tipo: ${kind}`,
    draft.summary ? `Descrição: ${draft.summary}` : "",
    draft.amountCents != null ? `Valor: ${money(draft.amountCents)}` : "",
    draft.categoryName ? `Categoria: ${draft.categoryName}` : "",
    draft.paymentMethod ? `Pagamento: ${draft.paymentMethod}` : "",
    draft.date
      ? `Data: ${new Date(`${draft.date}T12:00:00`).toLocaleDateString("pt-BR")}`
      : "",
  ].filter(Boolean);
  return lines.map((line) => `• ${line}`).join("\n");
}

export async function handleFinanceTelegram(input: {
  db: any;
  chatId: number;
  username?: string | null;
  displayName?: string | null;
  message: string;
}): Promise<{ reply: string }> {
  const db = input.db;
  const message = String(input.message || "").trim();

  // 1) Vínculo por código de uso único.
  const code = parseTelegramLinkCode(message);
  if (code) {
    const pairing = await db
      .from("fin_telegram_pairing")
      .select("id,company_id,user_id,expires_at,used_at")
      .eq("code_hash", hashTelegramPairingCode(code))
      .maybeSingle();
    if (pairing.error) throw new Error(pairing.error.message);
    if (
      !pairing.data ||
      pairing.data.used_at ||
      new Date(pairing.data.expires_at).getTime() < Date.now()
    ) {
      return { reply: "Esse código venceu ou não existe. Gere outro no painel, em Conexão > Telegram." };
    }
    if (!(await telegramEnabled(db, pairing.data.company_id))) {
      return { reply: "O Telegram financeiro está disponível no plano Pro. Faça o upgrade no painel: " + MARCIA_PANEL_URL };
    }
    // Um chat só pode estar vinculado a uma conta por vez.
    const deactivated = await db
      .from("fin_telegram_identity")
      .update({ active: false })
      .eq("chat_id", input.chatId)
      .neq("company_id", pairing.data.company_id);
    if (deactivated.error) throw new Error(deactivated.error.message);
    const saved = await db.from("fin_telegram_identity").upsert(
      {
        company_id: pairing.data.company_id,
        user_id: pairing.data.user_id,
        chat_id: input.chatId,
        username: input.username || null,
        display_name: input.displayName || null,
        active: true,
        verified_at: new Date().toISOString(),
      },
      { onConflict: "company_id,user_id" },
    );
    if (saved.error) throw new Error(saved.error.message);
    await db
      .from("fin_telegram_pairing")
      .update({ used_at: new Date().toISOString() })
      .eq("id", pairing.data.id);
    return { reply: "Telegram vinculado com segurança. ✅\n\n" + HELP };
  }

  // 2) Sem vínculo, só explica como vincular.
  const identity = await db
    .from("fin_telegram_identity")
    .select("id,company_id,user_id,active")
    .eq("chat_id", input.chatId)
    .eq("active", true)
    .maybeSingle();
  if (identity.error) throw telegramStageError("identidade", identity.error);
  if (!identity.data) return { reply: LINK_HELP };

  const companyId = identity.data.company_id as string;
  const userId = identity.data.user_id as string;
  if (!(await telegramEnabled(db, companyId))) {
    return { reply: "O Telegram financeiro está disponível no plano Pro. Faça o upgrade no painel: " + MARCIA_PANEL_URL };
  }
  await db
    .from("fin_telegram_identity")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", identity.data.id);

  if (isTelegramStartCommand(message) || /^(ajuda|help|menu)$/.test(fold(message))) {
    return { reply: HELP };
  }

  // 3) Rascunho pendente deste canal (confirmação/pergunta em aberto).
  // Sem filtro JSON no PostgREST (draft->>channel): busca os recentes e
  // filtra o canal aqui, igual ao caminho do WhatsApp, que não usa JSON.
  const recent = await db
    .from("marcia_ai_command")
    .select("*")
    .eq("company_id", companyId)
    .eq("user_id", userId)
    .in("status", ["question", "ready"])
    .gte("updated_at", new Date(Date.now() - 24 * 60 * 60_000).toISOString())
    .order("updated_at", { ascending: false })
    .limit(10);
  if (recent.error) throw telegramStageError("rascunho-pendente", recent.error);
  const active = {
    data:
      (recent.data || []).find((row: any) => row?.draft?.channel === "telegram") || null,
  };
  const lower = fold(message);

  if (active.data && /^(cancelar|cancela|nao)$/.test(lower)) {
    await db
      .from("marcia_ai_command")
      .update({ status: "cancelled" })
      .eq("company_id", companyId)
      .eq("id", active.data.id);
    return { reply: "Tudo bem. Cancelei esse lançamento." };
  }
  if (active.data?.status === "ready" && /^(sim|confirmar|confirma|pode salvar|salvar)$/.test(lower)) {
    return { reply: await executeTelegramDraft(db, companyId, userId, active.data) };
  }

  const categories = await loadCategories(db, companyId);
  const previous = active.data ? (active.data.draft as TelegramDraft) : null;

  async function saveTurn(draft: TelegramDraft, status: "question" | "ready", reply: string) {
    const commandId = active.data?.id || crypto.randomUUID();
    const messages = [
      ...(Array.isArray(active.data?.messages) ? active.data.messages : []),
      { role: "user", content: message, at: new Date().toISOString(), source: "telegram" },
      { role: "assistant", content: reply, at: new Date().toISOString() },
    ];
    const saved = await db.from("marcia_ai_command").upsert({
      id: commandId,
      company_id: companyId,
      user_id: userId,
      status,
      intent: draft.intent,
      messages,
      draft,
      result: null,
      error_message: null,
    });
    if (saved.error) throw telegramStageError("salvar-rascunho", saved.error);
    return { reply };
  }

  async function confirmOrAsk(draft: TelegramDraft, prefix: string) {
    const settled = { ...draft, awaitingCategoryName: false };
    if (!settled.amountCents) {
      return saveTurn(settled, "question", `${prefix} Qual é o valor?`);
    }
    if (
      needsFinancePaymentMethod(settled.intent, settled.paymentStatus, settled.paymentMethod)
    ) {
      const q = financePaymentMethodQuestion();
      return saveTurn(
        settled,
        "question",
        `${prefix} ${q.message} Opções: ${q.quickReplies.join(", ")}.`,
      );
    }
    if (isFinanceCategoryUncertain(settled, categories)) {
      const q = financeCategoryQuestion(
        categories,
        settled.intent === "record_income" ? "receita" : "despesa",
        settled.categoryName,
      );
      return saveTurn(
        settled,
        "question",
        `${prefix} ${q.message} Opções: ${q.quickReplies.join(", ")}.`,
      );
    }
    return saveTurn(
      settled,
      "ready",
      `${prefix}\n\n${preview(settled)}\n\nResponda CONFIRMAR para salvar ou CANCELAR.`,
    );
  }

  // 4) Respostas curtas ao rascunho pendente, sem IA.
  if (previous && active.data?.status === "question") {
    const type = previous.intent === "record_income" ? "receita" : "despesa";
    if (!previous.amountCents) {
      const amount = parseFinancePendingAmountReply(message);
      if (amount) {
        return confirmOrAsk(
          {
            ...previous,
            amountCents: amount.amountCents,
            paymentMethod: amount.paymentMethod || previous.paymentMethod,
          },
          "Certo.",
        );
      }
    }
    if (previous.awaitingCategoryName) {
      try {
        const created = await createTelegramCategory(db, companyId, userId, categories, message, type);
        return confirmOrAsk(
          { ...previous, categoryId: created.id, categoryName: created.name },
          `Criei a categoria “${created.name}”.`,
        );
      } catch (error: any) {
        return saveTurn(
          { ...previous, awaitingCategoryName: true },
          "question",
          `${error?.message || "Não consegui criar essa categoria."} Qual é o nome da nova categoria?`,
        );
      }
    }
    const payment = parseFinancePendingPaymentReply(message);
    if (payment && needsFinancePaymentMethod(previous.intent, previous.paymentStatus, previous.paymentMethod)) {
      return confirmOrAsk({ ...previous, paymentMethod: payment }, "Certo.");
    }
    const correction = parseFinancePendingCategoryReply(message, categories, type);
    if (correction?.action === "choose") {
      return confirmOrAsk(
        { ...previous, categoryId: correction.category.id, categoryName: correction.category.name },
        `Certo, categoria: ${correction.category.name}.`,
      );
    }
    if (correction?.action === "create") {
      try {
        const created = await createTelegramCategory(db, companyId, userId, categories, correction.name, type);
        return confirmOrAsk(
          { ...previous, categoryId: created.id, categoryName: created.name },
          `Criei a categoria “${created.name}”.`,
        );
      } catch (error: any) {
        return saveTurn(
          previous,
          "question",
          `${error?.message || "Não consegui criar essa categoria."} Escolha uma categoria existente.`,
        );
      }
    }
    if (correction?.action === "create-prompt") {
      return saveTurn(
        { ...previous, awaitingCategoryName: true },
        "question",
        `Qual é o nome da nova categoria de ${type === "receita" ? "entrada" : "saída"}?`,
      );
    }
    return {
      reply:
        "Não entendi essa resposta. Responda à pergunta acima ou mande CANCELAR para desistir desse lançamento.",
    };
  }

  // 5) Lançamento novo pelo caminho determinístico do painel.
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const local =
    parseSimpleFinanceCommand(message, categories, today) ||
    parseDescriptionOnlyFinanceCommand(message, categories, today);
  if (!local) {
    return {
      reply:
        "Isso eu ainda não resolvo por aqui. Manda um lançamento simples (ex.: 20 escola) ou abra o painel para o resto: " +
        MARCIA_PANEL_URL,
    };
  }
  const draft: TelegramDraft = {
    ...local,
    paymentMethod: resolveExplicitFinancePaymentMethod(message, null),
    channel: "telegram",
  };
  return confirmOrAsk(draft, "Entendi. Confira antes de eu registrar:");
}

async function createTelegramCategory(
  db: any,
  companyId: string,
  userId: string,
  categories: FinanceCategoryOption[],
  name: string,
  type: "receita" | "despesa",
): Promise<FinanceCategoryOption> {
  const existing = findFinanceCategoryByName(categories, name, type);
  if (existing) return existing;
  const membership = await db
    .from("company_user")
    .select("role")
    .eq("company_id", companyId)
    .eq("user_id", userId)
    .eq("ativo", true)
    .limit(1)
    .maybeSingle();
  if (membership.error) throw new Error(membership.error.message);
  if (membership.data?.role !== "owner" && membership.data?.role !== "admin") {
    throw new Error("Só quem administra a conta pode criar categorias.");
  }
  const validated = validateFinanceCategoryDraft({
    name,
    type,
    color: DEFAULT_FINANCE_CATEGORY_COLOR,
  });
  const inserted = await db
    .from("fin_categoria")
    .insert({
      company_id: companyId,
      nome: validated.name,
      tipo: validated.type,
      cor: validated.color,
      ativo: true,
    })
    .select("id,nome,tipo,cor")
    .single();
  if (inserted.error) throw new Error(inserted.error.message);
  return {
    id: inserted.data.id,
    name: inserted.data.nome,
    color: inserted.data.cor ?? null,
    type: inserted.data.tipo,
  };
}

/**
 * Insert espelhando o caminho do painel (finance-command.functions.ts),
 * que salva de verdade: fonte "ia" - o conjunto aceito e manual/ia/
 * whatsapp (finance-dashboard.functions.ts) e "telegram" derrubava o
 * insert no banco (teste real 26/12/2026, codigo salvar-lancamento).
 * O canal fica em metadata.channel, sem coluna/constraint nova.
 */
export function buildTelegramLancamentoInsert(input: {
  companyId: string;
  userId: string;
  commandId: string;
  draft: TelegramDraft;
  type: "receita" | "despesa";
  status: "pago" | "pendente";
  date: string;
  originalInput: string | null;
}) {
  const { draft, type, status, date } = input;
  const cardPending = type === "despesa" && draft.paymentMethod === "cartao";
  return {
    company_id: input.companyId,
    tipo: type,
    descricao: draft.summary,
    valor_cents: draft.amountCents,
    categoria_id: draft.categoryId || null,
    conta_id: null,
    forma_pagamento: draft.paymentMethod || null,
    metadata: financeCardTransactionMetadata(type, draft.paymentMethod, {
      channel: "telegram",
    }),
    status,
    vencimento: date,
    pago_em: cardPending ? null : status === "pago" ? date : null,
    competencia: date,
    ocorrido_em: `${date}T12:00:00-03:00`,
    fonte: "ia",
    original_input: input.originalInput,
    ai_command_id: input.commandId,
    created_by: input.userId,
  };
}

async function executeTelegramDraft(db: any, companyId: string, userId: string, command: any) {
  const draft = command.draft as TelegramDraft;
  if (!draft.amountCents || !draft.summary) {
    return "Ainda falta informação para salvar. Manda o lançamento de novo, por favor.";
  }
  if (!draft.categoryId && draft.intent !== "create_bill") {
    return "Não encontrei a categoria desse lançamento. Manda de novo e escolha a categoria, por favor.";
  }
  const claimed = await db
    .from("marcia_ai_command")
    .update({ status: "executing" })
    .eq("company_id", companyId)
    .eq("id", command.id)
    .eq("status", "ready")
    .select("id")
    .maybeSingle();
  if (claimed.error) throw telegramStageError("claim", claimed.error);
  if (!claimed.data) return "Esse lançamento já foi processado.";

  const type = draft.intent === "record_income" ? "receita" : "despesa";
  const status =
    draft.intent === "create_bill" || draft.paymentStatus === "pending" ? "pendente" : "pago";
  const date =
    draft.date || new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const saved = await db
    .from("fin_lancamento")
    .insert(
      buildTelegramLancamentoInsert({
        companyId,
        userId,
        commandId: command.id,
        draft,
        type,
        status,
        date,
        originalInput:
          command.messages?.find((entry: any) => entry.role === "user")?.content || null,
      }),
    )
    .select("id")
    .single();
  if (saved.error) {
    // Volta para "ready": o rascunho continua confirmavel depois da
    // correcao, sem a pessoa precisar mandar o lancamento de novo.
    await db
      .from("marcia_ai_command")
      .update({ status: "ready", error_message: String(saved.error.message).slice(0, 500) })
      .eq("company_id", companyId)
      .eq("id", command.id);
    const code = saved.error.code ? `:${saved.error.code}` : "";
    throw telegramStageError(`salvar-lancamento${code}`, saved.error);
  }
  const kind =
    type === "receita" ? "Receita" : status === "pendente" ? "Conta a pagar" : "Despesa";
  const reply = `${kind} de ${money(draft.amountCents)} registrada. ✅\nVeja no painel: ${MARCIA_PANEL_URL}`;
  await db
    .from("marcia_ai_command")
    .update({
      status: "executed",
      result: { message: reply },
      executed_at: new Date().toISOString(),
      error_message: null,
    })
    .eq("company_id", companyId)
    .eq("id", command.id);
  return reply;
}
