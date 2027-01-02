// Junção de categorias parecidas (conta + cartão), sem apagar dados.
//
// Pedido do dono (31/12/2026): "Combustível/Automóvel" e "Transporte" são
// a mesma coisa -> Transporte. "Alimentação" (mercado) e compras de
// mercado -> Mercado. iFood é lanche e continua SEPARADO, nunca junta.
//
// A junção é só de exibição/agregação e de aprendizado futuro: nenhum
// lançamento antigo é migrado ou apagado por este mapa. Migrar os
// lançamentos antigos em massa exige prévia + backup + confirmação.

import { splitFinanceCategoryName } from "./finance-category-rules";

export function foldCategoryName(name: string): string {
  return String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Nome unificado da categoria, ou o próprio nome quando não há junção. */
export function unifiedCategoryName(name: string | null | undefined): string {
  const original = String(name || "").trim();
  if (splitFinanceCategoryName(original).child) return original;
  const folded = foldCategoryName(original);
  if (!folded) return original;
  // iFood/lanche nunca junta com Mercado/Alimentação.
  if (folded === "ifood" || folded.startsWith("ifood ")) return original;
  if (
    folded === "combustivel automovel" ||
    folded === "combustivel" ||
    folded === "automovel" ||
    folded === "transporte combustivel"
  ) {
    return "Transporte";
  }
  if (
    folded === "alimentacao" ||
    folded === "alimentacao mercado" ||
    folded === "compras mercado" ||
    folded === "compra mercado" ||
    folded === "supermercado" ||
    folded === "mercado alimentacao"
  ) {
    return "Mercado";
  }
  return original;
}

/** Verdadeiro quando a categoria é uma das que se juntam a outra. */
export function isMergedCategoryName(name: string | null | undefined): boolean {
  const original = String(name || "").trim();
  return Boolean(original) && unifiedCategoryName(original) !== original;
}

export type FinanceCategoryRef = {
  id: string;
  name: string;
  type?: string | null;
  color?: string | null;
};

/**
 * Id da categoria unificada correspondente, quando ela existe na conta.
 * Ex.: lançamento em "Alimentação" com categoria "Mercado" cadastrada ->
 * id de Mercado. Sem a categoria destino, mantém o id original.
 */
export function resolveUnifiedCategoryId(
  categoryId: string | null | undefined,
  categories: readonly FinanceCategoryRef[],
): string | null {
  if (!categoryId) return null;
  const current = categories.find((category) => category.id === categoryId);
  if (!current) return categoryId;
  const targetName = unifiedCategoryName(current.name);
  if (targetName === current.name) return categoryId;
  const target = categories.find(
    (category) =>
      foldCategoryName(category.name) === foldCategoryName(targetName) &&
      (!category.type || !current.type || category.type === current.type || category.type === "ambos"),
  );
  return target?.id || categoryId;
}

/**
 * Opções para escolher categoria: esconde as categorias que se juntam a
 * outra quando a unificada existe, para o aprendizado futuro já nascer
 * na categoria certa. iFood continua aparecendo.
 */
export function unifiedCategoryOptions<T extends FinanceCategoryRef>(
  options: readonly T[],
): T[] {
  const visible = options.filter((option) => {
    if (!isMergedCategoryName(option.name)) return true;
    return resolveUnifiedCategoryId(option.id, options) === option.id;
  });
  // Mesma categoria para conta e cartão: nunca duas opções iguais por meio
  // de pagamento. Mantém a primeira de cada nome unificado/tipo.
  const seen = new Set<string>();
  return visible.filter((option) => {
    const key = `${option.type || ""}:${foldCategoryName(unifiedCategoryName(option.name))}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Group only for reporting; selection and learning retain the actual child ID. */
export function financeCategoryGroupName(name: string): string {
  return unifiedCategoryName(splitFinanceCategoryName(name).parent);
}

export function financeCategoryHierarchyRoots(names: readonly (string | null | undefined)[]): Set<string> {
  return new Set(names.filter((name): name is string => !!name && !!splitFinanceCategoryName(name).child)
    .map(name => foldCategoryName(financeCategoryGroupName(name))));
}

export function financeCategoryGroupId(name: string, id: string, hierarchyRoots: ReadonlySet<string>): string {
  const group = financeCategoryGroupName(name);
  const folded = foldCategoryName(group);
  return group === "Transporte" || group === "Mercado" || hierarchyRoots.has(folded)
    ? `unified:${folded}` : id;
}

export function financeCategoryMatchesFilter(name: string, filter: string): boolean {
  if (name === filter) return true;
  if (splitFinanceCategoryName(filter).child) return false;
  return foldCategoryName(financeCategoryGroupName(name)) === foldCategoryName(financeCategoryGroupName(filter));
}
