import { describe, expect, test } from "bun:test";
import { makeFinanceSubcategoryName, splitFinanceCategoryName, validateFinanceCategoryDraft, validateFinanceCategoryInput } from "../src/lib/finance-category-rules";
import { financeCategoryMatchesFilter, resolveUnifiedCategoryId, unifiedCategoryOptions } from "../src/lib/finance-category-aliases";
import { buildCategorySpending, buildCategoryTotalsForMonth } from "../src/lib/finance-category-spending";
import { inferFinanceCategory } from "../src/lib/finance-local-parse";

const categories = [
  { id: "transport", name: "Transporte", type: "despesa" as const },
  { id: "fuel", name: "Transporte › Combustível", type: "despesa" as const },
  { id: "maintenance", name: "Transporte › Manutenção", type: "despesa" as const },
  { id: "health", name: "Saúde", type: "despesa" as const },
  { id: "pharmacy", name: "Saúde › Farmácia", type: "despesa" as const },
];

describe("subcategorias financeiras", () => {
  test("valida uma categoria principal e gera um caminho estável e separado", () => {
    const parentId = "11111111-1111-4111-8111-111111111111";
    expect(validateFinanceCategoryDraft({ parentId, name: "Combustível", type: "despesa", color: "#abcdef" }).parentId).toBe(parentId);
    expect(makeFinanceSubcategoryName(" Transporte ", "Combustível")).toBe("Transporte › Combustível");
    expect(splitFinanceCategoryName("Transporte › Combustível")).toEqual({ parent: "Transporte", child: "Combustível" });
    expect(splitFinanceCategoryName("Combustível / Automóvel").child).toBeNull();
    expect(() => makeFinanceSubcategoryName("Transporte › Combustível", "Outro")).toThrow();
    expect(() => validateFinanceCategoryInput({ companyId: parentId, parentId: "invalid", name: "Combustível", type: "despesa", color: "#abcdef" })).toThrow();
  });

  test("preserva ID da subcategoria na seleção e no aprendizado", () => {
    expect(resolveUnifiedCategoryId("fuel", categories)).toBe("fuel");
    expect(unifiedCategoryOptions(categories).map(category => category.id)).toEqual(categories.map(category => category.id));
    expect(inferFinanceCategory("gastei 100 no posto de gasolina", categories, "despesa")?.id).toBe("fuel");
    expect(inferFinanceCategory("paguei 400 na oficina", categories, "despesa")?.id).toBe("maintenance");
    expect(inferFinanceCategory("transporte", categories, "despesa")?.id).toBe("transport");
    expect(inferFinanceCategory("combustível e manutenção", categories, "despesa")).toBeNull();
    expect(inferFinanceCategory("posto alfa", categories, "despesa", [{ description: "posto alfa", categoryId: "fuel", type: "despesa" }])?.id).toBe("fuel");
  });

  test("filtro principal inclui as subcategorias, mas filho não inclui os irmãos", () => {
    expect(financeCategoryMatchesFilter("Transporte › Combustível", "Transporte")).toBe(true);
    expect(financeCategoryMatchesFilter("Transporte › Manutenção", "Transporte › Combustível")).toBe(false);
    expect(financeCategoryMatchesFilter("Saúde › Farmácia", "Transporte")).toBe(false);
  });

  test("somatório principal inclui despesas diretas e filhas apenas uma vez", () => {
    const entries = categories.map((category, index) => ({
      id: String(index), date: "2027-01-02", description: "Gasto",
      categoryId: category.id, categoryName: category.name, categoryColor: "#123456",
      amountCents: 1000, status: "pago", type: "despesa" as const, paymentMethod: "pix"
    }));
    const result = buildCategorySpending(entries, { from: "2027-01-01", to: "2027-01-31" });
    expect(result.totalCents).toBe(5000);
    expect(result.categories.map(category => [category.name, category.amountCents])).toEqual([["Transporte", 3000], ["Saúde", 2000]]);
    expect(result.categories[0].items.map(item => item.categoryId).sort()).toEqual(["fuel", "maintenance", "transport"]);
    const month = buildCategoryTotalsForMonth(entries, "2027-01");
    expect(month.map(category => [category.name, category.amountCents])).toEqual([["Transporte", 3000], ["Saúde", 2000]]);
  });
});
