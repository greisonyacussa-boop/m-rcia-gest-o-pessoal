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

test("C6: virada do ano, valores iguais em cartões diferentes, e crédito sem par não é renda", () => {
 const source = "C6BANK\nVencimento: 05 de Janeiro\nValor da fatura: R$ 40,00\nTransações do cartão principal\ntransações feitas até 29/12/26\nC6 Black Final 1111\n☐ 20 dez LOJA A 20,00\nC6 Black Final 2222\n20 dez LOJA A 20,00\n21 dez LOJA B - Estorno 5,00";
 const document = parseStatementPdfText(source,"cartao","fatura_2027-01-05.pdf");
 expect(document.invoiceDate).toBe("2027-01-05");
 const rows = buildStatementReview({text:document.text,kind:"cartao",categories:[]});
 expect(rows.map(r=>r.date)).toEqual(["2026-12-20","2026-12-20","2026-12-21"]);
 expect(rows.map(r=>r.selected)).toEqual([true,true,false]);
 expect(rows[2].cardExclusion).toBe("refund");
});
test("C6: nome do arquivo divergente do vencimento não libera compras", () => {
 const source="C6BANK\nVencimento: 25 de Dezembro\nValor da fatura: R$ 40,00\nTransações do cartão principal\ntransações feitas até 18/12/26\n01 dez LOJA 40,00";
 const document=parseStatementPdfText(source,"cartao","fatura_2027-01-25.pdf");
 expect(document.invoiceDate).toBeNull();
 expect(buildStatementReview({text:document.text,kind:"cartao",categories:[]})).toHaveLength(0);
});
test("C6: não reutiliza parcela de uma fatura anterior", () => {
 const source="C6BANK\nVencimento: 25 de Dezembro\nValor da fatura: R$ 40,00\nTransações do cartão principal\ntransações feitas até 18/12/26\nC6 Black Final 1111\n18 jun LOJA - Parcela 6/10 40,00";
 const document=parseStatementPdfText(source,"cartao","fatura_2026-12-25.pdf");
 const rows=buildStatementReview({text:document.text,kind:"cartao",categories:[],existing:[{date:"2026-11-25",transactionDate:"2026-10-18",sourceCardLast4:"1111",type:"despesa",amountCents:4000,description:"Loja",importKey:"extrato:cartao:fatura:2026-11-25:1111:2026-06-18:despesa:4000:loja:5/10"}]});
 expect(rows[0].selected).toBe(true);
});

test("C6: outra compra de mesmo valor no mesmo mês não é duplicada só pelo vencimento", () => {
 const source="C6BANK\nVencimento: 25 de Dezembro\nValor da fatura: R$ 40,00\nTransações do cartão principal\ntransações feitas até 18/12/26\nC6 Black Final 1111\n10 dez LOJA 40,00";
 const document=parseStatementPdfText(source,"cartao","fatura_2026-12-25.pdf");
 const rows=buildStatementReview({text:document.text,kind:"cartao",categories:[],existing:[{date:"2026-12-25",transactionDate:"2026-12-09",sourceCardLast4:"1111",type:"despesa",amountCents:4000,description:"Loja",importKey:"extrato:cartao:fatura:2026-12-25:1111:2026-12-09:despesa:4000:loja:"}]});
 expect(rows[0].selected).toBe(true);
});
