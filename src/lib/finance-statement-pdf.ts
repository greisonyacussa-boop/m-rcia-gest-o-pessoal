import { isStatementCardPayment, parseStatementAmountCents, parseStatementDate, type StatementKind } from "./finance-statement-import";

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const DATE = /^\s*(\d{1,2}[/\-]\d{1,2}(?:[/\-]\d{2,4})?|\d{4}-\d{2}-\d{2})\s+/;
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const CARD_DATE = /^\s*(\d{1,2})\s*(?:[/-]\s*|\s+(?:de\s+)?)(jan(?:eiro)?|fev(?:ereiro)?|mar(?:ço|co)?|abr(?:il)?|mai(?:o)?|jun(?:ho)?|jul(?:ho)?|ago(?:sto)?|set(?:embro)?|out(?:ubro)?|nov(?:embro)?|dez(?:embro)?)\.?(?:[/-]\s*(20\d{2}|\d{2})|\s+(?:de\s+)?(20\d{2}))?(?=\s|$)\s+/i;
// A single trailing parcel marker is metadata, not a second purchase or an amount.
const CARD_PARCEL_SUFFIX = /^(?:[-–—]\s*)?(?:parcela\s*)?(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})$/i;
const MONEY = /(?:^|\s)([-+]?\s*(?:R\$\s*)?\(?\d{1,3}(?:\.\d{3})*,\d{2}\)?-?|[-+]?\s*(?:R\$\s*)?\d+,\d{2})(?:\s*([CD]))?(?=\s|$)/gi;
const BANKS = [/\bc6\s*(?:bank|black)\b|\bbanco c6\b/i, /\bnubank\b|\bnu pagamentos\b/i, /\bitau\b/i, /\bbradesco\b/i, /\bsantander\b/i, /\bbanco do brasil\b/i, /\bcaixa economica\b/i, /\bbanco inter\b/i, /\bpicpay\b/i, /\bmercado pago\b/i];
const BANK_NAMES = ["C6 Bank", "Nubank", "Itaú", "Bradesco", "Santander", "Banco do Brasil", "Caixa", "Inter", "PicPay", "Mercado Pago"];

export function detectStatementDocument(text: string) {
  const normalized = fold(text);
  const kind: StatementKind | null = /<ccstmtrs>|\bfatura (?:do |de )?cartao\b|\bfatura (?:de |do )?credito\b|\blancamentos da fatura\b|\btotal da fatura\b|\btransacoes do cartao principal\b/.test(normalized)
    ? "cartao" : /<stmtrs>|\bextrato (?:da |de )?conta\b|\bextrato bancario\b|\bsaldo inicial\b|\bsaldo anterior\b/.test(normalized) ? "conta" : null;
  const bankIndex = BANKS.findIndex((re) => re.test(normalized));
  const c6Cards = bankIndex === 0 ? [...new Set([...normalized.matchAll(/\bc6\s+[^\n]{0,60}?\bfinal\s+(\d{4})\b/g)].map(m => m[1]))] : [];
  return { kind, bank: bankIndex < 0 ? null : BANK_NAMES[bankIndex], cardLast4: c6Cards.length > 1 ? null : c6Cards[0] || normalized.match(/(?:cartao\s+(?:final|terminado em)|final do cartao)\s*[:*•-]*\s*(\d{4})\b/)?.[1] || null, cardLast4s: c6Cards };
}

// C6 prints DD MMM without a year, but repeats the cutoff (e.g. 18/12/26) and due month.
function c6InvoiceDates(text: string, fileName?: string) {
  const normalized = fold(text).replace(/\s+/g, " ");
  const cutoffRaw = normalized.match(/transacoes\s+feitas\s+ate\s+(\d{1,2}\/\d{1,2}\/\d{2,4})\b/)?.[1];
  const cutoff = cutoffRaw ? parseStatementDate(cutoffRaw) : null;
  const filenameDate = fileName?.match(/^fatura[_ -](20\d{2}-\d{2}-\d{2})(?:[ _.(]|$)/i)?.[1];
  const fileDue = filenameDate && parseStatementDate(filenameDate) === filenameDate ? filenameDate : null;
  const dueText = normalized.match(/(?:data do )?vencimento\s*:\s*(\d{1,2})\s+de\s+([a-z]+)/);
  const month = dueText ? MONTHS.indexOf(dueText[2].slice(0, 3)) + 1 : 0;
  let due: string | null = null;
  if (cutoff && dueText && month > 0) {
    const year = +cutoff.slice(0, 4) + (month < +cutoff.slice(5, 7) ? 1 : 0);
    due = parseStatementDate(dueText[1] + "/" + month + "/" + year);
    if (due && (due < cutoff || Date.parse(due) - Date.parse(cutoff) > 45 * 86400000)) due = null;
  } else if (fileDue && (!dueText || (+fileDue.slice(8, 10) === +dueText[1] && +fileDue.slice(5, 7) === month))) due = fileDue;
  if (!due && fileDue && !dueText && cutoff && fileDue >= cutoff && Date.parse(fileDue) - Date.parse(cutoff) <= 45 * 86400000) due = fileDue;
  if (fileDue && due && fileDue !== due) due = null;
  const total = normalized.match(/valor da fatura\s*:\s*r\$\s*(\d[\d.]*,\d{2})/);
  return { cutoff, due, invoiceTotalCents: total ? parseStatementAmountCents(total[1]) : null };
}
function shiftMonth(date: string, count: number) {
  const d = new Date(date + "T12:00:00Z"), day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + count);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}
function c6PurchaseDates(partial: string, cutoff: string, installment: number) {
  const anchor = shiftMonth(cutoff, -(installment - 1));
  const year = +anchor.slice(0, 4);
  let purchaseDate = parseStatementDate(partial + "/" + year);
  if (purchaseDate && shiftMonth(purchaseDate, installment - 1) > cutoff) purchaseDate = parseStatementDate(partial + "/" + (year - 1));
  if (!purchaseDate) return null;
  const date = shiftMonth(purchaseDate, installment - 1);
  // A numbered installment should fall near this cutoff, not a year before it.
  if (date > cutoff || (installment > 1 && Date.parse(cutoff) - Date.parse(date) > 62 * 86400000)) return null;
  return { date, purchaseDate };
}
/** Conservative conversion of text-layer PDF rows. No OCR or guessed unsigned bank values. */
export function parseStatementPdfText(text: string, kind: StatementKind, fileName?: string) {
  const isC6 = kind === "cartao" && detectStatementDocument(text).bank === "C6 Bank" &&
    /transacoes do cartao|transacoes feitas ate|valor da fatura|subtotal deste cartao/.test(fold(text));
  const invoice = isC6 ? c6InvoiceDates(text, fileName) : null;
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const csv = [isC6 ? "Data;Descrição;Valor;VencimentoFatura;DataCompra;FinalCartao" : "Data;Descrição;Valor"];
  let cardLast4 = "";
  let c6Transactions = false;

  const warnings: string[] = [];
  const skippedLines: string[] = [];
  let skipped = 0;
  let opening: number | null = null;
  let closing: number | null = null;
  const years = [...new Set(text.match(/\b20\d{2}\b/g) || [])];
  let futureSection = false;
  let ignoredFuture = false;
  for (const rawLine of lines) {
    const line = isC6 ? rawLine.replace(/^[\s□☐☑☒■▪▫•\uFFFD\uE000-\uF8FF]+/u, "") : rawLine;
    const normalized = fold(line);
    if (isC6) {
      const cardHeader = normalized.match(/^c6\s+[^\n]{0,60}?\bfinal\s+(\d{4})\b/);
      if (cardHeader) { cardLast4 = cardHeader[1]; c6Transactions = true; continue; }
      if (/^transacoes (?:do|dos|de) cart(?:ao|oes)\b/.test(normalized)) { futureSection = false; c6Transactions = true; continue; }
    }
    if (kind === "cartao") {
      if (/^(?:compras|parcelas|lancamentos)\s+(?:futuras?|futuros?|das proximas faturas|a vencer)|^proximas faturas\b/.test(normalized)) futureSection = true;
      if (/^(?:compras|lancamentos|movimentacoes)\s+(?:desta fatura|do periodo|no periodo|atuais)\b/.test(normalized)) futureSection = false;
      if (futureSection) { ignoredFuture = true; continue; }
    }
    const amounts = [...line.matchAll(MONEY)];
    const summary = normalized.match(/^saldo\s+(inicial|anterior|final|atual)\b/);
    if (summary && amounts.length === 1) {
      const amount = parseStatementAmountCents(amounts[0][1]);
      const cents = amount === null && /0,00/.test(amounts[0][1]) ? 0 : amount;
      if (summary[1] === "inicial" || summary[1] === "anterior") opening = cents;
      else closing = cents;
      continue;
    }
    if (isC6 && !c6Transactions) continue;
    const cardDate = kind === "cartao" ? line.match(CARD_DATE) : null;
    const dateMatch = cardDate || line.match(DATE);
    if (!dateMatch) continue;
    if (/\b(saldo (?:do dia|anterior|inicial|final)|total da fatura|total de lancamentos)\b/.test(normalized)) continue;
    const dateText = cardDate
      ? cardDate[1] + "/" + (MONTHS.indexOf(fold(cardDate[2]).slice(0, 3)) + 1) + (cardDate[3] || cardDate[4] ? "/" + (cardDate[3] || cardDate[4]) : "")
      : dateMatch[1];
    const completeDate = /^\d{1,2}[/\-]\d{1,2}$/.test(dateText) && years.length === 1 ? dateText + "/" + years[0] : dateText;
    let date = parseStatementDate(completeDate);
    let purchaseDate = date;
    let rest = line.slice(dateMatch[0].length);
    if (isC6) {
      // PDF text layer may include the icon and a USD amount + exchange rate. Neither is a BRL charge.
      rest = rest.replace(/^[\s□☐☑☒■▪▫•\uFFFD\uE000-\uF8FF]+/u, "");
      rest = rest.replace(/\bUSD\s+\d[\d.]*,\d{2}\s*\|\s*Cota[cç][aã]o\s+USD\s*:\s*R\$\s*\d[\d.]*,\d{2}(?=\s+[-+()R$0-9])/i, "");
    }
    if (kind === "cartao" && /^(?:vencimento|fechamento|limite disponivel|pagamento minimo|total a pagar|saldo da fatura)\b/.test(fold(rest))) continue;
    const values = [...rest.matchAll(MONEY)];
    if ((!date && !isC6) || values.length !== 1) { skipped++; skippedLines.push(line); continue; }
    const match = values[0];
    let desc = rest.slice(0, match.index).trim();
    let trailing = rest.slice((match.index || 0) + match[0].length).trim();
    if (kind === "cartao" && desc && trailing) {
      const parcel = trailing.match(CARD_PARCEL_SUFFIX);
      if (parcel && +parcel[1] > 0 && +parcel[2] > 1 && +parcel[1] <= +parcel[2]) {
        desc += (isC6 ? " - Parcela " : " ") + +parcel[1] + "/" + +parcel[2];
        trailing = "";
      }
    }
    if (!desc || trailing) { skipped++; skippedLines.push(line); continue; }
    if (isC6) {
      if (!invoice?.due) { skipped++; skippedLines.push(line); continue; }
      const parcel = fold(desc).match(/\bparcela\s*(\d{1,2})\s*\/\s*(\d{1,2})\b/);
      const number = parcel && +parcel[1] >= 1 && +parcel[1] <= +parcel[2] ? +parcel[1] : 1;
      if (/^\d{1,2}[/\-]\d{1,2}$/.test(dateText)) {
        const dates = c6PurchaseDates(dateText, invoice.cutoff || invoice.due, number);
        date = dates?.date || null;
        purchaseDate = dates?.purchaseDate || null;
      } else if (date) date = shiftMonth(date, number - 1);
      if (!date || date > (invoice.cutoff || invoice.due)) { skipped++; skippedLines.push(line); continue; }
    }
    const parsed = parseStatementAmountCents(match[1].replace(/\s+/g, ""));
    if (parsed === null) { skipped++; skippedLines.push(line); continue; }
    const explicit = /[-+()]/.test(match[1]) || Boolean(match[2]);
    const credit = /\b(pix recebido|transferencia recebida|deposito|credito recebido|rendimento|resgate|estorno|reembolso)\b/.test(fold(desc));
    const debit = /\b(pix enviado|transferencia enviada|pagamento|pgto|compra|saque|tarifa|aplicacao|debito)\b/.test(fold(desc));
    let signed: number;
    if (match[2]) signed = match[2].toUpperCase() === "D" ? -Math.abs(parsed) : Math.abs(parsed);
    else if (kind === "cartao") signed = credit || parsed < 0 || isStatementCardPayment(desc) ? Math.abs(parsed) : -Math.abs(parsed);
    else if (explicit) signed = parsed;
    else if (credit !== debit) signed = credit ? Math.abs(parsed) : -Math.abs(parsed);
    else { skipped++; skippedLines.push(line); continue; }
    csv.push(date + ';"' + desc.replace(/"/g, '""') + '";' + (signed / 100).toFixed(2) +
      (isC6 ? ";" + invoice!.due + ";" + (purchaseDate || "") + ";" + cardLast4 : ""));
  }
  if (isC6 && !invoice?.due) warnings.push("Não consegui confirmar o vencimento da fatura C6. Use o PDF completo com o nome original do banco.");
  if (isC6 && invoice?.due && !invoice.cutoff) warnings.push("O vencimento veio do nome do PDF; confira as datas das compras e parcelas.");
  if (ignoredFuture) warnings.push("Seção de parcelas futuras ignorada para não somar valores de outras faturas neste mês.");
  if (skipped) warnings.push(skipped + " linha(s) com data não puderam ser interpretadas com segurança. Compare com o original antes de importar.");
  if (csv.length === 1) warnings.push("Nenhum lançamento reconhecido. PDFs digitalizados ou formatos diferentes podem exigir exportação OFX/CSV.");
  return { text: csv.join("\n"), warnings, opening, closing, skipped, skippedLines, invoiceDate: invoice?.due || null, invoiceTotalCents: invoice?.invoiceTotalCents ?? null };
}
