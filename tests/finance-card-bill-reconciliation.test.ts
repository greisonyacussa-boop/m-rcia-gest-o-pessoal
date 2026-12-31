import { describe, expect, test } from "bun:test";
import { calculateFinanceBalance, type FinanceBalanceEntry } from "../src/lib/finance-balance";

const entry = (partial: Partial<FinanceBalanceEntry>): FinanceBalanceEntry => ({
  type: "despesa",
  status: "pago",
  amountCents: 0,
  competence: "2026-12-10",
  paymentMethod: "pix",
  paidAt: "2026-12-10",
  ...partial,
});

describe("reconciliação fatura extrato x marcar cartão pago", () => {
  test("fatura no extrato + marcar pago não baixa duas vezes", () => {
    const entries = [
      entry({ type: "receita", amountCents: 500000, competence: "2026-12-01", paidAt: "2026-12-01" }),
      // Pagamento da fatura que veio no extrato da conta.
      entry({ amountCents: 400948, competence: "2026-12-15", paidAt: "2026-12-15", isCardBillPayment: true }),
      // Compras quitadas depois, ao clicar em marcar cartão como pago.
      entry({ amountCents: 250000, competence: "2026-12-05", paidAt: "2026-12-31", paymentMethod: "cartao", cardSettlement: "paid" }),
      entry({ amountCents: 150948, competence: "2026-12-06", paidAt: "2026-12-31", paymentMethod: "cartao", cardSettlement: "paid" }),
    ];
    const totals = calculateFinanceBalance(entries, { from: "2026-12-01", to: "2026-12-31" });
    expect(totals.spentCents).toBe(400948);
    expect(totals.availableCents).toBe(500000 - 400948);
  });

  test("marcar pago sem fatura no extrato continua baixando o saldo", () => {
    const entries = [
      entry({ type: "receita", amountCents: 500000, competence: "2026-12-01", paidAt: "2026-12-01" }),
      entry({ amountCents: 400948, competence: "2026-12-05", paidAt: "2026-12-31", paymentMethod: "cartao", cardSettlement: "paid" }),
    ];
    const totals = calculateFinanceBalance(entries, { from: "2026-12-01", to: "2026-12-31" });
    expect(totals.spentCents).toBe(400948);
  });

  test("cobertura parcial: só a parte não coberta pela fatura sai de novo", () => {
    const entries = [
      entry({ amountCents: 300000, competence: "2026-12-15", paidAt: "2026-12-15", isCardBillPayment: true }),
      entry({ amountCents: 400948, competence: "2026-12-05", paidAt: "2026-12-31", paymentMethod: "cartao", cardSettlement: "paid" }),
    ];
    const totals = calculateFinanceBalance(entries, { from: "2026-12-01", to: "2026-12-31" });
    expect(totals.spentCents).toBe(400948);
  });

  test("fatura do ciclo seguinte não cobre baixa anterior", () => {
    const entries = [
      entry({ amountCents: 100000, competence: "2026-12-05", paidAt: "2026-12-10", paymentMethod: "cartao", cardSettlement: "paid" }),
      entry({ amountCents: 100000, competence: "2027-01-15", paidAt: "2027-01-15", isCardBillPayment: true }),
    ];
    const totals = calculateFinanceBalance(entries, { from: "2026-12-01", to: "2027-01-31" });
    expect(totals.spentCents).toBe(200000);
  });
});
