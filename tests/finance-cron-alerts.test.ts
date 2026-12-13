import { describe, expect, test } from "bun:test";
import { dedupeCronMemberships } from "../src/lib/finance-reminders.server";

describe("vínculos da varredura diária de alertas", () => {
  test("remove repetidos e linhas incompletas", () => {
    expect(
      dedupeCronMemberships([
        { company_id: "empresa-1", user_id: "usuario-1" },
        { company_id: "empresa-1", user_id: "usuario-1" },
        { company_id: "empresa-1", user_id: "usuario-2" },
        { company_id: "empresa-2", user_id: "usuario-1" },
        { company_id: "", user_id: "usuario-3" },
        { company_id: "empresa-3" },
        { user_id: "usuario-4" },
        {},
      ]),
    ).toEqual([
      { companyId: "empresa-1", userId: "usuario-1" },
      { companyId: "empresa-1", userId: "usuario-2" },
      { companyId: "empresa-2", userId: "usuario-1" },
    ]);
  });

  test("lista vazia não quebra a varredura", () => {
    expect(dedupeCronMemberships([])).toEqual([]);
  });
});
