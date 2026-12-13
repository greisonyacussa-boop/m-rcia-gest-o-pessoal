import { describe, expect, test } from "bun:test";
import {
  buildBudgetAlerts,
  buildCardLimitAlerts,
  buildDueAlerts,
  storedAlertKey,
} from "../src/lib/finance-alerts";

describe("alertas de vencimento", () => {
  test("conta fixa com proxima_data antiga alerta a ocorrência do mês", () => {
    const alerts = buildDueAlerts({
      today: "2026-12-13",
      from: "2026-11-13",
      until: "2026-12-16",
      bills: [],
      recurrences: [
        {
          id: "rec-1",
          description: "Aluguel",
          amountCents: 150000,
          nextDate: "2026-09-15",
          frequency: "mensal",
        },
      ],
    });
    // A janela cobre atrasadas dos últimos 30 dias e as próximas: a
    // ocorrência de 15/11 (atrasada) e a de 15/12 (perto do vencimento).
    expect(alerts).toHaveLength(2);
    expect(alerts[0].title).toBe("Conta atrasada");
    expect(alerts[0].dedupeKey).toBe("fin_recorrencia:rec-1:2026-11-15");
    expect(alerts[1].title).toBe("Conta perto do vencimento");
    expect(alerts[1].dedupeKey).toBe("fin_recorrencia:rec-1:2026-12-15");
  });

  test("conta vencida e conta de hoje têm títulos próprios", () => {
    const alerts = buildDueAlerts({
      today: "2026-12-13",
      from: "2026-11-13",
      until: "2026-12-16",
      bills: [
        { id: "a", description: "Luz", amountCents: 10000, dueDate: "2026-12-10" },
        { id: "b", description: "Internet", amountCents: 10000, dueDate: "2026-12-13" },
        { id: "c", description: "Longe", amountCents: 10000, dueDate: "2027-01-20" },
      ],
      recurrences: [],
    });
    expect(alerts.map((alert) => alert.title)).toEqual(["Conta atrasada", "Conta vence hoje"]);
  });
});

describe("alertas de limite", () => {
  test("orçamento alerta no percentual configurado e depois em 100%", () => {
    const base = {
      month: "2026-12",
      budgets: [
        {
          id: "orc-1",
          categoryName: "Alimentação",
          limitCents: 100000,
          spentCents: 85000,
          alertPercent: 80,
        },
      ],
    };
    expect(buildBudgetAlerts(base)[0].dedupeKey).toBe("fin_orcamento:orc-1:2026-12:80");

    base.budgets[0].spentCents = 120000;
    const over = buildBudgetAlerts(base);
    expect(over[0].title).toContain("estourou");
    expect(over[0].dedupeKey).toBe("fin_orcamento:orc-1:2026-12:100");
  });

  test("orçamento abaixo do limiar não alerta", () => {
    expect(
      buildBudgetAlerts({
        month: "2026-12",
        budgets: [
          { id: "o", categoryName: "Lazer", limitCents: 100000, spentCents: 50000 },
        ],
      }),
    ).toEqual([]);
  });

  test("cartão perto do limite alerta; sem limite cadastrado, não", () => {
    const alerts = buildCardLimitAlerts({
      month: "2026-12",
      cards: [
        { id: "card-1", name: "Principal", limitCents: 500000, usedCents: 450000 },
        { id: "card-2", name: "Sem limite", limitCents: null, usedCents: 450000 },
      ],
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].dedupeKey).toBe("fin_cartao:card-1:2026-12:80");
  });
});

describe("deduplicação", () => {
  test("chave do alerta gravado bate com a do candidato", () => {
    expect(
      storedAlertKey({
        type: "finance.budget",
        entity_type: "fin_orcamento",
        entity_id: "orc-1",
        data: { month: "2026-12", threshold: 80 },
      }),
    ).toBe("fin_orcamento:orc-1:2026-12:80");
    expect(
      storedAlertKey({
        type: "finance.due",
        entity_type: "fin_recorrencia",
        entity_id: "rec-1",
        data: { dueDate: "2026-12-15" },
      }),
    ).toBe("fin_recorrencia:rec-1:2026-12-15");
  });
});
