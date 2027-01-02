/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { loadFinanceRows } from "./finance-balance";

// Deliberate whitelist: no access tokens, bank connections, integration secrets,
// receipt attachments, raw prompts, or unrelated companies.
const FINANCE_EXPORT_TABLES = [
  ["fin_categoria", "id,nome,tipo,cor,ativo,created_at", "id"],
  ["fin_conta", "id,nome,instituicao,tipo,moeda,saldo_cents,saldo_disponivel_cents,cor,ativo,created_at,updated_at", "id"],
  ["fin_cartao", "id,nome,conta_id,bandeira,ultimos_quatro,limite_cents,fechamento_dia,vencimento_dia,cor,ativo,created_at,updated_at", "id"],
  ["fin_fatura", "id,cartao_id,competencia,fechamento_em,vencimento_em,total_cents,pago_cents,status,created_at,updated_at", "id"],
  ["fin_lancamento", "id,tipo,descricao,valor_cents,status,competencia,vencimento,pago_em,ocorrido_em,categoria_id,conta_id,cartao_id,fatura_id,recorrencia_id,forma_pagamento,parcela_numero,parcela_total,estabelecimento,observacao,fonte,metadata,created_at,updated_at", "id"],
  ["fin_recorrencia", "id,tipo,descricao,valor_cents,categoria_id,conta_id,frequencia,proxima_data,termina_em,ativo,created_at,updated_at", "id"],
  ["fin_orcamento", "id,categoria_id,competencia,limite_cents,alerta_percentual,created_at,updated_at", "id"],
  ["fin_meta", "id,nome,objetivo_cents,acumulado_cents,prazo,status,icone,cor,created_at,updated_at", "id"],
  ["fin_investimento", "id,nome,tipo,instituicao,valor_atual_cents,created_at,updated_at", "id"],
  ["fin_patrimonio_meta", "company_id,objetivo_cents,updated_at", "company_id"],
] as const;

const FINANCIAL_METADATA = new Set([
  "card_settlement", "card_partial_paid", "card_partial_of", "card_paid_account_id",
  "card_paid_at", "card_payment_batch_id", "card_bill_payment", "kind",
  "channel", "import_batch", "import_kind", "import_key", "import_dedupe_v2",
  "import_source_account_id", "merchant_original", "statement_invoice_date",
  "statement_purchase_date", "statement_transaction_date", "statement_card_last4",
]);

export const exportFinanceData = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { companyId: string }) => ({ companyId: String(input?.companyId || "").trim() }))
  .handler(async ({ context, data }) => {
    const { requireCompanyAdminAccess } = await import("./company-admin-access.server");
    await requireCompanyAdminAccess(context.supabase, context.userId, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const rows = await Promise.all(FINANCE_EXPORT_TABLES.map(async ([table, columns, order]) => {
      const records = await loadFinanceRows<any>(({ from, to }) =>
        db.from(table).select(columns).eq("company_id", data.companyId).order(order).range(from, to), 500);
      return [table, table === "fin_lancamento" ? records.map(record => ({
        ...record,
        metadata: Object.fromEntries(Object.entries(record.metadata || {}).filter(([key, value]) =>
          FINANCIAL_METADATA.has(key) && (value === null || ["string", "number", "boolean"].includes(typeof value)))),
      })) : records] as const;
    }));
    return {
      format: "marcia-finance-export",
      version: 1,
      exported_at: new Date().toISOString(),
      company_id: data.companyId,
      data: Object.fromEntries(rows),
    };
  });
