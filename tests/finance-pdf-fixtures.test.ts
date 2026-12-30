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
