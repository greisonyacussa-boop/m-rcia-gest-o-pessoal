/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { CategoryMergePreview } from "./finance-category-merge";
import { loadFinanceRows } from "./finance-balance";
import {
  financeCategoryDuplicateMessage,
  makeFinanceSubcategoryName,
  splitFinanceCategoryName,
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
  parentId?: unknown;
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
  let name = data.name;
  if (data.parentId) {
    const { data: parent, error } = await db
      .from("fin_categoria")
      .select("id,nome,tipo,ativo")
      .eq("company_id", data.companyId)
      .eq("id", data.parentId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!parent || !parent.ativo || parent.tipo !== data.type || splitFinanceCategoryName(parent.nome).child)
      throw new Error("Escolha uma categoria principal ativa do mesmo tipo.");
    name = makeFinanceSubcategoryName(parent.nome, data.name);
  } else if (name.includes("›")) {
    throw new Error("Escolha uma categoria principal para criar uma subcategoria.");
  }
  const existing = await loadFinanceRows<FinanceCategoryCandidate>(({ from, to }) =>
    db
      .from("fin_categoria")
      .select("id,nome,tipo,cor,company_id")
      .eq("company_id", data.companyId)
      .eq("tipo", data.type)
      .order("id")
      .range(from, to),
  );
  if (isFinanceCategoryDuplicate(existing, { ...data, name })) {
    throw new Error(financeCategoryDuplicateMessage(data.type));
  }

  const { data: row, error } = await db
    .from("fin_categoria")
    .insert({
      company_id: data.companyId,
      nome: name,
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

/** Authorized server-only edit; the database changes a root and its children atomically. */
export const editFinanceCategory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: FinanceCategoryInput & { categoryId: string }) => {
    const draft = validateFinanceCategoryInput(input);
    const categoryId = String(input?.categoryId || "").trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(categoryId))
      throw new Error("Categoria inválida.");
    return { ...draft, categoryId };
  })
  .handler(async ({ context, data }) => {
    const { requireCompanyAdminAccess } = await import("./company-admin-access.server");
    const access = await requireCompanyAdminAccess(context.supabase, context.userId, data.companyId);
    const { assertCompanyOperational } = await import("./plan-limits.server");
    await assertCompanyOperational(data.companyId, { superAdminBypass: access.isSuperAdmin });
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await (supabaseAdmin as any).rpc("edit_finance_category", {
      _company_id: data.companyId, _category_id: data.categoryId,
      _name: data.name, _color: data.color, _parent_id: data.parentId || null,
    });
    if (error) throw new Error(error.code === "23505" ? financeCategoryDuplicateMessage(data.type) : error.message);
    return { success: true };
  });


function validateMerge(input: { companyId: string; sourceId: string; targetId: string }) {
  const values = { companyId: String(input?.companyId || "").trim(), sourceId: String(input?.sourceId || "").trim(), targetId: String(input?.targetId || "").trim() };
  if (Object.values(values).some(value => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))) throw new Error("Categorias ou empresa inválidas.");
  if (values.sourceId === values.targetId) throw new Error("Escolha categorias diferentes.");
  return values;
}

export const previewFinanceCategoryMerge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(validateMerge)
  .handler(async ({ context, data }): Promise<CategoryMergePreview> => {
    const { requireCompanyAdminAccess } = await import("./company-admin-access.server");
    await requireCompanyAdminAccess(context.supabase, context.userId, data.companyId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: preview, error } = await (supabaseAdmin as any).rpc("preview_finance_category_merge", {
      _company_id: data.companyId, _source_id: data.sourceId, _target_id: data.targetId,
    });
    if (error) throw new Error(error.message);
    return preview as CategoryMergePreview;
  });

export const mergeFinanceCategories = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { companyId: string; sourceId: string; targetId: string; preview: CategoryMergePreview }) => {
    const values = validateMerge(input);
    if (!input.preview || input.preview.sourceId !== values.sourceId || input.preview.targetId !== values.targetId) throw new Error("Confira a prévia antes de confirmar.");
    return { ...values, preview: input.preview };
  })
  .handler(async ({ context, data }) => {
    const { requireCompanyAdminAccess } = await import("./company-admin-access.server");
    const access = await requireCompanyAdminAccess(context.supabase, context.userId, data.companyId);
    const { assertCompanyOperational } = await import("./plan-limits.server");
    await assertCompanyOperational(data.companyId, { superAdminBypass: access.isSuperAdmin });
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: result, error } = await (supabaseAdmin as any).rpc("merge_finance_categories", {
      _company_id: data.companyId, _source_id: data.sourceId, _target_id: data.targetId,
      _actor_id: context.userId, _expected: data.preview,
    });
    if (error) throw new Error(error.message);
    return result as CategoryMergePreview & { historyId: string };
  });
