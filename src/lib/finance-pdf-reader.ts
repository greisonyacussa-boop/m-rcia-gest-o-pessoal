/** Convert positioned PDF text to visual lines; exported to test the actual browser layout path. */
export function groupFinancePdfText(items: readonly ({ str: string; transform: readonly number[] } | object)[]): string {
  const rows: Array<{ y: number; items: Array<{ x: number; str: string }> }> = [];
  for (const item of items) {
    if (!("str" in item) || !("transform" in item) || typeof item.str !== "string" || !Array.isArray(item.transform) || !item.str.trim()) continue;
    const y = item.transform[5], x = item.transform[4];
    let row = rows.find((r) => Math.abs(r.y - y) <= 2);
    if (!row) { row = { y, items: [] }; rows.push(row); }
    row.items.push({ x, str: item.str });
  }
  return rows.sort((a,b) => b.y-a.y).map(r => r.items.sort((a,b) => a.x-b.x).map(t => t.str).join(" ")).join("\n");
}

/** Browser only. Neither the password nor PDF bytes are sent to a server or model. */
export async function readFinancePdf(file: File, password?: string): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), password });
  try {
    const doc = await task.promise;
    if (doc.numPages > 100) throw new Error("Divida o documento em arquivos de até 100 páginas.");
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      pages.push(groupFinancePdfText(content.items));
      page.cleanup();
    }
    return pages.join("\n");
  } finally {
    await task.destroy();
  }
}
