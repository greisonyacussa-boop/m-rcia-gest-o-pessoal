import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Coins, Cpu, KeyRound, Loader2, ShieldCheck, Sparkles, Wallet } from "lucide-react";
import { brandedRouteHead } from "@/config/brand";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { deleteByokKey, getAiOverview, saveAiMode, saveByokKey } from "@/lib/ai-config.functions";

export const Route = createFileRoute("/master/ia-creditos")({
  head: brandedRouteHead("IA e créditos"),
  component: AiCreditsPage,
});

type Overview = Awaited<ReturnType<typeof getAiOverview>>;
type Mode = "cloudflare" | "groq" | "openrouter" | "openai" | "anthropic";
const MODE_LABEL: Record<Mode, string> = {
  cloudflare: "Cloudflare Workers AI (grátis · principal)",
  groq: "Groq (grátis · reserva)",
  openrouter: "OpenRouter Free grátis (OpenRouter)",
  openai: "OpenAI (chave própria · pago)",
  anthropic: "Anthropic (chave própria · pago)",
};

function AiCreditsPage() {
  const load = useServerFn(getAiOverview);
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Overview | null>(null);
  const refresh = useCallback(async () => {
    try {
      setData(await load({ data: { days } }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao carregar.");
    }
  }, [load, days]);
  useEffect(() => void refresh(), [refresh]);

  if (!data) {
    return (
      <div className="min-h-[50vh] grid place-items-center">
        <Loader2 className="size-7 animate-spin text-primary" />
      </div>
    );
  }
  const m = data.metrics;
  return (
    <main className="mx-auto w-full max-w-5xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold">IA e créditos</h1>
        <p className="text-sm text-muted-foreground">
          Duas contas diferentes: os <strong>créditos</strong> que você vende ao assinante e o{" "}
          <strong>custo real de IA</strong> — zero no padrão gratuito.
        </p>
      </div>

      <div className="flex gap-2">
        {[7, 30, 90].map((d) => (
          <Button
            key={d}
            size="sm"
            variant={days === d ? "default" : "outline"}
            onClick={() => setDays(d)}
          >
            {d} dias
          </Button>
        ))}
      </div>

      <Card className="p-4 space-y-3">
        <SectionTitle icon={Coins} title="1. Créditos dos assinantes" />
        <p className="text-sm text-muted-foreground">
          1 crédito = 1 resposta ou ação da IA para o assinante (lançamento, leitura de comprovante,
          pergunta). Se a IA falhar, o crédito é devolvido automaticamente. Dias grátis e créditos
          por plano/trial continuam em{" "}
          <Link to="/master/planos" className="underline">
            Planos
          </Link>
          .
        </p>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Ações de IA" value={m.aiActions} />
          <Stat label="Créditos consumidos" value={m.creditsConsumed} />
          <Stat label="Reembolsos por falha" value={m.refunds} />
          <Stat label="Créditos concedidos" value={m.creditsGranted} />
          <Stat label="Saldo total hoje" value={m.totalBalance} />
          <Stat label="Assinantes em trial" value={m.subscribersInTrial} />
        </div>
        {m.top.length > 0 && (
          <div className="text-sm">
            <p className="font-semibold mb-1">Quem mais usou no período</p>
            <ul className="divide-y rounded-lg border">
              {m.top.map((item) => (
                <li key={item.id} className="flex justify-between px-3 py-1.5">
                  <span className="truncate">{item.name}</span>
                  <span className="text-muted-foreground">
                    {item.used} usados · saldo {item.balance}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card className="p-4 space-y-2">
        <SectionTitle icon={Wallet} title="2. Seu custo real de IA" />
        <p className="text-sm text-muted-foreground">
          O recomendado é o <strong>Cloudflare Workers AI gratuito</strong> como principal (10.000
          Neurons/dia, sem cartão) com o <strong>Groq gratuito</strong> de reserva: se o principal
          atingir o limite ou falhar, a reserva responde. O OpenRouter Free (50 chamadas/dia)
          continua disponível. Em falha total, o crédito do assinante é devolvido e nenhum modelo
          pago é acionado automaticamente. Este painel mostra{" "}
          {m.aiActions} chamadas de IA cobradas em créditos dos assinantes nos últimos {m.days}{" "}
          dias.
        </p>
        <p className="text-xs text-muted-foreground">
          Limites e catálogos gratuitos podem mudar. OpenAI e Anthropic ficam apenas como opções
          pagas futuras, se você decidir ativá-las com chave própria.
        </p>
      </Card>

      <ProviderCard data={data} onChanged={refresh} />
    </main>
  );
}

function ProviderCard({ data, onChanged }: { data: Overview; onChanged: () => void }) {
  const saveMode = useServerFn(saveAiMode);
  const [mode, setMode] = useState<Mode>(data.config.mode);
  const [model, setModel] = useState<string>(
    data.config.model || data.models[data.config.mode][0].id,
  );
  const [optimized, setOptimized] = useState(data.config.optimized);
  const [busy, setBusy] = useState<string | null>(null);

  async function run(kind: string, fn: () => Promise<any>) {
    setBusy(kind);
    try {
      const result = await fn();
      if (result && result.ok === false) toast.error(result.message);
      else toast.success(result?.message || "Salvo.");
      onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionTitle icon={Cpu} title="3. Provedor de IA (um por vez)" />
        <Badge>Ativo: {MODE_LABEL[data.config.mode]}</Badge>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {(["cloudflare", "groq", "openrouter", "openai", "anthropic"] as Mode[]).map((item) => {
          const byok = data.byok[item];
          return (
            <button
              key={item}
              type="button"
              onClick={() => {
                setMode(item);
                setModel(
                  item === data.config.mode && data.config.model
                    ? data.config.model
                    : data.models[item][0].id,
                );
              }}
              className={`rounded-xl border p-3 text-left text-sm ${mode === item ? "border-primary bg-primary/5" : "border-border"}`}
            >
              <p className="font-semibold">{MODE_LABEL[item]}</p>
              <p className="text-xs text-muted-foreground">
                {byok?.configured
                  ? `Chave salva (…${byok.last4}) · ${byok.testOk ? "validada" : "validação automática pendente"}`
                  : item === "cloudflare"
                    ? "Principal gratuito: Account ID + token do Workers AI. Sem cartão."
                    : item === "groq"
                      ? "Reserva gratuita: cole a chave do Groq. Sem cartão."
                      : item === "openrouter"
                        ? "Gratuito: cole a chave da sua conta OpenRouter. Sem cartão ou créditos."
                        : "Opção paga futura: nenhuma chave salva"}
              </p>
            </button>
          );
        })}
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_auto] items-end">
        <div className="space-y-1">
          <Label htmlFor="ai-model">Modelo</Label>
          <select
            id="ai-model"
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            value={model}
            onChange={(e) => setModel(e.target.value)}
          >
            {data.models[mode].map((option) => (
              <option key={option.id} value={option.id}>
                {option.label} — {option.hint}
              </option>
            ))}
            {!data.models[mode].some((option) => option.id === model) && (
              <option value={model}>{model} — personalizado</option>
            )}
          </select>
          {(mode === "cloudflare" || mode === "groq") && (
            <Input
              className="h-8"
              placeholder="ID do modelo (editável, ex.: troque se o catálogo mudar)"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
          )}
          <p className="text-xs text-muted-foreground">
            O campo de modelo muda só o modelo deste provedor; não muda provedor nem chave. A
            reserva gratuita usa o modelo padrão dela.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={optimized} onCheckedChange={setOptimized} /> Modo otimizado
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={busy !== null}
          onClick={() => run("save", () => saveMode({ data: { mode, model, optimized } }))}
        >
          {busy === "save" && <Loader2 className="size-4 animate-spin" />} Ativar {MODE_LABEL[mode]}
        </Button>
        <span className="text-xs text-muted-foreground">
          {mode === "openrouter"
            ? "A chave é validada sem consumir uma das 50 chamadas gratuitas do dia."
            : mode === "cloudflare" || mode === "groq"
              ? "Salvar/ativar faz uma chamada mínima real de teste (fração mínima da cota gratuita)."
              : "A disponibilidade é validada automaticamente ao salvar e ativar."}
        </span>
      </div>

      <ByokForm provider={mode} data={data} onChanged={onChanged} />

      <p className="flex gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="size-4 shrink-0" /> Chaves próprias ficam criptografadas no servidor
        e nunca são exibidas de novo — só os 4 últimos caracteres. A validação é automática; o
        proprietário não precisa executar um teste separado.
      </p>
    </Card>
  );
}

function ByokForm({
  provider,
  data,
  onChanged,
}: {
  provider: Mode;
  data: Overview;
  onChanged: () => void;
}) {
  const save = useServerFn(saveByokKey);
  const remove = useServerFn(deleteByokKey);
  const [key, setKey] = useState("");
  const [accountId, setAccountId] = useState("");
  const [busy, setBusy] = useState(false);
  const item = data.byok[provider];
  return (
    <div className="rounded-xl border p-3 space-y-2">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <KeyRound className="size-4" /> Chave{" "}
        {provider === "openrouter"
          ? "OpenRouter (grátis)"
          : provider === "openai"
            ? "OpenAI"
            : "Anthropic"}
        {item.configured && <Badge variant="secondary">…{item.last4}</Badge>}
      </p>
      <div className="flex flex-wrap gap-2">
        {provider === "cloudflare" && (
          <Input
            autoComplete="off"
            className="h-8 max-w-sm"
            placeholder={item.configured ? "Account ID (deixe vazio para manter)" : "Account ID do Cloudflare"}
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
          />
        )}
        <Input
          type="password"
          autoComplete="off"
          className="h-8 max-w-sm"
          placeholder={
            item.configured
              ? "Substituir chave salva"
              : provider === "cloudflare"
                ? "Cole o token do Workers AI"
                : provider === "groq"
                  ? "Cole a chave gratuita do Groq"
                  : provider === "openrouter"
                    ? "Cole a chave gratuita do OpenRouter"
                    : "Cole a chave quando decidir usar"
          }
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={busy || key.trim().length < 20}
          onClick={async () => {
            setBusy(true);
            try {
              const result = await save({ data: { provider, apiKey: key, accountId } });
              setKey("");
              setAccountId("");
              toast.success(result?.message || "Chave validada e salva com segurança.");
              onChanged();
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Falha ao salvar.");
            } finally {
              setBusy(false);
            }
          }}
        >
          Salvar chave
        </Button>
        {item.configured && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              try {
                await remove({ data: { provider } });
                toast.success("Chave removida.");
                onChanged();
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "Falha ao remover.");
              }
            }}
          >
            Remover
          </Button>
        )}
      </div>
      {provider === "cloudflare" && (
        <p className="text-xs text-muted-foreground">
          No Cloudflare: copie o Account ID da conta e crie um token de API com permissão de
          Workers AI. Cole os dois aqui (nunca no chat). A chamada vai direto ao Workers AI, sem
          AI Gateway/logging. Salvar faz uma chamada mínima de teste.
        </p>
      )}
      {provider === "groq" && (
        <p className="text-xs text-muted-foreground">
          No Groq, crie uma chave gratuita (sem cartão) e cole aqui (nunca no chat). Ela é a
          reserva: entra sozinha se o Cloudflare atingir o limite ou falhar. Salvar faz uma
          chamada mínima de teste.
        </p>
      )}
      {provider === "openrouter" && (
        <p className="text-xs text-muted-foreground">
          Na sua conta OpenRouter, crie uma chave gratuita (sem cartão e sem comprar créditos) e
          cole aqui. Nas configurações de privacidade do OpenRouter, desative o uso/treinamento com
          modelos gratuitos. A validação desta chave não consome uma das 50 chamadas do dia.
        </p>
      )}
    </div>
  );
}

function SectionTitle({ icon: Icon, title }: { icon: typeof Sparkles; title: string }) {
  return (
    <h2 className="flex items-center gap-2 font-display font-bold">
      <Icon className="size-5 text-primary" /> {title}
    </h2>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border px-3 py-2">
      <strong className="block text-lg">{value.toLocaleString("pt-BR")}</strong>
      <span className="text-[11px] text-muted-foreground">{label}</span>
    </div>
  );
}
