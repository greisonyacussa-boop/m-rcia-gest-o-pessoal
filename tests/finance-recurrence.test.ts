import { describe, expect, test } from "bun:test";
import {
  expandRecurrenceOccurrences,
  nextRecurrenceDate,
} from "../src/lib/finance-recurrence";

describe("próxima ocorrência de conta fixa/recorrente", () => {
  test("mensal comum avança um mês", () => {
    expect(nextRecurrenceDate("2026-12-10", "mensal")).toBe("2027-01-10");
  });

  test("dia 31 cai no último dia de fevereiro e volta ao dia 31", () => {
    const february = nextRecurrenceDate("2027-01-31", "mensal", 31);
    expect(february).toBe("2027-02-28");
    expect(nextRecurrenceDate(february, "mensal", 31)).toBe("2027-03-31");
  });

  test("dia 31 em abril vira dia 30, sem pular o mês", () => {
    expect(nextRecurrenceDate("2027-03-31", "mensal", 31)).toBe("2027-04-30");
  });

  test("anual em 29/02 cai para 28/02 no ano seguinte", () => {
    expect(nextRecurrenceDate("2028-02-29", "anual", 29)).toBe("2029-02-28");
  });

  test("semanal e quinzenal somam dias", () => {
    expect(nextRecurrenceDate("2026-12-28", "semanal")).toBe("2027-01-04");
    expect(nextRecurrenceDate("2026-12-28", "quinzenal")).toBe("2027-01-11");
  });
});

describe("expansão de ocorrências na janela de alerta", () => {
  test("conta fixa antiga continua gerando ocorrência mês a mês", () => {
    expect(
      expandRecurrenceOccurrences({
        firstDate: "2026-09-10",
        frequency: "mensal",
        from: "2026-11-13",
        to: "2026-12-16",
      }),
    ).toEqual(["2026-12-10"]);
  });

  test("respeita a data de término", () => {
    expect(
      expandRecurrenceOccurrences({
        firstDate: "2026-10-05",
        frequency: "mensal",
        from: "2026-10-01",
        to: "2027-02-01",
        endsOn: "2026-12-05",
      }),
    ).toEqual(["2026-10-05", "2026-11-05", "2026-12-05"]);
  });

  test("fim de mês não duplica nem pula fevereiro", () => {
    expect(
      expandRecurrenceOccurrences({
        firstDate: "2027-01-31",
        frequency: "mensal",
        from: "2027-01-01",
        to: "2027-04-30",
      }),
    ).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  });
});
