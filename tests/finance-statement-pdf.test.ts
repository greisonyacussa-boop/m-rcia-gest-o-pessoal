import { expect, test } from "bun:test";
import { detectStatementDocument, parseStatementPdfText } from "../src/lib/finance-statement-pdf";
import { buildStatementReview } from "../src/lib/finance-statement-import";

test("extrato fictício com saldo, Pix e farmácia", () => {
 const source = "C6 Bank\nExtrato da conta\nSaldo inicial R$ 100,00\n01/12/2026 PIX RECEBIDO EMPRESA +200,00\n02/12/2026 PIX ENVIADO FARMACIA -25,00\nSaldo final R$ 275,00";
 expect(detectStatementDocument(source)).toMatchObject({kind:"conta",bank:"C6 Bank"});
 const document = parseStatementPdfText(source,"conta");
 expect(document.opening).toBe(10000);
 expect(document.closing).toBe(27500);
 expect(document.skipped).toBe(0);
 const rows = buildStatementReview({text:document.text,kind:"conta",categories:[{id:"farmacia",name:"Farmácia",type:"despesa"}]});
 expect(rows.map(r=>[r.type,r.amountCents])).toEqual([["receita",20000],["despesa",2500]]);
 expect(rows[1].categoryId).toBe("farmacia");
});
test("fatura positiva, estorno, parcela e linha ambígua", () => {
 const document = parseStatementPdfText("Fatura do cartão\nCartão final 1234\n01/12/2026 MERCADO 54,90\n02/12/2026 LOJA 02/06 150,00\n03/12/2026 ESTORNO LOJA -20,00\n04/12/2026 OUTRA 50,00 100,00","cartao");
 const rows=buildStatementReview({text:document.text,kind:"cartao",categories:[]});
 expect(rows.map(r=>r.type)).toEqual(["despesa","despesa","receita"]);
 expect(rows[1].installment).toEqual({number:2,total:6});
 expect(document.skipped).toBe(1);
});
test("sem direção bancária, não adivinhar", () => {
 expect(parseStatementPdfText("01/12/2026 UNKNOWN 123,00","conta").skipped).toBe(1);
});

test("fatura com meses em português, e parcela após o valor", () => {
 const document = parseStatementPdfText("Fatura do cartão\nDezembro de 2026\n01 DEZ MERCADO R$ 54,90\n02/dez LOJA R$ 150,00 Parcela 2/6\n03 de dezembro ESTORNO LOJA -20,00\n04 DEZ 2026 Vencimento R$ 184,90","cartao");
 const rows = buildStatementReview({text:document.text,kind:"cartao",categories:[]});
 expect(rows.map(r=>[r.date,r.type,r.amountCents])).toEqual([["2026-12-01","despesa",5490],["2026-12-02","despesa",15000],["2026-12-03","receita",2000]]);
 expect(rows[1].installment).toEqual({number:2,total:6});
 expect(document.skipped).toBe(0);
});
test("não adivinha ano ausente, valor ambíguo ou soma parcelas de faturas futuras", () => {
 expect(parseStatementPdfText("01 dez LOJA 20,00","cartao").skipped).toBe(1);
 const document = parseStatementPdfText("Fatura dezembro 2026\n01 dez LOJA 20,00\n02 dez OUTRA 30,00 60,00\nParcelas futuras\n03 dez LOJA 40,00","cartao");
 const rows = buildStatementReview({text:document.text,kind:"cartao",categories:[]});
 expect(rows.map(r=>r.amountCents)).toEqual([2000]);
 expect(document.skipped).toBe(1);
 expect(document.warnings.length).toBe(2);
});

test("pagamento recebido na fatura não vira nova compra nem receita", () => {
 const document = parseStatementPdfText("Fatura 2026\n01 dez PAGAMENTO RECEBIDO 150,00\n02 dez MERCADO 54,90","cartao");
 const rows = buildStatementReview({text:document.text,kind:"cartao",categories:[]});
 expect(rows[0].isCardBillPayment).toBe(true);
 expect(rows[0].selected).toBe(false);
 expect(rows[1].selected).toBe(true);
});
