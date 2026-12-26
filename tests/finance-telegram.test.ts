import { describe, expect, test } from "bun:test";
import {
  hashTelegramPairingCode,
  isTelegramStartCommand,
  parseTelegramLinkCode,
} from "../src/lib/finance-telegram.server";
import { parseSimpleFinanceCommand } from "../src/lib/finance-local-parse";

const categories = [
  { id: "11111111-1111-1111-1111-111111111111", name: "Educação", type: "despesa" as const },
  { id: "22222222-2222-2222-2222-222222222222", name: "Salário", type: "receita" as const },
  { id: "33333333-3333-3333-3333-333333333333", name: "Moradia", type: "despesa" as const },
];
const today = "2026-12-26";

describe("vínculo do Telegram", () => {
  test("aceita /start CODIGO, VINCULAR CODIGO e código solto", () => {
    expect(parseTelegramLinkCode("/start 12345678")).toBe("12345678");
    expect(parseTelegramLinkCode("vincular 87654321")).toBe("87654321");
    expect(parseTelegramLinkCode(" 11223344 ")).toBe("11223344");
  });

  test("não aceita e-mail, senha nem texto qualquer como código", () => {
    expect(parseTelegramLinkCode("meu@email.com")).toBeNull();
    expect(parseTelegramLinkCode("/start")).toBeNull();
    expect(parseTelegramLinkCode("20 escola")).toBeNull();
    expect(parseTelegramLinkCode("1234567")).toBeNull();
    expect(parseTelegramLinkCode("123456789")).toBeNull();
  });

  test("hash do código é estável e não guarda o código puro", () => {
    const hash = hashTelegramPairingCode("12345678");
    expect(hash).toBe(hashTelegramPairingCode("12345678"));
    expect(hash).not.toContain("12345678");
    expect(hash).toHaveLength(64);
  });

  test("/start sem código é comando de ajuda, não lançamento", () => {
    expect(isTelegramStartCommand("/start")).toBe(true);
    expect(isTelegramStartCommand("20 escola")).toBe(false);
  });
});

describe("lançamentos do Telegram usam o caminho determinístico do painel", () => {
  test("'20 escola' vira despesa com categoria", () => {
    const draft = parseSimpleFinanceCommand("20 escola", categories, today);
    expect(draft?.intent).toBe("record_expense");
    expect(draft?.amountCents).toBe(2000);
    expect(draft?.categoryName).toBe("Educação");
  });

  test("'250 salário dia 16' vira receita", () => {
    const draft = parseSimpleFinanceCommand("250 salário dia 16", categories, today);
    expect(draft?.intent).toBe("record_income");
    expect(draft?.amountCents).toBe(25000);
  });

  test("'conta de luz 180 dia 25' vira conta a pagar pendente", () => {
    const draft = parseSimpleFinanceCommand("conta de luz 180 dia 25", categories, today);
    expect(draft?.intent).toBe("create_bill");
    expect(draft?.paymentStatus).toBe("pending");
    expect(draft?.amountCents).toBe(18000);
  });

  test("caso complexo não fecha localmente (bot pede o painel, sem IA)", () => {
    expect(parseSimpleFinanceCommand("quanto gastei esse mês?", categories, today)).toBeNull();
    expect(parseSimpleFinanceCommand("parcelei a TV em 10x de 200", categories, today)).toBeNull();
  });
});

describe("erro de lançamento do Telegram (26/12/2026)", () => {
  test("falha no seed de categorias não derruba o lançamento", async () => {
    const { handleFinanceTelegram, telegramStageError } = await import(
      "../src/lib/finance-telegram.server"
    );
    expect((telegramStageError("categorias", new Error("x")) as any).stage).toBe("categorias");
    const chain = (table: string): any => {
      const c: any = {};
      for (const m of ["select", "eq", "neq", "in", "gte", "order", "limit", "update", "upsert", "insert"])
        c[m] = () => c;
      c.maybeSingle = async () =>
        table === "fin_telegram_identity"
          ? { data: { id: "i1", company_id: "comp1", user_id: "user1", active: true }, error: null }
          : { data: null, error: null };
      c.then = (resolve: any) =>
        resolve(
          table === "fin_categoria"
            ? { data: [{ id: categories[0].id, nome: "Educação", tipo: "despesa", cor: null }], error: null }
            : { data: [], error: null },
        );
      return c;
    };
    const db: any = {
      from: (table: string) => chain(table),
      rpc: async () => ({ data: null, error: { message: "permission denied for function" } }),
    };
    const result = await handleFinanceTelegram({ db, chatId: 123, message: "20 escola" });
    expect(result.reply).toContain("Como essa movimentação foi paga?");
  });
});

describe("insert do lançamento do Telegram (26/12/2026)", () => {
  test("espelha o painel: fonte 'ia', canal no metadata, sem contato_numero", async () => {
    const { buildTelegramLancamentoInsert } = await import("../src/lib/finance-telegram.server");
    const row: any = buildTelegramLancamentoInsert({
      companyId: "comp1",
      userId: "user1",
      commandId: "cmd1",
      draft: {
        intent: "record_expense",
        summary: "Escola",
        amountCents: 2000,
        categoryId: categories[0].id,
        categoryName: "Educação",
        paymentMethod: "pix",
        paymentStatus: "paid",
        date: "2026-12-26",
        channel: "telegram",
      } as any,
      type: "despesa",
      status: "pago",
      date: "2026-12-26",
      originalInput: "Gastei 20 escola",
    });
    expect(row.fonte).toBe("ia");
    expect(row.metadata.channel).toBe("telegram");
    expect("contato_numero" in row).toBe(false);
    expect(row.forma_pagamento).toBe("pix");
    expect(row.pago_em).toBe("2026-12-26");
    expect(row.ai_command_id).toBe("cmd1");
  });
});
