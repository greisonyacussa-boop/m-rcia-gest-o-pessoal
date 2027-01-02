import { describe, expect, test } from "bun:test";
import { chooseTransactionPayment, counterpartyKey, findTransactionPreferences, isSimpleRecordedExpense, type FinanceHistoryRow } from "../src/lib/finance-transaction-learning";
import { loadFinanceLearningHistory, lookupFinancePreferences } from "../src/lib/finance-transaction-learning.server";

const categories = [
  { id: "painel", name: "Painel", type: "despesa" as const },
  { id: "outros", name: "Outros", type: "despesa" as const },
  { id: "vendas", name: "Vendas", type: "receita" as const },
];
const row = (extra: Partial<FinanceHistoryRow> = {}): FinanceHistoryRow => ({
  id: "a", descricao: "Roberto Andrade", categoria_id: "painel", tipo: "despesa",
  forma_pagamento: "pix", status: "pago", created_at: "2027-01-01T12:00:00Z", ...extra,
});

describe("aprendizado de pessoas e estabelecimentos", () => {
  test("uma única confirmação já lembra categoria e Pix; preserva pessoa e direção", () => {
    const prefs = findTransactionPreferences([row()], "Pix para Roberto Andrade", "despesa", categories);
    expect(prefs.category?.id).toBe("painel");
    expect(prefs.payment).toBe("pix");
    expect(findTransactionPreferences([row()], "Roberto Andrade", "receita", categories).matched).toBe(false);
    expect(findTransactionPreferences([row()], "Roberto André", "despesa", categories).matched).toBe(false);
  });
  test("nome genérico ou loja com número diferente não compartilha preferência", () => {
    expect(counterpartyKey("Pix")).toBe("");
    expect(counterpartyKey("Loja 1")).not.toBe(counterpartyKey("Loja 2"));
  });
  test("cancelados e pagamentos pendentes não ensinam Pix", () => {
    expect(findTransactionPreferences([row({status:"cancelado"})], "Roberto Andrade","despesa",categories).matched).toBe(false);
    expect(findTransactionPreferences([row({status:"pendente"})], "Roberto Andrade","despesa",categories).payment).toBeNull();
  });
  test("divergência pede confirmação; duas escolhas recentes consistentes aprendem novo padrão", () => {
    const second = row({id:"b", categoria_id:"outros", forma_pagamento:"cartao", created_at:"2027-01-02"});
    const ambiguous = findTransactionPreferences([row(), second], "Roberto Andrade","despesa",categories);
    expect(ambiguous.categoryConflict).toBe(true);
    expect(ambiguous.payment).toBeNull();
    const third = row({id:"c", categoria_id:"outros", forma_pagamento:"cartao", created_at:"2027-01-03"});
    const changed = findTransactionPreferences([row(), second, third],"Roberto Andrade","despesa",categories);
    expect(changed.category?.id).toBe("outros");
    expect(changed.payment).toBe("cartao");
    // duplicate query rows must not break disagreement safeguards.
    expect(findTransactionPreferences([row(),second,second], "Roberto Andrade","despesa",categories).payment).toBeNull();
  });
  test("categoria excluída não é reaproveitada", () => {
    expect(findTransactionPreferences([row({categoria_id:"excluida"})],"Roberto Andrade","despesa",categories).category).toBeNull();
  });
  test("legenda explícita vence recibo e memória; débito não vira crédito", () => {
    expect(chooseTransactionPayment({message:"foi no cartão", imageMethod:"pix", remembered:"pix"}).method).toBe("cartao");
    expect(chooseTransactionPayment({message:"", imageEvidence:"Comprovante Pix", remembered:"cartao"}).method).toBe("pix");
    expect(chooseTransactionPayment({message:"paguei no débito", remembered:"pix"}).method).toBeNull();
    expect(chooseTransactionPayment({message:"", imageEvidence:"cartão de débito", remembered:"pix"}).method).toBeNull();
    expect(chooseTransactionPayment({message:"", remembered:"pix"}).method).toBe("pix");
    expect(chooseTransactionPayment({message:"", previous:"cartao", remembered:"pix"}).method).toBe("cartao");
  });
  test("nenhuma automação recorrente nasce de uma compra normal", () => {
    expect(isSimpleRecordedExpense("Leia o comprovante")).toBe(true);
    expect(isSimpleRecordedExpense("paguei, é conta fixa mensal")).toBe(false);
    expect(isSimpleRecordedExpense("parcelei em 3x")).toBe(false);
  });
  test("consulta de histórico sempre restringe empresa e autor, inclusive busca antiga", async () => {
    const filters: string[] = [];
    const query: any = {};
    for (const method of ["select", "eq", "neq", "order", "limit", "ilike"]) {
      query[method] = (...args: unknown[]) => { filters.push(method + ":" + args.join(":" )); return query; };
    }
    query.then = (resolve: any) => resolve({ data: [row()], error: null });
    const db = { from: () => query };
    const history = await loadFinanceLearningHistory(db, "comp", "user");
    await lookupFinancePreferences(db, "comp", "user", history, "Roberto Andrade", "despesa", categories);
    expect(filters.filter((x) => x === "eq:company_id:comp").length).toBe(2);
    expect(filters.filter((x) => x === "eq:created_by:user").length).toBe(2);
    expect(filters).toContain("ilike:descricao:Roberto Andrade");
    expect(await loadFinanceLearningHistory(db,"comp","")).toEqual([]);
  });
});

test("indexed old history normalizes accents and common payment prefixes, scoped to user and tenant", async () => {
  const db = { rpc: async (name: string, args: unknown) => {
    expect(name).toBe("find_finance_learning_history");
    expect(args).toEqual({ _company_id: "comp", _user_id: "user", _kind: "despesa", _key: "roberto andrade" });
    return { data: [row()], error: null };
  }};
  const prefs = await lookupFinancePreferences(db, "comp", "user", [], "PIX para Roberto Andrade", "despesa", categories);
  expect(prefs.category?.id).toBe("painel");
  expect(prefs.payment).toBe("pix");
});
