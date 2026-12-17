/**
 * Caminho rápido determinístico para lançamentos simples ("gastei 1226 no
 * mercado dia 15 no cartão", "recebi 938 de salário pelo Pix").
 *
 * A IA gratuita (openrouter/free) pode demorar dezenas de segundos até para
 * uma frase simples, e cada chamada consome a cota diária. Quando a frase é
 * inequívoca — um único valor, verbo claro de gasto/receita ou shorthand
 * ("20 escola", "20 reais escola pix", "250 salário dia 16"), sem parcela, conta a
 * pagar, orçamento, meta ou consulta — o rascunho é montado aqui,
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
  [/\b(escola|curso|faculdade|livro|material escolar)\b/, "educacao"],
  [/\b(salario|pagamento do trabalho)\b/, "salario"],
  [/\bvenda\b/, "venda"],
  [/\bfreela\b/, "freela"],
  [/\bcomissao\b/, "comissao"],
  [/\breembolso\b/, "reembolso"],
];

function parseAmountCents(text: string, allowSmall = false): number | null {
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
    return allowSmall || /r\$|reais|conto|pila/.test(raw) || value >= 5;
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

// Shorthand sem verbo, jeito natural de lançar no chat: valor primeiro e
// descrição curta depois ("20 escola", "20 reais escola pix.",
// "1226 mercado dia 15 cartão", "250 salário dia 16", "500 venda pix hoje").
// Despesa é o padrão; receita só quando a descrição indica entrada de forma
// inequívoca (salário, venda, pix recebido...). Qualquer sinal de consulta,
// futuro, parcela ou transferência (que não seja recebida) devolve null e a
// frase segue para a IA.
const SHORTHAND_REJECT =
  /\?|\b(quanto|qual|quais|quando|como|onde|quem|cade|amanha|semana que vem|mes que vem|vou|vai|preciso|quero)\b/;

// Descrição que só pode ser entrada de dinheiro.
const INCOME_SHORTHAND_HINT =
  /\b(salario|pagamento recebido|pix recebido|venda|freela|comissao|reembolso|transferencia recebida|recebimento)\b/;

const PAYMENT_WORD =
  "(?:pix|cartao|dinheiro|boleto|credito|debito|transferencia)";

function shorthandType(text: string): "receita" | "despesa" | null {
  if (SHORTHAND_REJECT.test(text)) return null;
  // Transferência sem "recebida" é ambígua (pode ser saída); com, é receita.
  if (/\btransferencia\b/.test(text) && !/\btransferencia recebida\b/.test(text)) {
    return null;
  }
  // Valor ancorado no início; o resto é descrição + data/pagamento opcionais.
  const match = text.match(
    /^(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)(?:\s*(?:reais|conto|contos|pila|pilas))?\s+(.+)$/,
  );
  if (!match) return null;
  const value = Number(match[1].replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(value) || value <= 0 || value > 1_000_000) return null;

  let rest = match[2].replace(/[.!]+$/g, "").trim();
  // Forma de pagamento só no fim (com ou sem preposição): "escola pix",
  // "mercado no cartão". Pagamento no meio é ambíguo — exceto em
  // "pix recebido"/"transferencia recebida", onde ele é a própria descrição.
  rest = rest.replace(
    new RegExp(`\\s+(?:(?:no|na|pelo|pela|via|com|em)\\s+)?${PAYMENT_WORD}$`),
    "",
  );
  // Data opcional em qualquer posição depois da descrição.
  rest = rest
    .replace(/\bdia\s+\d{1,2}\b/g, " ")
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, " ")
    .replace(/\b(hoje|ontem|anteontem)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Sobrou outro número? Não é shorthand simples ("20 escola 2 filhos").
  if (/\d/.test(rest)) return null;
  // Descrição precisa existir e não ser só pagamento/data/preposição.
  const words = rest.split(" ").filter(Boolean);
  const meaningful = words.filter(
    (word) =>
      word.length >= 3 &&
      !new RegExp(`^${PAYMENT_WORD}$`).test(word) &&
      !/^(reais|conto|contos|pila|pilas)$/.test(word),
  );
  if (meaningful.length === 0) return null;
  // Descrição curta: frase longa sem verbo é conversa, não lançamento.
  if (words.length > 6) return null;
  return INCOME_SHORTHAND_HINT.test(text) ? "receita" : "despesa";
}

// Intenção pura sem valor ("registrar receita", "registrar gasto"): a MárcIA
// pergunta valor e descrição localmente, sem IA nem crédito. Só a frase
// curta e exata; qualquer detalhe a mais segue o fluxo normal.
export function parsePureFinanceIntent(
  message: string,
): "record_income" | "record_expense" | null {
  const text = fold(String(message || "").trim()).replace(/[.!]+$/g, "").trim();
  const match = text.match(
    /^(?:registrar|lancar|adicionar)(?:\s+(?:um|uma|novo|nova))?\s+(receita|entrada|gasto|despesa|saida)$/,
  );
  if (!match) return null;
  return match[1] === "receita" || match[1] === "entrada"
    ? "record_income"
    : "record_expense";
}

function summaryFrom(message: string, fallback: string): string {
  const cleaned = message
    .replace(/(?:r\$\s*)?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?/g, " ")
    .replace(/\b(gastei|paguei|comprei|recebi|ganhei|entrou|caiu|vendi|faturei|desembolsei)\b/gi, " ")
    .replace(/\b(pix|transferencia|transferência)\s+(recebido|recebida)\b/gi, "$1 $2")
    .replace(/\b(dia\s+\d{1,2}|hoje|ontem|anteontem)\b/gi, " ")
    .replace(/\b(no|na|pelo|pela|via|com|de|do|da|em)\s+(cartao|cartão|pix|dinheiro|boleto|transferencia|transferência|credito|crédito|debito|débito)\b/gi, " ")
    .replace(/\s+(cartao|cartão|pix|dinheiro|boleto|credito|crédito|debito|débito)\s*[.!]*$/gi, " ")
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
  const hasExpenseVerb = EXPENSE_VERB.test(text);
  const hasIncomeVerb = INCOME_VERB.test(text);
  if (hasExpenseVerb && hasIncomeVerb) return null; // os dois: ambíguo
  // Sem verbo, só shorthand inequívoco ("20 escola", "250 salário dia 16").
  const shorthand =
    !hasExpenseVerb && !hasIncomeVerb ? shorthandType(text) : null;
  const isIncome = hasIncomeVerb || shorthand === "receita";
  const isExpense = hasExpenseVerb || shorthand === "despesa";
  if (!isExpense && !isIncome) return null;
  // No shorthand o valor ancorado já é o contexto monetário ("3 cafe").
  const amountCents = parseAmountCents(text, shorthand !== null);
  if (!amountCents) return null;

  const type = isIncome ? "receita" : "despesa";
  // Categoria só é aplicada automaticamente com correspondência clara e
  // inequívoca. Dois hints diferentes na frase ("mercado e farmácia"), um
  // hint que casa com mais de uma categoria ("Mercado" e "Mercado Livre"),
  // hint sem categoria correspondente na empresa ou descrição desconhecida
  // deixam a categoria nula — e o chamador pergunta ao usuário em vez de
  // chutar (categoryUncertain), sem consumir crédito de IA.
  const candidates = new Map<string, LocalFinanceCategory>();
  let unresolvedHint = false;
  const hintWord = (name: string, hint: string) => fold(name).includes(hint);
  for (const [pattern, hint] of CATEGORY_HINTS) {
    if (!pattern.test(text)) continue;
    const matches = categories.filter(
      (row) => row.type === type && hintWord(row.name, hint),
    );
    if (matches.length === 0) unresolvedHint = true;
    for (const match of matches) candidates.set(match.id, match);
  }
  // Categoria citada pelo nome na frase ("gastei 50 em transporte"), com
  // fronteira de palavra: "casamento" não casa com a categoria "Casa".
  for (const row of categories) {
    if (row.type !== type) continue;
    const name = fold(row.name).trim();
    if (name.length < 4) continue;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b${escaped}\\b`).test(text)) candidates.set(row.id, row);
  }
  const category =
    !unresolvedHint && candidates.size === 1
      ? [...candidates.values()][0]
      : null;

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
