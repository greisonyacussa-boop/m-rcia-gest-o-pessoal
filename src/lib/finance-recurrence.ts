// Datas de recorrências financeiras (contas fixas/recorrentes).
//
// Regra de fim de mês: uma conta mensal que vence dia 31 vence no último
// dia dos meses mais curtos (28/29 em fevereiro, 30 em abril...) e volta
// para o dia 31 no mês seguinte. Sem isso, o `setMonth` do JavaScript
// transborda (31/01 + 1 mês vira 03/03) e fevereiro é pulado.

export type FinanceRecurrenceFrequency = "semanal" | "quinzenal" | "mensal" | "anual" | string;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseIsoDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return { year, month, day };
}

function toIsoDate(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function lastDayOfMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addDays(date: string, amount: number) {
  const { year, month, day } = parseIsoDate(date);
  const next = new Date(Date.UTC(year, month - 1, day + amount));
  return toIsoDate(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

/**
 * Próxima ocorrência depois de `date`.
 * `anchorDay` é o dia de vencimento original (ex.: 31); quando informado,
 * meses curtos caem no último dia e o mês seguinte volta ao dia âncora.
 */
export function nextRecurrenceDate(
  date: string,
  frequency: FinanceRecurrenceFrequency,
  anchorDay?: number,
): string {
  if (!ISO_DATE.test(date)) return date;
  if (frequency === "semanal") return addDays(date, 7);
  if (frequency === "quinzenal") return addDays(date, 14);

  const { year, month, day } = parseIsoDate(date);
  const anchor = Math.min(31, Math.max(1, anchorDay || day));

  if (frequency === "anual") {
    const nextYear = year + 1;
    return toIsoDate(nextYear, month, Math.min(anchor, lastDayOfMonth(nextYear, month)));
  }

  // mensal (padrão)
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return toIsoDate(nextYear, nextMonth, Math.min(anchor, lastDayOfMonth(nextYear, nextMonth)));
}

/**
 * Todas as ocorrências de uma recorrência dentro de [from, to], partindo de
 * `firstDate` (a `proxima_data` gravada, que pode estar no passado porque
 * ela nunca é avançada no banco). Respeita `endsOn` quando informado.
 */
export function expandRecurrenceOccurrences(input: {
  firstDate: string;
  frequency: FinanceRecurrenceFrequency;
  from: string;
  to: string;
  endsOn?: string | null;
  maxOccurrences?: number;
}): string[] {
  const { firstDate, frequency, from, to, endsOn } = input;
  if (!ISO_DATE.test(firstDate) || !ISO_DATE.test(from) || !ISO_DATE.test(to)) return [];
  const anchorDay = parseIsoDate(firstDate).day;
  const max = input.maxOccurrences ?? 240;
  const occurrences: string[] = [];
  let date = firstDate;
  let guard = 0;
  while (date <= to && guard < max) {
    guard += 1;
    if (endsOn && date > endsOn) break;
    if (date >= from) occurrences.push(date);
    const next = nextRecurrenceDate(date, frequency, anchorDay);
    if (next <= date) break;
    date = next;
  }
  return occurrences;
}
