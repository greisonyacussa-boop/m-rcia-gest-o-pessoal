import { describe, expect, test } from "bun:test";
import { categoryMergeBlocker } from "../src/lib/finance-category-merge";
const preview = {
  sourceId: "a",
  targetId: "b",
  sourceName: "Saúde",
  targetName: "Farmácia",
  transactions: 4,
  recurrences: 1,
  budgets: 1,
  activeChildren: 0,
  budgetConflicts: 0,
};
describe("category merge preview", () => {
  test("permits compatible categories", () => expect(categoryMergeBlocker(preview)).toBeNull());
  test("blocks same category", () =>
    expect(Boolean(categoryMergeBlocker({ ...preview, targetId: "a" }))).toBe(true));
  test("blocks child categories", () =>
    expect(Boolean(categoryMergeBlocker({ ...preview, activeChildren: 1 }))).toBe(true));
  test("blocks budget conflicts", () =>
    expect(Boolean(categoryMergeBlocker({ ...preview, budgetConflicts: 1 }))).toBe(true));
});
