import { describe, expect, test } from "bun:test";
import {
  applyStatementCategoryAnswer,
  buildStatementReview,
  cleanStatementDescription,
  parseStatementAmountCents,
  parseStatementDate,
  statementSelectedTotals,
  statementImportKeyBatches,
  statementDedupePayload,
  uncertainStatementGroups,
} from "../src/lib/finance-statement-import";
import { buildLearnedFinanceCategories } from "../src/lib/finance-local-parse";

const categories = [
  { id: "cat-mercado", name: "Mercado", type: "despesa" as const },
  { id: "cat-ifood", name: "Ifood", type: "despesa" as const },
  { id: "cat-saude", name: "Saúde", type: "despesa" as const },
  { id: "cat-transporte", name: "Transporte", type: "despesa" as const },
  { id: "cat-salario", name: "Salário", type: "receita" as const },
  { id: "cat-outros", name: "Outros", type: "despesa" as const },
];

const ofxConta = `OFXHEADER:100
DATA:OFXSGML
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261210<TRNAMT>-150.00<FITID>abc1<MEMO>PIX ENVIADO - DROGARIA SAO PAULO</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261211<TRNAMT>3200.00<FITID>abc2<MEMO>PIX RECEBIDO - EMPRESA XYZ</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261212<TRNAMT>-2000.00<FITID>abc3<MEMO>PGTO FAT CARTAO C6</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261213<TRNAMT>-50.00<FITID>abc4<MEMO>COMPRA CARTAO IFOOD</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

const csvCartao = [
  "Data;Descrição;Valor",
  "10/12/2026;SUPERMERCADO BOM PRECO;-1.234,56",
  "11/12/2026;POSTO SHELL;-200,00",
  "12/12/2026;LOJA DESCONHECIDA XYZ;-89,90",
  "13/12/2026;LOJA DESCONHECIDA XYZ;-45,00",
  "14/12/2026;ESTORNO LOJA;30,00",
].join("\n");

describe("importação de extrato OFX/CSV", () => {
  test("valores e datas pt-BR e OFX", () => {
    expect(parseStatementAmountCents("-1.234,56")).toBe(-123456);
    expect(parseStatementAmountCents("3200.00")).toBe(320000);
    expect(parseStatementAmountCents("(50,00)")).toBe(-5000);
    expect(parseStatementDate("10/12/2026")).toBe("2026-12-10");
    expect(parseStatementDate("20261210")).toBe("2026-12-10");
    expect(parseStatementDate("31/02/2026")).toBeNull();
  });

  test("descrição limpa vira pessoa/estabelecimento", () => {
    expect(cleanStatementDescription("PIX ENVIADO - JOAO SILVA")).toBe("Joao Silva");
    expect(cleanStatementDescription("COMPRA CARTAO IFOOD")).toBe("Ifood");
  });

  test("OFX conta: categoria óbvia, Pix recebido = Salário, fatura não duplica", () => {
    const rows = buildStatementReview({ text: ofxConta, kind: "conta", categories });
    expect(rows).toHaveLength(4);
    expect(rows[0].categoryId).toBe("cat-saude");
    expect(rows[0].cleanDescription).toBe("Drogaria Sao Paulo");
    expect(rows[1].type).toBe("receita");
    expect(rows[1].categoryId).toBe("cat-salario");
    expect(rows[1].categorySource).toBe("pix-salario");
    expect(rows[2].isCardBillPayment).toBe(true);
    expect(rows[2].selected).toBe(false);
    // Categoria personalizada do dono vence o mapa: Ifood é lanche.
    expect(rows[3].categoryId).toBe("cat-ifood");
    const totals = statementSelectedTotals(rows);
    expect(totals.count).toBe(3);
    expect(totals.cardBillCount).toBe(1);
  });

  test("CSV cartão: mapa óbvio, grupo incerto agrupado e resposta vale para todas", () => {
    const rows = buildStatementReview({ text: csvCartao, kind: "cartao", categories });
    expect(rows[0].categoryId).toBe("cat-mercado");
    expect(rows[0].amountCents).toBe(123456);
    expect(rows[0].paymentMethod).toBe("cartao");
    expect(rows[1].categoryId).toBe("cat-transporte");

    const groups = uncertainStatementGroups(rows);
    const loja = groups.find((group) => group.label.includes("Loja Desconhecida"));
    expect(loja?.rowIds).toHaveLength(2);
    expect(loja?.totalCents).toBe(13490);

    const answered = applyStatementCategoryAnswer(rows, loja!.key, "cat-outros");
    expect(answered.rows.filter((row) => row.categoryId === "cat-outros")).toHaveLength(2);
    expect(answered.learned?.description).toBe("Loja Desconhecida Xyz");

    // Aprendizado gravado no histórico: próxima importação já sabe.
    const learned = buildLearnedFinanceCategories([
      { description: "Loja Desconhecida Xyz", categoryId: "cat-outros", type: "despesa" },
    ]);
    const again = buildStatementReview({ text: csvCartao, kind: "cartao", categories, learned });
    expect(again[2].categoryId).toBe("cat-outros");
    expect(again[2].categorySource).toBe("aprendizado");
  });

  test("duplicidade contra lançamento existente e reimportação", () => {
    const rows = buildStatementReview({
      text: ofxConta,
      kind: "conta",
      categories,
      existing: [
        {
          date: "2026-12-13",
          amountCents: 5000,
          type: "despesa",
          description: "Ifood",
          importKey: null,
        },
        {
          date: "2026-12-10",
          amountCents: 15000,
          type: "despesa",
          description: "Drogaria Sao Paulo",
          importKey: "extrato:conta:banco:abc1",
        },
      ],
    });
    expect(rows[0].duplicate).toBe(true);
    expect(rows[0].selected).toBe(false);
    expect(rows[3].duplicate).toBe(true);
    expect(rows[1].duplicate).toBe(false);
  });

  test("CSV sem cabeçalho e com crédito/débito separados", () => {
    const semCabecalho = buildStatementReview({
      text: "10/12/2026;DROGARIA CENTRAL;-80,00",
      kind: "conta",
      categories,
    });
    expect(semCabecalho[0].categoryId).toBe("cat-saude");

    const creditoDebito = buildStatementReview({
      text: [
        "Data,Histórico,Crédito,Débito",
        "10/12/2026,PIX RECEBIDO CLIENTE,\"500,00\",",
        "11/12/2026,SUPERMERCADO,,\"100,00\"",
      ].join("\n"),
      kind: "conta",
      categories,
    });
    expect(creditoDebito[0].type).toBe("receita");
    expect(creditoDebito[0].amountCents).toBe(50000);
    expect(creditoDebito[1].type).toBe("despesa");
    expect(creditoDebito[1].categoryId).toBe("cat-mercado");
  });
});

test("conciliação mensal: registros manuais anteriores e novos após dia 17", () => {
  const text = "Data;Descrição;Valor\n01/12/2026;SAÍDA PIX PIX ENVIADO PARA FARMACIA CENTRAL;-55,00\n15/12/2026;PIX ENVIADO JOAO SILVA;-80,00\n15/12/2026;PIX ENVIADO MARIA SILVA;-80,00\n20/12/2026;SUPERMERCADO;-90,00";
  const rows = buildStatementReview({text,kind:"conta",categories,accountId:"conta1",existing:[
    {id:"a",date:"2026-12-01",type:"despesa",description:"Farmácia Central",amountCents:5500,accountId:"conta1",kind:"conta"},
    {id:"b",date:"2026-12-15",type:"despesa",description:"João Silva",amountCents:8000,accountId:"conta1",kind:"conta"},
    {id:"c",date:"2026-12-20",type:"despesa",description:"Supermercado",amountCents:9000,accountId:"conta2",kind:"conta"}
  ]});
  expect(rows.map(x=>x.selected)).toEqual([false,false,true,true]);
  expect(rows[0].matchedEntryId).toBe("a");
  expect(rows[1].matchedEntryId).toBe("b");
});
test("mesmo dia e valor com nome manual diferente fica para revisão", () => {
  const rows = buildStatementReview({text:"Data;Descrição;Valor\n16/12/2026;PIX ENVIADO LOJA XYZ;-100,00",kind:"conta",categories,existing:[{id:"registro",date:"2026-12-16",type:"despesa",description:"Presente",amountCents:10000}]});
  expect(rows[0].duplicateKind).toBe("possible");
  expect(rows[0].selected).toBe(false);
  expect(rows[0].matchedDescription).toBe("Presente");
});

test("270 chaves de importação não extrapolam tamanho da URL", () => {
  const keys = Array.from({length:270}, (_,i)=>"extrato:conta:2026-12-15:despesa:1000:empresa muito longa estabelecimento " + i);
  const batches = statementImportKeyBatches(keys);
  expect(batches.length).toBeGreaterThan(1);
  expect(batches.flat()).toEqual(keys);
  for (const batch of batches) expect(batch.reduce((size,key)=>size+encodeURIComponent(key).length+8,0)).toBeLessThanOrEqual(2400);
});

test("chave de origem não confunde contas diferentes após edição da conta", () => {
  const rows = buildStatementReview({ text: ofxConta, kind: "conta", categories, accountId: "conta2", existing: [{
    date: "2026-12-10", amountCents: 15000, type: "despesa", description: "Drogaria Sao Paulo",
    importKey: "extrato:conta:banco:abc1", kind: "conta", accountId: "conta2", sourceAccountId: "conta1",
  }] });
  expect(rows[0].duplicate).toBe(false);
});

test("impressão digital tem escopo de origem e independe da categoria escolhida", () => {
  const row = { date: "2026-12-10", type: "despesa", amountCents: 100, description: "Farmácia", cleanDescription: "Farmácia", bankId: "ABC" };
  expect(statementDedupePayload("conta", "A", row)).not.toBe(statementDedupePayload("conta", "B", row));
  expect(statementDedupePayload("cartao", null, {...row, sourceCardLast4: "1111"})).not.toBe(statementDedupePayload("cartao", null, {...row, sourceCardLast4: "2222"}));
  expect(statementDedupePayload("conta", "A", row)).toBe(statementDedupePayload("conta", "A", {...row, cleanDescription: "Outra descrição"}));
});
