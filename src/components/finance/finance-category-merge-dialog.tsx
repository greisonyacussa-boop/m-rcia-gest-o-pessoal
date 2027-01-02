import { useState } from "react";
import { GitMerge, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { categoryMergeBlocker, type CategoryMergePreview } from "@/lib/finance-category-merge";
import type { FinanceCategoryItem } from "./finance-category-dialog";

export function FinanceCategoryMergeDialog({
  categories,
  onPreview,
  onMerge,
}: {
  categories: readonly FinanceCategoryItem[];
  onPreview: (sourceId: string, targetId: string) => Promise<CategoryMergePreview>;
  onMerge: (preview: CategoryMergePreview) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [sourceId, setSourceId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [preview, setPreview] = useState<CategoryMergePreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = categories
    .filter((c) => c.active !== false && ["receita", "despesa"].includes(c.type))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const source = active.find((c) => c.id === sourceId);
  const targets = active.filter((c) => c.id !== sourceId && c.type === source?.type);
  const reset = () => {
    setPreview(null);
    setConfirmed(false);
    setError("");
  };
  const blocker = preview && categoryMergeBlocker(preview);
  async function inspect() {
    reset();
    setBusy(true);
    try {
      setPreview(await onPreview(sourceId, targetId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível conferir a fusão.");
    } finally {
      setBusy(false);
    }
  }
  async function merge() {
    if (!preview || blocker || !confirmed || busy) return;
    setBusy(true);
    try {
      await onMerge(preview);
      setOpen(false);
      reset();
    } catch (e) {
      reset();
      setError(e instanceof Error ? e.message : "Não foi possível unir as categorias.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (busy) return;
        setOpen(value);
        if (value) {
          setSourceId("");
          setTargetId("");
          reset();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="rounded-xl">
          <GitMerge /> Unir categorias
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl">
        <DialogHeader>
          <DialogTitle>Unir categorias duplicadas</DialogTitle>
          <DialogDescription>
            Transfira os registros para a categoria que deseja manter. A origem será arquivada, sem
            apagar lançamentos ou alterar valores.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Categoria que será arquivada</Label>
            <Select
              disabled={busy}
              value={sourceId}
              onValueChange={(v) => {
                setSourceId(v);
                setTargetId("");
                reset();
              }}
            >
              <SelectTrigger aria-label="Categoria de origem">
                <SelectValue placeholder="Escolher origem" />
              </SelectTrigger>
              <SelectContent>
                {active.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name} · {c.type === "receita" ? "Entrada" : "Saída"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Categoria que permanecerá</Label>
            <Select
              disabled={busy || !source}
              value={targetId}
              onValueChange={(v) => {
                setTargetId(v);
                reset();
              }}
            >
              <SelectTrigger aria-label="Categoria de destino">
                <SelectValue placeholder="Escolher destino" />
              </SelectTrigger>
              <SelectContent>
                {targets.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            variant="outline"
            type="button"
            className="w-full"
            disabled={busy || !source || !targets.some((c) => c.id === targetId)}
            onClick={() => void inspect()}
          >
            {busy && !preview && <Loader2 className="animate-spin" />} Conferir impacto
          </Button>
          {preview && (
            <section className="space-y-3 rounded-xl border bg-muted/20 p-3">
              <p className="text-sm font-semibold break-words">
                {preview.sourceName} → {preview.targetName}
              </p>
              <dl className="grid grid-cols-2 gap-2 text-sm">
                {[
                  ["Lançamentos", preview.transactions],
                  ["Recorrências", preview.recurrences],
                  ["Orçamentos", preview.budgets],
                  ["Subcategorias ativas", preview.activeChildren],
                  ["Conflitos de orçamento", preview.budgetConflicts],
                ].map(([name, value]) => (
                  <div key={name} className="rounded-lg bg-background p-2">
                    <dt className="text-xs text-muted-foreground">{name}</dt>
                    <dd className="font-bold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              {blocker ? (
                <p role="alert" className="text-sm text-destructive">
                  {blocker}
                </p>
              ) : (
                <>
                  <label className="flex gap-2 text-sm items-start">
                    <input
                      type="checkbox"
                      className="mt-1 accent-primary"
                      checked={confirmed}
                      disabled={busy}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />{" "}
                    Confirmo que quero arquivar a origem e transferir seus registros para o destino.
                  </label>
                  <Button
                    type="button"
                    className="w-full"
                    disabled={busy || !confirmed}
                    onClick={() => void merge()}
                  >
                    {busy && <Loader2 className="animate-spin" />} Confirmar fusão
                  </Button>
                </>
              )}
            </section>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
