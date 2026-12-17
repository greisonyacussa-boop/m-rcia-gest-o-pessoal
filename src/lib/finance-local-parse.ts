/**
 * Caminho rápido determinístico para lançamentos simples ("gastei 1226 no
 * mercado dia 15 no cartão", "recebi 938 de salário pelo Pix").
 *
 * A IA gratuita (openrouter/free) pode demorar dezenas de segundos até para
 * uma frase simples, e cada chamada consome a cota diária. Quando a frase é
 * inequívoca — um único valor, verbo claro de gasto/receita, sem parcela,
 * conta a pagar, orçamento, meta ou consulta — o rascunho é montado aqui,
 * sem chamar a IA e sem consumir crédito. Qualquer ambiguidade devolve
 * `null` e o fluxo segue para a IA como antes.
 *
 * Este módulo NUNCA salva nada: ele só produz o mesmo rascunho que a IA
 * produziria, e o cartão de confirmação continua obrigatório.
 */

export type LocalFinanceCategory = {
  id: string;
  name: string;
  type: "receita" | "despesa";
};

export type LocalFinanceDraft = {
  intent: "record_expense" | "record_income";
  type: "receita" | "despesa";
  summary: string;
  amountCents: number;
  categoryId: string | null;
  categoryName: string | null;
  paymentStatus: "paid";
  date: string | null;
};

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

// Intenções que continuam com a IA: o parse local não tenta adivinhar.
const AI_ONLY =
  /\b\d+\s*x\b|\b(orcamento|meta|objetivo|recorrente|todo mes|mensalidade|assinatura|quanto|saldo|resumo|extrato|parcela|parcelado|parcelas|vezes|vencimento|vence|boleto a pagar|conta a pagar|lembrete|agendar|programar)\b/;

const EXPENSE_VERB =
  /\b(gastei|paguei|comprei|desembolsei|torrei|gastando|pagando)\b/;
const INCOME_VERB =
  /\b(recebi|ganhei|entrou|caiu|vendi|faturei|recebendo)\b/;

// Palavra da frase -> nome provável da categoria. Só casa se a categoria
// existir de verdade na empresa; senão o cartão pergunta (categoryUncertain).
const CATEGORY_HINTS: Array<[RegExp, string]> = [
  [/\b(mercado|supermercado|feira|acougue|padaria)\b/, "mercado"],
  [/\b(restaurante|lanche|ifood|pizza|hamburguer|comida|almoco|janta|cafe)\b/, "alimentacao"],
  [/\b(uber|99|onibus|metro|gasolina|combustivel|estacionamento|pedagio)\b/, "transporte"],
  [/\b(aluguel|condominio|energia|luz|agua|internet|telefone|celular)\b/, "moradia"],
  [/\b(farmacia|remedio|medico|dentista|exame|plano de saude)\b/, "saude"],
  [/\b(cinema|show|jogo|streaming|netflix|spotify)\b/, "lazer"],
  [/\b(roupa|calcado|tenis|camisa|vestido)\b/, "vestuario"],
  [/\b(salario|pagamento do trabalho)\b/, "salario"],
];

function parseAmountCents(text: string): number | null {
  // Remove expressões de data para o dia não virar valor.
  const withoutDates = text
    .replace(/\bdia\s+\d{1,2}\b/g, " ")
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, " ");
  const matches = [
    ...withoutDates.matchAll(
      /(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)(?:\s*(?:reais|conto|contos|pila|pilas))?/g,
    ),
  ].filter((m) => {
    // Número solto pequeno sem contexto monetário costuma ser quantidade
    // ("comprei 2 camisas"); exige R$, "reais/conto" ou valor >= 5 com verbo.
    const raw = m[0];
    const value = Number(m[1].replace(/\./g, "").replace(",", "."));
    return /r\$|reais|conto|pila/.test(raw) || value >= 5;
  });
  if (matches.length !== 1) return null;
  const value = Number(matches[0][1].replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100);
}

function parseDate(text: string, todayIso: string): string | null {
  const [year, month, day] = todayIso.split("-").map(Number);
  const toIso = (d: Date) => d.toISOString().slice(0, 10);
  if (/\bhoje\b/.test(text)) return todayIso;
  if (/\bontem\b/.test(text)) return toIso(new Date(Date.UTC(year, month - 1, day - 1)));
  if (/\banteontem\b/.test(text)) return toIso(new Date(Date.UTC(year, month - 1, day - 2)));
  const slash = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (slash) {
    const y = slash[3] ? Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3]) : year;
    const d = new Date(Date.UTC(y, Number(slash[2]) - 1, Number(slash[1])));
    return Number.isNaN(d.getTime()) ? null : toIso(d);
  }
  const dia = text.match(/\bdia\s+(\d{1,2})\b/);
  if (dia) {
    const wanted = Number(dia[1]);
    if (wanted < 1 || wanted > 31) return null;
    // "dia 15" falando no dia 17 é deste mês; falando no dia 10, é do mês
    // passado (gasto já feito não é no futuro).
    const base = wanted <= day ? month - 1 : month - 2;
    return toIso(new Date(Date.UTC(year, base, wanted)));
  }
  return null;
}

function summaryFrom(message: string, fallback: string): string {
  const cleaned = message
    .replace(/(?:r\$\s*)?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?/g, " ")
    .replace(/\b(gastei|paguei|comprei|recebi|ganhei|entrou|caiu|vendi|faturei|desembolsei)\b/gi, " ")
    .replace(/\b(dia\s+\d{1,2}|hoje|ontem|anteontem)\b/gi, " ")
    .replace(/\b(no|na|pelo|pela|via|com|de|do|da|em)\s+(cartao|cartão|pix|dinheiro|boleto|transferencia|transferência|credito|crédito|debito|débito)\b/gi, " ")
    .replace(/\b(reais|conto|contos)\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.-]+|[\s,.-]+$/g, "")
    .trim();
  const summary = cleaned.length >= 3 ? cleaned : fallback;
  return summary.charAt(0).toUpperCase() + summary.slice(1, 240);
}

export function parseSimpleFinanceCommand(
  message: string,
  categories: LocalFinanceCategory[],
  todayIso: string,
): LocalFinanceDraft | null {
  const text = fold(String(message || "").trim());
  if (text.length < 5 || text.length > 200) return null;
  if (AI_ONLY.test(text)) return null;
  const isExpense = EXPENSE_VERB.test(text);
  const isIncome = INCOME_VERB.test(text);
  if (isExpense === isIncome) return null; // nenhum ou os dois: ambíguo
  const amountCents = parseAmountCents(text);
  if (!amountCents) return null;

  const type = isIncome ? "receita" : "despesa";
  let category: LocalFinanceCategory | null = null;
  for (const [pattern, hint] of CATEGORY_HINTS) {
    if (!pattern.test(text)) continue;
    category =
      categories.find((row) => row.type === type && fold(row.name).includes(hint)) ?? null;
    if (category) break;
  }
  if (!category) {
    // Categoria citada pelo nome exato na frase ("gastei 50 em transporte").
    category =
      categories.find(
        (row) => row.type === type && fold(row.name).length >= 4 && text.includes(fold(row.name)),
      ) ?? null;
  }

  return {
    intent: isIncome ? "record_income" : "record_expense",
    type,
    summary: summaryFrom(message, category?.name || (isIncome ? "Receita" : "Gasto")),
    amountCents,
    categoryId: category?.id ?? null,
    categoryName: category?.name ?? null,
    paymentStatus: "paid",
    date: parseDate(text, todayIso),
  };
}
