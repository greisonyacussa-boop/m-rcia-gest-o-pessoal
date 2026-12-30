/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Check, CreditCard, Eye, EyeOff, Landmark, Plus, Upload } from "lucide-react";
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
  reconcileStatementRows,
  type ExistingFinanceEntry,
  statementSelectedTotals,
  uncertainStatementGroups,
  type StatementKind,
  type StatementRow,
} from "@/lib/finance-statement-import";
import {
  importFinanceStatement,
  listFinanceStatementImports,
  undoFinanceStatementImport,
  prepareFinanceStatementImport,
} from "@/lib/finance-statement-import.functions";
import type { LearnedFinanceCategory, LocalFinanceCategory } from "@/lib/finance-local-parse";

import { detectStatementDocument, parseStatementPdfText } from "@/lib/finance-statement-pdf";
import { readFinancePdf } from "@/lib/finance-pdf-reader";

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
  initialKind = "conta",
  externalFile,
  onFileConsumed,
}: {
  companyId: string;
  canManageCategories: boolean;
  onCreateCategory: (draft: {
    name: string;
    type: "receita" | "despesa";
    color: string;
  }) => Promise<{ id: string; name: string; type: string; color?: string | null }>;
  onImported: () => void;
  initialKind?: StatementKind;
  externalFile?: File | null;
  onFileConsumed?: () => void;
}) {
  const prepare = useServerFn(prepareFinanceStatementImport);
  const importStatement = useServerFn(importFinanceStatement);
  const listImports = useServerFn(listFinanceStatementImports);
  const undoImport = useServerFn(undoFinanceStatementImport);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof listFinanceStatementImports>> | null>(null);
  const [undoId, setUndoId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<StatementKind>(initialKind);
  const [lockedFile, setLockedFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [documentInfo, setDocumentInfo] = useState<{ bank: string | null; cardLast4: string | null; cardLast4s: string[]; invoiceDate: string | null; invoiceTotalCents: number | null; warnings: string[]; skippedLines: string[]; opening: number | null; closing: number | null } | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<StatementRow[] | null>(null);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [accounts, setAccounts] = useState<Array<{ id: string; name: string }>>([]);
  const [accountId, setAccountId] = useState<string>("");
  const [newCategoryName, setNewCategoryName] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);
  const [existing, setExisting] = useState<ExistingFinanceEntry[]>([]);
  const [duplicateOnly, setDuplicateOnly] = useState(false);

  const totals = useMemo(() => (rows ? statementSelectedTotals(rows) : null), [rows]);
  const groups = useMemo(() => (rows ? uncertainStatementGroups(rows) : []), [rows]);
  const categoryName = (id: string | null) =>
    categories.find((category) => category.id === id)?.name || "Sem categoria";

  async function loadHistory() {
    setBusy(true);
    try { setHistory(await listImports({data:{companyId}})); }
    catch (error: any) { toast.error(error?.message || "Não foi possível consultar o histórico."); }
    finally { setBusy(false); }
  }

  async function undoBatch(batchId: string) {
    setBusy(true);
    try {
      const result = await undoImport({data:{companyId,batchId}});
      toast.success(result.cancelled + " lançamentos cancelados." + (result.cancelled !== result.requested ? " Alguns foram alterados; confira o extrato." : ""));
      setUndoId(null);
      onImported();
      await loadHistory();
    } catch (error: any) { toast.error(error?.message || "Não foi possível desfazer."); }
    finally { setBusy(false); }
  }

  function reset() {
    setRows(null);
    setExisting([]);
    setDuplicateOnly(false);
    setHistory(null);
    setUndoId(null);
    setLockedFile(null);
    setPassword("");
    setShowPassword(false);
    setPasswordError("");
    setDocumentInfo(null);
    setAcknowledged(false);
    setShowAll(false);
    setNewCategoryName({});
    if (fileRef.current) fileRef.current.value = "";
  }

  async function handleFile(file: File, suppliedPassword?: string) {
    setBusy(true);
    try {
      if (!file.size || file.size > 10 * 1024 * 1024) throw new Error("Selecione um arquivo de até 10 MB.");
      const isPdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
      const source = isPdf ? await readFinancePdf(file, suppliedPassword) : await file.text();
      setLockedFile(null);
      setPassword("");
      setShowPassword(false);
      setPasswordError("");
      const detected = detectStatementDocument(source);
      const chosenKind = detected.kind || kind;
      setKind(chosenKind);
      const converted = isPdf ? parseStatementPdfText(source, chosenKind, file.name) : { text: source, warnings: [], skippedLines: [], opening: null, closing: null, invoiceDate: null, invoiceTotalCents: null };
      setDocumentInfo({ ...detected, warnings: converted.warnings, skippedLines: converted.skippedLines, opening: converted.opening, closing: converted.closing, invoiceDate: converted.invoiceDate, invoiceTotalCents: converted.invoiceTotalCents });
      const text = converted.text;
      // Primeira leitura só para descobrir o período do arquivo.
      const probe = buildStatementReview({ text, kind: chosenKind, categories: [] });
      if (probe.length === 0) {
        toast.error(isPdf && chosenKind === "cartao" ? "Não reconheci as compras desta fatura. Nenhum lançamento foi salvo. Confira os detalhes abaixo." : "Não achei lançamentos seguros nesse arquivo. Tente OFX/CSV ou, para comprovante avulso, envie uma foto.");
        return;
      }
      const dates = probe.flatMap(row => row.invoiceDate ? [row.date, row.invoiceDate] : [row.date]).sort();
      const prepared: any = await prepare({
        data: { companyId, from: dates[0], to: dates[dates.length - 1] },
      });
      setCategories(prepared.categories);
      setAccounts(prepared.accounts);
      setExisting(prepared.existing);
      const selectedAccount = chosenKind === "conta" && prepared.accounts.length === 1 ? prepared.accounts[0].id : "";
      setAccountId(selectedAccount);
      setRows(
        buildStatementReview({
          text,
          kind: chosenKind,
          categories: prepared.categories,
          learned: prepared.learned as LearnedFinanceCategory[],
          existing: prepared.existing,
          accountId: selectedAccount,
        }),
      );
    } catch (error: any) {
      if (error?.name === "PasswordException") {
        setLockedFile(file);
        setPassword("");
        setShowPassword(false);
        setPasswordError(suppliedPassword ? "O leitor não conseguiu desbloquear o PDF. Confira a senha no leitor do seu banco e tente novamente, sem espaços extras." : "");
      } else toast.error(error?.message || "Não consegui ler esse extrato.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!externalFile) return;
    reset();
    setOpen(true);
    void handleFile(externalFile);
    onFileConsumed?.();
    // One-shot attachment handed over from the chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalFile]);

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
            .map((row) => ({
              selected: row.selected,
              date: row.date,
              description: row.description,
              cleanDescription: row.cleanDescription,
              amountCents: row.amountCents,
              type: row.type,
              categoryId: row.categoryId,
              paymentMethod: row.paymentMethod,
              bankId: row.bankId,
              installment: row.installment,
              invoiceDate: row.invoiceDate,
              purchaseDate: row.purchaseDate,
              sourceCardLast4: row.sourceCardLast4,
              isCardBillPayment: row.isCardBillPayment,
              reviewedDuplicateId: row.duplicate && row.selected ? row.matchedEntryId : null,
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
      toast.error(error?.message === "Bad Request" ? "Falha ao confirmar a importação. Consulte o histórico antes de tentar novamente." : error?.message || "Não consegui importar o extrato.");
    } finally {
      setBusy(false);
    }
  }

  const filteredRows = rows?.filter(row => !duplicateOnly || row.duplicate) || [];
  const visibleRows = showAll || duplicateOnly ? filteredRows : filteredRows.slice(0, 30);
  function selectAccount(value: string) {
    const next = value === "none" ? "" : value;
    setAccountId(next);
    setRows(current => {
      if (!current) return current;
      const matches = reconcileStatementRows(current, existing, kind, next);
      return current.map((row, index) => ({...row, ...matches[index], selected: !matches[index].duplicate && !row.isCardBillPayment && !row.cardExclusion && (row.duplicate || row.selected)}));
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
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
            Exporte no banco em <strong>PDF</strong> (com ou sem senha), <strong>OFX</strong> ou <strong>CSV</strong>. Conta e
            cartão separados. Ela categoriza o que já sabe, pergunta só o que não sabe e nada é
            salvo sem você confirmar.
          </DialogDescription>
        </DialogHeader>

        {!rows ? (
          <div className="space-y-4">
            <Button variant="ghost" disabled={busy} onClick={() => history ? setHistory(null) : void loadHistory()}>{history ? "Ocultar histórico" : "Histórico de importações"}</Button>
            {history && <div className="space-y-2">{history.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma importação nova registrada.</p> : history.map(batch => <div key={batch.id} className="rounded-xl border p-3 text-sm"><p>{new Date(batch.createdAt).toLocaleString("pt-BR")} · {batch.kind === "cartao" ? "Cartão" : "Conta"}</p><p>{batch.active} ativos de {batch.count} lançamentos</p>{batch.active > 0 && (undoId === batch.id ? <div className="flex flex-wrap gap-2"><Button variant="destructive" disabled={busy} onClick={() => void undoBatch(batch.id)}>Confirmar cancelamento</Button><Button variant="outline" onClick={() => setUndoId(null)}>Voltar</Button></div> : <Button variant="outline" disabled={busy} onClick={() => setUndoId(batch.id)}>Desfazer importação</Button>)}</div>)}</div>}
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
            {documentInfo?.warnings.length && !lockedFile ? (
              <div role="alert" className="space-y-2 rounded-xl border border-amber-500 p-3 text-sm">
                {documentInfo.warnings.map(w => <p key={w}>{w}</p>)}
                {documentInfo.skippedLines.length > 0 && <details><summary className="cursor-pointer">Ver linhas que o leitor não reconheceu ({documentInfo.skippedLines.length})</summary><ul className="mt-2 max-h-48 space-y-1 overflow-y-auto break-words">{documentInfo.skippedLines.map((line, i) => <li key={i} className="border-t pt-1">{line}</li>)}</ul></details>}
              </div>
            ) : null}
            {lockedFile && (
              <div className="space-y-2 rounded-xl border p-3">
                <p className="font-medium">PDF protegido por senha</p>
                <p className="text-sm text-muted-foreground">A senha fica no seu dispositivo e não é enviada à IA.</p>
                <div className="relative">
                  <Input type={showPassword ? "text" : "password"} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="Senha do PDF" aria-label="Senha do PDF" className="pr-12" value={password} disabled={busy} onChange={(e) => { setPassword(e.target.value); setPasswordError(""); }} onKeyDown={(e) => { if (e.key === "Enter" && password && !busy) { e.preventDefault(); const value = password; setPassword(""); setShowPassword(false); void handleFile(lockedFile, value); } }} />
                  <Button type="button" variant="ghost" size="icon" className="absolute right-0 top-1/2 -translate-y-1/2" aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"} disabled={busy} onClick={() => setShowPassword(current => !current)}>{showPassword ? <EyeOff /> : <Eye />}</Button>
                </div>
                {passwordError && <p role="alert" className="text-sm text-destructive">{passwordError}</p>}
                <Button disabled={busy || !password} onClick={() => { const value = password; setPassword(""); setShowPassword(false); void handleFile(lockedFile, value); }}>Desbloquear e analisar</Button>
              </div>
            )}
            <input
              ref={fileRef}
              type="file"
              accept=".ofx,.csv,.pdf,text/csv,application/pdf"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) { reset(); void handleFile(file); }
              }}
            />
            <Button
              type="button"
              className="h-14 w-full rounded-2xl text-base"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              <Upload /> {busy ? "Lendo o arquivo..." : "Escolher PDF, OFX ou CSV"}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="font-medium">{kind === "cartao" ? "Fatura de cartão" : "Extrato bancário"}{documentInfo?.bank ? " · " + documentInfo.bank : ""}{documentInfo?.cardLast4 ? " · final " + documentInfo.cardLast4 : ""}</p>
            <p className="text-sm text-muted-foreground">Período dos lançamentos: {dateLabel([...rows].sort((a,b) => a.date.localeCompare(b.date))[0].date)} a {dateLabel([...rows].sort((a,b) => b.date.localeCompare(a.date))[0].date)}. Confira o tipo e os valores antes de salvar.</p>
            {documentInfo?.invoiceDate && (
              <div className="space-y-1 rounded-xl border p-3 text-sm">
                <p className="font-medium">Fatura com vencimento em {dateLabel(documentInfo.invoiceDate)}</p>
                {documentInfo.cardLast4s.length > 0 && <p>Cartões identificados: {documentInfo.cardLast4s.join(", ")}</p>}
                {documentInfo.invoiceTotalCents != null && <p>Valor informado pelo banco: {money(documentInfo.invoiceTotalCents)}</p>}
                <p>Compras reconhecidas, sem pagamentos e após estornos: {money(rows.filter(r => !r.isCardBillPayment).reduce((sum,r) => sum + (r.type === "despesa" ? r.amountCents : -r.amountCents), 0))}</p>
                <p className="text-muted-foreground">O total da fatura pode incluir saldos anteriores, juros e outros créditos. Confira com o PDF. As compras novas entram no mês de vencimento da fatura, preservando a data original.</p>
              </div>
            )}
            {rows.some(r => r.cardExclusion) && (
              <div className="space-y-1 rounded-xl border border-amber-500 p-3 text-sm">
                <p className="font-medium">Estornos e créditos do cartão</p>
                <p>Estornos integrais com uma compra correspondente nesta fatura excluem o par da importação. Outros créditos ficam fora do saldo bancário e precisam de conferência manual; registros anteriores não são alterados.</p>
                {!documentInfo?.warnings.length && <label className="flex gap-2"><input type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} /> Conferi os créditos e estornos antes de importar.</label>}
              </div>
            )}
            {documentInfo?.opening != null && documentInfo?.closing != null && (
              <div className="rounded-xl border p-3 text-sm">Saldo inicial: {money(documentInfo.opening)} · Saldo final informado: {money(documentInfo.closing)} · Diferença da conferência: {money(documentInfo.closing - documentInfo.opening - rows.reduce((sum, row) => sum + (row.type === "receita" ? row.amountCents : -row.amountCents), 0))}</div>
            )}
            {!!documentInfo?.warnings.length && (
              <div className="space-y-2 rounded-xl border border-amber-500 p-3 text-sm">
                {documentInfo.warnings.map(w => <p key={w}>{w}</p>)}
                {!!documentInfo.skippedLines.length && <details className="rounded-lg border p-2"><summary className="cursor-pointer font-medium">Ver linhas não reconhecidas ({documentInfo.skippedLines.length})</summary><ul className="mt-2 max-h-48 space-y-1 overflow-y-auto break-words text-xs">{documentInfo.skippedLines.map((line, i) => <li key={i} className="border-t py-1">{line}</li>)}</ul><p className="mt-2 text-muted-foreground">Se forem movimentações, confira no extrato e importe via OFX/CSV ou registre manualmente.</p></details>}
                <label className="flex gap-2"><input type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} /> Conferi o documento original e quero importar somente as linhas reconhecidas.</label>
              </div>
            )}
            <div className="flex flex-wrap gap-2 text-sm">
              <span className="rounded-full bg-muted px-3 py-1">{rows.length} linhas</span>
              <span className="rounded-full bg-muted px-3 py-1">
                {totals?.count} selecionadas
              </span>
              <span className="rounded-full bg-muted px-3 py-1">
                {kind === "cartao" ? "Créditos selecionados" : "Entradas"} {money(totals?.incomeCents || 0)}
              </span>
              <span className="rounded-full bg-muted px-3 py-1">
                Saídas {money(totals?.expenseCents || 0)}
              </span>
              {totals && totals.duplicateCount > 0 ? (
                <span className="rounded-full bg-amber-500/15 px-3 py-1">
                  {totals.duplicateCount} já registrado(s) ou possível(is) duplicada(s)
                </span>
              ) : null}
              {totals && totals.cardBillCount > 0 ? (
                <span className="rounded-full bg-amber-500/15 px-3 py-1">
                  {totals.cardBillCount} pagamento(s) de fatura, sem duplicar
                </span>
              ) : null}
            </div>

            <div className="rounded-xl border p-3 text-sm">
              <p className="font-medium">Conferência com os lançamentos existentes</p>
              <p className="text-muted-foreground">{existing.length} registro(s) do período consultados. Mesmo que você tenha anotado só até certo dia, a comparação considera o mês inteiro. Nenhum registro anterior será alterado.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="button" variant={duplicateOnly ? "default" : "outline"} size="sm" onClick={() => setDuplicateOnly(true)}>Ver já registrados / possíveis duplicados ({totals?.duplicateCount || 0})</Button>
                <Button type="button" variant={!duplicateOnly ? "default" : "outline"} size="sm" onClick={() => setDuplicateOnly(false)}>Todos os lançamentos</Button>
              </div>
              {duplicateOnly && <p className="mt-2 text-muted-foreground">Compare com a descrição existente. Marque novamente somente se for outra movimentação.</p>}
            </div>
            {kind === "conta" && accounts.length > 0 ? (
              <Select value={accountId || "none"} onValueChange={selectAccount}>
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

            {duplicateOnly ? null : groups.length > 0 ? (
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
                <div
                  key={row.id}
                  className="flex items-center gap-3 rounded-xl border px-3 py-2 text-sm"
                >
                  <input
                    type="checkbox"
                    className="size-5 shrink-0"
                    checked={row.selected}
                    disabled={busy || row.isCardBillPayment || !!row.cardExclusion || row.duplicateKind === "imported" || row.duplicateKind === "file"}
                    aria-label={"Selecionar " + row.cleanDescription}
                    onChange={(event) =>
                      setRows((current) =>
                        (current || []).map((item) =>
                          item.id === row.id ? { ...item, selected: event.target.checked } : item,
                        ),
                      )
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <Input aria-label="Nome do estabelecimento" className="h-9" value={row.cleanDescription} disabled={busy} onChange={(event) => setRows(current => (current || []).map(item => item.learningKey === row.learningKey && item.type === row.type ? {...item, cleanDescription: event.target.value} : item))} />
                    <select aria-label="Categoria" className="mt-1 w-full rounded-md border bg-background p-1" value={row.categoryId || ""} disabled={busy} onChange={e => setRows(current => (current || []).map(item => item.learningKey === row.learningKey && item.type === row.type ? {...item, categoryId: e.target.value || null, categorySource: "manual"} : item))}>
                      <option value="">Sem categoria</option>
                      {categories.filter(c => c.type === row.type).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <span className="block text-muted-foreground">
                      {dateLabel(row.date)} · {categoryName(row.categoryId)}
                      {row.duplicate ? ` · ${row.duplicateReason}` : ""}
                      {row.matchedDescription && <span className="block font-medium text-amber-600">Registro existente: {row.matchedDescription}{row.matchedDate ? " · " + dateLabel(row.matchedDate) : ""}</span>}
                      {row.isCardBillPayment ? " · pagamento de fatura, não duplica" : ""}
                      {row.cardExclusion === "refund" ? " · crédito do cartão (não é entrada na conta)" : row.cardExclusion === "refunded-purchase" ? " · compra estornada nesta fatura" : ""}
                      {row.sourceCardLast4 ? " · cartão final " + row.sourceCardLast4 : ""}
                      {row.purchaseDate && row.purchaseDate !== row.date ? " · compra original " + dateLabel(row.purchaseDate) : ""}
                      {row.movementHint ? " · " + row.movementHint : ""}
                      {row.installment ? " · parcela " + row.installment.number + "/" + row.installment.total : ""}
                    </span>
                  </span>
                  <span
                    className={row.type === "receita" ? "font-medium text-emerald-600" : "font-medium"}
                  >
                    {row.type === "receita" ? "+" : "-"}
                    {money(row.amountCents)}
                  </span>
                </div>
              ))}
              {filteredRows.length > visibleRows.length ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full"
                  onClick={() => setShowAll(true)}
                >
                  Mostrar todas as {filteredRows.length} linhas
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
                className="min-h-14 min-w-0 flex-1 whitespace-normal rounded-2xl px-2 text-sm sm:text-base"
                disabled={busy || !totals || totals.count === 0 || Boolean((documentInfo?.warnings.length || rows.some(r => r.cardExclusion)) && !acknowledged)}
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
