/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Check, CreditCard, Landmark, Plus, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  applyStatementCategoryAnswer,
  buildStatementReview,
  statementSelectedTotals,
  uncertainStatementGroups,
  type StatementKind,
  type StatementRow,
} from "@/lib/finance-statement-import";
import {
  importFinanceStatement,
  prepareFinanceStatementImport,
} from "@/lib/finance-statement-import.functions";
import type { LearnedFinanceCategory, LocalFinanceCategory } from "@/lib/finance-local-parse";

const money = (cents: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

const dateLabel = (iso: string) => iso.split("-").reverse().join("/");

type CategoryOption = LocalFinanceCategory & { color?: string | null };

/**
 * Importar extrato OFX/CSV com revisão em lote pensada para poucos
 * toques: o que ela já sabe vem pronto, o que não sabe vem agrupado
 * (linhas iguais juntas, responde uma vez só, botões grandes), criar
 * categoria nova sem sair da tela e nada salva sem confirmar.
 */
export function StatementImportDialog({
  companyId,
  canManageCategories,
  onCreateCategory,
  onImported,
}: {
  companyId: string;
  canManageCategories: boolean;
  onCreateCategory: (draft: {
    name: string;
    type: "receita" | "despesa";
    color: string;
  }) => Promise<{ id: string; name: string; type: string; color?: string | null }>;
  onImported: () => void;
}) {
  const prepare = useServerFn(prepareFinanceStatementImport);
  const importStatement = useServerFn(importFinanceStatement);
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<StatementKind>("conta");
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<StatementRow[] | null>(null);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; name: string }>>([]);
  const [accountId, setAccountId] = useState<string>("");
  const [newCategoryName, setNewCategoryName] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);

  const totals = useMemo(() => (rows ? statementSelectedTotals(rows) : null), [rows]);
  const groups = useMemo(() => (rows ? uncertainStatementGroups(rows) : []), [rows]);
  const categoryName = (id: string | null) =>
    categories.find((category) => category.id === id)?.name || "Sem categoria";

  function reset() {
    setRows(null);
    setShowAll(false);
    setNewCategoryName({});
    if (fileRef.current) fileRef.current.value = "";
  }

  async function handleFile(file: File) {
    setBusy(true);
    try {
      const text = await file.text();
      // Primeira leitura só para descobrir o período do arquivo.
      const probe = buildStatementReview({ text, kind, categories: [] });
      if (probe.length === 0) {
        toast.error("Não achei lançamentos nesse arquivo. Exporte do banco em OFX ou CSV.");
        return;
      }
      const dates = probe.map((row) => row.date).sort();
      const prepared: any = await prepare({
        data: { companyId, from: dates[0], to: dates[dates.length - 1] },
      });
      setCategories(prepared.categories);
      setAccounts(prepared.accounts);
      setRows(
        buildStatementReview({
          text,
          kind,
          categories: prepared.categories,
          learned: prepared.learned as LearnedFinanceCategory[],
          existing: prepared.existing,
        }),
      );
    } catch (error: any) {
      toast.error(error?.message || "Não consegui ler esse extrato.");
    } finally {
      setBusy(false);
    }
  }

  function answerGroup(groupKey: string, categoryId: string) {
    if (!rows) return;
    // Vale para todas as linhas iguais do arquivo, de uma vez.
    setRows(applyStatementCategoryAnswer(rows, groupKey, categoryId).rows);
    toast.success("Anotado. Da próxima vez ela já sabe essa.");
  }

  async function createAndAnswer(
    group: { key: string; type: "receita" | "despesa"; label: string },
  ) {
    const name = (newCategoryName[group.key] || group.label).trim();
    if (!name) return;
    setBusy(true);
    try {
      const created = await onCreateCategory({ name, type: group.type, color: "#7C3AED" });
      setCategories((current) => [
        ...current,
        { id: created.id, name: created.name, type: group.type, color: created.color },
      ]);
      answerGroup(group.key, created.id);
    } catch (error: any) {
      toast.error(error?.message || "Não consegui criar a categoria.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmImport() {
    if (!rows || !totals || totals.count === 0) return;
    setBusy(true);
    try {
      const result: any = await importStatement({
        data: {
          companyId,
          kind,
          accountId: kind === "conta" && accountId ? accountId : null,
          rows: rows
            .filter((row) => row.selected)
            .map((row) => ({
              date: row.date,
              description: row.description,
              cleanDescription: row.cleanDescription,
              amountCents: row.amountCents,
              type: row.type,
              categoryId: row.categoryId,
              paymentMethod: row.paymentMethod,
              bankId: row.bankId,
              isCardBillPayment: row.isCardBillPayment,
            })),
        },
      });
      toast.success(
        `${result.imported} lançamento(s) importado(s)` +
          (result.skippedDuplicates ? `, ${result.skippedDuplicates} duplicado(s) pulado(s)` : "") +
          (result.skippedCardBillPayments
            ? `, ${result.skippedCardBillPayments} pagamento(s) de fatura sem duplicar`
            : "") +
          ".",
      );
      setOpen(false);
      reset();
      onImported();
    } catch (error: any) {
      toast.error(error?.message || "Não consegui importar o extrato.");
    } finally {
      setBusy(false);
    }
  }

  const visibleRows = rows ? (showAll ? rows : rows.slice(0, 30)) : [];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="rounded-xl">
          <Upload /> Importar extrato
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-2xl sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Importar extrato do banco</DialogTitle>
          <DialogDescription>
            Exporte no banco em <strong>OFX</strong> ou <strong>CSV</strong> (sem senha). Conta e
            cartão separados. Ela categoriza o que já sabe, pergunta só o que não sabe e nada é
            salvo sem você confirmar.
          </DialogDescription>
        </DialogHeader>

        {!rows ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Button
                type="button"
                variant={kind === "conta" ? "default" : "outline"}
                className="h-16 rounded-2xl text-base"
                onClick={() => setKind("conta")}
              >
                <Landmark /> Extrato da conta
              </Button>
              <Button
                type="button"
                variant={kind === "cartao" ? "default" : "outline"}
                className="h-16 rounded-2xl text-base"
                onClick={() => setKind("cartao")}
              >
                <CreditCard /> Extrato do cartão
              </Button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".ofx,.csv,text/csv"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void handleFile(file);
              }}
            />
            <Button
              type="button"
              className="h-14 w-full rounded-2xl text-base"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              <Upload /> {busy ? "Lendo o arquivo..." : "Escolher arquivo OFX ou CSV"}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 text-sm">
              <span className="rounded-full bg-muted px-3 py-1">{rows.length} linhas</span>
              <span className="rounded-full bg-muted px-3 py-1">
                {totals?.count} selecionadas
              </span>
              <span className="rounded-full bg-muted px-3 py-1">
                Entradas {money(totals?.incomeCents || 0)}
              </span>
              <span className="rounded-full bg-muted px-3 py-1">
                Saídas {money(totals?.expenseCents || 0)}
              </span>
              {totals && totals.duplicateCount > 0 ? (
                <span className="rounded-full bg-amber-500/15 px-3 py-1">
                  {totals.duplicateCount} possível(is) duplicada(s), desmarcada(s)
                </span>
              ) : null}
              {totals && totals.cardBillCount > 0 ? (
                <span className="rounded-full bg-amber-500/15 px-3 py-1">
                  {totals.cardBillCount} pagamento(s) de fatura, sem duplicar
                </span>
              ) : null}
            </div>

            {kind === "conta" && accounts.length > 0 ? (
              <Select value={accountId || "none"} onValueChange={(v) => setAccountId(v === "none" ? "" : v)}>
                <SelectTrigger className="h-12 rounded-xl">
                  <SelectValue placeholder="Conta (opcional)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sem conta específica</SelectItem>
                  {accounts.map((account) => (
                    <SelectItem key={account.id} value={account.id}>
                      {account.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}

            {groups.length > 0 ? (
              <div className="space-y-3">
                <p className="font-medium">
                  Ela não sabe {groups.length} {groups.length === 1 ? "categoria" : "categorias"}.
                  Responde uma vez e ela aprende:
                </p>
                {groups.map((group) => {
                  const options = categories.filter((c) => c.type === group.type);
                  return (
                    <div key={group.key} className="rounded-2xl border p-3">
                      <p className="text-base font-medium">
                        {group.label}{" "}
                        <span className="text-sm text-muted-foreground">
                          · {group.rowIds.length}x · {money(group.totalCents)} ·{" "}
                          {group.type === "receita" ? "entrada" : "saída"}
                        </span>
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {options.slice(0, 8).map((category) => (
                          <Button
                            key={category.id}
                            type="button"
                            variant="outline"
                            className="h-11 rounded-xl px-4 text-base"
                            disabled={busy}
                            onClick={() => answerGroup(group.key, category.id)}
                          >
                            {category.name}
                          </Button>
                        ))}
                      </div>
                      {options.length > 8 ? (
                        <Select onValueChange={(value) => answerGroup(group.key, value)}>
                          <SelectTrigger className="mt-2 h-12 rounded-xl">
                            <SelectValue placeholder="Outra categoria..." />
                          </SelectTrigger>
                          <SelectContent>
                            {options.map((category) => (
                              <SelectItem key={category.id} value={category.id}>
                                {category.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : null}
                      {canManageCategories ? (
                        <div className="mt-2 flex gap-2">
                          <Input
                            className="h-12 rounded-xl text-base"
                            placeholder={`Nova categoria (ex.: ${group.label})`}
                            value={newCategoryName[group.key] || ""}
                            onChange={(event) =>
                              setNewCategoryName((current) => ({
                                ...current,
                                [group.key]: event.target.value,
                              }))
                            }
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            className="h-12 shrink-0 rounded-xl"
                            disabled={busy}
                            onClick={() => void createAndAnswer(group)}
                          >
                            <Plus /> Criar
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="flex items-center gap-2 rounded-2xl bg-emerald-500/10 p-3">
                <Check className="size-5" /> Ela já sabe a categoria de tudo que está selecionado.
              </p>
            )}

            <div className="space-y-1">
              {visibleRows.map((row) => (
                <label
                  key={row.id}
                  className="flex items-center gap-3 rounded-xl border px-3 py-2 text-sm"
                >
                  <input
                    type="checkbox"
                    className="size-5 shrink-0"
                    checked={row.selected}
                    onChange={(event) =>
                      setRows((current) =>
                        (current || []).map((item) =>
                          item.id === row.id ? { ...item, selected: event.target.checked } : item,
                        ),
                      )
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{row.cleanDescription}</span>
                    <span className="block text-muted-foreground">
                      {dateLabel(row.date)} · {categoryName(row.categoryId)}
                      {row.duplicate ? ` · ${row.duplicateReason}` : ""}
                      {row.isCardBillPayment ? " · pagamento de fatura, não duplica" : ""}
                    </span>
                  </span>
                  <span
                    className={row.type === "receita" ? "font-medium text-emerald-600" : "font-medium"}
                  >
                    {row.type === "receita" ? "+" : "-"}
                    {money(row.amountCents)}
                  </span>
                </label>
              ))}
              {rows.length > visibleRows.length ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full"
                  onClick={() => setShowAll(true)}
                >
                  Mostrar todas as {rows.length} linhas
                </Button>
              ) : null}
            </div>

            <div className="sticky bottom-0 flex gap-2 bg-background pb-1 pt-2">
              <Button
                type="button"
                variant="outline"
                className="h-14 rounded-2xl"
                disabled={busy}
                onClick={reset}
              >
                Trocar arquivo
              </Button>
              <Button
                type="button"
                className="h-14 flex-1 rounded-2xl text-base"
                disabled={busy || !totals || totals.count === 0}
                onClick={() => void confirmImport()}
              >
                {busy
                  ? "Importando..."
                  : `Confirmar e importar ${totals?.count || 0} lançamento(s)`}
              </Button>
            </div>
            {totals && totals.uncertainCount > 0 ? (
              <p className="text-sm text-muted-foreground">
                {totals.uncertainCount} linha(s) ainda sem categoria: dá para importar assim e
                categorizar depois, ou responder acima e ela aprende.
              </p>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
