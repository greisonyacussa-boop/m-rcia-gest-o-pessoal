/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { loadFinanceRows } from "./finance-balance";
import {
  financeCategoryDuplicateMessage,
  isFinanceCategoryDuplicate,
  validateFinanceCategoryInput,
  type FinanceCategoryCandidate,
  type FinanceCategoryInput,
  type FinanceCategoryType,
} from "./finance-category-rules";

export type FinanceCategory = {
  id: string;
  name: string;
  color: string;
  type: FinanceCategoryType;
};

function validateCreateInput(input: {
  companyId?: unknown;
  name?: unknown;
  type?: unknown;
  color?: unknown;
}): FinanceCategoryInput {
  return validateFinanceCategoryInput(input);
}

/**
 * Cria a categoria com a mesma validação e checagem de duplicidade do fluxo
 * de cadastro. Quem chama é responsável por autorizar (papel de admin da
 * empresa) e por garantir que a empresa está operacional — a checagem de
 * papel precede toda leitura/escrita com o cliente de serviço.
 */
export async function insertFinanceCategoryRow(
  db: any,
  data: FinanceCategoryInput,
): Promise<FinanceCategory> {
  const existing = await loadFinanceRows<FinanceCategoryCandidate>(({ from, to }) =>
    db
      .from("fin_categoria")
      .select("id,nome,tipo,cor,company_id")
      .eq("company_id", data.companyId)
      .eq("tipo", data.type)
      .order("id")
      .range(from, to),
  );
  if (isFinanceCategoryDuplicate(existing, data)) {
    throw new Error(financeCategoryDuplicateMessage(data.type));
  }

  const { data: row, error } = await db
    .from("fin_categoria")
    .insert({
      company_id: data.companyId,
      nome: data.name,
      tipo: data.type,
      cor: data.color,
      ativo: true,
    })
    .select("id,nome,tipo,cor")
    .single();
  if (error) {
    if (error.code === "23505") throw new Error(financeCategoryDuplicateMessage(data.type));
    throw new Error(error.message);
  }

  return {
    id: row.id,
    name: row.nome,
    color: row.cor,
    type: row.tipo,
  };
}

export const createFinanceCategory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(validateCreateInput)
  .handler(async ({ context, data }): Promise<FinanceCategory> => {
    const { requireCompanyAdminAccess } = await import("./company-admin-access.server");
    const access = await requireCompanyAdminAccess(
      context.supabase,
      context.userId,
      data.companyId,
    );
    const { assertCompanyOperational } = await import("./plan-limits.server");
    await assertCompanyOperational(data.companyId, { superAdminBypass: access.isSuperAdmin });

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return insertFinanceCategoryRow(supabaseAdmin as any, data);
  });

/** Categorias ativas da empresa, para o seletor de categoria do chat da MárcIA. */
export const listFinanceCategories = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { companyId?: unknown; type?: unknown }) => {
    const companyId = String(input?.companyId ?? "").trim();
    if (!companyId) throw new Error("Empresa não informada.");
    const type = input?.type;
    if (type !== undefined && type !== "receita" && type !== "despesa")
      throw new Error("Tipo de categoria inválido.");
    return { companyId, type: type as FinanceCategoryType | undefined };
  })
  .handler(async ({ context, data }): Promise<FinanceCategory[]> => {
    const { requireCompanyMemberAccess } = await import("./company-admin-access.server");
    await requireCompanyMemberAccess(context.supabase, context.userId, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const query = (supabaseAdmin as any)
      .from("fin_categoria")
      .select("id,nome,tipo,cor")
      .eq("company_id", data.companyId)
      .eq("ativo", true)
      .order("nome");
    const { data: rows, error } = data.type ? await query.eq("tipo", data.type) : await query;
    if (error) throw new Error(error.message);
    return (rows || []).map((row: any) => ({
      id: row.id,
      name: row.nome,
      color: row.cor,
      type: row.tipo as FinanceCategoryType,
    }));
  });
