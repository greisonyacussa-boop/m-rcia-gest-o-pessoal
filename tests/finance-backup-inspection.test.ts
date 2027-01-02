import { describe, expect, test } from "bun:test";
import { FINANCE_BACKUP_TABLES, inspectFinanceBackup } from "../src/lib/finance-backup-inspection";
const company = "00000000-0000-4000-8000-000000000001";
const id = "00000000-0000-4000-8000-000000000002";
function backup() {
  return {
    format: "marcia-finance-export",
    version: 1,
    company_id: company,
    exported_at: "2027-01-02T00:00:00Z",
    data: Object.fromEntries(Object.keys(FINANCE_BACKUP_TABLES).map((t) => [t, [] as any[]])),
  };
}
describe("local backup inspection", () => {
  test("accepts own version-one document", () =>
    expect(inspectFinanceBackup(backup(), company).counts.length).toBe(10));
  test("rejects other tenant", () => expect(() => inspectFinanceBackup(backup(), id)).toThrow());
  test("rejects repeated ids", () => {
    const b = backup();
    b.data.fin_conta.push({ id }, { id });
    expect(() => inspectFinanceBackup(b, company)).toThrow();
  });
  test("rejects invalid monetary values", () => {
    const b = backup();
    b.data.fin_conta.push({ id, saldo_cents: 1.5 });
    expect(() => inspectFinanceBackup(b, company)).toThrow();
  });
  test("flags missing references", () => {
    const b = backup();
    b.data.fin_lancamento.push({ id, categoria_id: company, valor_cents: 100 });
    expect(inspectFinanceBackup(b, company).warnings.length).toBe(1);
  });
});
