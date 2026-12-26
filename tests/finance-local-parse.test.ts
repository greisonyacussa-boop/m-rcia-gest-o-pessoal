import { describe, expect, test } from "bun:test";
import {
  buildLearnedFinanceCategories,
  inferFinanceCategory,
  parsePureFinanceIntent,
  parseSimpleFinanceCommand,
} from "../src/lib/finance-local-parse";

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

  test("shorthand de receita: salário/venda sem verbo (relato de produção)", () => {
    const salario = parseSimpleFinanceCommand("250 salário dia 16", categories, today);
    expect(salario?.intent).toBe("record_income");
    expect(salario?.type).toBe("receita");
    expect(salario?.amountCents).toBe(25000);
    expect(salario?.date).toBe("2026-12-16");
    expect(salario?.categoryName).toBe("Salário");
    expect(salario?.paymentStatus).toBe("paid");

    const salarioPix = parseSimpleFinanceCommand("938 salario pix", categories, today);
    expect(salarioPix?.intent).toBe("record_income");
    expect(salarioPix?.amountCents).toBe(93800);
    expect(salarioPix?.summary).toBe("Salario");
    expect(salarioPix?.categoryName).toBe("Salário");

    const venda = parseSimpleFinanceCommand("500 venda pix hoje", categories, today);
    expect(venda?.intent).toBe("record_income");
    expect(venda?.amountCents).toBe(50000);
    expect(venda?.date).toBe(today);
    expect(venda?.summary).toBe("Venda");

    const pixRecebido = parseSimpleFinanceCommand("300 pix recebido", categories, today);
    expect(pixRecebido?.intent).toBe("record_income");
    expect(pixRecebido?.amountCents).toBe(30000);

    const transferencia = parseSimpleFinanceCommand(
      "300 transferência recebida",
      categories,
      today,
    );
    expect(transferencia?.intent).toBe("record_income");
  });

  test("receita shorthand ambígua continua com a IA (null)", () => {
    // Futuro não é lançamento.
    expect(parseSimpleFinanceCommand("amanhã cai o salário", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("250 salário amanhã", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("250 salário vai cair", categories, today)).toBeNull();
    // Pergunta e valor sozinho não fecham.
    expect(parseSimpleFinanceCommand("250 salário?", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("250", categories, today)).toBeNull();
    // Parcela e transferência sem "recebida".
    expect(parseSimpleFinanceCommand("900 salário em 3x", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("300 transferência", categories, today)).toBeNull();
  });

  test("intenção pura sem valor pergunta localmente", () => {
    expect(parsePureFinanceIntent("Registrar receita")).toBe("record_income");
    expect(parsePureFinanceIntent("registrar gasto")).toBe("record_expense");
    expect(parsePureFinanceIntent("lançar uma despesa")).toBe("record_expense");
    expect(parsePureFinanceIntent("registrar receita de 250")).toBeNull();
    expect(parsePureFinanceIntent("criar meta")).toBeNull();
    expect(parsePureFinanceIntent("oi")).toBeNull();
  });

  test("ambíguo ou complexo continua com a IA (null)", () => {
    expect(parseSimpleFinanceCommand("paguei 50 conto ontem", categories, today)?.amountCents).toBe(5000);
    expect(parseSimpleFinanceCommand("comprei em 3x de 99,90", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("quanto gastei esse mês?", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("oi, tudo bem?", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("gastei 50 e depois recebi 100", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("cria uma meta de 5000", categories, today)).toBeNull();
  });

  test("categoria incerta pergunta em vez de chutar (categoryId nulo)", () => {
    // Descrição desconhecida: nenhum hint, nenhuma categoria citada.
    const desconhecida = parseSimpleFinanceCommand("50 xyzabc", categories, today);
    expect(desconhecida?.amountCents).toBe(5000);
    expect(desconhecida?.categoryId).toBeNull();
    expect(desconhecida?.categoryName).toBeNull();

    // Hint cuja categoria não existe na empresa (farmácia -> Saúde ausente).
    const semCategoria = parseSimpleFinanceCommand("50 farmacia", categories, today);
    expect(semCategoria?.categoryId).toBeNull();

    // Dois hints diferentes na mesma frase: não escolhe o primeiro.
    const doisHints = parseSimpleFinanceCommand(
      "gastei 50 no mercado e na farmacia",
      categories,
      today,
    );
    expect(doisHints?.categoryId).toBeNull();

    // Hint que casa com mais de uma categoria existente: ambíguo.
    const ambiguo = parseSimpleFinanceCommand(
      "50 mercado",
      [
        ...categories,
        {
          id: "55555555-5555-5555-5555-555555555555",
          name: "Mercado Livre",
          type: "despesa" as const,
        },
      ],
      today,
    );
    expect(ambiguo?.categoryId).toBeNull();

    // Nome de categoria dentro de outra palavra não casa ("casamento").
    const substring = parseSimpleFinanceCommand(
      "gastei 50 no casamento",
      [
        ...categories,
        {
          id: "66666666-6666-6666-6666-666666666666",
          name: "Casa",
          type: "despesa" as const,
        },
      ],
      today,
    );
    expect(substring?.categoryId).toBeNull();

    // Receita shorthand sem categoria correspondente também pergunta.
    const receita = parseSimpleFinanceCommand("500 venda pix hoje", categories, today);
    expect(receita?.intent).toBe("record_income");
    expect(receita?.categoryId).toBeNull();

    // Categoria clara continua aplicada sem perguntar.
    expect(parseSimpleFinanceCommand("50 mercado", categories, today)?.categoryName).toBe(
      "Mercado",
    );
    expect(
      parseSimpleFinanceCommand("250 salário dia 16", categories, today)?.categoryName,
    ).toBe("Salário");
  });
});

describe("conta a pagar sem IA (relato 2026-12-21)", () => {
  const billToday = "2026-12-21";
  const billCategories = [
    ...categories,
    { id: "55555555-5555-5555-5555-555555555555", name: "Moradia", type: "despesa" as const },
    { id: "66666666-6666-6666-6666-666666666666", name: "Alimentação", type: "despesa" as const },
  ];

  test("frases reais do chat e do calendário", () => {
    const calendar = parseSimpleFinanceCommand(
      "Pagar conta teste push 2 valor 1 pix ifoo ifood (data: 25/12/2026)",
      billCategories,
      billToday,
    );
    expect(calendar?.intent).toBe("create_bill");
    expect(calendar?.paymentStatus).toBe("pending");
    expect(calendar?.amountCents).toBe(100);
    expect(calendar?.date).toBe("2026-12-25");
    expect(calendar?.summary).toContain("teste push 2");

    const deValor = parseSimpleFinanceCommand(
      "conta teste push 2 de 1 para 25/12/2026",
      billCategories,
      billToday,
    );
    expect(deValor?.intent).toBe("create_bill");
    expect(deValor?.amountCents).toBe(100);
    expect(deValor?.date).toBe("2026-12-25");
    // Sem hint conhecido: categoria nula, o chamador pergunta.
    expect(deValor?.categoryId).toBeNull();

    const dia = parseSimpleFinanceCommand("Conta de luz 180 dia 25", billCategories, billToday);
    expect(dia?.intent).toBe("create_bill");
    expect(dia?.amountCents).toBe(18000);
    expect(dia?.date).toBe("2026-12-25");
    expect(dia?.categoryName).toBe("Moradia");
    expect(dia?.summary).toBe("Conta de luz");

    const explicit = parseSimpleFinanceCommand(
      "Conta de luz 180 (data: 25/12/2026)",
      billCategories,
      billToday,
    );
    expect(explicit?.date).toBe("2026-12-25");
    expect(explicit?.amountCents).toBe(18000);
  });

  test("formas irmãs: de valor para data, dia passado vira mês que vem, amanhã, boleto", () => {
    expect(
      parseSimpleFinanceCommand("conta de luz de 180 para 25/12/2026", billCategories, billToday)
        ?.amountCents,
    ).toBe(18000);
    expect(
      parseSimpleFinanceCommand("conta de internet 99,90 dia 10", billCategories, billToday)?.date,
    ).toBe("2027-01-10");
    expect(
      parseSimpleFinanceCommand("boleto da escola 450 amanhã", billCategories, billToday)?.date,
    ).toBe("2026-12-22");
    expect(
      parseSimpleFinanceCommand("tenho que pagar a conta de água 80 dia 28", billCategories, billToday)
        ?.intent,
    ).toBe("create_bill");
    expect(
      parseSimpleFinanceCommand("conta de luz 180 para 25 de dezembro", billCategories, billToday)
        ?.date,
    ).toBe("2026-12-25");
  });

  test("ambíguo ou complexo continua com a IA (null)", () => {
    for (const phrase of [
      "conta de luz todo mês 180 dia 25",
      "conta de luz 180 em 3x dia 25",
      "quanto é a conta de luz dia 25?",
      "conta teste 2 1 dia 25",
      "conta de luz dia 25",
      "conta de luz 180",
      "conta de luz 180 para 31/02/2027",
    ]) {
      expect(parseSimpleFinanceCommand(phrase, billCategories, billToday)).toBeNull();
    }
    // "Paguei" é gasto já feito, não conta a pagar.
    expect(
      parseSimpleFinanceCommand("paguei a conta de luz 180 dia 20", billCategories, billToday)
        ?.intent,
    ).toBe("record_expense");
  });
});

describe("categoria óbvia e aprendizado (relato 2026-12-26)", () => {
  const padrao = [
    { id: "a1", name: "Moradia", type: "despesa" as const },
    { id: "a2", name: "Alimentação", type: "despesa" as const },
    { id: "a3", name: "Transporte", type: "despesa" as const },
    { id: "a4", name: "Saúde", type: "despesa" as const },
    { id: "a5", name: "Educação", type: "despesa" as const },
    { id: "a6", name: "Lazer", type: "despesa" as const },
  ];

  test("iFood, drogaria e supermercado não perguntam", () => {
    expect(parseSimpleFinanceCommand("50 iFood", padrao, today)?.categoryName).toBe("Alimentação");
    expect(parseSimpleFinanceCommand("gastei 35 na DROGARIA", padrao, today)?.categoryName).toBe("Saúde");
    expect(parseSimpleFinanceCommand("200 supermercado pix", padrao, today)?.categoryName).toBe("Alimentação");
    expect(parseSimpleFinanceCommand("80 atacadão", padrao, today)?.categoryName).toBe("Alimentação");
    expect(parseSimpleFinanceCommand("45 farmácia", padrao, today)?.categoryName).toBe("Saúde");
    expect(parseSimpleFinanceCommand("30 Rappi", padrao, today)?.categoryName).toBe("Alimentação");
  });

  test("mercado prefere categoria Mercado quando existe", () => {
    const comMercado = [...padrao, { id: "a7", name: "Mercado", type: "despesa" as const }];
    expect(parseSimpleFinanceCommand("200 supermercado", comMercado, today)?.categoryName).toBe("Mercado");
  });

  test("transporte, moradia, educação e streaming", () => {
    expect(parseSimpleFinanceCommand("25 uber", padrao, today)?.categoryName).toBe("Transporte");
    expect(parseSimpleFinanceCommand("150 gasolina posto", padrao, today)?.categoryName).toBe("Transporte");
    expect(parseSimpleFinanceCommand("conta de luz 180 dia 25", padrao, today)?.categoryName).toBe("Moradia");
    expect(parseSimpleFinanceCommand("90 internet", padrao, today)?.categoryName).toBe("Moradia");
    expect(parseSimpleFinanceCommand("120 curso", padrao, today)?.categoryName).toBe("Educação");
    expect(parseSimpleFinanceCommand("39 netflix", padrao, today)?.categoryName).toBe("Lazer");
    const comAssinaturas = [...padrao, { id: "a8", name: "Assinaturas", type: "despesa" as const }];
    expect(parseSimpleFinanceCommand("39 netflix", comAssinaturas, today)?.categoryName).toBe("Assinaturas");
    expect(parseSimpleFinanceCommand("99 academia", padrao, today)?.categoryName).toBe("Saúde");
  });

  test("sem categoria correspondente continua perguntando", () => {
    const semSaude = padrao.filter((c) => c.name !== "Saúde" && c.name !== "Lazer");
    expect(parseSimpleFinanceCommand("45 drogaria", semSaude, today)?.categoryId).toBeNull();
    expect(parseSimpleFinanceCommand("50 xyzabc", padrao, today)?.categoryId).toBeNull();
  });

  test("aprendizado: descrição já categorizada não pergunta de novo", () => {
    const learned = buildLearnedFinanceCategories([
      { description: "Educado", categoryId: "a5", type: "despesa", paymentMethod: "pix" },
      { description: "Educado", categoryId: "a5", type: "despesa", paymentMethod: "pix" },
      { description: "Padaria do Zé", categoryId: "a2", type: "despesa", paymentMethod: "cartao" },
    ]);
    const draft = parseSimpleFinanceCommand("20 educado", padrao, today, learned);
    expect(draft?.categoryName).toBe("Educação");
    // Pagamento repetido vira sugestão; uma vez só, não.
    expect(draft?.paymentMethod).toBe("pix");
    const umaVez = parseSimpleFinanceCommand("15 padaria do zé", padrao, today, learned);
    expect(umaVez?.categoryName).toBe("Alimentação");
    expect(umaVez?.paymentMethod).toBeNull();
  });

  test("inferência para foto/IA usa mapa e aprendizado", () => {
    expect(inferFinanceCategory("Drogaria São Paulo", padrao, "despesa")?.name).toBe("Saúde");
    expect(inferFinanceCategory("Supermercado Bom Preço", padrao, "despesa")?.name).toBe("Alimentação");
    expect(inferFinanceCategory("Loja desconhecida", padrao, "despesa")).toBeNull();
  });
});


describe("frase natural e categoria personalizada (relato 2026-12-26 19:06)", () => {
  // Painel do dono: Alimentação é só mercado; Ifood é categoria própria.
  const dele = [
    { id: "c1", name: "Alimentação", type: "despesa" as const },
    { id: "c2", name: "Ifood", type: "despesa" as const },
    { id: "c3", name: "Saúde", type: "despesa" as const },
    { id: "c4", name: "Transporte", type: "despesa" as const },
  ];
  const hoje = "2026-12-26";

  test("frase exata do print: Gostei 50 no ifood pix hoje", () => {
    const draft = parseSimpleFinanceCommand("Gostei 50 no ifood pix hoje", dele, hoje);
    expect(draft?.intent).toBe("record_expense");
    expect(draft?.amountCents).toBe(5000);
    expect(draft?.summary).toBe("Ifood");
    expect(draft?.categoryName).toBe("Ifood");
    expect(draft?.date).toBe(hoje);
  });

  test("variações naturais com verbo, preposição, pagamento e data", () => {
    expect(parseSimpleFinanceCommand("gastei 50 no ifood pix hoje", dele, hoje)?.categoryName).toBe("Ifood");
    expect(parseSimpleFinanceCommand("paguei 50 reais no ifood no pix ontem", dele, hoje)?.date).toBe("2026-12-25");
    expect(parseSimpleFinanceCommand("comprei 30 de remédio na drogaria pix", dele, hoje)?.categoryName).toBe("Saúde");
    expect(parseSimpleFinanceCommand("gastei 100 em supermercado dinheiro hoje", dele, hoje)?.categoryName).toBe("Alimentação");
    expect(parseSimpleFinanceCommand("paguei 25 no uber pix hoje", dele, hoje)?.categoryName).toBe("Transporte");
  });

  test("50 ifood cai na categoria personalizada Ifood, não em Alimentação", () => {
    expect(parseSimpleFinanceCommand("50 ifood", dele, hoje)?.categoryName).toBe("Ifood");
    // Sem categoria Ifood no cadastro, o mapa genérico continua valendo.
    const semIfood = dele.filter((c) => c.name !== "Ifood");
    expect(parseSimpleFinanceCommand("50 ifood", semIfood, hoje)?.categoryName).toBe("Alimentação");
  });

  test("gostei sem valor continua conversa, não lançamento", () => {
    expect(parseSimpleFinanceCommand("gostei do ifood", dele, hoje)).toBeNull();
  });
});
