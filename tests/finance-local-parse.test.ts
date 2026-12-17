import { describe, expect, test } from "bun:test";
import { parseSimpleFinanceCommand } from "../src/lib/finance-local-parse";

const categories = [
  { id: "11111111-1111-1111-1111-111111111111", name: "Mercado", type: "despesa" as const },
  { id: "22222222-2222-2222-2222-222222222222", name: "Salário", type: "receita" as const },
  { id: "33333333-3333-3333-3333-333333333333", name: "Transporte", type: "despesa" as const },
  { id: "44444444-4444-4444-4444-444444444444", name: "Educação", type: "despesa" as const },
];
const today = "2026-12-17";

describe("parse local de lançamento simples", () => {
  test("frase do relato: gasto no mercado dia 15 no cartão", () => {
    const draft = parseSimpleFinanceCommand(
      "Gastei 1226 no mercado dia 15 no cartão",
      categories,
      today,
    );
    expect(draft?.intent).toBe("record_expense");
    expect(draft?.amountCents).toBe(122600);
    expect(draft?.date).toBe("2026-12-15");
    expect(draft?.categoryName).toBe("Mercado");
    expect(draft?.paymentStatus).toBe("paid");
  });

  test("receita com Pix e valor BR com centavos", () => {
    const draft = parseSimpleFinanceCommand("Recebi R$ 938,50 de salário pelo Pix", categories, today);
    expect(draft?.intent).toBe("record_income");
    expect(draft?.amountCents).toBe(93850);
    expect(draft?.categoryName).toBe("Salário");
  });

  test("ontem e milhar com ponto", () => {
    const draft = parseSimpleFinanceCommand("Paguei 1.200 de aluguel ontem", categories, today);
    expect(draft?.amountCents).toBe(120000);
    expect(draft?.date).toBe("2026-12-16");
  });

  test("shorthand sem verbo: valor + descrição (relato de produção)", () => {
    const escola = parseSimpleFinanceCommand("20 escola", categories, today);
    expect(escola?.intent).toBe("record_expense");
    expect(escola?.amountCents).toBe(2000);
    expect(escola?.summary).toBe("Escola");
    expect(escola?.categoryName).toBe("Educação");
    expect(escola?.paymentStatus).toBe("paid");

    const escolaPix = parseSimpleFinanceCommand("20 reais escola pix.", categories, today);
    expect(escolaPix?.amountCents).toBe(2000);
    expect(escolaPix?.summary).toBe("Escola");
    expect(escolaPix?.categoryName).toBe("Educação");

    const mercado = parseSimpleFinanceCommand("50 mercado", categories, today);
    expect(mercado?.amountCents).toBe(5000);
    expect(mercado?.categoryName).toBe("Mercado");

    const comData = parseSimpleFinanceCommand("1226 mercado dia 15 cartão", categories, today);
    expect(comData?.amountCents).toBe(122600);
    expect(comData?.date).toBe("2026-12-15");
    expect(comData?.categoryName).toBe("Mercado");
  });

  test("shorthand ambíguo continua com a IA (null)", () => {
    // Pergunta/consulta com valor.
    expect(parseSimpleFinanceCommand("20 escola?", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("quanto foi a escola, 20?", categories, today)).toBeNull();
    // Parcela e futuro.
    expect(parseSimpleFinanceCommand("99,90 em 3x escola", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("20 escola amanhã", categories, today)).toBeNull();
    // Valor sem descrição e descrição sem valor.
    expect(parseSimpleFinanceCommand("20", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("20 pix", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("escola", categories, today)).toBeNull();
    // Outro número solto e transferência.
    expect(parseSimpleFinanceCommand("20 escola 2 filhos", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("200 transferencia escola", categories, today)).toBeNull();
  });

  test("ambíguo ou complexo continua com a IA (null)", () => {
    expect(parseSimpleFinanceCommand("paguei 50 conto ontem", categories, today)?.amountCents).toBe(5000);
    expect(parseSimpleFinanceCommand("comprei em 3x de 99,90", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("quanto gastei esse mês?", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("oi, tudo bem?", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("gastei 50 e depois recebi 100", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("cria uma meta de 5000", categories, today)).toBeNull();
  });
});
