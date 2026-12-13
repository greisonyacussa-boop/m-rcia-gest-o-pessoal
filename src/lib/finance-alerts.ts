// Candidatos a alerta financeiro (central de avisos + push).
// Lógica pura: quem chama busca os dados, deduplica pelas chaves daqui e
// grava em marcia_notification. Nada aqui salva lançamento financeiro.

import { expandRecurrenceOccurrences } from "./finance-recurrence";

export type FinanceAlertCandidate = {
  type: "finance.due" | "finance.budget" | "finance.card_limit";
  title: string;
  body: string;
  entityType: string;
  entityId: string;
  data: Record<string, unknown>;
  /** Chave estável para não duplicar o mesmo alerta. */
  dedupeKey: string;
};

const money = (cents: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

const brDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("pt-BR");

function addDays(iso: string, amount: number) {
  const [year, month, day] = iso.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + amount));
  return next.toISOString().slice(0, 10);
}

function dueTitle(date: string, today: string) {
  if (date < today) return "Conta atrasada";
  if (date === today) return "Conta vence hoje";
  if (date === addDays(today, 1)) return "Conta vence amanhã";
  return "Conta perto do vencimento";
}

export function buildDueAlerts(input: {
  today: string;
  /** Janela: de `from` (atrasadas) até `until` (a vencer). */
  from: string;
  until: string;
  bills: Array<{ id: string; description: string; amountCents: number; dueDate: string }>;
  recurrences: Array<{
    id: string;
    description: string;
    amountCents: number;
    nextDate: string;
    frequency: string;
    endsOn?: string | null;
  }>;
}): FinanceAlertCandidate[] {
  const alerts: FinanceAlertCandidate[] = [];

  for (const bill of input.bills) {
    if (bill.dueDate < input.from || bill.dueDate > input.until) continue;
    alerts.push({
      type: "finance.due",
      title: dueTitle(bill.dueDate, input.today),
      body: `${bill.description} · ${money(bill.amountCents)} · ${brDate(bill.dueDate)}`,
      entityType: "fin_lancamento",
      entityId: bill.id,
      data: { dueDate: bill.dueDate, route: "/app/planejamento" },
      dedupeKey: `fin_lancamento:${bill.id}:${bill.dueDate}`,
    });
  }

  // A proxima_data da recorrência nunca é avançada no banco; por isso as
  // ocorrências são expandidas aqui, inclusive as que já passaram. Sem
  // isso, uma conta fixa só alertava se proxima_data estivesse nos
  // próximos dias e nunca mais depois do primeiro vencimento.
  for (const recurrence of input.recurrences) {
    const occurrences = expandRecurrenceOccurrences({
      firstDate: recurrence.nextDate,
      frequency: recurrence.frequency,
      from: input.from,
      to: input.until,
      endsOn: recurrence.endsOn,
    });
    for (const date of occurrences) {
      alerts.push({
        type: "finance.due",
        title: dueTitle(date, input.today),
        body: `${recurrence.description} · ${money(recurrence.amountCents)} · ${brDate(date)}`,
        entityType: "fin_recorrencia",
        entityId: recurrence.id,
        data: { dueDate: date, route: "/app/planejamento" },
        dedupeKey: `fin_recorrencia:${recurrence.id}:${date}`,
      });
    }
  }

  return alerts;
}

/** Maior limiar atingido (ex.: [80, 100] com 85% usado -> 80). */
export function reachedThreshold(percentUsed: number, thresholds: number[]) {
  const reached = thresholds.filter((threshold) => percentUsed >= threshold);
  return reached.length ? Math.max(...reached) : null;
}

export function buildBudgetAlerts(input: {
  /** Competência no formato YYYY-MM. */
  month: string;
  budgets: Array<{
    id: string;
    categoryName: string;
    limitCents: number;
    spentCents: number;
    /** Percentual configurado para avisar (fin_orcamento.alerta_percentual). */
    alertPercent?: number | null;
  }>;
}): FinanceAlertCandidate[] {
  const alerts: FinanceAlertCandidate[] = [];
  for (const budget of input.budgets) {
    if (!budget.limitCents || budget.limitCents <= 0) continue;
    const percentUsed = Math.round((budget.spentCents / budget.limitCents) * 100);
    const configured = Math.min(100, Math.max(1, budget.alertPercent || 80));
    const threshold = reachedThreshold(percentUsed, [configured, 100]);
    if (threshold === null) continue;
    alerts.push({
      type: "finance.budget",
      title:
        threshold >= 100
          ? `Orçamento de ${budget.categoryName} estourou`
          : `Orçamento de ${budget.categoryName} perto do limite`,
      body: `${money(budget.spentCents)} de ${money(budget.limitCents)} (${percentUsed}%) neste mês.`,
      entityType: "fin_orcamento",
      entityId: budget.id,
      data: { month: input.month, threshold, percentUsed, route: "/app/inicio" },
      dedupeKey: `fin_orcamento:${budget.id}:${input.month}:${threshold}`,
    });
  }
  return alerts;
}

export function buildCardLimitAlerts(input: {
  month: string;
  cards: Array<{
    id: string;
    name: string;
    limitCents: number | null;
    usedCents: number;
  }>;
  alertPercent?: number | null;
}): FinanceAlertCandidate[] {
  const alerts: FinanceAlertCandidate[] = [];
  const configured = Math.min(100, Math.max(1, input.alertPercent || 80));
  for (const card of input.cards) {
    if (!card.limitCents || card.limitCents <= 0) continue;
    const percentUsed = Math.round((card.usedCents / card.limitCents) * 100);
    const threshold = reachedThreshold(percentUsed, [configured, 100]);
    if (threshold === null) continue;
    alerts.push({
      type: "finance.card_limit",
      title:
        threshold >= 100
          ? `Limite do cartão ${card.name} atingido`
          : `Cartão ${card.name} perto do limite`,
      body: `${money(card.usedCents)} de ${money(card.limitCents)} (${percentUsed}%) do limite em uso.`,
      entityType: "fin_cartao",
      entityId: card.id,
      data: { month: input.month, threshold, percentUsed, route: "/app/cartao" },
      dedupeKey: `fin_cartao:${card.id}:${input.month}:${threshold}`,
    });
  }
  return alerts;
}

/** Chave de um alerta já gravado, para comparar com dedupeKey. */
export function storedAlertKey(row: {
  type?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
  data?: Record<string, unknown> | null;
}) {
  const data = row.data || {};
  if (row.type === "finance.due") {
    return `${row.entity_type}:${row.entity_id}:${data.dueDate || ""}`;
  }
  return `${row.entity_type}:${row.entity_id}:${data.month || ""}:${data.threshold || ""}`;
}
