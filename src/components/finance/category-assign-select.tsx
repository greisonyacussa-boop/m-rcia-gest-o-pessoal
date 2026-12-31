import { useState } from "react";
import { setFinanceTransactionCategory } from "@/lib/finance-dashboard.functions";
import { unifiedCategoryOptions } from "@/lib/finance-category-aliases";

export type FinanceCategoryOption = {
  id: string;
  name: string;
  color?: string | null;
  type: string;
};

/**
 * Seletor para pôr/trocar a categoria de um lançamento direto na lista
 * (ex.: itens "Sem categoria" do extrato). Salva na hora e ensina a
 * MárcIA: próximos Pix/lançamentos do mesmo remetente/descrição já vêm
 * categorizados, e os iguais ainda sem categoria são atualizados junto.
 */
export function CategoryAssignSelect({
  companyId,
  transactionId,
  currentCategoryId,
  options,
  onSaved,
}: {
  companyId?: string;
  transactionId: string;
  /** Id da categoria atual; "uncategorized"/null = sem categoria. */
  currentCategoryId?: string | null;
  options: FinanceCategoryOption[];
  onSaved?: () => void;
}) {
  const [value, setValue] = useState(
    currentCategoryId && currentCategoryId !== "uncategorized" ? currentCategoryId : "",
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const visibleOptions = unifiedCategoryOptions(options);
  if (!companyId || !visibleOptions.length) return null;

  const save = async (next: string) => {
    setValue(next);
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const result: any = await setFinanceTransactionCategory({
        data: { companyId, transactionId, categoryId: next || null },
      });
      if (next) {
        setMessage(
          result?.alsoUpdated > 0
            ? `Aprendido ✓ Mais ${result.alsoUpdated} igual(is) sem categoria atualizado(s).`
            : "Aprendido ✓ Próximos iguais já vêm nesta categoria.",
        );
      } else {
        setMessage("Categoria removida.");
      }
      window.dispatchEvent(new CustomEvent("marcia:finance-updated"));
      onSaved?.();
    } catch (err: any) {
      setError(err?.message || "Não foi possível salvar a categoria.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <span className="block">
      <select
        aria-label="Categoria do lançamento"
        value={value}
        disabled={saving}
        onChange={(event) => void save(event.target.value)}
        className="mt-1 w-full max-w-[220px] rounded-lg border border-border bg-background px-2 py-1.5 text-[11px] font-semibold text-foreground disabled:opacity-60"
      >
        <option value="">Sem categoria — toque para escolher</option>
        {visibleOptions.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
      {saving && <span className="mt-0.5 block text-[10px] text-muted-foreground">Salvando…</span>}
      {message && (
        <span className="mt-0.5 block text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
          {message}
        </span>
      )}
      {error && <span className="mt-0.5 block text-[10px] font-bold text-rose-600">{error}</span>}
    </span>
  );
}
