import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Copy, ExternalLink, Loader2, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  createFinanceTelegramPairing,
  getFinanceTelegramIdentity,
  revokeFinanceTelegramIdentity,
} from "@/lib/finance-telegram.functions";

/**
 * Card de vínculo do Telegram na página de Conexão: gera o código de uso
 * único (15 min) e mostra o comando /start CODIGO para enviar ao bot.
 */
export function TelegramConnectionCard({ companyId }: { companyId?: string | null }) {
  const readIdentity = useServerFn(getFinanceTelegramIdentity);
  const createPairing = useServerFn(createFinanceTelegramPairing);
  const revokeIdentity = useServerFn(revokeFinanceTelegramIdentity);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [linkedName, setLinkedName] = useState<string | null>(null);
  const [pairing, setPairing] = useState<{
    command: string;
    botLink: string | null;
    botUsername: string | null;
  } | null>(null);

  async function refresh() {
    if (!companyId) {
      setLoading(false);
      return;
    }
    try {
      const result = await readIdentity({ data: { companyId } });
      setLinkedName(
        result.identity?.active
          ? result.identity.username
            ? `@${result.identity.username}`
            : result.identity.display_name || "Telegram vinculado"
          : null,
      );
      if (result.identity?.active) setPairing(null);
    } catch {
      // Sem plano/recurso, o card só não mostra vínculo; o botão avisa.
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  async function generatePairing() {
    if (!companyId) return;
    setActionLoading(true);
    try {
      const result = await createPairing({ data: { companyId } });
      setPairing(result);
      toast.success("Código criado. Envie o comando para o bot no Telegram.");
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "Não foi possível gerar o código.");
    } finally {
      setActionLoading(false);
    }
  }

  async function revokeAccess() {
    if (!companyId) return;
    setActionLoading(true);
    try {
      await revokeIdentity({ data: { companyId } });
      setLinkedName(null);
      setPairing(null);
      toast.success("Telegram desvinculado.");
    } catch {
      toast.error("Não foi possível desvincular agora.");
    } finally {
      setActionLoading(false);
    }
  }

  async function copyCommand() {
    if (!pairing?.command) return;
    await navigator.clipboard.writeText(pairing.command);
    toast.success("Comando copiado.");
  }

  return (
    <Card className="overflow-hidden rounded-[28px] border-sky-200 shadow-[var(--shadow-card)] dark:border-sky-500/30">
      <div className="p-6 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
              <Send className="size-6" />
            </div>
            <div>
              <h2 className="font-display text-2xl font-black tracking-[-.03em]">
                Telegram financeiro
              </h2>
              <p className="mt-1 max-w-xl text-sm leading-6 text-muted-foreground">
                Registre gastos, receitas e contas mandando mensagem para o bot, do seu jeito:
                “20 escola”, “250 salário dia 16”. Ela confirma com você antes de salvar e o
                lançamento cai direto no painel.
              </p>
            </div>
          </div>
          {loading ? (
            <Badge variant="outline">
              <Loader2 className="animate-spin" /> Conferindo
            </Badge>
          ) : linkedName ? (
            <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">
              <CheckCircle2 /> Vinculado
            </Badge>
          ) : (
            <Badge variant="secondary">Não vinculado</Badge>
          )}
        </div>

        <div className="mt-5">
          {linkedName ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-500/30 dark:bg-emerald-500/10">
              <h3 className="font-bold text-emerald-950 dark:text-emerald-100">Seu Telegram está autorizado</h3>
              <p className="mt-1 text-sm text-emerald-800 dark:text-emerald-200">{linkedName}</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Button
                  variant="outline"
                  className="rounded-xl"
                  onClick={revokeAccess}
                  disabled={actionLoading}
                >
                  {actionLoading ? <Loader2 className="animate-spin" /> : null} Desvincular
                </Button>
              </div>
            </div>
          ) : pairing ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-sky-200 bg-sky-50 p-5 dark:border-sky-500/30 dark:bg-sky-500/10">
                <div className="text-xs font-black uppercase tracking-[.14em] text-sky-700 dark:text-sky-300">
                  Envie este comando para o bot
                  {pairing.botUsername ? ` @${pairing.botUsername}` : ""}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-4 shadow-sm dark:bg-[#120d1e]">
                  <code className="text-lg font-black text-sky-950 dark:text-sky-100">{pairing.command}</code>
                  <Button variant="outline" size="sm" className="rounded-lg" onClick={copyCommand}>
                    <Copy /> Copiar
                  </Button>
                </div>
                <p className="mt-3 text-xs leading-5 text-sky-800 dark:text-sky-200">
                  O código é de uso único e expira em 15 minutos. Nunca envie e-mail ou senha
                  para o bot.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                {pairing.botLink ? (
                  <Button asChild className="rounded-xl bg-sky-600 text-white hover:bg-sky-700">
                    <a href={pairing.botLink} target="_blank" rel="noreferrer">
                      Abrir o bot <ExternalLink />
                    </a>
                  </Button>
                ) : null}
                <Button variant="outline" className="rounded-xl" onClick={generatePairing}>
                  <RefreshCw /> Gerar outro código
                </Button>
                <Button variant="outline" className="rounded-xl" onClick={() => void refresh()}>
                  Já enviei, conferir
                </Button>
              </div>
            </div>
          ) : (
            <Button
              className="rounded-xl bg-sky-600 text-white hover:bg-sky-700"
              onClick={generatePairing}
              disabled={actionLoading || loading || !companyId}
            >
              {actionLoading ? <Loader2 className="animate-spin" /> : <Send />}
              Vincular meu Telegram
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
