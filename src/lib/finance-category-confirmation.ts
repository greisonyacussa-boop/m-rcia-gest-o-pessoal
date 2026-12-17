import { normalizeFinanceCategoryName, type FinanceCategoryType } from "./finance-category-rules";

/**
 * Confirmação da categoria antes de registrar um gasto/receita no chat da MárcIA.
 *
 * Regras (puras, sem banco e sem IA — usadas pelo chat web, pelo WhatsApp e
 * pela demonstração):
 * - a categoria da IA só é aceita quando existe no cadastro da empresa;
 * - se estiver ausente, inventada ou ambígua, a MárcIA pergunta em qual
 *   categoria colocar, mostrando as categorias existentes;
 * - a resposta pode escolher uma existente ou criar uma nova na hora;
 * - nada é salvo antes da confirmação explícita.
 */

export type FinanceCategoryOption = {
  id: string;
  name: string;
  color?: string | null;
  type: FinanceCategoryType;
};

export const CREATE_NEW_CATEGORY_REPLY = "Criar nova categoria";
export const DEFAULT_FINANCE_CATEGORY_COLOR = "#7C3AED";
export const FINANCE_CATEGORY_QUICK_REPLIES_LIMIT = 6;

export function foldCategoryName(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function financeCategoryOptionsForType(
  categories: readonly FinanceCategoryOption[],
  type: FinanceCategoryType,
): FinanceCategoryOption[] {
  return categories.filter((row) => row.type === type);
}

export function findFinanceCategoryMatches(
  categories: readonly FinanceCategoryOption[],
  name: string,
  type: FinanceCategoryType,
): FinanceCategoryOption[] {
  const wanted = foldCategoryName(name);
  if (!wanted) return [];
  const options = financeCategoryOptionsForType(categories, type);
  const exact = options.filter((row) => foldCategoryName(row.name) === wanted);
  if (exact.length) return exact;
  return options.filter((row) => foldCategoryName(row.name).includes(wanted));
}

export function findFinanceCategoryByName(
  categories: readonly FinanceCategoryOption[],
  name: string,
  type: FinanceCategoryType,
): FinanceCategoryOption | null {
  const matches = findFinanceCategoryMatches(categories, name, type);
  return matches.length === 1 ? matches[0] : null;
}

export type FinanceCategoryDraftLike = {
  intent?: string | null;
  type?: FinanceCategoryType | null;
  categoryId?: string | null;
  categoryName?: string | null;
};

const CATEGORY_INTENTS = new Set([
  "record_expense",
  "record_income",
  "create_bill",
  "create_recurring",
]);

/** Verdadeiro quando a categoria do rascunho não pode ser aceita como está. */
export function isFinanceCategoryUncertain(
  draft: FinanceCategoryDraftLike,
  categories: readonly FinanceCategoryOption[],
): boolean {
  if (draft.intent && !CATEGORY_INTENTS.has(draft.intent)) return false;
  const type: FinanceCategoryType =
    draft.type ?? (draft.intent === "record_income" ? "receita" : "despesa");
  if (draft.categoryId) {
    const byId = categories.find(
      (row) => row.id === draft.categoryId && row.type === type,
    );
    if (!byId) return true;
    // ID existente mas nome diferente do cadastro é chute inconsistente da
    // IA: pergunta em vez de aceitar a categoria em silêncio.
    if (
      draft.categoryName &&
      foldCategoryName(draft.categoryName) !== foldCategoryName(byId.name)
    ) {
      return true;
    }
    return false;
  }
  if (!draft.categoryName) return true;
  return findFinanceCategoryByName(categories, draft.categoryName, type) === null;
}

export type FinanceCategoryCorrection =
  | { action: "choose"; category: FinanceCategoryOption }
  | { action: "create"; name: string }
  | { action: "create-prompt" };

const CREATE_PROMPT_FOLDED = new Set([
  "criar nova categoria",
  "criar uma nova categoria",
  "nova categoria",
  "criar categoria",
  "adicionar categoria",
  "adicionar nova categoria",
  "quero criar uma categoria",
  "quero criar nova categoria",
]);

function stripCorrectionPrefix(folded: string): string {
  return folded
    .replace(/^(nao|não),?\s+/, "")
    .replace(/^(a categoria|a|o)\s+(e|eh|é)\s+/, "")
    .replace(/^(e|eh|é)\s+/, "")
    .replace(/^(categoria)\s+/, "")
    .replace(/^(na categoria|em|no|na)\s+/, "")
    .replace(
      /^(muda|mudar|troca|trocar|coloca|colocar|usar|deixar|pode ser|pode colocar|quero)\s+(para\s+|por\s+|em\s+|na\s+|a\s+)?/,
      "",
    )
    .trim();
}

/**
 * Interpreta uma resposta curta como correção de categoria.
 * Devolve null para qualquer texto que pareça um novo lançamento
 * (valores, "gastei/paguei/recebi") ou que não fale de categoria.
 */
export function parseFinanceCategoryCorrection(
  message: unknown,
  categories: readonly FinanceCategoryOption[],
  type: FinanceCategoryType,
): FinanceCategoryCorrection | null {
  const raw = String(message ?? "").trim();
  if (!raw || raw.length > 80) return null;
  const folded = foldCategoryName(raw);
  if (!folded) return null;
  if (/\d/.test(folded)) return null;
  if (/\b(gastei|paguei|recebi|ganhei|comprei|vendi|caiu|entrou)\b/.test(folded)) return null;

  if (CREATE_PROMPT_FOLDED.has(folded)) return { action: "create-prompt" };

  // O nome é extraído da mensagem original para preservar maiúsculas;
  // a comparação com as categorias existentes ignora acento e caixa.
  const createRawMatch = raw.match(
    /^(criar|adicionar)\s+(?:uma\s+)?(?:nova\s+)?categoria\s+(.+)$/i,
  );
  if (createRawMatch) {
    const name = normalizeFinanceCategoryName(createRawMatch[2].replace(/[.!?]+$/, ""));
    if (!name) return { action: "create-prompt" };
    const existing = findFinanceCategoryByName(categories, name, type);
    if (existing) return { action: "choose", category: existing };
    return { action: "create", name };
  }
  const newCategoryRawMatch = raw.match(/^nova categoria\s+(.+)$/i);
  if (newCategoryRawMatch) {
    const name = normalizeFinanceCategoryName(newCategoryRawMatch[1].replace(/[.!?]+$/, ""));
    if (!name) return { action: "create-prompt" };
    const existing = findFinanceCategoryByName(categories, name, type);
    if (existing) return { action: "choose", category: existing };
    return { action: "create", name };
  }

  const candidates = [folded, stripCorrectionPrefix(folded)];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const category = findFinanceCategoryByName(categories, candidate, type);
    if (category) return { action: "choose", category };
  }
  return null;
}

export function financeCategoryQuestion(
  categories: readonly FinanceCategoryOption[],
  type: FinanceCategoryType,
  currentName?: string | null,
): { message: string; quickReplies: string[] } {
  const options = financeCategoryOptionsForType(categories, type).slice(
    0,
    FINANCE_CATEGORY_QUICK_REPLIES_LIMIT,
  );
  const quickReplies = [...options.map((row) => row.name), CREATE_NEW_CATEGORY_REPLY];
  if (currentName) {
    return {
      message: `A categoria que eu entendi foi “${currentName}”. Está certa? Se não, escolha uma abaixo ou crie uma nova.`,
      quickReplies,
    };
  }
  return {
    message: "Não consegui identificar a categoria. Em qual categoria devo colocar?",
    quickReplies,
  };
}
