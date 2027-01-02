/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  AlertCircle,
  TrendingDown,
  Wallet,
  CreditCard,
  Eye,
  EyeOff,
  Plus,
  Mic,
  PiggyBank,
  Scale,
  Sparkles,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import type { FinanceDashboardSnapshot } from "@/lib/finance-dashboard.functions";
import { PAYMENT_METHOD_LABELS, formatPeriodLabel, type FinancePeriod } from "@/lib/finance-period";
import { OTHERS_CATEGORY_ID, groupCategorySpendingForChart } from "@/lib/finance-category-spending";
import { splitFinanceCategoryName } from "@/lib/finance-category-rules";
import { PeriodFilter } from "./period-filter";
import { CategoryAssignSelect } from "./category-assign-select";
import type { FinanceLinks } from "./finance-links";

export const money = (valueCents: number) =>
  (valueCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export type FinanceOverviewData = Pick<
  FinanceDashboardSnapshot,
  "period" | "totals" | "comparison" | "forecast" | "cashflow" | "categories" | "upcoming" | "latest" | "insight"
> & {
  categoryOptions?: FinanceDashboardSnapshot["categoryOptions"];
};

/** Visão do mês — compartilhada entre o painel real e a demonstração. */
export function FinanceOverview({
  data,
  period,
  onPeriodChange,
  links,
  assistantName,
  loading,
  banner,
  companyId,
  onCategorySaved,
}: {
  data: FinanceOverviewData;
  period: FinancePeriod;
  onPeriodChange: (period: FinancePeriod) => void;
  links: FinanceLinks;
  assistantName: string;
  loading?: boolean;
  banner?: ReactNode;
  companyId?: string;
  onCategorySaved?: () => void;
}) {
  const { totals } = data;
  const [privateMode, setPrivateMode] = useState(false);
  const displayMoney = (value: number) => privateMode ? "R$ ••••" : money(value);
  const afterCardCents = totals.availableCents - totals.cardPendingCents;
  const hasData = data.latest.length > 0 || data.upcoming.length > 0;
  return (
    <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="text-[10px] font-extrabold uppercase tracking-[.18em] text-[color:var(--brand-text)]">
            Visão do mês
          </div>
          <h1 className="mt-1 font-display text-2xl font-black tracking-[-.04em] sm:text-[28px]">
            Seu dinheiro em um olhar.
          </h1>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <PeriodFilter value={period} onChange={onPeriodChange} />
          <Button
            asChild
            size="sm"
            className="h-9 rounded-xl bg-[color:var(--brand)] hover:brightness-95"
          >
            <Link to={links.chat}>
              <Mic /> Falar com {assistantName}
            </Link>
          </Button>
        </div>
      </header>

      {banner}

      <div className="flex justify-end">
        <Button type="button" variant="outline" size="sm" aria-pressed={privateMode} onClick={() => setPrivateMode((value) => !value)}>
          {privateMode ? <EyeOff /> : <Eye />} {privateMode ? "Mostrar valores" : "Ocultar valores"}
        </Button>
      </div>

      <section
        className="grid grid-cols-2 gap-2.5 xl:grid-cols-4"
        aria-label="Indicadores"
      >
        <div className="col-span-2 xl:col-span-2">
        <Metric
          featured
          icon={Scale}
          label="Saldo disponível"
          value={displayMoney(totals.availableCents)}
          helper={
            <span className="block space-y-0.5 leading-tight">
              <span className="block">Saldo anterior: {displayMoney(totals.openingBalanceCents)}</span>
              <span className="block">Movimento em conta: {displayMoney(totals.netCents)}</span>
            </span>
          }
          tone={totals.availableCents >= 0 ? "cyan" : "amber"}
        />
        </div>
        <div className="col-span-2 xl:col-span-2">
          <Metric featured icon={Wallet} label="Saldo se quitasse o cartão em aberto"
            value={displayMoney(afterCardCents)}
            helper="Simulação: saldo do período menos a dívida atual do cartão. Não altera o saldo real."
            tone={afterCardCents >= 0 ? "cyan" : "amber"} />
        </div>
        <Metric
          icon={ArrowDownLeft}
          label="Entrou"
          value={displayMoney(totals.receivedCents)}
          helper={
            totals.pendingIncomeCents
              ? `+ ${displayMoney(totals.pendingIncomeCents)} a receber`
              : "recebimentos confirmados"
          }
          tone="emerald"
        />
        <Metric
          icon={ArrowUpRight}
          label="Saiu da conta"
          value={displayMoney(totals.spentCents)}
          helper={
            totals.pendingExpenseCents
              ? `+ ${displayMoney(totals.pendingExpenseCents)} a pagar`
              : "pagamentos confirmados"
          }
          tone="rose"
        />
        <Link
          to={links.card}
          aria-label="Abrir o histórico e os detalhes do cartão de crédito"
          className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
        >
          <Metric
            icon={CreditCard}
            label="Cartão · total em aberto"
            value={displayMoney(totals.cardPendingCents)}
            helper={`gastos neste período: ${displayMoney(totals.cardExpenseCents)} · ver detalhes`}
            tone="violet"
          />
        </Link>
        <Metric
          icon={PiggyBank}
          label="Sobra prevista"
          value={displayMoney(totals.leftoverCents)}
          helper="Inclui contas pendentes do período; não desconta cartão em aberto"
          tone={totals.leftoverCents >= 0 ? "cyan" : "amber"}
        />
      </section>

      <nav aria-label="Atalhos financeiros" className="grid grid-cols-3 gap-2">
        <Button asChild variant="outline" className="h-auto flex-col gap-1 whitespace-normal rounded-xl py-3 text-xs">
          <Link to={links.transactions}><Plus /> Lançamentos</Link>
        </Button>
        <Button asChild variant="outline" className="h-auto flex-col gap-1 whitespace-normal rounded-xl py-3 text-xs">
          <Link to={links.card}><CreditCard /> Cartões</Link>
        </Button>
        <Button asChild variant="outline" className="h-auto flex-col gap-1 whitespace-normal rounded-xl py-3 text-xs">
          <Link to={links.chat}><Mic /> Assistente</Link>
        </Button>
      </nav>

      {privateMode ? (
        <section className="rounded-2xl border border-border bg-card p-5 text-center text-sm text-muted-foreground">
          <EyeOff className="mx-auto mb-2 size-5" />
          Gráficos, análise e movimentações ocultos neste painel.
        </section>
      ) : (
      <>
      <PeriodComparison data={data} />

      <section className="grid gap-3 xl:grid-cols-[minmax(0,1.4fr)_minmax(300px,.6fr)]">
        <Evolution data={data} links={links} />
        <Categories data={data} companyId={companyId} onCategorySaved={onCategorySaved} />
      </section>

      <FinancialAlerts data={data} links={links} />
      <FinancialForecast data={data} />
      <FinancialRadar data={data} />
      <FinancialSummary data={data} links={links} assistantName={assistantName} />
      <FinanceReport data={data} />

      <section className="flex flex-col gap-3 rounded-2xl border border-[color:var(--brand-soft-strong)] bg-[color:var(--brand-soft)] p-3.5 sm:flex-row sm:items-center">
        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-[color:var(--brand)] text-white">
          <Sparkles className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-black">{data.insight.title}</div>
          <p className="mt-0.5 text-xs text-muted-foreground">{data.insight.body}</p>
        </div>
        <Button asChild size="sm" variant="outline" className="rounded-xl bg-card">
          <Link to={links.chat}>
            Perguntar <ArrowRight />
          </Link>
        </Button>
      </section>

      {hasData ? (
        <section className="grid gap-3 xl:grid-cols-[minmax(0,1.2fr)_minmax(300px,.8fr)]">
          <Latest data={data} links={links} />
          <Upcoming data={data} links={links} />
        </section>
      ) : (
        <FirstMove links={links} assistantName={assistantName} />
      )}
      </>
      )}
    </div>
  );
}


/** Compare the actual cash movements without changing how card purchases affect balances. */
function PeriodComparison({ data }: { data: FinanceOverviewData }) {
  const previous = data.comparison;
  if (!previous) return null;
  const metrics = [
    { label: "Entradas recebidas", current: data.totals.receivedCents, prior: previous.receivedCents },
    { label: "Saídas de caixa", current: data.totals.spentCents, prior: previous.spentCents },
    { label: "Compras no cartão", current: data.totals.cardExpenseCents, prior: previous.cardExpenseCents },
  ];
  return <section className="rounded-2xl border border-border bg-card p-4">
    <h2 className="font-display text-base font-black">Comparação com período anterior</h2>
    <p className="text-xs text-muted-foreground">{formatPeriodLabel(data.period)} comparado a {formatPeriodLabel(previous.period)}</p>
    <div className="mt-3 grid gap-2 sm:grid-cols-3">
      {metrics.map(metric => <div key={metric.label} className="min-w-0 rounded-xl border border-border/70 p-3">
        <p className="text-xs font-semibold text-muted-foreground">{metric.label}</p>
        <p className="mt-1 break-words font-display text-lg font-black tabular-nums">{money(metric.current)}</p>
        <p className="text-xs text-muted-foreground">Anterior: {money(metric.prior)}</p>
        <p className="mt-1 text-xs font-semibold">{metric.current > metric.prior ? "+" : ""}{money(metric.current - metric.prior)} de diferença</p>
      </div>)}
    </div>
  </section>;
}

/** Indicador educativo, baseado exclusivamente nos lançamentos do período. */
function FinanceReport({ data }: { data: FinanceOverviewData }) {
  const t = data.totals;
  const summary: [string, number][] = [
    ["Saldo anterior", t.openingBalanceCents], ["Receitas recebidas", t.receivedCents],
    ["Despesas pagas", t.spentCents], ["Saldo disponível", t.availableCents],
    ["Receitas pendentes", t.pendingIncomeCents], ["Despesas pendentes", t.pendingExpenseCents],
    ["Cartão em aberto (total)", t.cardPendingCents], ["Gastos no cartão no período", t.cardExpenseCents],
    ["Saldo previsto sem cartão em aberto", t.leftoverCents],
    ["Saldo do período menos cartão em aberto atual (simulação)", t.availableCents - t.cardPendingCents],
  ];
  const exportCsv = () => {
    const safe = (value: string) => '"' + (/^[\s]*[=+@-]/.test(value) ? "'" + value : value).replace(/"/g, '""') + '"';
    const rows = [
      ["Relatório MárciA", data.period.from + " a " + data.period.to],
      ["Indicador", "Valor (R$)"],
      ...summary.map(([name, amount]) => [safe(name), (amount / 100).toFixed(2).replace(".", ",")]),
      ["Categoria", "Gastos (R$)"],
      ...data.categories.map(item => [safe(item.name), (item.amountCents / 100).toFixed(2).replace(".", ",")]),
    ];
    const url = URL.createObjectURL(new Blob(["\uFEFF" + rows.map(row => row.join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "marcia-relatorio-" + data.period.from + "-" + data.period.to + ".csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const printReport = () => {
    const win = window.open("", "_blank");
    if (!win) { window.alert("Permita abrir uma nova janela para imprimir o relatório."); return; }
    win.opener = null;
    const doc = win.document;
    doc.title = "MárciA - Relatório financeiro";
    const style = doc.createElement("style");
    style.textContent = "body{font:14px system-ui;color:#20202a;margin:32px}h1{color:#7133d3}table{width:100%;border-collapse:collapse}td,th{padding:9px;border-bottom:1px solid #ddd;text-align:left}td:last-child{text-align:right}tr{break-inside:avoid}@page{margin:15mm}";
    doc.head.appendChild(style);
    const add = (tag: string, value: string) => { const el = doc.createElement(tag); el.textContent = value; doc.body.appendChild(el); };
    const table = (items: [string, number][]) => {
      const el = doc.createElement("table");
      for (const [name, amount] of items) {
        const row = el.insertRow();
        row.insertCell().textContent = name;
        row.insertCell().textContent = money(amount);
      }
      doc.body.appendChild(el);
    };
    add("h1", "MárciA | Relatório financeiro");
    add("p", data.period.from + " a " + data.period.to);
    add("h2", "Resumo financeiro"); table(summary);
    add("h2", "Gastos por categoria"); table(data.categories.map(item => [item.name, item.amountCents]));
    add("p", "O saldo previsto não desconta o cartão em aberto. Relatório baseado nos lançamentos cadastrados.");
    win.focus(); win.print();
  };
  return <section className="rounded-2xl border border-border bg-card p-4">
    <h2 className="font-display text-base font-black">Relatório financeiro</h2>
    <p className="mt-1 text-xs text-muted-foreground">Resumo e categorias do período selecionado</p>
    <div className="mt-3 grid grid-cols-2 gap-2">
      <Button type="button" variant="outline" onClick={printReport}>Salvar PDF</Button>
      <Button type="button" variant="outline" onClick={exportCsv}>Excel (CSV)</Button>
    </div>
  </section>;
}

function FinancialSummary({ data, links, assistantName }: { data: FinanceOverviewData; links: FinanceLinks; assistantName: string }) {
  const t = data.totals;
  const largest = [...data.categories].filter(item => item.amountCents > 0).sort((a, b) => b.amountCents - a.amountCents)[0];
  const difference = t.receivedCents - t.spentCents;
  const gap = Math.max(0, t.cardPendingCents + t.pendingExpenseCents - Math.max(0, t.availableCents));
  const scenario = largest ? Math.round(largest.amountCents * 0.1) : 0;
  const hasActivity = t.receivedCents > 0 || t.spentCents > 0 || t.cardPendingCents > 0 || t.pendingExpenseCents > 0 || t.pendingIncomeCents > 0 || !!largest;
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-2">
        <Sparkles className="size-5 text-[color:var(--brand-text)]" />
        <h2 className="font-display text-base font-black">Resumo da {assistantName}</h2>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Análise automática do período · sem uso de IA</p>
      {!hasActivity ? <p className="mt-3 text-sm text-muted-foreground">Registre movimentações para receber seu resumo.</p> : (
        <div className="mt-3 space-y-3 text-sm">
          <p>{difference < 0 ? "Suas saídas confirmadas superaram as entradas em " + money(-difference) + "." : "Suas entradas menos saídas confirmadas somam " + money(difference) + "."}</p>
          {largest && <div className="rounded-xl border border-border p-3">
            <p className="font-semibold">Maior categoria: {largest.name}</p>
            <p className="mt-1 text-xs text-muted-foreground">Gastos registrados: {money(largest.amountCents)}. Uma redução hipotética de 10% nessa categoria equivaleria a {money(scenario)}. Verifique se há despesas que podem ser reduzidas.</p>
          </div>}
          {gap > 0 && <p className="text-xs text-muted-foreground">Para quitar todos os cartões em aberto e despesas pendentes do período de uma vez, faltariam {money(gap)} considerando o saldo não negativo disponível. Priorize os vencimentos e confira os valores antes de pagar.</p>}
          <Button asChild variant="outline" className="w-full"><Link to={links.chat}><Sparkles className="size-4" /> Conversar com {assistantName}</Link></Button>
        </div>
      )}
    </section>
  );
}

function FinancialForecast({ data }: { data: FinanceOverviewData }) {
  const [days, setDays] = useState(30);
  const point = data.forecast?.find(item => item.days === days);
  if (!point) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-[var(--shadow-card)]">
      <h2 className="font-display text-base font-black">Previsão financeira</h2>
      <p className="mt-1 text-xs text-muted-foreground">A partir de hoje · independente do filtro do mês</p>
      <div className="my-3 grid grid-cols-3 gap-2">
        {[30, 60, 90].map(value => <Button key={value} type="button" size="sm" variant={days === value ? "default" : "outline"} aria-pressed={days === value} onClick={() => setDays(value)}>{value} dias</Button>)}
      </div>
      <p className="text-xs text-muted-foreground">Saldo projetado até {point.date.split("-").reverse().join("/")}</p>
      <strong className={`font-display text-3xl font-black tabular-nums ${point.balanceCents < 0 ? "text-rose-500" : "text-emerald-500"}`}>{money(point.balanceCents)}</strong>
      <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
        <div><p className="text-xs text-muted-foreground">A receber</p><strong>{money(point.incomeCents)}</strong></div>
        <div><p className="text-xs text-muted-foreground">A pagar (sem cartão)</p><strong>{money(point.expenseCents)}</strong></div>
      </div>
      <div className="mt-3 rounded-xl border border-border p-3 text-sm">
        <p className="text-xs text-muted-foreground">Cartão em aberto com vencimento até a data</p>
        <strong>{money(point.cardCents ?? 0)}</strong>
        {(point.undatedCardCents ?? 0) > 0 && <p className="mt-2 text-xs text-amber-500">Cartão sem vencimento cadastrado: {money(point.undatedCardCents ?? 0)} (fora da projeção). Saldo se também quitado: {money(point.balanceCents - (point.undatedCardCents ?? 0))}.</p>}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Inclui lançamentos pendentes e compras de cartão não quitadas com vencimento cadastrado, inclusive vencidos. Não soma faturas separadamente para evitar duplicidade. Não inclui recorrências ainda não lançadas ou receitas não cadastradas. Não é garantia de saldo futuro.</p>
    </section>
  );
}

function FinancialRadar({ data }: { data: FinanceOverviewData }) {
  const t = data.totals;
  const hasActivity = t.receivedCents > 0 || t.spentCents > 0 ||
    t.pendingIncomeCents > 0 || t.pendingExpenseCents > 0 || t.cardPendingCents > 0;
  const cash = t.availableCents;
  const obligations = t.cardPendingCents + t.pendingExpenseCents;
  const cashScore = cash >= 0 ? 30 : 0;
  const flowScore = t.receivedCents > 0
    ? Math.round(40 * Math.max(0, 1 - t.spentCents / t.receivedCents))
    : 0;
  const coverageScore = obligations > 0
    ? Math.round(30 * Math.min(1, Math.max(0, cash / obligations)))
    : 30;
  const score = cashScore + flowScore + coverageScore;
  const label = score >= 75 ? "Favorável" : score >= 45 ? "Atenção" : "Requer cuidado";
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-[var(--shadow-card)]">
      <h2 className="font-display text-base font-black">Radar financeiro</h2>
      <p className="text-xs text-muted-foreground">Indicador educativo · não é score de crédito</p>
      {!hasActivity ? (
        <p className="mt-3 text-sm text-muted-foreground">Registre movimentações para receber sua análise.</p>
      ) : (
        <>
          <div className="mt-3 flex items-center justify-between gap-2">
            <strong className="font-display text-3xl font-black tabular-nums">{score}<span className="text-sm text-muted-foreground">/100</span></strong>
            <span className={`text-sm font-bold ${score >= 75 ? "text-emerald-600 dark:text-emerald-400" : score >= 45 ? "text-amber-600 dark:text-amber-400" : "text-rose-600 dark:text-rose-400"}`}>{label}</span>
          </div>
          <div role="progressbar" aria-label="Pontuação financeira" aria-valuemin={0} aria-valuemax={100} aria-valuenow={score} className="mt-3 h-3 overflow-hidden rounded-full bg-muted">
            <div className={`h-full rounded-full transition-all duration-300 ${score >= 75 ? "bg-emerald-500" : score >= 45 ? "bg-amber-500" : "bg-rose-500"}`} style={{ width: `${score}%` }} />
          </div>
          <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
            <li>{cash < 0 ? "Saldo disponível negativo." : "Saldo disponível não negativo."}</li>
            <li>{t.spentCents > t.receivedCents ? "Saídas superam entradas confirmadas." : "Saídas não superam entradas confirmadas."}</li>
            <li>{obligations > Math.max(0, cash) ? "Saldo insuficiente para quitar todos os cartões em aberto e contas pendentes do período de uma vez." : "Saldo cobre os compromissos considerados."}</li>
          </ul>
          <details className="mt-3 text-xs text-muted-foreground">
            <summary className="cursor-pointer font-semibold">Como calculamos</summary>
            <p className="mt-1">Saldo não negativo: {cashScore}/30. Margem de entradas após saídas: {flowScore}/40. Cobertura de cartões em aberto e contas pendentes: {coverageScore}/30. Sem entradas confirmadas, a margem recebe zero. Não considera patrimônio, renda futura ou histórico de crédito.</p>
          </details>
        </>
      )}
    </section>
  );
}


function FinancialAlerts({ data, links }: { data: FinanceOverviewData; links: FinanceLinks }) {
  const t = data.totals;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const overdue = data.upcoming.filter(item => item.type === "despesa" && (item.status === "atrasado" || item.dueDate < today));
  const dueSoon = data.upcoming.filter(item => item.type === "despesa" && item.status !== "atrasado" && item.dueDate >= today);
  const alerts: Array<{ title: string; body: string; urgent: boolean; to: FinanceLinks[keyof FinanceLinks] }> = [];
  if (t.availableCents < 0) alerts.push({ title: "Saldo negativo", body: "Seu saldo no período está negativo em " + money(-t.availableCents) + ".", urgent: true, to: links.transactions });
  if (overdue.length) alerts.push({ title: "Contas vencidas", body: "Há despesas vencidas na lista de próximos compromissos. Confira o calendário.", urgent: true, to: links.planner });
  if (t.leftoverCents < 0) alerts.push({ title: "Previsão de saldo negativo", body: "As entradas e saídas previstas indicam falta de " + money(-t.leftoverCents) + ", sem descontar cartões em aberto.", urgent: true, to: links.planner });
  if (t.spentCents > t.receivedCents) alerts.push({ title: "Saídas acima das entradas", body: "Diferença de " + money(t.spentCents - t.receivedCents) + " no período.", urgent: false, to: links.transactions });
  if (t.cardPendingCents > 0 && t.cardPendingCents > Math.max(0, t.availableCents)) alerts.push({ title: "Atenção aos cartões", body: "O saldo não cobre todos os cartões em aberto de uma vez. Confira os vencimentos.", urgent: false, to: links.card });
  if (dueSoon.length) alerts.push({ title: "Próximos vencimentos", body: "Há contas a vencer na lista de próximos 14 dias. Confira as datas.", urgent: false, to: links.planner });
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-[var(--shadow-card)]" aria-label="Alertas financeiros">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-base font-black">Central de alertas</h2>
        <span className="text-xs text-muted-foreground">{alerts.length} alerta(s)</span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Análise automática dos dados disponíveis no painel.</p>
      {alerts.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Nenhum alerta identificado nos dados exibidos.</p> : (
        <div className="mt-3 space-y-2">
          {alerts.map(alert => {
            const AlertIcon = alert.title === "Atenção aos cartões" ? CreditCard : alert.title === "Saídas acima das entradas" ? Wallet : alert.title === "Previsão de saldo negativo" ? TrendingDown : alert.title === "Saldo negativo" ? AlertCircle : CalendarClock;
            return (
            <Link key={alert.title} to={alert.to} className="flex items-start gap-3 rounded-xl border border-border p-3 hover:bg-muted/50">
              <AlertIcon className={`mt-0.5 size-4 shrink-0 ${alert.urgent ? "text-rose-600 dark:text-rose-400" : "text-amber-600 dark:text-amber-400"}`} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold">{alert.title}</div>
                <p className="mt-1 text-xs text-muted-foreground">{alert.body}</p>
              </div>
              <ArrowRight className="mt-1 size-4 shrink-0 text-muted-foreground" />
            </Link>
          ); })}
        </div>
      )}
    </section>
  );
}

const TONES: Record<string, string> = {
  brand: "bg-[color:var(--brand-soft)] text-[color:var(--brand-text)]",
  emerald: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300",
  rose: "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300",
  cyan: "bg-cyan-100 text-cyan-700 dark:bg-cyan-950/40 dark:text-cyan-300",
  amber: "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300",
  violet: "bg-violet-100 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300",
};

function Metric({
  icon: Icon,
  label,
  value,
  helper,
  tone,
  featured = false,
}: {
  icon: any;
  label: string;
  value: string;
  helper: ReactNode;
  tone: keyof typeof TONES;
  featured?: boolean;
}) {
  return (
    <div className={`h-full min-w-0 rounded-2xl border p-3.5 shadow-[var(--shadow-card)] ${featured ? "border-[color:var(--brand-soft-strong)] bg-[color:var(--brand-soft)] p-5" : "border-border bg-card"}`}>
      <div className="flex items-center gap-2">
        <span className={`grid size-7 place-items-center rounded-lg ${TONES[tone]}`}>
          <Icon className="size-3.5" />
        </span>
        <span className="text-[11px] font-bold text-muted-foreground">{label}</span>
      </div>
      <div className={`mt-2 break-words font-display font-black tabular-nums tracking-[-.03em] ${featured ? "text-3xl sm:text-4xl" : "text-lg sm:text-xl"}`}>
        {value}
      </div>
      <div className="mt-0.5 text-[10px] text-muted-foreground">{helper}</div>
    </div>
  );
}

function Evolution({ data, links }: { data: FinanceOverviewData; links: FinanceLinks }) {
  const chart = useMemo(() => {
    let balance = data.totals.openingBalanceCents;
    return data.cashflow.map((item) => {
      balance += item.netCents;
      return {
        label: item.label,
        entradas: item.incomeCents / 100,
        saidas: item.expenseCents / 100,
        cartao: item.cardExpenseCents / 100,
        saldo: balance / 100,
      };
    });
  }, [data.cashflow, data.totals.openingBalanceCents]);
  const interval = Math.max(0, Math.ceil(chart.length / 7) - 1);
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-[var(--shadow-card)]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-black">Evolução</h2>
          <p className="text-[11px] text-muted-foreground">
            {formatPeriodLabel(data.period)} · cartão só reduz o saldo quando você marca como pago
          </p>
        </div>
        <Link
          to={links.transactions}
          className="shrink-0 whitespace-nowrap text-xs font-extrabold text-[color:var(--brand-text)]"
        >
          Ver extrato →
        </Link>
      </div>
      <div className="mt-2 h-[200px]">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={chart} margin={{ left: -18, right: 20, top: 8, bottom: 0 }}>
            <defs>
              <linearGradient id="ovIncome" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10B981" stopOpacity={0.35} />
                <stop offset="100%" stopColor="#10B981" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id="ovExpense" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#F43F5E" stopOpacity={0.28} />
                <stop offset="100%" stopColor="#F43F5E" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id="ovCard" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#8B5CF6" stopOpacity={0.3} />
                <stop offset="100%" stopColor="#8B5CF6" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--hairline)" strokeDasharray="4 6" />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              fontSize={11}
              tick={{ fill: "var(--muted-foreground)" }}
              interval={interval}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              fontSize={11}
              tick={{ fill: "var(--muted-foreground)" }}
              tickFormatter={(value) =>
                Math.abs(value) >= 1000 ? `${Math.round(value / 1000)}k` : String(Math.round(value))
              }
            />
            <Tooltip formatter={(value: any) => money(Number(value) * 100)}
              contentStyle={{ backgroundColor: "var(--card)", borderColor: "var(--border)", borderRadius: 12, color: "var(--card-foreground)", fontSize: 12 }}
              labelStyle={{ color: "var(--card-foreground)", fontWeight: 600 }}
              itemStyle={{ color: "var(--card-foreground)" }} />
            <Area
              type="linear"
              dataKey="entradas"
              name="Entrou"
              stroke="#10B981"
              strokeWidth={2}
              fill="url(#ovIncome)"
            />
            <Area
              type="linear"
              dataKey="saidas"
              name="Saiu da conta"
              stroke="#F43F5E"
              strokeWidth={2}
              fill="url(#ovExpense)"
            />
            <Area
              type="linear"
              dataKey="cartao"
              name="Gasto no cartão"
              stroke="#8B5CF6"
              strokeWidth={2}
              fill="url(#ovCard)"
            />
            <Area
              type="linear"
              dataKey="saldo"
              name="Saldo acumulado"
              stroke="var(--brand)"
              strokeWidth={2}
              strokeDasharray="5 4"
              fill="transparent"
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-1 flex flex-wrap gap-4 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <i className="size-2 rounded-full bg-emerald-500" /> Entrou
        </span>
        <span className="flex items-center gap-1.5">
          <i className="size-2 rounded-full bg-rose-500" /> Saiu da conta
        </span>
        <span className="flex items-center gap-1.5">
          <i className="size-2 rounded-full bg-violet-500" /> Gasto no cartão
        </span>
        <span className="flex items-center gap-1.5">
          <i className="size-2 rounded-full bg-[color:var(--brand)]" /> Saldo acumulado
        </span>
      </div>
      <details className="mt-3 rounded-lg border border-border px-3 py-2 text-xs">
        <summary className="cursor-pointer font-bold text-muted-foreground">
          Consultar valores do gráfico em tabela
        </summary>
        <div className="mt-2 max-h-56 overflow-auto">
          <table className="w-full border-collapse text-right">
            <caption className="sr-only">
              Entradas, saídas da conta, gastos no cartão e saldo acumulado por dia
            </caption>
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th scope="col" className="py-1 text-left font-bold">
                  Dia
                </th>
                <th scope="col" className="py-1 font-bold">
                  Entrou
                </th>
                <th scope="col" className="py-1 font-bold">
                  Saiu da conta
                </th>
                <th scope="col" className="py-1 font-bold">
                  No cartão
                </th>
                <th scope="col" className="py-1 font-bold">
                  Saldo
                </th>
              </tr>
            </thead>
            <tbody>
              {chart.map((row) => (
                <tr key={row.label} className="border-b border-border/60">
                  <th scope="row" className="py-1 text-left font-semibold">
                    {row.label}
                  </th>
                  <td className="py-1 tabular-nums">{money(Math.round(row.entradas * 100))}</td>
                  <td className="py-1 tabular-nums">{money(Math.round(row.saidas * 100))}</td>
                  <td className="py-1 tabular-nums">{money(Math.round(row.cartao * 100))}</td>
                  <td className="py-1 tabular-nums">{money(Math.round(row.saldo * 100))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function Categories({ data, companyId, onCategorySaved }: { data: FinanceOverviewData; companyId?: string; onCategorySaved?: () => void }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Cartão, Pix e os demais meios somados juntos no período selecionado.
  // Todas as categorias aparecem individualmente no gráfico e na legenda —
  // nada é agrupado em "Outras" aqui — e a soma das fatias é sempre igual
  // ao total do centro do gráfico. Fatias pequenas continuam acessíveis
  // pela legenda, que rola quando há muitas categorias.
  const chart = useMemo(
    () => groupCategorySpendingForChart(data.categories, undefined, { showAll: true }),
    [data.categories],
  );
  const selected = selectedId
    ? chart.entries.find((entry) => entry.id === selectedId) || null
    : null;
  const slices = chart.entries.length
    ? chart.entries.map((item) => ({
        name: item.name,
        value: item.amountCents,
        color: item.color,
      }))
    : [{ name: "Sem gastos", value: 1, color: "#E2E8F0" }];

  if (selected) {
    const isOthers = selected.id === OTHERS_CATEGORY_ID;
    return (
      <div className="rounded-2xl border border-border bg-card p-4 shadow-[var(--shadow-card)]">
        <button
          type="button"
          onClick={() => setSelectedId(null)}
          className="inline-flex items-center gap-1.5 rounded-lg px-1 py-1 text-xs font-extrabold text-[color:var(--brand-text)] hover:bg-muted/60"
        >
          <ArrowLeft className="size-3.5" /> Voltar para categorias
        </button>
        <div className="mt-2 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 font-display text-base font-black">
              <span
                className="size-2.5 shrink-0 rounded-full"
                style={{ background: selected.color }}
              />
              <span className="truncate">{selected.name}</span>
            </h2>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {formatPeriodLabel(data.period)} · {selected.items.length} gasto(s) · cartão, Pix e
              outros meios juntos
            </p>
          </div>
          <strong className="shrink-0 font-display text-base font-black tabular-nums">
            {money(selected.amountCents)}
          </strong>
        </div>
        {!isOthers && selected.items.some(item => splitFinanceCategoryName(item.categoryName).child) && (
          <div className="mt-3 space-y-1 rounded-xl border border-border p-3">
            <p className="text-xs font-bold text-muted-foreground">Subcategorias</p>
            {Array.from(selected.items.reduce((totals, item) => {
              const name = splitFinanceCategoryName(item.categoryName).child || "Sem subcategoria";
              totals.set(name, (totals.get(name) || 0) + item.amountCents);
              return totals;
            }, new Map<string, number>())).sort((a,b) => b[1]-a[1]).map(([name, amount]) => (
              <div key={name} className="flex justify-between gap-2 text-xs"><span>{name}</span><strong className="tabular-nums">{money(amount)}</strong></div>
            ))}
          </div>
        )}
        <div className="mt-3 max-h-72 space-y-1 overflow-y-auto pr-1">
          {selected.items.map((item) => (
            <div
              key={item.id}
              className="flex items-center gap-3 rounded-xl px-1 py-2 text-xs odd:bg-muted/40"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-bold">{item.description}</div>
                <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  {new Date(`${item.date}T12:00:00`).toLocaleDateString("pt-BR", {
                    day: "2-digit",
                    month: "short",
                  })}
                  {isOthers || splitFinanceCategoryName(item.categoryName).child ? ` · ${item.categoryName}` : ""}
                  {" · "}
                  {item.paymentMethod
                    ? PAYMENT_METHOD_LABELS[item.paymentMethod] || item.paymentMethod
                    : "Pagamento não informado"}
                  {item.cardSettlement === "pending" ? " · Cartão a pagar" : ""}
                  {item.cardSettlement === "paid" ? " · Cartão pago" : ""}
                </div>
                <CategoryAssignSelect
                  companyId={companyId}
                  transactionId={item.id}
                  currentCategoryId={item.categoryId}
                  options={(data.categoryOptions || []).filter(
                    (option) => option.type === "despesa" || option.type === "ambos",
                  )}
                  onSaved={onCategorySaved}
                />
              </div>
              <strong className="shrink-0 tabular-nums">{money(item.amountCents)}</strong>
            </div>
          ))}
        </div>
        <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-sm">
          <span className="font-bold text-muted-foreground">Total da categoria</span>
          <strong className="font-display font-black tabular-nums">
            {money(selected.amountCents)}
          </strong>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-[var(--shadow-card)]">
      <h2 className="font-display text-base font-black">Gastos por categoria</h2>
      <p className="text-[11px] text-muted-foreground">
        Todas as categorias · cartão, Pix e outros meios juntos · {formatPeriodLabel(data.period)}
      </p>
      <div className="mt-3 flex flex-col items-stretch gap-3 md:flex-row md:items-center xl:flex-col xl:items-stretch">
        <div className="relative mx-auto h-[160px] w-[160px] shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Tooltip
                formatter={(value: any) => money(Number(value))}
                contentStyle={{ backgroundColor: "var(--card)", borderColor: "var(--border)", color: "var(--card-foreground)", borderRadius: 12, fontSize: 12 }}
                labelStyle={{ color: "var(--card-foreground)" }}
                itemStyle={{ color: "var(--card-foreground)" }}
              />
              <Pie
                data={slices}
                dataKey="value"
                innerRadius={53}
                outerRadius={75}
                paddingAngle={3}
                strokeWidth={0}
                style={{ cursor: chart.entries.length ? "pointer" : "default" }}
                onClick={(_: any, index: number) => {
                  const entry = chart.entries[index];
                  if (entry) setSelectedId(entry.id);
                }}
              >
                {slices.map((item, index) => (
                  <Cell key={chart.entries[index]?.id ?? item.name} fill={item.color} />
                ))}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
            <strong className="font-display text-sm font-black">
              {money(data.totals.categorySpendCents)}
            </strong>
          </div>
        </div>
        <div className="min-w-0 flex-1 space-y-1.5 md:max-h-72 md:overflow-y-auto md:pr-1">
          {chart.entries.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedId(item.id)}
              aria-label={`Ver extrato de ${item.name}`}
              title="Ver extrato da categoria"
              className="flex w-full items-center gap-2 rounded-lg px-1 py-1 text-left text-xs transition hover:bg-muted/60"
            >
              <span className="size-2 shrink-0 rounded-full" style={{ background: item.color }} />
              <span className="min-w-0 flex-1 truncate font-semibold">{item.name}</span>
              <span className="text-muted-foreground">{item.share}%</span>
              <strong className="tabular-nums">{money(item.amountCents)}</strong>
            </button>
          ))}
          {!chart.entries.length && (
            <p className="text-xs text-muted-foreground">Nenhuma saída registrada no período.</p>
          )}
          {chart.entries.length > 0 && (
            <p className="pt-1 text-[11px] text-muted-foreground">
              Toque numa categoria para ver o extrato dela. Em Sem categoria, escolha a categoria de cada item e a MárcIA aprende para os próximos Pix iguais.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function Latest({ data, links }: { data: FinanceOverviewData; links: FinanceLinks }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-base font-black">Últimas movimentações</h2>
        <Link
          to={links.transactions}
          className="text-xs font-extrabold text-[color:var(--brand-text)]"
        >
          Ver todas →
        </Link>
      </div>
      <div className="mt-2 divide-y divide-border">
        {data.latest.slice(0, 6).map((item) => (
          <div key={item.id} className="flex items-center gap-3 py-2.5">
            <div
              className={`grid size-8 shrink-0 place-items-center rounded-lg ${item.type === "receita" ? TONES.emerald : item.cardSettlement ? TONES.violet : TONES.rose}`}
            >
              {item.type === "receita" ? (
                <ArrowDownLeft className="size-3.5" />
              ) : item.cardSettlement ? (
                <CreditCard className="size-3.5" />
              ) : (
                <ArrowUpRight className="size-3.5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold">{item.description}</div>
              <div className="truncate text-[11px] text-muted-foreground">
                {item.category || "Sem categoria"} ·{" "}
                {new Date(`${item.date}T12:00:00`).toLocaleDateString("pt-BR", {
                  day: "2-digit",
                  month: "short",
                })}
                {item.cardSettlement === "pending"
                  ? " · Cartão a pagar"
                  : item.cardSettlement === "paid"
                    ? " · Cartão pago"
                    : ""}
              </div>
            </div>
            <strong
              className={`text-sm tabular-nums ${item.type === "receita" ? "text-emerald-700 dark:text-emerald-400" : item.cardSettlement ? "text-violet-700 dark:text-violet-300" : ""}`}
            >
              {item.cardSettlement ? "Cartão · " : item.type === "receita" ? "+" : "−"}{" "}
              {money(item.amountCents)}
            </strong>
          </div>
        ))}
        {!data.latest.length && (
          <p className="py-6 text-center text-xs text-muted-foreground">
            Nada registrado neste período.
          </p>
        )}
      </div>
    </div>
  );
}

function Upcoming({ data, links }: { data: FinanceOverviewData; links: FinanceLinks }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-base font-black">Próximos 14 dias</h2>
        <Link to={links.planner} className="text-xs font-extrabold text-[color:var(--brand-text)]">
          Calendário →
        </Link>
      </div>
      <div className="mt-2 space-y-1.5">
        {data.upcoming.slice(0, 6).map((item) => {
          const overdue =
            item.status === "atrasado" || item.dueDate < new Date().toISOString().slice(0, 10);
          return (
            <div key={item.id} className="flex items-center gap-3 rounded-xl bg-muted/50 px-3 py-2">
              <CalendarClock
                className={`size-4 shrink-0 ${overdue ? "text-rose-600" : "text-amber-600"}`}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-bold">{item.description}</div>
                <div
                  className={`text-[11px] ${overdue ? "font-bold text-rose-600" : "text-muted-foreground"}`}
                >
                  {overdue ? "Vencido · " : ""}
                  {new Date(`${item.dueDate}T12:00:00`).toLocaleDateString("pt-BR", {
                    day: "2-digit",
                    month: "short",
                  })}
                </div>
              </div>
              <strong className="text-sm tabular-nums">
                {item.type === "receita" ? "+" : "−"} {money(item.amountCents)}
              </strong>
            </div>
          );
        })}
        {!data.upcoming.length && (
          <p className="py-6 text-center text-xs text-muted-foreground">
            Nenhum compromisso nos próximos dias.
          </p>
        )}
      </div>
    </div>
  );
}

function FirstMove({ links, assistantName }: { links: FinanceLinks; assistantName: string }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-card)]">
      <h2 className="font-display text-lg font-black">Comece contando o que aconteceu.</h2>
      <p className="mt-1 max-w-xl text-sm text-muted-foreground">
        {assistantName} entende uma frase simples, pergunta só o que faltar e registra depois da sua
        confirmação.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {[
          "Gastei 87 na farmácia no Pix",
          "Recebi 1.200 do projeto",
          "Academia de 99 todo dia 10",
        ].map((text) => (
          <span
            key={text}
            className="rounded-full border border-border bg-muted/50 px-3 py-1 text-xs font-semibold"
          >
            “{text}”
          </span>
        ))}
      </div>
      <Button asChild size="sm" className="mt-4 rounded-xl bg-[color:var(--brand)]">
        <Link to={links.chat}>
          <Mic /> Falar com {assistantName}
        </Link>
      </Button>
    </section>
  );
}
