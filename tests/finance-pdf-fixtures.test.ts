import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { parseStatementPdfText } from "../src/lib/finance-statement-pdf";
import { buildStatementReview } from "../src/lib/finance-statement-import";
async function extract(name: string, password?: string) {
  const data = new Uint8Array(await readFile(new URL("./fixtures/" + name, import.meta.url)));
  const task = getDocument({ data, password });
  try {
    const doc = await task.promise;
    const items = (await (await doc.getPage(1)).getTextContent()).items;
    return items.filter(item => "str" in item).map(item => "str" in item ? item.str : "").join("\n");
  } finally { await task.destroy(); }
}
test("PDF fictício normal e protegido têm as mesmas movimentações", async () => {
  const plain = await extract("extrato-ficticio.pdf");
  const decrypted = await extract("extrato-ficticio-protegido.pdf", "teste123");
  expect(decrypted).toBe(plain);
  const data = parseStatementPdfText(plain, "conta");
  expect(buildStatementReview({text:data.text,kind:"conta",categories:[]})).toHaveLength(2);
});
test("senha incorreta ou ausente não produz lançamentos", async () => {
  await expect(extract("extrato-ficticio-protegido.pdf", "errada")).rejects.toMatchObject({name:"PasswordException"});
  await expect(extract("extrato-ficticio-protegido.pdf")).rejects.toMatchObject({name:"PasswordException"});
});

test("AES-256 revisão 5 aceita senha com caracteres não ASCII", async () => {
  const plain = await extract("extrato-ficticio.pdf");
  expect(await extract("extrato-ficticio-aes-r5.pdf", "áéíóú123")).toBe(plain);
  await expect(extract("extrato-ficticio-aes-r5.pdf", "errada")).rejects.toMatchObject({name:"PasswordException"});
});

test("fatura fictícia C6 em PDF com duas páginas e colunas reais", async () => {
  const { groupFinancePdfText } = await import("../src/lib/finance-pdf-reader");
  const { detectStatementDocument } = await import("../src/lib/finance-statement-pdf");
  const { statementImportKey, statementSelectedTotals } = await import("../src/lib/finance-statement-import");
  const data = new Uint8Array(await readFile(new URL("./fixtures/fatura-c6-ficticia.pdf", import.meta.url)));
  const task = getDocument({ data });
  try {
    const pdf = await task.promise;
    const pages: string[] = [];
    for (let i=1; i<=pdf.numPages; i++) pages.push(groupFinancePdfText((await (await pdf.getPage(i)).getTextContent()).items));
    const source = pages.join("\n");
    expect(detectStatementDocument(source)).toMatchObject({kind:"cartao",bank:"C6 Bank",cardLast4s:["1111","2222"]});
    const converted = parseStatementPdfText(source,"cartao","fatura_2026-12-25 (2).pdf");
    expect(converted.invoiceDate).toBe("2026-12-25");
    expect(converted.invoiceTotalCents).toBe(16150);
    expect(converted.skipped).toBe(0);
    const categories = [{id:"saude",name:"Saúde",type:"despesa" as const}];
    const rows = buildStatementReview({text:converted.text,kind:"cartao",categories});
    expect(rows).toHaveLength(8);
    expect(rows[0]).toMatchObject({date:"2026-11-18",purchaseDate:"2026-06-18",invoiceDate:"2026-12-25",sourceCardLast4:"1111",installment:{number:6,total:10},cleanDescription:"Loja Exemplo"});
    expect(rows[1].cardExclusion).toBe("refunded-purchase");
    expect(rows[2].cardExclusion).toBe("refund");
    expect(rows[3].amountCents).toBe(2000);
    expect(rows[4].amountCents).toBe(150);
    expect(rows[5].isCardBillPayment).toBe(true);
    expect(rows[5].selected).toBe(false);
    expect(rows[6].categoryId).toBe("saude");
    expect(rows[7].categoryId).toBe("saude");
    expect(statementSelectedTotals(rows)).toMatchObject({count:5,incomeCents:0,expenseCents:16150});
    const existing = {date:"2026-12-25",type:"despesa",amountCents:7000,description:"Loja Exemplo",importKey:statementImportKey("cartao",rows[0])};
    expect(buildStatementReview({text:converted.text,kind:"cartao",categories,existing:[existing]})[0].duplicateKind).toBe("imported");
  } finally { await task.destroy(); }
});
