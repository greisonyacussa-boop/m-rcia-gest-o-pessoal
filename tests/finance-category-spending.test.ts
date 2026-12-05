import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import {
  buildCategorySpending,
  groupCategorySpendingForChart,
  isCountedCategoryExpense,
  OTHERS_CATEGORY_ID,
  type FinanceCategorySpendingEntry,
} from "../src/lib/finance-category-spending";
import { buildDemoSnapshot, buildDemoTransactions } from "../src/lib/finance-demo-data";

const DECEMBER = { from: "2026-12-01", to: "2026-12-31" };

function entry(
  overrides: Partial<FinanceCategorySpendingEntry> & { id: string },
): FinanceCategorySpendingEntry {
  return {
    date: "2026-12-05",
    description: "Gasto",
    categoryId: "cat-mercado",
    categoryName: "Mercado",
    categoryColor: "#10B981",
    paymentMethod: "pix",
    amountCents: 10000,
    type: "despesa",
    status: "pago",
    cardSettlement: null,
    ...overrides,
  };
}

describe("gastos por categoria na aba inicial: todos os meios juntos no mês", () => {
  test("soma cartão, Pix, dinheiro, transferência e boleto na mesma categoria e no mesmo mês", () => {
    const { totalCents, categories } = buildCategorySpending(
      [
        entry({ id: "1", paymentMethod: "cartao", cardSettlement: "pending", amountCents: 48630 }),
        entry({ id: "2", paymentMethod: "pix", amountCents: 1850 }),
        entry({ id: "3", paymentMethod: "dinheiro", amountCents: 5000 }),
        entry({ id: "4", paymentMethod: "transferencia", amountCents: 7000 }),
        entry({ id: "5", paymentMethod: "boleto", amountCents: 3000 }),
      ],
      DECEMBER,
    );
    expect(totalCents).toBe(65480);
    expect(categories).toHaveLength(1);
    expect(categories[0].amountCents).toBe(65480);
    expect(categories[0].share).toBe(100);
    expect(categories[0].items).toHaveLength(5);
    expect(categories[0].items.reduce((sum, item) => sum + item.amountCents, 0)).toBe(65480);
  });

  test("exclui receitas e cancelados, e conta a compra no cartão ainda não quitada pela data da compra", () => {
    expect(
      isCountedCategoryExpense(
        entry({ id: "r", type: "receita", categoryName: "Salário", amountCents: 99999 }),
      ),
    ).toBe(false);
    expect(
      isCountedCategoryExpense(entry({ id: "c", status: "cancelado", amountCents: 99999 })),
    ).toBe(false);
    // Conta a pagar no Pix (não é cartão) ainda não conta como gasto realizado.
    expect(
      isCountedCategoryExpense(entry({ id: "p", status: "pendente", amountCents: 99999 })),
    ).toBe(false);
    // Cartão em aberto conta, mesmo com status pendente, pela data da compra.
    expect(
      isCountedCategoryExpense(
        entry({ id: "k", status: "pendente", paymentMethod: "cartao", cardSettlement: "pending" }),
      ),
    ).toBe(true);
    const { totalCents, categories } = buildCategorySpending(
      [
        entry({ id: "1", paymentMethod: "cartao", cardSettlement: "pending", amountCents: 10000 }),
        entry({ id: "2", type: "receita", categoryName: "Salário", amountCents: 99999 }),
        entry({ id: "3", status: "cancelado", amountCents: 99999 }),
        entry({ id: "4", status: "pendente", amountCents: 99999 }),
      ],
      DECEMBER,
    );
    expect(totalCents).toBe(10000);
    expect(categories).toHaveLength(1);
  });

  test("respeita o mês selecionado: fora do período não entra, e outro mês tem seu próprio total", () => {
    const entries = [
      entry({ id: "dez", date: "2026-12-05", amountCents: 10000 }),
      entry({ id: "nov", date: "2026-11-20", amountCents: 50000 }),
      entry({ id: "jan", date: "2027-01-02", amountCents: 70000 }),
    ];
    const december = buildCategorySpending(entries, DECEMBER);
    expect(december.totalCents).toBe(10000);
    const november = buildCategorySpending(entries, { from: "2026-11-01", to: "2026-11-30" });
    expect(november.totalCents).toBe(50000);
    expect(november.categories[0].items[0].id).toBe("nov");
  });

  test("extrato da categoria soma o total dela e lista do gasto mais recente para o mais antigo", () => {
    const { categories } = buildCategorySpending(
      [
        entry({ id: "a", date: "2026-12-01", description: "Primeiro", amountCents: 1000 }),
        entry({ id: "b", date: "2026-12-20", description: "Último", amountCents: 2000 }),
        entry({ id: "c", date: "2026-12-10", description: "Meio", amountCents: 3000 }),
      ],
      DECEMBER,
    );
    expect(categories[0].items.map((item) => item.id)).toEqual(["b", "c", "a"]);
    expect(categories[0].items.reduce((sum, item) => sum + item.amountCents, 0)).toBe(
      categories[0].amountCents,
    );
  });

  test("gráfico mostra as 5 maiores e agrupa o restante em Outras, sem esconder valor do total", () => {
    // Valores do print relatado: as 5 linhas somavam R$ 3.703,00 e o total
    // era R$ 4.047,00 — R$ 344,00 de outras categorias menores ficavam fora
    // da tela, porque a lista mostrava só as 5 maiores e o total somava todas.
    const amounts = [162800, 78000, 67700, 50000, 11800, 10000, 9000, 8000, 7400];
    const entries = amounts.map((amountCents, index) =>
      entry({
        id: `cat-${index}`,
        categoryId: `cat-${index}`,
        categoryName: `Categoria ${index}`,
        amountCents,
      }),
    );
    const { totalCents, categories } = buildCategorySpending(entries, DECEMBER);
    expect(totalCents).toBe(404700);
    expect(categories).toHaveLength(9);
    const chart = groupCategorySpendingForChart(categories);
    expect(chart.totalCents).toBe(404700);
    expect(chart.entries).toHaveLength(6);
    expect(chart.entries.reduce((sum, item) => sum + item.amountCents, 0)).toBe(404700);
    const others = chart.entries.find((item) => item.id === OTHERS_CATEGORY_ID);
    expect(others?.amountCents).toBe(34400);
    expect(others?.items).toHaveLength(4);
    expect(others?.items.reduce((sum, item) => sum + item.amountCents, 0)).toBe(34400);
    expect(chart.entries.slice(0, 5).reduce((sum, item) => sum + item.amountCents, 0)).toBe(370300);
  });

  test("sem mais de 5 categorias não cria Outras", () => {
    const { categories } = buildCategorySpending(
      [entry({ id: "1" }), entry({ id: "2", categoryId: "cat-saude", categoryName: "Saúde" })],
      DECEMBER,
    );
    const chart = groupCategorySpendingForChart(categories);
    expect(chart.entries).toHaveLength(2);
    expect(chart.entries.some((item) => item.id === OTHERS_CATEGORY_ID)).toBe(false);
  });
});

describe("demonstração: mesmas regras, sem escrita no banco", () => {
  test("o extrato de cada categoria soma o total dela e o gráfico soma o total do mês", () => {
    const transactions = buildDemoTransactions(new Date("2026-12-05T12:00:00"));
    const snapshot = buildDemoSnapshot(transactions, DECEMBER);
    expect(snapshot.totals.categorySpendCents).toBeGreaterThan(0);
    expect(snapshot.categories.reduce((sum, category) => sum + category.amountCents, 0)).toBe(
      snapshot.totals.categorySpendCents,
    );
    for (const category of snapshot.categories) {
      expect(category.items.reduce((sum, item) => sum + item.amountCents, 0)).toBe(
        category.amountCents,
      );
      expect(category.items.length).toBeGreaterThan(0);
    }
    // Pelo menos uma categoria mistura cartão e Pix no mesmo mês.
    expect(
      snapshot.categories.some((category) => {
        const methods = new Set(category.items.map((item) => item.paymentMethod));
        return methods.has("cartao") && methods.has("pix");
      }),
    ).toBe(true);
  });
});

describe("fiação: painel real, demo e aba inicial usam a mesma agregação", () => {
  test("o gráfico da inicial abre o extrato da categoria e volta", () => {
    const overview = readFileSync(
      new URL("../src/components/finance/finance-overview.tsx", import.meta.url),
      "utf8",
    );
    expect(overview).toContain("groupCategorySpendingForChart");
    expect(overview).toContain("Ver extrato de");
    expect(overview).toContain("Voltar para categorias");
    expect(overview).toContain("Total da categoria");
    expect(overview).toContain("PAYMENT_METHOD_LABELS");
    expect(overview).toContain("cartão, Pix e outros meios juntos");
    const dashboard = readFileSync(
      new URL("../src/lib/finance-dashboard.functions.ts", import.meta.url),
      "utf8",
    );
    expect(dashboard).toContain("buildCategorySpending");
    const demo = readFileSync(new URL("../src/lib/finance-demo-data.ts", import.meta.url), "utf8");
    expect(demo).toContain("buildCategorySpending");
  });
});
