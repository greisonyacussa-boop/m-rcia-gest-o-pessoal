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

describe("foto de comprovante no Telegram", () => {
  test("escolhe a maior foto dentro de 5 MB e documento só se for imagem", async () => {
    const { pickTelegramPhoto, telegramDocumentImage } = await import(
      "../src/lib/finance-telegram.server"
    );
    expect(
      pickTelegramPhoto([
        { file_id: "pequena", file_size: 1000 },
        { file_id: "grande", file_size: 900_000 },
        { file_id: "enorme", file_size: 9_000_000 },
      ])?.fileId,
    ).toBe("grande");
    expect(pickTelegramPhoto([{ file_id: "enorme", file_size: 9_000_000 }])).toBeNull();
    expect(
      telegramDocumentImage({ file_id: "doc1", mime_type: "image/png", file_size: 10 })?.fileId,
    ).toBe("doc1");
    expect(
      telegramDocumentImage({ file_id: "doc2", mime_type: "application/pdf", file_size: 10 }),
    ).toBeNull();
  });

  test("leitura normaliza sem chutar categoria nem pagamento", async () => {
    const { normalizeTelegramReceiptDraft } = await import(
      "../src/lib/finance-telegram.server"
    );
    const draft = normalizeTelegramReceiptDraft(
      {
        intent: "record_expense",
        summary: "Mercado Central",
        amountCents: 4590,
        categoryId: "categoria-inventada",
        categoryName: "Inexistente",
        date: "2026-12-26",
        paymentMethod: "pix",
      },
      categories as any,
      "",
    );
    expect(draft?.amountCents).toBe(4590);
    expect(draft?.categoryId).toBeNull();
    expect(draft?.paymentMethod).toBeNull();
    expect(
      normalizeTelegramReceiptDraft({ intent: "unknown" }, categories as any, ""),
    ).toBeNull();
    const comLegenda = normalizeTelegramReceiptDraft(
      { intent: "record_expense", summary: "Escola", amountCents: 2000, categoryName: "Educação" },
      categories as any,
      "paguei no pix",
    );
    expect(comLegenda?.categoryName).toBe("Educação");
    expect(comLegenda?.paymentMethod).toBe("pix");
  });

  test("foto de chat vinculado vira pergunta de pagamento, sem salvar", async () => {
    const { handleFinanceTelegram } = await import("../src/lib/finance-telegram.server");
    let downloaded = false;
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
      rpc: async (name: string) =>
        name === "consume_ai_credit"
          ? { data: true, error: null }
          : { data: null, error: null },
    };
    const result = await handleFinanceTelegram({
      db,
      chatId: 123,
      message: "",
      image: { fileId: "foto1", mimeType: "image/jpeg", fileSize: 1000 },
      downloadImage: async () => {
        downloaded = true;
        return "data:image/jpeg;base64,AAAA";
      },
      interpretReceipt: async ({ categories: cats }: any) => ({
        intent: "record_expense",
        type: "despesa",
        summary: "Escola",
        amountCents: 2000,
        categoryId: cats[0].id,
        categoryName: "Educação",
        paymentStatus: "paid",
        date: "2026-12-26",
        paymentMethod: null,
        channel: "telegram",
      }),
    });
    expect(downloaded).toBe(true);
    expect(result.reply).toContain("Li o comprovante");
    expect(result.reply).toContain("Como essa movimentação foi paga?");
  });

  test("foto de chat sem vínculo não baixa nada", async () => {
    const { handleFinanceTelegram } = await import("../src/lib/finance-telegram.server");
    let downloaded = false;
    const chain = (): any => {
      const c: any = {};
      for (const m of ["select", "eq", "neq", "in", "gte", "order", "limit", "update", "upsert", "insert"])
        c[m] = () => c;
      c.maybeSingle = async () => ({ data: null, error: null });
      c.then = (resolve: any) => resolve({ data: [], error: null });
      return c;
    };
    const db: any = { from: () => chain(), rpc: async () => ({ data: null, error: null }) };
    const result = await handleFinanceTelegram({
      db,
      chatId: 999,
      message: "",
      image: { fileId: "foto1", mimeType: "image/jpeg", fileSize: 1000 },
      downloadImage: async () => {
        downloaded = true;
        return "data:image/jpeg;base64,AAAA";
      },
    });
    expect(downloaded).toBe(false);
    expect(result.reply).toContain("vincule sua conta");
  });
});

describe("memória de lançamento confirmado no Telegram", () => {
  test("novo comprovante do mesmo nome reutiliza categoria e Pix, mas exige confirmar", async () => {
    const { handleFinanceTelegram } = await import("../src/lib/finance-telegram.server");
    let transactionInserts = 0;
    let pendingDraft: any = null;
    const chain = (table: string): any => {
      const c: any = {};
      for (const m of ["select", "eq", "neq", "in", "gte", "order", "limit", "update", "ilike"])
        c[m] = () => c;
      c.insert = () => { if (table === "fin_lancamento") transactionInserts++; return c; };
      c.upsert = (data: any) => { if (table === "marcia_ai_command") pendingDraft = data; return c; };
      c.maybeSingle = async () => table === "fin_telegram_identity"
        ? {data:{id:"i1",company_id:"comp1",user_id:"user1",active:true},error:null} : {data:null,error:null};
      c.then = (resolve: any) => resolve({
        data: table === "fin_categoria"
          ? [{id:categories[0].id,nome:"Educação",tipo:"despesa",cor:null}]
          : table === "fin_lancamento"
            ? [{id:"old",descricao:"Escola",categoria_id:categories[0].id,tipo:"despesa",forma_pagamento:"pix",status:"pago"}]
            : [],
        error:null,
      });
      return c;
    };
    const db = {from: (table: string) => chain(table),
      rpc: async (name: string) => ({data:name === "consume_ai_credit" ? true : null,error:null})};
    const result = await handleFinanceTelegram({
      db, chatId:123, message:"",
      image:{fileId:"foto",mimeType:"image/jpeg",fileSize:1000},
      downloadImage:async () => "data:image/jpeg;base64,AAAA",
      interpretReceipt:async () => ({
        intent:"record_expense",type:"despesa",summary:"Escola",amountCents:2500,
        categoryId:null,categoryName:null,paymentStatus:"paid",date:"2027-01-01",
        paymentMethod:null,channel:"telegram",
      }),
    } as any);
    expect(result.reply).toContain("CONFIRMAR");
    expect(result.reply).toContain("Educação");
    expect(result.reply).toContain("pix");
    expect(pendingDraft.status).toBe("ready");
    expect(pendingDraft.draft.amountCents).toBe(2500);
    expect(pendingDraft.draft.date).toBe("2027-01-01");
    expect(transactionInserts).toBe(0);
  });
});
