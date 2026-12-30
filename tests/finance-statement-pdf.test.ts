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
