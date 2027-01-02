/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { financeCardTransactionMetadata } from "./finance-balance";
import { buildLearnedFinanceCategories } from "./finance-local-parse";
import { resolveUnifiedCategoryId } from "./finance-category-aliases";
import { isIsoDate } from "./finance-period";
import { cardStatementExclusions, isStatementCardPayment, cleanStatementDescription, statementImportKey, statementDedupePayload, statementImportKeyBatches, reconcileStatementRows, type ExistingFinanceEntry, type StatementKind } from "./finance-statement-import";

/**
 * Importação de extrato OFX/CSV: prepara a revisão (categorias,
 * aprendizado do histórico e lançamentos existentes para duplicidade) e
 * salva só as linhas confirmadas na revisão. Conta e cartão separados:
 * cartão entra como gasto de cartão, fora do saldo até a quitação;
 * pagamento de fatura na conta não vira despesa nova (não duplica).
 * Chave histórica + impressão digital v2 com unicidade no banco.
 */

async function authorize(context: any, companyId: string) {
  const { requireCompanyMemberAccess } = await import("./company-admin-access.server");
  const access = await requireCompanyMemberAccess(context.supabase, context.userId, companyId);
  const { assertCompanyOperational } = await import("./plan-limits.server");
  await assertCompanyOperational(companyId, { superAdminBypass: access.isSuperAdmin });
}

const EXISTING_COLUMNS = "id,descricao,tipo,valor_cents,competencia,ocorrido_em,pago_em,conta_id,forma_pagamento,status,metadata";
function existingEntry(row: any): ExistingFinanceEntry {
  const importKind = row.metadata?.import_kind;
  const kind = importKind === "conta" || importKind === "cartao" ? importKind :
    row.metadata?.card_settlement || (row.forma_pagamento === "cartao" && !row.conta_id) ? "cartao" : "conta";
  return {
    id: row.id, date: String(row.competencia).slice(0,10), paidDate: row.pago_em ? String(row.pago_em).slice(0,10) : null,
    amountCents: Number(row.valor_cents || 0), type: row.tipo, description: row.descricao,
    originalDescription: row.metadata?.merchant_original || null, importKey: row.metadata?.import_key || null,
    accountId: row.conta_id, sourceAccountId: row.metadata?.import_source_account_id || null, kind, status: row.status,
    transactionDate: row.metadata?.statement_transaction_date || (row.ocorrido_em ? String(row.ocorrido_em).slice(0,10) : null),
    sourceCardLast4: row.metadata?.statement_card_last4 || null,
  };
}
async function readExistingStatementRows(db: any, companyId: string, from: string, to: string) {
  const byId = new Map<string, ExistingFinanceEntry>();
  // Page the whole period, including payments made in the period but entered under another competence.
  for (const field of ["competencia", "pago_em"]) {
    const upper = field === "pago_em" ? new Date(Date.parse(to + "T00:00:00Z") + 86400000).toISOString().slice(0,10) : to;
    for (let offset = 0; ; offset += 500) {
      let query = db.from("fin_lancamento").select(EXISTING_COLUMNS).eq("company_id",companyId)
        .neq("status","cancelado").gte(field,from);
      query = field === "pago_em" ? query.lt(field,upper) : query.lte(field,upper);
      const {data,error} = await query.order("id").range(offset, offset + 499);
      if (error) throw new Error("Não foi possível conferir os lançamentos já registrados. Nenhum novo lançamento foi salvo.");
      for (const row of data || []) byId.set(row.id, existingEntry(row));
      if (!data || data.length < 500) break;
      if (offset >= 9500) throw new Error("Período muito grande. Divida o extrato em períodos menores.");
    }
  }
  return [...byId.values()];
}
export const prepareFinanceStatementImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { companyId: string; from: string; to: string }) => {
    const companyId = String(input?.companyId || "").trim();
    if (!companyId) throw new Error("Conta não informada.");
    if (!isIsoDate(String(input?.from || "")) || !isIsoDate(String(input?.to || "")))
      throw new Error("Período do extrato inválido.");
    return { companyId, from: String(input.from), to: String(input.to) };
  })
  .handler(async ({ context, data }) => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const { error: seedError } = await (context.supabase as any).rpc(
      "seed_finance_personal_categories",
      { _company_id: data.companyId },
    );
    if (seedError) throw new Error(seedError.message);

    const [categories, accounts, learnedRows, existingRows] = await Promise.all([
      db
        .from("fin_categoria")
        .select("id,nome,tipo,cor")
        .eq("company_id", data.companyId)
        .eq("ativo", true)
        .order("nome"),
      db
        .from("fin_conta")
        .select("id,nome")
        .eq("company_id", data.companyId)
        .eq("ativo", true)
        .order("nome"),
      // Aprendizado pelo histórico confirmado, igual ao chat/Telegram.
      db
        .from("fin_lancamento")
        .select("descricao,categoria_id,tipo,forma_pagamento,metadata")
        .eq("company_id", data.companyId)
        .eq("created_by", context.userId)
        .not("categoria_id", "is", null)
        .neq("status", "cancelado")
        .order("created_at", { ascending: false })
        .limit(500),
      readExistingStatementRows(db, data.companyId, data.from, data.to),
    ]);
    if (categories.error) throw new Error(categories.error.message);
    if (accounts.error) throw new Error(accounts.error.message);

    return {
      // Categoria "ambos" vale para receita e despesa.
      categories: (categories.data || []).flatMap((row: any) =>
        row.tipo === "ambos"
          ? [
              { id: row.id, name: row.nome, type: "receita" as const, color: row.cor ?? null },
              { id: row.id, name: row.nome, type: "despesa" as const, color: row.cor ?? null },
            ]
          : [{ id: row.id, name: row.nome, type: row.tipo, color: row.cor ?? null }],
      ),
      accounts: (accounts.data || []).map((row: any) => ({ id: row.id, name: row.nome })),
      learned: learnedRows.error
        ? []
        : buildLearnedFinanceCategories(
            (learnedRows.data || []).map((row: any) => ({
              description: row.metadata?.merchant_original || row.descricao,
              categoryId: row.categoria_id,
              type: row.tipo,
              paymentMethod: row.forma_pagamento,
            })),
          ).map((entry) => ({
            ...entry,
            // Aprendizado futuro já na categoria unificada conta+cartão.
            categoryId:
              resolveUnifiedCategoryId(
                entry.categoryId,
                (categories.data || []).map((row: any) => ({ id: row.id, name: row.nome, type: row.tipo })),
              ) || entry.categoryId,
            displayName: (learnedRows.data || []).find((row: any) => row.metadata?.merchant_original === entry.description && row.categoria_id === entry.categoryId)?.descricao })),
      existing: existingRows,
    };
  });

type ImportRowInput = {
  date: string;
  description: string;
  cleanDescription: string;
  amountCents: number;
  type: "receita" | "despesa";
  categoryId?: string | null;
  paymentMethod?: string | null;
  bankId?: string | null;
  isCardBillPayment?: boolean;
  installment?: { number: number; total: number };
  invoiceDate?: string | null;
  purchaseDate?: string | null;
  sourceCardLast4?: string | null;
  reviewedDuplicateId?: string | null;
  selected?: boolean;
};

export const importFinanceStatement = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      companyId: string;
      kind: StatementKind;
      accountId?: string | null;
      rows: ImportRowInput[];
    }) => {
      const companyId = String(input?.companyId || "").trim();
      if (!companyId) throw new Error("Conta não informada.");
      if (input?.kind !== "conta" && input?.kind !== "cartao")
        throw new Error("Escolha extrato da conta ou do cartão.");
      const rows = Array.isArray(input?.rows) ? input.rows : [];
      if (rows.length > 500) throw new Error("O limite é 500 lançamentos por importação. Divida em períodos menores.");
      if (rows.length === 0 || !rows.some(row => row.selected !== false)) throw new Error("Nenhuma linha selecionada para importar.");
      for (const row of rows) {
        if (!isIsoDate(String(row?.date || ""))) throw new Error("Linha com data inválida.");
        if (row.invoiceDate != null && (input.kind !== "cartao" || !isIsoDate(row.invoiceDate) || row.date > row.invoiceDate)) throw new Error("Vencimento de fatura inválido.");
        if (row.purchaseDate != null && (input.kind !== "cartao" || !isIsoDate(row.purchaseDate) || row.purchaseDate > row.date)) throw new Error("Data da compra inválida.");
        if (row.sourceCardLast4 != null && (input.kind !== "cartao" || !/^\d{4}$/.test(row.sourceCardLast4))) throw new Error("Final do cartão inválido.");
        if (!Number.isSafeInteger(row?.amountCents) || row.amountCents <= 0)
          throw new Error("Linha com valor inválido.");
        if (row.type !== "receita" && row.type !== "despesa")
          throw new Error("Linha com tipo inválido.");
        if (typeof row.description !== "string" || typeof row.cleanDescription !== "string" || !String(row?.cleanDescription || "").trim())
          throw new Error("Linha sem descrição.");
      }
      return {
        companyId,
        kind: input.kind,
        accountId: input.accountId ? String(input.accountId).trim() || null : null,
        rows,
      };
    },
  )
  .handler(async ({ context, data }) => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;

    const categoryIds = [...new Set(data.rows.map((row) => row.categoryId).filter(Boolean))];
    if (categoryIds.length > 0) {
      const { data: categories, error } = await db
        .from("fin_categoria")
        .select("id,tipo,ativo")
        .eq("company_id", data.companyId)
        .in("id", categoryIds);
      if (error) throw new Error(error.message);
      const byId = new Map<string, any>((categories || []).map((row: any) => [row.id, row]));
      for (const row of data.rows) {
        if (!row.categoryId) continue;
        const category = byId.get(row.categoryId);
        if (!category || !category.ativo)
          throw new Error("Uma categoria escolhida não está ativa nesta conta.");
        if (category.tipo !== "ambos" && category.tipo !== row.type)
          throw new Error("Uma categoria escolhida não corresponde ao tipo da linha.");
      }
    }

    if (data.kind === "conta" && data.accountId) {
      const { data: account, error } = await db
        .from("fin_conta")
        .select("id")
        .eq("id", data.accountId)
        .eq("company_id", data.companyId)
        .eq("ativo", true)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!account) throw new Error("Conta financeira não encontrada ou inativa.");
    }

    // Reimportar o mesmo arquivo não duplica: chave em metadata.
    const keys = data.rows.map((row) => statementImportKey(data.kind, row));
    // SHA-256 keeps the indexed key bounded even when bank IDs/descriptions are long.
    const dedupeKeys = await Promise.all(data.rows.map(async row => {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(statementDedupePayload(data.kind, data.accountId, row)));
      return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
    }));
    const dates = data.rows.flatMap(row => row.invoiceDate ? [row.date, row.invoiceDate] : [row.date]).sort();
    const existing = await readExistingStatementRows(db, data.companyId, dates[0], dates[dates.length - 1]);
    const byId = new Map(existing.map(entry => [entry.id, entry]));
    // PostgREST uses a GET URL for .in(). Hundreds of long keys can exceed
    // the gateway URL limit and produce the generic "Bad Request".
    for (const batch of statementImportKeyBatches(keys)) {
      const { data: already, error } = await db.from("fin_lancamento")
        .select(EXISTING_COLUMNS).eq("company_id", data.companyId)
        .neq("status", "cancelado").in("metadata->>import_key", batch);
      if (error) { console.error("[statement-import] Verificação de chaves", {code: error.code || "unknown", rows: batch.length}); throw new Error("Falha na verificação de duplicidades do extrato. Nenhum lançamento desta importação foi gravado."); }
      for (const row of already || []) byId.set(row.id, existingEntry(row));
    }
    const matches = reconcileStatementRows(data.rows.map(row => ({...row, bankId: row.bankId || null})), [...byId.values()], data.kind, data.accountId);
    const exclusions = cardStatementExclusions(data.rows.map(row => ({ ...row, bankId: row.bankId || null })), data.kind);
    const batchId = crypto.randomUUID();
    let skippedDuplicates = 0;
    let skippedCardBillPayments = 0;
    let skippedManual = 0;
    const inserts = data.rows.flatMap((row, index) => {
      const importKey = keys[index];
      if (row.selected === false) return [];
      if (row.isCardBillPayment || (data.kind === "cartao" && isStatementCardPayment(row.description))) {
        skippedCardBillPayments += 1;
        return [];
      }
      // Card credits are not deposits. A full same-invoice refund cancels its matched purchase.
      if (exclusions[index] || (data.kind === "cartao" && row.type === "receita")) return [];
      const match = matches[index];
      if (match.duplicate && (match.duplicateKind === "imported" || match.duplicateKind === "file" ||
        !match.matchedEntryId || row.reviewedDuplicateId !== match.matchedEntryId)) {
        skippedDuplicates += 1;
        if (match.duplicateKind === "manual" || match.duplicateKind === "possible") skippedManual += 1;
        return [];
      }
      const isCard = data.kind === "cartao";
      const paymentMethod = isCard ? "cartao" : row.paymentMethod || null;
      return [
        {
          company_id: data.companyId,
          tipo: row.type,
          // Descrição limpa (pessoa/estabelecimento): é ela que alimenta
          // o aprendizado para não perguntar de novo no futuro.
          descricao: row.cleanDescription.trim().slice(0, 240),
          valor_cents: row.amountCents,
          categoria_id: row.categoryId || null,
          conta_id: isCard ? null : data.accountId,
          forma_pagamento: paymentMethod,
          metadata: financeCardTransactionMetadata(row.type, paymentMethod, {
            channel: "importacao_extrato",
            import_kind: data.kind,
            import_key: importKey,
            import_dedupe_v2: dedupeKeys[index],
            import_source_account_id: isCard ? null : data.accountId,
            bank_id: row.bankId || null,
            import_batch: batchId,
            merchant_original: cleanStatementDescription(row.description),
            ...(isCard && row.sourceCardLast4 ? { statement_card_last4: row.sourceCardLast4 } : {}),
            ...(isCard && row.invoiceDate ? {
              statement_invoice_date: row.invoiceDate,
              statement_purchase_date: row.purchaseDate || row.date,
              statement_transaction_date: row.date,
              statement_card_last4: row.sourceCardLast4 || null,
            } : {}),
          }),
          parcela_numero: isCard && Number.isInteger(row.installment?.number) && Number.isInteger(row.installment?.total) && row.installment!.number > 0 && row.installment!.total >= row.installment!.number && row.installment!.total <= 99 ? row.installment!.number : null,
          parcela_total: isCard && Number.isInteger(row.installment?.number) && Number.isInteger(row.installment?.total) && row.installment!.number > 0 && row.installment!.total >= row.installment!.number && row.installment!.total <= 99 ? row.installment!.total : null,
          status: "pago",
          vencimento: isCard && row.invoiceDate ? row.invoiceDate : row.date,
          // Cartão fora do saldo até a quitação, como o modelo atual.
          pago_em: isCard && row.type === "despesa" ? null : row.date,
          competencia: isCard && row.invoiceDate ? row.invoiceDate : row.date,
          ocorrido_em: `${row.date}T12:00:00.000Z`,
          fonte: "manual",
          original_input: row.description.slice(0, 1000),
          created_by: context.userId,
        },
      ];
    });

    if (inserts.length > 0) {
      const { error } = await db.from("fin_lancamento").insert(inserts);
      if (error?.code === "23505") throw new Error("Outro lançamento igual foi salvo durante a importação. Nenhuma linha deste lote foi gravada. Reabra a revisão para conferir e tente novamente.");
      if (error) { console.error("[statement-import] Inserção", {code: error.code || "unknown", rows: inserts.length}); throw new Error("Não foi possível confirmar o salvamento. Consulte o histórico, confira as categorias e tente novamente."); }
    }
    return {
      batchId,
      imported: inserts.length,
      skippedDuplicates,
      skippedManual,
      skippedCardBillPayments,
    };
  });

/** History is scoped to the authenticated importer; legacy entries are left alone. */
export const listFinanceStatementImports = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { companyId: string }) => ({ companyId: String(input?.companyId || "") }))
  .handler(async ({ context, data }) => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const { data: rows, error } = await db.from("fin_lancamento")
      .select("metadata,created_at,status,valor_cents,tipo")
      .eq("company_id", data.companyId).eq("created_by", context.userId)
      .eq("metadata->>channel", "importacao_extrato")
      .not("metadata->>import_batch", "is", null)
      .order("created_at", { ascending: false }).limit(1000);
    if (error) throw new Error(error.message);
    const batches = new Map<string, { id: string; createdAt: string; kind: string; count: number; active: number }>();
    for (const row of rows || []) {
      const id = row.metadata?.import_batch;
      if (!id) continue;
      const batch = batches.get(id) || { id, createdAt: row.created_at, kind: row.metadata?.import_kind, count: 0, active: 0 };
      batch.count++;
      if (row.status !== "cancelado") batch.active++;
      batches.set(id, batch);
    }
    return [...batches.values()].slice(0, 20);
  });

/** Soft cancellation only; never alter previous imports, settled card bills or edited entries. */
export const undoFinanceStatementImport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { companyId: string; batchId: string }) => {
    if (!/^[0-9a-f-]{36}$/i.test(input?.batchId || "")) throw new Error("Importação inválida.");
    return { companyId: String(input.companyId), batchId: String(input.batchId) };
  })
  .handler(async ({ context, data }) => {
    await authorize(context, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const scope = (q: any) => q.eq("company_id", data.companyId)
      .eq("created_by", context.userId)
      .eq("metadata->>channel", "importacao_extrato")
      .eq("metadata->>import_batch", data.batchId);
    const { data: rows, error } = await scope(db.from("fin_lancamento").select("id,created_at,updated_at,status,metadata")).neq("status", "cancelado");
    if (error) throw new Error(error.message);
    if (!rows?.length) throw new Error("Não há lançamentos ativos nessa importação.");
    if (rows.some((row: any) => row.updated_at !== row.created_at || row.metadata?.card_payment_batch_id || row.metadata?.card_settlement === "settled"))
      throw new Error("Essa importação contém lançamentos editados ou quitados. Revise-os individualmente.");
    // All lines in one INSERT share their timestamp. Match it to avoid overwriting a later edit.
    const timestamp = rows[0].updated_at;
    if (rows.some((row: any) => row.updated_at !== timestamp)) throw new Error("Os lançamentos precisam de revisão individual.");
    const { data: result, error: updateError } = await scope(db.from("fin_lancamento").update({status:"cancelado"}))
      .eq("updated_at", timestamp).in("id", rows.map((row: any) => row.id)).neq("status","cancelado").select("id");
    if (updateError) throw new Error(updateError.message);
    return { cancelled: result?.length || 0, requested: rows.length };
  });
