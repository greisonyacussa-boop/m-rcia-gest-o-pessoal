/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { financeCardTransactionMetadata } from "./finance-balance";
import { buildLearnedFinanceCategories } from "./finance-local-parse";
import { isIsoDate } from "./finance-period";
import { statementImportKey, type StatementKind } from "./finance-statement-import";

/**
 * Importação de extrato OFX/CSV: prepara a revisão (categorias,
 * aprendizado do histórico e lançamentos existentes para duplicidade) e
 * salva só as linhas confirmadas na revisão. Conta e cartão separados:
 * cartão entra como gasto de cartão, fora do saldo até a quitação;
 * pagamento de fatura na conta não vira despesa nova (não duplica).
 * Sem SQL novo: a chave de importação vai em metadata.import_key.
 */

async function authorize(context: any, companyId: string) {
  const { requireCompanyMemberAccess } = await import("./company-admin-access.server");
  const access = await requireCompanyMemberAccess(context.supabase, context.userId, companyId);
  const { assertCompanyOperational } = await import("./plan-limits.server");
  await assertCompanyOperational(companyId, { superAdminBypass: access.isSuperAdmin });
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
        .select("descricao,categoria_id,tipo,forma_pagamento")
        .eq("company_id", data.companyId)
        .not("categoria_id", "is", null)
        .neq("status", "cancelado")
        .order("created_at", { ascending: false })
        .limit(500),
      db
        .from("fin_lancamento")
        .select("descricao,tipo,valor_cents,competencia,metadata")
        .eq("company_id", data.companyId)
        .neq("status", "cancelado")
        .gte("competencia", data.from)
        .lte("competencia", data.to)
        .limit(2000),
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
              description: row.descricao,
              categoryId: row.categoria_id,
              type: row.tipo,
              paymentMethod: row.forma_pagamento,
            })),
          ),
      existing: existingRows.error
        ? []
        : (existingRows.data || []).map((row: any) => ({
            date: String(row.competencia).slice(0, 10),
            amountCents: Number(row.valor_cents || 0),
            type: row.tipo,
            description: row.descricao,
            importKey: row.metadata?.import_key || null,
          })),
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
      const rows = Array.isArray(input?.rows) ? input.rows.slice(0, 500) : [];
      if (rows.length === 0) throw new Error("Nenhuma linha selecionada para importar.");
      for (const row of rows) {
        if (!isIsoDate(String(row?.date || ""))) throw new Error("Linha com data inválida.");
        if (!Number.isSafeInteger(row?.amountCents) || row.amountCents <= 0)
          throw new Error("Linha com valor inválido.");
        if (row.type !== "receita" && row.type !== "despesa")
          throw new Error("Linha com tipo inválido.");
        if (!String(row?.cleanDescription || "").trim())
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
      const byId = new Map((categories || []).map((row: any) => [row.id, row]));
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
    const { data: already, error: alreadyError } = await db
      .from("fin_lancamento")
      .select("metadata")
      .eq("company_id", data.companyId)
      .neq("status", "cancelado")
      .in("metadata->>import_key", keys);
    if (alreadyError) throw new Error(alreadyError.message);
    const existingKeys = new Set(
      (already || []).map((row: any) => row.metadata?.import_key).filter(Boolean),
    );

    let skippedDuplicates = 0;
    let skippedCardBillPayments = 0;
    const seen = new Set<string>();
    const inserts = data.rows.flatMap((row, index) => {
      const importKey = keys[index];
      if (row.isCardBillPayment) {
        skippedCardBillPayments += 1;
        return [];
      }
      if (existingKeys.has(importKey) || seen.has(importKey)) {
        skippedDuplicates += 1;
        return [];
      }
      seen.add(importKey);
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
            bank_id: row.bankId || null,
          }),
          status: "pago",
          vencimento: row.date,
          // Cartão fora do saldo até a quitação, como o modelo atual.
          pago_em: isCard && row.type === "despesa" ? null : row.date,
          competencia: row.date,
          ocorrido_em: `${row.date}T12:00:00.000Z`,
          fonte: "manual",
          original_input: row.description.slice(0, 1000),
          created_by: context.userId,
        },
      ];
    });

    if (inserts.length > 0) {
      const { error } = await db.from("fin_lancamento").insert(inserts);
      if (error) throw new Error(error.message);
    }
    return {
      imported: inserts.length,
      skippedDuplicates,
      skippedCardBillPayments,
    };
  });
