import {
  FINANCE_CATEGORY_QUICK_REPLIES_LIMIT,
  financeCategoryOptionsForType,
  foldCategoryName,
  parseFinanceCategoryCorrection,
  type FinanceCategoryCorrection,
  type FinanceCategoryOption,
} from "./finance-category-confirmation";
import {
  canonicalizeFinancePaymentMethod,
  type FinancePaymentMethod,
} from "./finance-payment-method";
import type { FinanceCategoryType } from "./finance-category-rules";

/**
 * Respostas curtas a perguntas pendentes da MárcIA (forma de pagamento e
 * categoria), interpretadas localmente, sem IA e sem consumir crédito.
 *
 * Só fecha o que é inequívoco: "Pix", "foi no cartão", o nome de uma
 * categoria existente ou o número da opção listada na pergunta. Qualquer
 * ambiguidade devolve null e o fluxo atual (correção/IA) continua valendo,
 * sem tocar no rascunho pendente.
 */

const PAYMENT_REPLY_PREFIX =
  /^(foi|era|paguei|pago|recebi|usei|utilizei|pagamento|forma de pagamento|no|na|em|pelo|pela|por|via)\s+/;

/**
 * Forma de pagamento respondida de forma curta ("Pix", "foi no cartão",
 * "paguei em dinheiro"). Débito não é um método suportado (não é crédito e
 * não pode virar "cartao" em silêncio): devolve null e a pergunta continua.
 */
export function parseFinancePendingPaymentReply(
  message: unknown,
): FinancePaymentMethod | null {
  const raw = String(message ?? "").trim();
  if (!raw || raw.length > 60) return null;
  let folded = foldCategoryName(raw);
  if (!folded || /\d/.test(folded)) return null;
  if (/\b(gastei|comprei|vendi|ganhei|caiu|entrou)\b/.test(folded)) return null;
  // Remove prefixos simples, um de cada vez ("foi no pix" -> "pix").
  for (let i = 0; i < 3 && PAYMENT_REPLY_PREFIX.test(folded); i += 1) {
    folded = folded.replace(PAYMENT_REPLY_PREFIX, "").trim();
  }
  if (!folded) return null;
  const method = canonicalizeFinancePaymentMethod(folded);
  return method === "unknown" ? null : method;
}

/**
 * Categoria respondida de forma curta: número da opção listada na pergunta
 * ("2", "opção 2", "2 - Mercado" conferindo o nome), nome de categoria
 * existente ou "criar categoria X" (mesma interpretação da correção de
 * categoria, que já exige correspondência única).
 */
export function parseFinancePendingCategoryReply(
  message: unknown,
  categories: readonly FinanceCategoryOption[],
  type: FinanceCategoryType,
): FinanceCategoryCorrection | null {
  const raw = String(message ?? "").trim();
  if (!raw || raw.length > 80) return null;
  const folded = foldCategoryName(raw);
  const numbered = folded.match(/^(?:opcao\s*)?([1-9]\d?)(?:\s+(.+))?$/);
  if (numbered) {
    const options = financeCategoryOptionsForType(categories, type).slice(
      0,
      FINANCE_CATEGORY_QUICK_REPLIES_LIMIT,
    );
    const chosen = options[Number(numbered[1]) - 1];
    if (!chosen) return null;
    // "2 - Mercado": o nome precisa bater com a opção numerada.
    if (numbered[2] && foldCategoryName(chosen.name) !== numbered[2].trim()) return null;
    return { action: "choose", category: chosen };
  }
  return parseFinanceCategoryCorrection(raw, categories, type);
}
