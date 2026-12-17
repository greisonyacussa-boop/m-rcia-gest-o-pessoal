import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import {
  CREATE_NEW_CATEGORY_REPLY,
  DEFAULT_FINANCE_CATEGORY_COLOR,
  financeCategoryQuestion,
  findFinanceCategoryByName,
  isFinanceCategoryUncertain,
  parseFinanceCategoryCorrection,
  type FinanceCategoryOption,
} from "../src/lib/finance-category-confirmation";

const CATEGORIES: FinanceCategoryOption[] = [
  { id: "1", name: "Mercado", color: "#10B981", type: "despesa" },
  { id: "2", name: "Saúde", color: "#EF4444", type: "despesa" },
  { id: "3", name: "Educação", color: "#0EA5E9", type: "despesa" },
  { id: "4", name: "Transporte", color: "#F97316", type: "despesa" },
  { id: "5", name: "Salário", color: "#7C3AED", type: "receita" },
];

describe("categoria incerta no rascunho da MárcIA", () => {
  test("sem categoria, categoria inventada ou ambígua é incerta", () => {
    expect(
      isFinanceCategoryUncertain(
        { intent: "record_expense", type: "despesa", categoryId: null, categoryName: null },
        CATEGORIES,
      ),
    ).toBe(true);
    expect(
      isFinanceCategoryUncertain(
        { intent: "record_expense", type: "despesa", categoryId: null, categoryName: "Escola" },
        CATEGORIES,
      ),
    ).toBe(true);
    // Nome exato vence mesmo com outra categoria parecida; parcial casa com
    // duas e fica ambíguo:
    const ambiguous: FinanceCategoryOption[] = [
      { id: "1", name: "Mercado", type: "despesa" },
      { id: "2", name: "Mercado Livre", type: "despesa" },
    ];
    expect(
      isFinanceCategoryUncertain(
        { intent: "record_expense", type: "despesa", categoryId: null, categoryName: "Mercado" },
        ambiguous,
      ),
    ).toBe(false);
    expect(
      isFinanceCategoryUncertain(
        { intent: "record_expense", type: "despesa", categoryId: null, categoryName: "Merc" },
        ambiguous,
      ),
    ).toBe(true);
  });

  test("categoria existente resolvida pela IA é certa; resumo não depende de categoria", () => {
    expect(
      isFinanceCategoryUncertain(
        { intent: "record_expense", type: "despesa", categoryId: "2", categoryName: "Saúde" },
        CATEGORIES,
      ),
    ).toBe(false);
    expect(
      isFinanceCategoryUncertain(
        { intent: "record_expense", type: "despesa", categoryId: null, categoryName: "saúde" },
        CATEGORIES,
      ),
    ).toBe(false);
    expect(
      isFinanceCategoryUncertain(
        { intent: "query_summary", type: null, categoryId: null, categoryName: null },
        CATEGORIES,
      ),
    ).toBe(false);
    // ID existente com nome diferente do cadastro é chute inconsistente:
    // pergunta em vez de aceitar em silêncio.
    expect(
      isFinanceCategoryUncertain(
        { intent: "record_expense", type: "despesa", categoryId: "2", categoryName: "Mercado" },
        CATEGORIES,
      ),
    ).toBe(true);
  });
});

describe("correção da categoria por texto ou voz", () => {
  test("aceita o nome exato, com ou sem acento e maiúsculas", () => {
    expect(parseFinanceCategoryCorrection("Saúde", CATEGORIES, "despesa")).toEqual({
      action: "choose",
      category: CATEGORIES[1],
    });
    expect(parseFinanceCategoryCorrection("saude", CATEGORIES, "despesa")).toEqual({
      action: "choose",
      category: CATEGORIES[1],
    });
  });

  test("aceita 'não, é X', 'muda para X' e 'na categoria X'", () => {
    for (const text of [
      "não, é Saúde",
      "nao, saude",
      "é Saúde",
      "muda para Saúde",
      "trocar para Transporte",
      "na categoria Educação",
      "categoria Transporte",
    ]) {
      const result = parseFinanceCategoryCorrection(text, CATEGORIES, "despesa");
      expect(result?.action).toBe("choose");
    }
  });

  test("não confunde categoria de receita com categoria de despesa", () => {
    expect(parseFinanceCategoryCorrection("Salário", CATEGORIES, "despesa")).toBeNull();
    expect(parseFinanceCategoryCorrection("Salário", CATEGORIES, "receita")).toEqual({
      action: "choose",
      category: CATEGORIES[4],
    });
  });

  test("'criar nova categoria' pede o nome; 'criar categoria X' já traz o nome", () => {
    expect(parseFinanceCategoryCorrection("Criar nova categoria", CATEGORIES, "despesa")).toEqual({
      action: "create-prompt",
    });
    expect(parseFinanceCategoryCorrection("criar categoria Escola", CATEGORIES, "despesa")).toEqual(
      {
        action: "create",
        name: "Escola",
      },
    );
    expect(parseFinanceCategoryCorrection("nova categoria Viagens", CATEGORIES, "despesa")).toEqual(
      {
        action: "create",
        name: "Viagens",
      },
    );
  });

  test("criar com o nome de uma categoria existente escolhe a existente", () => {
    expect(parseFinanceCategoryCorrection("criar categoria Saúde", CATEGORIES, "despesa")).toEqual({
      action: "choose",
      category: CATEGORIES[1],
    });
  });

  test("não trata novo gasto, valor ou confirmação como correção", () => {
    for (const text of [
      "gastei R$ 50 no mercado",
      "paguei 760 de escola",
      "recebi meu salário",
      "sim",
      "confirmar",
      "cancelar",
      "quanto gastei este mês?",
    ]) {
      expect(parseFinanceCategoryCorrection(text, CATEGORIES, "despesa")).toBeNull();
    }
  });
});

describe("pergunta de categoria", () => {
  test("lista as categorias existentes e sempre oferece criar uma nova", () => {
    const question = financeCategoryQuestion(CATEGORIES, "despesa");
    expect(question.message).toMatch(/Em qual categoria/);
    expect(question.quickReplies).toContain("Mercado");
    expect(question.quickReplies).toContain("Saúde");
    expect(question.quickReplies).not.toContain("Salário");
    expect(question.quickReplies.at(-1)).toBe(CREATE_NEW_CATEGORY_REPLY);
  });

  test("quando a IA chutou uma categoria, a pergunta mostra o chute", () => {
    const question = financeCategoryQuestion(CATEGORIES, "despesa", "Educação");
    expect(question.message).toContain("Educação");
    expect(question.message).toMatch(/Está certa/);
  });

  test("busca por nome ignora acento e caixa", () => {
    expect(findFinanceCategoryByName(CATEGORIES, "EDUCAÇÃO", "despesa")?.id).toBe("3");
    expect(findFinanceCategoryByName(CATEGORIES, "Escola", "despesa")).toBeNull();
  });
});

describe("cor padrão da categoria criada no chat", () => {
  test("usa a mesma cor padrão do diálogo de categorias", () => {
    expect(DEFAULT_FINANCE_CATEGORY_COLOR).toBe("#7C3AED");
  });
});

describe("fiação do fluxo de confirmação de categoria", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

  test("chat web: categoria incerta vira pergunta e nunca vai direto para confirmação", () => {
    const command = read("src/lib/finance-command.functions.ts");
    expect(command).toContain("isFinanceCategoryUncertain");
    expect(command).toContain("financeCategoryQuestion");
    expect(command).toContain("parseFinanceCategoryCorrection");
    expect(command).toContain("awaitingCategoryName");
    expect(command).toContain("updateFinanceCommandCategory");
    expect(command).toContain("insertFinanceCategoryRow");
    // Trava de segurança na execução: nome sem categoria real não é salvo.
    expect(command).toContain("Não encontrei a categoria");
    expect(command).toContain("Escolha uma categoria existente ou crie uma nova");
    // A correção determinística não consome crédito de IA.
    expect(command).toContain("Correção de categoria sem gastar crédito de IA");
  });

  test("WhatsApp: mesmo fluxo de correção e pergunta, por texto", () => {
    const whatsapp = read("src/lib/finance-whatsapp.server.ts");
    expect(whatsapp).toContain("parseFinanceCategoryCorrection");
    expect(whatsapp).toContain("isFinanceCategoryUncertain");
    expect(whatsapp).toContain("awaitingCategoryName");
    expect(whatsapp).toContain("financeCategoryQuestion");
    expect(whatsapp).toContain("Não encontrei a categoria");
    expect(whatsapp).toContain("Responda *CONFIRMAR* para salvar");
  });

  test("cartão de confirmação: categoria é editável antes de registrar", () => {
    const chat = read("src/components/finance/marcia-chat.tsx");
    expect(chat).toContain("Escolha a categoria");
    expect(chat).toContain("Criar nova categoria");
    expect(chat).toContain("onPickCategory");
    expect(chat).toContain("FinanceCategoryDialog");
    expect(chat).toContain("fixedType");
  });

  test("hooks do chat expõem seletor e criação para o cartão", () => {
    const realHook = read("src/hooks/use-marcia-finance-chat.ts");
    expect(realHook).toContain("pickCategory");
    expect(realHook).toContain("updateFinanceCommandCategory");
    expect(realHook).toContain("listFinanceCategories");
    expect(realHook).toContain("createFinanceCategory");
    const demoHook = read("src/hooks/use-demo-marcia-chat.ts");
    expect(demoHook).toContain("DEMO_CATEGORIES");
    expect(demoHook).toContain("parseFinanceCategoryCorrection");
    expect(demoHook).toContain("financeCategoryQuestion");
    expect(demoHook).toContain("sem escrita no banco");
    expect(demoHook).toContain("pickCategory");
  });

  test("contrato do chat inclui categorias, seletor e criação", () => {
    const types = read("src/components/finance/marcia-chat-types.ts");
    expect(types).toContain("FinanceChatCategoryOption");
    expect(types).toContain("pickCategory");
    expect(types).toContain("createCategory");
    expect(types).toContain("canManageCategories");
  });

  test("cadastro de categorias: listagem por empresa e criação reutilizável", () => {
    const categories = read("src/lib/finance-categories.functions.ts");
    expect(categories).toContain("listFinanceCategories");
    expect(categories).toContain("insertFinanceCategoryRow");
    expect(categories).toContain("requireCompanyMemberAccess");
    expect(categories).toContain("requireCompanyAdminAccess");
  });
});
