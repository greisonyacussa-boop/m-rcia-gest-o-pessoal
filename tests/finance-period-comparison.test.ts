import { expect, test } from "bun:test";
import { previousFinancePeriod } from "../src/lib/finance-period";
test("full month comparison crosses year and month lengths", () => {
  expect(previousFinancePeriod({ from: "2027-01-01", to: "2027-01-31" })).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  expect(previousFinancePeriod({ from: "2027-03-01", to: "2027-03-31" })).toEqual({ from: "2027-02-01", to: "2027-02-28" });
});
test("custom period compares previous equal-sized interval", () => {
  expect(previousFinancePeriod({ from: "2027-01-10", to: "2027-01-12" })).toEqual({ from: "2027-01-07", to: "2027-01-09" });
});
