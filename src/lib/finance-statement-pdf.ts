import { parseStatementAmountCents, parseStatementDate, type StatementKind } from "./finance-statement-import";

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const DATE = /^\s*(\d{1,2}[/\-]\d{1,2}(?:[/\-]\d{2,4})?|\d{4}-\d{2}-\d{2})\s+/;
const MONEY = /(?:^|\s)([-+]?\s*(?:R\$\s*)?\(?\d{1,3}(?:\.\d{3})*,\d{2}\)?-?|[-+]?\s*(?:R\$\s*)?\d+,\d{2})(?:\s*([CD]))?(?=\s|$)/gi;
const BANKS = [/\bc6 bank\b|\bbanco c6\b/i, /\bnubank\b|\bnu pagamentos\b/i, /\bitau\b/i, /\bbradesco\b/i, /\bsantander\b/i, /\bbanco do brasil\b/i, /\bcaixa economica\b/i, /\bbanco inter\b/i, /\bpicpay\b/i, /\bmercado pago\b/i];
const BANK_NAMES = ["C6 Bank", "Nubank", "Itaú", "Bradesco", "Santander", "Banco do Brasil", "Caixa", "Inter", "PicPay", "Mercado Pago"];

export function detectStatementDocument(text: string) {
  const normalized = fold(text);
  const kind: StatementKind | null = /<ccstmtrs>|\bfatura (?:do |de )?cartao\b|\bfatura (?:de |do )?credito\b|\blancamentos da fatura\b|\btotal da fatura\b/.test(normalized)
    ? "cartao" : /<stmtrs>|\bextrato (?:da |de )?conta\b|\bextrato bancario\b|\bsaldo inicial\b|\bsaldo anterior\b/.test(normalized) ? "conta" : null;
  const bankIndex = BANKS.findIndex((re) => re.test(normalized));
  return { kind, bank: bankIndex < 0 ? null : BANK_NAMES[bankIndex], cardLast4: normalized.match(/(?:cartao\s+(?:final|terminado em)|final do cartao)\s*[:*•-]*\s*(\d{4})\b/)?.[1] || null };
}

/** Conservative conversion of text-layer PDF rows. No OCR or guessed unsigned bank values. */
export function parseStatementPdfText(text: string, kind: StatementKind) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const csv = ["Data;Descrição;Valor"];
  const warnings: string[] = [];
  const skippedLines: string[] = [];
  let skipped = 0;
  let opening: number | null = null;
  let closing: number | null = null;
  const years = [...new Set(text.match(/\b20\d{2}\b/g) || [])];
  for (const line of lines) {
    const normalized = fold(line);
    const amounts = [...line.matchAll(MONEY)];
    const summary = normalized.match(/^saldo\s+(inicial|anterior|final|atual)\b/);
    if (summary && amounts.length === 1) {
      const amount = parseStatementAmountCents(amounts[0][1]);
      const cents = amount === null && /0,00/.test(amounts[0][1]) ? 0 : amount;
      if (summary[1] === "inicial" || summary[1] === "anterior") opening = cents;
      else closing = cents;
      continue;
    }
    const dateMatch = line.match(DATE);
    if (!dateMatch) continue;
    if (/\b(saldo (?:do dia|anterior|inicial|final)|total da fatura|total de lancamentos)\b/.test(normalized)) continue;
    const dateText = dateMatch[1];
    const completeDate = /^\d{1,2}[/\-]\d{1,2}$/.test(dateText) && years.length === 1 ? dateText + "/" + years[0] : dateText;
    const date = parseStatementDate(completeDate);
    const rest = line.slice(dateMatch[0].length);
    const values = [...rest.matchAll(MONEY)];
    if (!date || values.length !== 1) { skipped++; skippedLines.push(line); continue; }
    const match = values[0];
    const desc = rest.slice(0, match.index).trim();
    const trailing = rest.slice((match.index || 0) + match[0].length).trim();
    if (!desc || trailing) { skipped++; skippedLines.push(line); continue; }
    const parsed = parseStatementAmountCents(match[1].replace(/\s+/g, ""));
    if (parsed === null) { skipped++; skippedLines.push(line); continue; }
    const explicit = /[-+()]/.test(match[1]) || Boolean(match[2]);
    const credit = /\b(pix recebido|transferencia recebida|deposito|credito recebido|rendimento|resgate|estorno|reembolso)\b/.test(fold(desc));
    const debit = /\b(pix enviado|transferencia enviada|pagamento|pgto|compra|saque|tarifa|aplicacao|debito)\b/.test(fold(desc));
    let signed: number;
    if (match[2]) signed = match[2].toUpperCase() === "D" ? -Math.abs(parsed) : Math.abs(parsed);
    else if (kind === "cartao") signed = credit || parsed < 0 ? Math.abs(parsed) : -Math.abs(parsed);
    else if (explicit) signed = parsed;
    else if (credit !== debit) signed = credit ? Math.abs(parsed) : -Math.abs(parsed);
    else { skipped++; skippedLines.push(line); continue; }
    csv.push(date + ';"' + desc.replace(/"/g, '""') + '";' + (signed / 100).toFixed(2));
  }
  if (skipped) warnings.push(skipped + " linha(s) com data não puderam ser interpretadas com segurança. Compare com o original antes de importar.");
  if (csv.length === 1) warnings.push("Nenhum lançamento reconhecido. PDFs digitalizados ou formatos diferentes podem exigir exportação OFX/CSV.");
  return { text: csv.join("\n"), warnings, opening, closing, skipped, skippedLines };
}
