import { describe, expect, test } from "bun:test";
import { isFinanceCategoryUncertain } from "../src/lib/finance-category-confirmation";
import {
  parseFinancePendingCategoryReply,
  parseFinancePendingPaymentReply,
} from "../src/lib/finance-pending-reply";

const categories = [
  { id: "11111111-1111-1111-1111-111111111111", name: "Mercado", type: "despesa" as const },
  { id: "22222222-2222-2222-2222-222222222222", name: "Salário", type: "receita" as const },
  { id: "33333333-3333-3333-3333-333333333333", name: "Transporte", type: "despesa" as const },
  { id: "44444444-4444-4444-4444-444444444444", name: "Educação", type: "despesa" as const },
];

describe("resposta pendente fecha local, sem IA", () => {
  test("pendente receita + Pix (relato de produção)", () => {
    // "250 salário dia 16" perguntou "Como essa movimentação foi paga?".
    expect(parseFinancePendingPaymentReply("Pix")).toBe("pix");
    expect(parseFinancePendingPaymentReply("foi no pix")).toBe("pix");
    expect(parseFinancePendingPaymentReply("recebi pelo Pix")).toBe("pix");
    // Categoria Salário já estava certa: depois do Pix vai para o cartão.
    expect(
      isFinanceCategoryUncertain(
        {
          intent: "record_income",
          type: "receita",
          categoryId: "22222222-2222-2222-2222-222222222222",
          categoryName: "Salário",
        },
        categories,
      ),
    ).toBe(false);
  });

  test("pendente despesa + cartão e variações", () => {
    expect(parseFinancePendingPaymentReply("cartão")).toBe("cartao");
    expect(parseFinancePendingPaymentReply("foi no cartão de crédito")).toBe("cartao");
    expect(parseFinancePendingPaymentReply("crédito")).toBe("cartao");
    expect(parseFinancePendingPaymentReply("paguei em dinheiro")).toBe("dinheiro");
    expect(parseFinancePendingPaymentReply("boleto")).toBe("boleto");
    expect(parseFinancePendingPaymentReply("transferência")).toBe("transferencia");
    expect(parseFinancePendingPaymentReply("outro")).toBe("outro");
  });

  test("pagamento respondido e categoria incerta: pergunta a categoria", () => {
    expect(parseFinancePendingPaymentReply("Pix")).toBe("pix");
    expect(
      isFinanceCategoryUncertain(
        { intent: "record_expense", type: "despesa", categoryId: null, categoryName: null },
        categories,
      ),
    ).toBe(true);
  });

  test("pendente categoria + nome existente e criar categoria", () => {
    const choose = parseFinancePendingCategoryReply("Mercado", categories, "despesa");
    expect(choose?.action).toBe("choose");
    if (choose?.action === "choose") expect(choose.category.name).toBe("Mercado");

    const create = parseFinancePendingCategoryReply(
      "criar categoria Pets",
      categories,
      "despesa",
    );
    expect(create).toEqual({ action: "create", name: "Pets" });

    expect(parseFinancePendingCategoryReply("criar nova categoria", categories, "despesa")).toEqual(
      { action: "create-prompt" },
    );
  });

  test("pendente categoria + número da opção listada", () => {
    // Opções de despesa na ordem da pergunta: Mercado, Transporte, Educação.
    const second = parseFinancePendingCategoryReply("2", categories, "despesa");
    expect(second?.action).toBe("choose");
    if (second?.action === "choose") expect(second.category.name).toBe("Transporte");

    const labeled = parseFinancePendingCategoryReply("opção 3 - Educação", categories, "despesa");
    expect(labeled?.action).toBe("choose");
    if (labeled?.action === "choose") expect(labeled.category.name).toBe("Educação");

    // Número fora da lista ou com nome que não bate não fecha local.
    expect(parseFinancePendingCategoryReply("9", categories, "despesa")).toBeNull();
    expect(parseFinancePendingCategoryReply("2 - Mercado", categories, "despesa")).toBeNull();
  });

  test("resposta ambígua não fecha local (segue o fluxo atual)", () => {
    expect(parseFinancePendingPaymentReply("pix ou cartão")).toBeNull();
    expect(parseFinancePendingPaymentReply("não foi pix")).toBeNull();
    expect(parseFinancePendingPaymentReply("débito")).toBeNull();
    expect(parseFinancePendingPaymentReply("gastei 50 no pix")).toBeNull();
    expect(parseFinancePendingPaymentReply("oi")).toBeNull();
    expect(parseFinancePendingCategoryReply("não sei", categories, "despesa")).toBeNull();
    expect(parseFinancePendingCategoryReply("gastei 50 no mercado", categories, "despesa")).toBeNull();
  });
});

import { parseFinanceInstallmentsReply, parseFinancePendingAmountReply, parseFinanceRecurrenceChoiceReply } from "../src/lib/finance-pending-reply";
import { parseDescriptionOnlyFinanceCommand } from "../src/lib/finance-local-parse";
describe("registro fácil print 23/12", () => {
  test("descrição sem valor mantém contexto e valor curto fecha", () => {
    const cats=[{id:"a",name:"Alimentação",type:"despesa" as const}];
    expect(parseDescriptionOnlyFinanceCommand("Ifood lanche",cats,"2026-12-23")?.summary).toContain("Ifood");
    expect(parseDescriptionOnlyFinanceCommand("Gastei um pouco no ifood",cats,"2026-12-23")?.categoryName).toBe("Alimentação");
    expect(parseFinancePendingAmountReply("1")?.amountCents).toBe(100);
    expect(parseFinancePendingAmountReply("1 real")?.amountCents).toBe(100);
    expect(parseFinancePendingAmountReply("50 pix")).toEqual({amountCents:5000,paymentMethod:"pix"});
  });
  test("tipo dívida", () => {
    expect(parseFinanceRecurrenceChoiceReply("Gasto único")).toBe("unico");
    expect(parseFinanceRecurrenceChoiceReply("Conta fixa mensal")).toBe("fixa_mensal");
    expect(parseFinanceRecurrenceChoiceReply("Recorrente")).toBe("recorrente");
    expect(parseFinanceRecurrenceChoiceReply("Parcelado")).toBe("parcelado");
    expect(parseFinanceInstallmentsReply("12x")).toBe(12);
  });
});
