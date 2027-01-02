import { useState } from "react";
import { FileCheck, Loader2 } from "lucide-react";
import {
  inspectFinanceBackup,
  type FinanceBackupInspection,
} from "@/lib/finance-backup-inspection";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function FinanceBackupInspectionCard({ companyId }: { companyId?: string | null }) {
  const [result, setResult] = useState<FinanceBackupInspection | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function inspect(file?: File) {
    setResult(null);
    setError("");
    if (!file || !companyId) return;
    if (file.size > 20 * 1024 * 1024) {
      setError("Para conferência neste aparelho, selecione um JSON de até 20 MB.");
      return;
    }
    setBusy(true);
    try {
      setResult(inspectFinanceBackup(JSON.parse(await file.text()), companyId));
    } catch (e) {
      setError(
        e instanceof SyntaxError
          ? "O arquivo não contém JSON válido."
          : e instanceof Error
            ? e.message
            : "Não foi possível conferir o arquivo.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="border-t pt-4 space-y-3">
      <div>
        <h3 className="font-semibold flex items-center gap-2">
          <FileCheck className="size-4" /> Conferir um arquivo de backup
        </h3>
        <p className="text-sm text-muted-foreground">
          Veja a quantidade de registros e possíveis referências ausentes. A leitura ocorre neste
          aparelho, sem enviar o arquivo nem restaurar ou alterar dados.
        </p>
      </div>
      <Label htmlFor="finance-backup-file">Arquivo JSON da MárciA</Label>
      <Input
        id="finance-backup-file"
        type="file"
        accept=".json,application/json"
        disabled={busy || !companyId}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          void inspect(file);
        }}
      />
      {busy && (
        <p className="flex gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" /> Conferindo arquivo...
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {result && (
        <section className="rounded-xl border p-3 space-y-2" aria-live="polite">
          <p className="font-semibold text-sm">
            {result.warnings.length ? "Arquivo legível, com alertas" : "Estrutura conferida"}
          </p>
          <p className="text-xs text-muted-foreground">
            Exportado em {new Date(result.exportedAt).toLocaleString("pt-BR")}
          </p>
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {result.counts.map(({ table, label, count }) => (
              <div key={table} className="rounded-lg bg-muted/40 p-2">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-sm font-bold tabular-nums">{count}</dd>
              </div>
            ))}
          </dl>
          {!!result.warnings.length && (
            <ul className="text-sm list-disc pl-5 text-destructive">
              {result.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            A conferência não garante autenticidade ou recuperação completa. Nenhum dado foi
            importado.
          </p>
        </section>
      )}
    </div>
  );
}
