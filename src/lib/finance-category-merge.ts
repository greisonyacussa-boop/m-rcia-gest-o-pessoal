export type CategoryMergePreview = {
  sourceId: string;
  sourceName: string;
  targetId: string;
  targetName: string;
  transactions: number;
  recurrences: number;
  budgets: number;
  activeChildren: number;
  budgetConflicts: number;
};

export function categoryMergeBlocker(preview: CategoryMergePreview): string | null {
  if (preview.sourceId === preview.targetId) return "Escolha categorias diferentes.";
  if (preview.activeChildren > 0)
    return "Mova as subcategorias ativas antes de unir esta categoria.";
  if (preview.budgetConflicts > 0)
    return "Há orçamentos em comum no mesmo mês. Ajuste-os primeiro; limites não serão somados automaticamente.";
  return null;
}
