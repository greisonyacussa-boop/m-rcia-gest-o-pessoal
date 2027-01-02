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

import { splitFinanceCategoryName } from "./finance-category-rules";
import { financeCategoryGroupName } from "./finance-category-aliases";

export type LocalFinanceCategory = {
  id: string;
  name: string;
  type: "receita" | "despesa";
};

export type LocalFinanceDraft = {
  intent: "record_expense" | "record_income" | "create_bill";
  type: "receita" | "despesa";
  summary: string;
  amountCents: number | null;
  categoryId: string | null;
  categoryName: string | null;
  paymentStatus: "paid" | "pending";
  date: string | null;
  /** Forma de pagamento aprendida do histórico (padrão repetido). */
  paymentMethod?: string | null;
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
// "gostei" é erro de digitação comum de "gastei" (relato 26/12/2026:
// "Gostei 50 no ifood pix hoje"). Só vale como gasto no parse com valor
// obrigatório; sem valor, "gostei do ifood" continua conversa.
const EXPENSE_TYPO_VERB = /\bgostei\b/;
const INCOME_VERB =
  /\b(recebi|ganhei|entrou|caiu|vendi|faturei|recebendo)\b/;

// Palavra da frase -> nomes prováveis da categoria, em ordem de
// preferência. Só casa se alguma alternativa existir de verdade no
// cadastro (ex.: "supermercado" cai em Mercado se existir, senão em
// Alimentação); sem nenhuma, o chamador pergunta (categoryUncertain).
// Relato do dono em 26/12/2026: iFood, drogaria e supermercado são
// óbvios e não podem virar pergunta.
const CATEGORY_HINTS: Array<[RegExp, string[]]> = [
  [
    /\b(supermercados?|mercados?|atacadao|atacadista|hortifruti|feira|acougue|padaria|mercearia|quitanda|sacolao)\b/,
    ["mercado", "alimentacao"],
  ],
  [
    /\b(ifood|rappi|uber eats|restaurante|lanchonete|lanche|pizza|hamburguer|comida|almoco|janta|jantar|cafe|cafeteria|marmita|pastel|esfiha|sushi|churrascaria|delivery|sorveteria|pizzaria)\b/,
    ["alimentacao", "restaurante"],
  ],
  [
    /\b(drogarias?|farmacias?|farma|remedio|medicamento)\b/,
    ["farmacia", "saude"],
  ],
  [
    /\b(medico|dentista|exame|hospital|clinica|plano de saude|vacina|consulta)\b/,
    ["saude"],
  ],
  [
    /\b(academia|crossfit|pilates|musculacao)\b/,
    ["saude", "esporte", "fitness", "lazer"],
  ],
  [
    /\b(uber|99pop|99 app|app 99|99 taxi|onibus|metro|trem|vlt|gasolina|etanol|diesel|combustivel|posto|estacionamento|pedagio|passagem|taxi|corrida)\b/,
    ["transporte", "combustivel", "veiculo"],
  ],
  [
    /\b(aluguel|condominio|energia|conta de luz|luz|conta de agua|agua|internet|telefone|celular|conta de gas|iptu)\b/,
    ["moradia", "casa"],
  ],
  [
    /\b(netflix|spotify|streaming|prime video|amazon prime|disney|globoplay|youtube premium|hbo|cinema|show|jogo|jogos|game)\b/,
    ["assinatura", "lazer"],
  ],
  [/\b(roupa|calcado|tenis|camisa|vestido)\b/, ["vestuario", "roupa"]],
  [
    /\b(escola|curso|faculdade|livro|material escolar|creche|mensalidade escolar)\b/,
    ["educacao"],
  ],
  [/\b(petshop|veterinario|racao)\b/, ["pet", "animais"]],
  [/\b(salario|pagamento do trabalho)\b/, ["salario"]],
  [/\bvenda\b/, ["venda"]],
  [/\bfreela\b/, ["freela"]],
  [/\bcomissao\b/, ["comissao"]],
  [/\breembolso\b/, ["reembolso"]],
];

export type LearnedFinanceCategory = {
  displayName?: string;
  description: string;
  categoryId: string;
  type: "receita" | "despesa";
  /** Quantas vezes esse padrão apareceu no histórico confirmado. */
  count?: number;
  /** Forma de pagamento mais usada nesse estabelecimento/descrição. */
  paymentMethod?: string | null;
};

/**
 * Chave de aprendizado: descrição normalizada sem valor, verbo, forma de
 * pagamento nem data. "20 Educado pix" e o lançamento salvo "Educado"
 * geram a mesma chave.
 */
export function financeCategoryLearningKey(description: string): string {
  return fold(String(description || ""))
    .replace(/(?:r\$\s*)?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?/g, " ")
    .replace(
      /\b(gastei|gostei|paguei|comprei|recebi|ganhei|entrou|caiu|vendi|faturei|desembolsei|torrei)\b/g,
      " ",
    )
    .replace(/\b(dia\s+\d{1,2}|hoje|ontem|anteontem)\b/g, " ")
    .replace(
      /\b(pix|cartao|dinheiro|boleto|transferencia|credito|debito|reais|conto|contos|recebido|recebida|enviado|enviada|remetente|destinatario|favorecido|para)\b/g,
      " ",
    )
    .replace(/\b(no|na|pelo|pela|via|com|de|do|da|em|um|uma)\b/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Aprendizado a partir do histórico já salvo (fin_lancamento): descrição
 * repetida com a mesma categoria vira memória, sem tabela nova. Quando o
 * usuário responde a categoria uma vez e o lançamento é salvo, a próxima
 * descrição igual não pergunta de novo. Linhas mais recentes primeiro;
 * em empate de frequência, vale a mais recente.
 */
export function buildLearnedFinanceCategories(
  rows: Array<{
    description?: string | null;
    categoryId?: string | null;
    type?: string | null;
    paymentMethod?: string | null;
  }>,
): LearnedFinanceCategory[] {
  const byKey = new Map<
    string,
    {
      description: string;
      categoryId: string;
      type: "receita" | "despesa";
      count: number;
      first: number;
      payments: Map<string, number>;
    }
  >();
  rows.forEach((row, index) => {
    const type = row?.type === "receita" ? "receita" : row?.type === "despesa" ? "despesa" : null;
    const categoryId = String(row?.categoryId || "").trim();
    const description = String(row?.description || "").trim();
    if (!type || !categoryId || description.length < 3) return;
    const key = `${type}:${financeCategoryLearningKey(description)}`;
    if (key.length <= type.length + 2) return;
    const payment = String(row?.paymentMethod || "").trim().toLowerCase() || null;
    const current = byKey.get(key);
    if (current && current.categoryId === categoryId) {
      current.count += 1;
      if (payment) current.payments.set(payment, (current.payments.get(payment) || 0) + 1);
    } else if (!current) {
      byKey.set(key, {
        description,
        categoryId,
        type,
        count: 1,
        first: index,
        payments: new Map(payment ? [[payment, 1]] : []),
      });
    } else if (current.count === 1) {
      // Descrição usada com categorias diferentes: ambígua, não aprende.
      byKey.set(key, { ...current, categoryId: "", count: 0, payments: new Map() });
    }
  });
  return [...byKey.values()]
    .filter((row) => row.categoryId)
    .sort((a, b) => b.count - a.count || a.first - b.first)
    .map((row) => {
      // Pagamento só vira sugestão com padrão repetido (2+ vezes e
      // maioria clara); uma vez só ainda pergunta.
      const payments = [...row.payments.entries()].sort((a, b) => b[1] - a[1]);
      const paymentMethod =
        payments.length > 0 && payments[0][1] >= 2 && payments[0][1] * 2 > row.count
          ? payments[0][0]
          : null;
      return {
        description: row.description,
        categoryId: row.categoryId,
        type: row.type,
        count: row.count,
        paymentMethod,
      };
    });
}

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
    .replace(/\b(gastei|gostei|paguei|comprei|recebi|ganhei|entrou|caiu|vendi|faturei|desembolsei)\b/gi, " ")
    .replace(/\b(pix|transferencia|transferência)\s+(recebido|recebida)\b/gi, "$1 $2")
    .replace(/\b(dia\s+\d{1,2}|hoje|ontem|anteontem)\b/gi, " ")
    .replace(/\b(no|na|pelo|pela|via|com|de|do|da|em)\s+(cartao|cartão|pix|dinheiro|boleto|transferencia|transferência|credito|crédito|debito|débito)\b/gi, " ")
    .replace(/\s+(cartao|cartão|pix|dinheiro|boleto|credito|crédito|debito|débito)\s*[.!]*$/gi, " ")
    .replace(/\b(reais|conto|contos)\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.-]+|[\s,.-]+$/g, "")
    .replace(/^(?:no|na|em|de|do|da)\s+/i, "")
    .trim();
  const summary = cleaned.length >= 3 ? cleaned : fallback;
  return summary.charAt(0).toUpperCase() + summary.slice(1, 240);
}

// Categoria só é aplicada automaticamente com correspondência clara e
// inequívoca. Dois hints diferentes, hint sem categoria correspondente ou
// descrição desconhecida deixam a categoria nula — o chamador pergunta.
function resolveLocalCategory(
  text: string,
  categories: LocalFinanceCategory[],
  type: "receita" | "despesa",
  learned: LearnedFinanceCategory[] = [],
): LocalFinanceCategory | null {
  // 1) Aprendizado do histórico: descrição igual à já categorizada pelo
  // usuário vence qualquer palpite do mapa.
  const key = financeCategoryLearningKey(text);
  if (key) {
    for (const row of learned) {
      if (row.type !== type) continue;
      if (financeCategoryLearningKey(row.description) !== key) continue;
      const category = categories.find(
        (item) => item.id === row.categoryId && item.type === type,
      );
      if (category) return category;
    }
  }
  // Subcategorias: prioriza o nome específico quando citado ou um
  // exemplo de transporte inequívoco. Nunca escolhe entre duas possíveis.
  const children = categories.filter(row => row.type === type && splitFinanceCategoryName(row.name).child);
  const containsName = (name: string) => {
    const folded = fold(name).trim();
    const escaped = folded.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return folded.length >= 4 && new RegExp(`\\b${escaped}\\b`).test(text);
  };
  const specific = children.filter(row => {
    const { parent, child } = splitFinanceCategoryName(row.name);
    if (containsName(child!)) return true;
    if (financeCategoryGroupName(parent) !== "Transporte") return false;
    const name = fold(child!);
    return (/(combustivel|gasolina|abastecimento)/.test(name) && /\b(gasolina|etanol|diesel|combustivel|abastecimento|posto)\b/.test(text)) ||
      (/(manutencao|oficina|revisao)/.test(name) && /\b(manutencao|oficina|revisao|mecanico|pneu|troca de oleo)\b/.test(text)) ||
      (/(pedagio)/.test(name) && /\bpedagio\b/.test(text)) ||
      (/(estacionamento)/.test(name) && /\bestacionamento\b/.test(text));
  });
  if (specific.length) {
    if (specific.length !== 1) return null;
    // Evita classificar automaticamente uma frase com dois tipos de gasto.
    const { parent, child } = splitFinanceCategoryName(specific[0].name);
    const unrelated = categories.some(row => row.type === type &&
      !splitFinanceCategoryName(row.name).child &&
      financeCategoryGroupName(row.name) !== financeCategoryGroupName(parent) &&
      fold(row.name) !== fold(child!) && containsName(row.name));
    return unrelated ? null : specific[0];
  }
  // Sem indicação específica, não escolher uma subcategoria arbitrária.
  categories = categories.filter(row => !splitFinanceCategoryName(row.name).child);
  // 2) Categoria personalizada do usuário com o nome citado na frase
  // vence o mapa genérico. Relato 26/12/2026: no painel do dono,
  // Alimentação é só mercado e existe categoria "Ifood" para lanche —
  // "50 ifood" tem que cair em Ifood, nunca forçar Alimentação.
  const exact = categories.filter((row) => {
    if (row.type !== type) return false;
    const name = fold(row.name).trim();
    if (name.length < 4) return false;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${escaped}\\b`).test(text);
  });
  if (exact.length > 1) return null;
  // 3) Mapa determinístico de estabelecimentos/palavras comuns.
  const hintCandidates = (value: string) => {
    const candidates = new Map<string, LocalFinanceCategory>();
    let unresolvedHint = false;
    const hintWord = (name: string, hint: string) => fold(name).includes(hint);
    for (const [pattern, alternatives] of CATEGORY_HINTS) {
      if (!pattern.test(value)) continue;
      let resolved = false;
      for (const hint of alternatives) {
        const matches = categories.filter(
          (row) => row.type === type && hintWord(row.name, hint),
        );
        if (matches.length === 0) continue;
        for (const match of matches) candidates.set(match.id, match);
        resolved = true;
        break;
      }
      if (!resolved) unresolvedHint = true;
    }
    return { candidates, unresolvedHint };
  };
  if (exact.length === 1) {
    // A personalizada vence o hint da própria palavra ("ifood" ->
    // Alimentação), mas outro estabelecimento na frase continua ambíguo
    // ("mercado e farmácia" pergunta, não chuta Mercado).
    const name = fold(exact[0].name).trim();
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rest = text.replace(new RegExp(`\\b${escaped}\\b`, "g"), " ");
    const other = hintCandidates(rest);
    // Outra categoria cujo nome contém o nome exato ("Mercado" x
    // "Mercado Livre") mantém a ambiguidade antiga: pergunta.
    const nameClash = categories.some(
      (row) =>
        row.type === type &&
        row.id !== exact[0].id &&
        fold(row.name).trim() !== name &&
        fold(row.name).includes(name),
    );
    const conflicts =
      nameClash ||
      [...other.candidates.values()].some((row) => row.id !== exact[0].id);
    return !other.unresolvedHint && !conflicts ? exact[0] : null;
  }
  const { candidates, unresolvedHint } = hintCandidates(text);
  return !unresolvedHint && candidates.size === 1
    ? [...candidates.values()][0]
    : null;
}

/**
 * Inferência para rascunhos que não passaram pelo parse local (foto de
 * comprovante, resposta da IA sem categoria): aplica aprendizado e mapa
 * sobre descrição + texto. Retorna null quando continua incerto — o
 * chamador pergunta, como hoje. A categoria entra no resumo de
 * confirmação, então o usuário corrige antes de salvar se errar.
 */
/** Padrão aprendido que casa com o texto, se houver. */
export function learnedFinancePattern(
  text: string,
  type: "receita" | "despesa",
  learned: LearnedFinanceCategory[] = [],
): LearnedFinanceCategory | null {
  const key = financeCategoryLearningKey(fold(String(text || "")));
  if (!key) return null;
  return (
    learned.find(
      (row) => row.type === type && financeCategoryLearningKey(row.description) === key,
    ) || null
  );
}

export function inferFinanceCategory(
  text: string,
  categories: LocalFinanceCategory[],
  type: "receita" | "despesa",
  learned: LearnedFinanceCategory[] = [],
): LocalFinanceCategory | null {
  return resolveLocalCategory(fold(String(text || "")), categories, type, learned);
}

// Conta a pagar com vencimento ("conta de luz 180 dia 25", "conta teste
// push 2 de 1 para 25/12/2026", calendário anexa "(data: 25/12/2026)").
// Determinístico: valor com contexto monetário ou único número fora da
// data/nome, vencimento explícito ou "dia N" como próxima ocorrência.
// Recorrência, parcela, orçamento/meta, consulta e verbo no passado
// continuam com a IA (null), nunca chute.
const BILL_REJECT =
  /\?|\b\d+\s*x\b|\b(orcamento|meta|objetivo|recorrente|todo mes|mensalidade|assinatura|quanto|saldo|resumo|extrato|parcela|parcelado|parcelas|vezes|semana que vem|mes que vem|conta corrente|conta poupanca|conta bancaria)\b/;
const BILL_SIGNAL =
  /\b(conta|boleto|fatura|pagar|vencimento|vence|vencendo|lembrete|lembra|agendar|programar)\b/;
const AMOUNT_TOKEN = String.raw`(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)`;

function amountValue(raw: string): number | null {
  const value = Number(raw.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(value) && value > 0 && value <= 1_000_000 ? value : null;
}

function parseBillAmountCents(rawText: string): number | null {
  // Mascara as datas mantendo o marcador, para o dia não virar valor.
  const text = rawText
    .replace(/\bdia\s+\d{1,2}\b/g, "dia")
    .replace(/\b\d{1,2}\s+de\s+(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:\s+de\s+\d{4})?\b/g, "data")
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, "data");
  const contextual = new Set<number>();
  const patterns = [
    new RegExp(String.raw`\b(?:valor|r\$)\s*${AMOUNT_TOKEN}`, "g"),
    new RegExp(
      String.raw`\bde\s+${AMOUNT_TOKEN}(?:\s*(?:reais|conto|contos))?(?=\s+(?:para|dia|amanha|hoje|data)\b|\s*\(data:|\s*$)`,
      "g",
    ),
    new RegExp(
      String.raw`(?:^|\s)${AMOUNT_TOKEN}(?:\s*(?:reais|conto|contos))?(?=\s+(?:para|dia|amanha|hoje|data)\b|\s*\(data:|\s*$)`,
      "g",
    ),
  ];
  const strong = new Set<number>();
  patterns.forEach((pattern, index) => {
    for (const match of text.matchAll(pattern)) {
      const value = amountValue(match[1]);
      if (value === null) continue;
      contextual.add(value);
      if (index < 2) strong.add(value);
    }
  });
  const allNumbers = [...text.replace(/\(data:[^)]*\)/g, " ").matchAll(new RegExp(AMOUNT_TOKEN, "g"))]
    .map((match) => amountValue(match[1]))
    .filter((value): value is number => value !== null);
  // Nome com número + valor solto ("conta teste 2 1 dia 25") é ambíguo:
  // só fecha com contexto forte ("valor 1", "de 1 para ...").
  if (contextual.size === 1 && (strong.size === 1 || allNumbers.length <= 1))
    return Math.round([...contextual][0] * 100);
  if (contextual.size > 1) return null;
  // Sem contexto monetário: só aceita se sobrar um único número fora das
  // datas (nome com número + valor solto é ambíguo e segue para a IA).
  const withoutDates = text
    .replace(/\(data:[^)]*\)/g, " ")
    .replace(/\bdia\s+\d{1,2}\b/g, " ")
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, " ");
  const numbers = [...withoutDates.matchAll(new RegExp(AMOUNT_TOKEN, "g"))]
    .map((match) => amountValue(match[1]))
    .filter((value): value is number => value !== null);
  return numbers.length === 1 ? Math.round(numbers[0] * 100) : null;
}

const MONTH_NAMES: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

function parseBillDate(text: string, todayIso: string): string | null {
  const [year, month, day] = todayIso.split("-").map(Number);
  const toIso = (y: number, m: number, d: number) => {
    const date = new Date(Date.UTC(y, m - 1, d));
    // Rejeita data inexistente (31/02 vira 03/03 no Date).
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d)
      return null;
    return date.toISOString().slice(0, 10);
  };
  if (/\bamanha\b/.test(text))
    return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  const slash = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (slash) {
    const y = slash[3] ? Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3]) : year;
    return toIso(y, Number(slash[2]), Number(slash[1]));
  }
  const named = text.match(
    /\b(\d{1,2})\s+de\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:\s+de\s+(\d{4}))?\b/,
  );
  if (named) return toIso(named[3] ? Number(named[3]) : year, MONTH_NAMES[named[2]], Number(named[1]));
  const dia = text.match(/\bdia\s+(\d{1,2})\b/);
  if (dia) {
    const wanted = Number(dia[1]);
    if (wanted < 1 || wanted > 31) return null;
    // Vencimento é próxima ocorrência: "dia 25" no dia 21 é este mês;
    // "dia 10" no dia 21 é mês que vem (clamp no fim do mês curto).
    const targetMonth = wanted >= day ? month : month + 1;
    const targetYear = targetMonth > 12 ? year + 1 : year;
    const normalizedMonth = targetMonth > 12 ? 1 : targetMonth;
    const lastDay = new Date(Date.UTC(targetYear, normalizedMonth, 0)).getUTCDate();
    return toIso(targetYear, normalizedMonth, Math.min(wanted, lastDay));
  }
  if (/\bhoje\b/.test(text)) return todayIso;
  return null;
}

function billSummaryFrom(message: string, amountCents: number): string {
  const amount = amountCents / 100;
  const cleaned = message
    .replace(/\(data:[^)]*\)/gi, " ")
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, " ")
    .replace(/\bdia\s+\d{1,2}\b/gi, " ")
    .replace(/\b(hoje|amanhã|amanha)\b/gi, " ")
    .replace(new RegExp(String.raw`\bvalor\s+(?:r\$\s*)?${AMOUNT_TOKEN}`, "gi"), " ")
    .replace(
      new RegExp(String.raw`\bde\s+${AMOUNT_TOKEN}(?:\s*(?:reais|conto|contos))?(?=\s+(?:para|dia)\b|\s*$)`, "gi"),
      " ",
    )
    .replace(/\bpara\s*$/gi, " ")
    .replace(/\b(tenho que pagar|preciso pagar|me lembra de pagar|lembrete de pagar|pagar|criar|adicionar|agendar|programar)\b/gi, " ")
    .replace(/\b(vai vencer|vence|vencimento)\b/gi, " ")
    .replace(/\b(pix|cartão|cartao|dinheiro|boleto|transferência|transferencia|crédito|credito|débito|debito)\b/gi, " ")
    .replace(/\b(reais|conto|contos)\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.-]+|[\s,.-]+$/g, "")
    .trim();
  // Remove o valor solto que sobrou, preservando número do nome
  // ("conta teste push 2" com valor 1 mantém o 2).
  const withoutAmount = cleaned
    .split(" ")
    .filter((word) => {
      const value = amountValue(word.replace(/^r\$/i, ""));
      return value === null || value !== amount;
    })
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const summary = withoutAmount.length >= 3 ? withoutAmount : "Conta a pagar";
  return summary.charAt(0).toUpperCase() + summary.slice(1, 240);
}

function parseBillCommand(
  message: string,
  text: string,
  categories: LocalFinanceCategory[],
  todayIso: string,
  learned: LearnedFinanceCategory[] = [],
): LocalFinanceDraft | null {
  if (!BILL_SIGNAL.test(text) || BILL_REJECT.test(text)) return null;
  if (EXPENSE_VERB.test(text) || INCOME_VERB.test(text)) return null;
  const amountCents = parseBillAmountCents(text);
  if (!amountCents) return null;
  const date = parseBillDate(text, todayIso);
  if (!date) return null;
  const category = resolveLocalCategory(text, categories, "despesa", learned);
  return {
    intent: "create_bill",
    type: "despesa",
    summary: billSummaryFrom(message, amountCents),
    amountCents,
    categoryId: category?.id ?? null,
    categoryName: category?.name ?? null,
    paymentStatus: "pending",
    date,
  };
}

export function parseSimpleFinanceCommand(
  message: string,
  categories: LocalFinanceCategory[],
  todayIso: string,
  learned: LearnedFinanceCategory[] = [],
): LocalFinanceDraft | null {
  const text = fold(String(message || "").trim());
  if (text.length < 5 || text.length > 200) return null;
  const bill = parseBillCommand(message, text, categories, todayIso, learned);
  if (bill) return bill;
  if (AI_ONLY.test(text)) return null;
  const hasExpenseVerb = EXPENSE_VERB.test(text) || EXPENSE_TYPO_VERB.test(text);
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
  const category = resolveLocalCategory(text, categories, type, learned);

  return {
    intent: isIncome ? "record_income" : "record_expense",
    type,
    summary: summaryFrom(message, category?.name || (isIncome ? "Receita" : "Gasto")),
    amountCents,
    categoryId: category?.id ?? null,
    categoryName: category?.name ?? null,
    paymentStatus: "paid",
    date: parseDate(text, todayIso),
    paymentMethod: learnedFinancePattern(text, type, learned)?.paymentMethod || null,
  };
}

/** Descrição sem valor ("Ifood lanche", "gastei um pouco no ifood", "conta de luz"): pergunta valor local. */
export function parseDescriptionOnlyFinanceCommand(message: string, categories: LocalFinanceCategory[], todayIso: string, learned: LearnedFinanceCategory[] = []): LocalFinanceDraft | null {
  const text = fold(String(message || "").trim()).replace(/[.!?]+$/g, "").trim();
  if (text.length < 3 || text.length > 80 || /\d/.test(text) || SHORTHAND_REJECT.test(text)) return null;
  if (/\b(quanto|saldo|resumo|extrato|orcamento|meta)\b/.test(text)) return null;
  const isBill = /\b(conta|boleto|fatura)\b/.test(text);
  const isIncome = INCOME_VERB.test(text) || INCOME_SHORTHAND_HINT.test(text);
  const type = isIncome && !isBill ? "receita" : "despesa";
  const category = resolveLocalCategory(text, categories, type, learned);
  const hasHint = CATEGORY_HINTS.some(([re]) => re.test(text));
  if (!category && !hasHint && !EXPENSE_VERB.test(text) && !isIncome && !isBill) return null;
  const summary = summaryFrom(message, category?.name || (isBill ? "Conta a pagar" : type === "receita" ? "Receita" : "Gasto"))
    .replace(/\b(um pouco|um|uma|no|na|em)\b\s*$/i, "").trim();
  return { intent: isBill ? "create_bill" : type === "receita" ? "record_income" : "record_expense", type, summary, amountCents: null, categoryId: category?.id ?? null, categoryName: category?.name ?? null, paymentStatus: isBill ? "pending" : "paid", date: isBill ? null : todayIso };
}
