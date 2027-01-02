/**
 * Importação de extrato bancário OFX/CSV (conta e cartão separados).
 *
 * Parser determinístico, sem IA: lê o arquivo que o banco exporta
 * (ex.: C6, OFX ou CSV, sem senha/CPF), classifica cada linha com o mapa
 * óbvio + aprendizado do histórico (categorias personalizadas mandam),
 * marca duplicidade e pagamento de fatura, e devolve a revisão em lote.
 * Nada é salvo aqui: quem salva é a server function, depois da
 * confirmação do usuário na revisão.
 *
 * Aprendizado (pedido do dono em 26/12/2026): categoria que ela não
 * souber, ela pergunta na revisão agrupando linhas iguais/semelhantes
 * para responder uma vez só; a resposta vale para as linhas seguintes do
 * mesmo arquivo e, ao salvar com descrição limpa, entra no histórico —
 * no futuro, para a mesma pessoa/estabelecimento, ela já sabe e não
 * pergunta de novo.
 */
import {
  financeCategoryLearningKey,
  inferFinanceCategory,
  type LearnedFinanceCategory,
  type LocalFinanceCategory,
} from "./finance-local-parse";

export type StatementKind = "conta" | "cartao";

export type StatementRow = {
  /** Índice estável dentro do arquivo. */
  id: number;
  date: string; // YYYY-MM-DD
  /** Descrição original do banco. */
  description: string;
  /** Pessoa/estabelecimento limpo, é o que salva e alimenta o aprendizado. */
  cleanDescription: string;
  amountCents: number; // sempre positivo
  type: "receita" | "despesa";
  paymentMethod: string | null;
  bankId: string | null;
  isCardBillPayment: boolean;
  isPixReceived: boolean;
  categoryId: string | null;
  categorySource: "aprendizado" | "mapa" | "pix-salario" | "manual" | null;
  duplicate: boolean;
  duplicateReason: string | null;
  duplicateKind?: "imported" | "file" | "manual" | "possible";
  matchedEntryId?: string | null;
  matchedDescription?: string | null;
  matchedDate?: string | null;
  selected: boolean;
  learningKey: string;
  movementHint?: string;
  installment?: { number: number; total: number };
  invoiceDate?: string | null;
  purchaseDate?: string | null;
  sourceCardLast4?: string | null;
  cardExclusion?: "refund" | "refunded-purchase" | null;
};

export type ExistingFinanceEntry = {
  date: string;
  amountCents: number;
  type: string;
  description: string;
  importKey?: string | null;
  id?: string;
  paidDate?: string | null;
  accountId?: string | null;
  sourceAccountId?: string | null;
  kind?: StatementKind | null;
  status?: string | null;
  originalDescription?: string | null;
  transactionDate?: string | null;
  sourceCardLast4?: string | null;
};

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** Valor pt-BR ou internacional -> centavos com sinal. */
export function parseStatementAmountCents(raw: string): number | null {
  let text = String(raw || "").trim().replace(/r\$/gi, "").trim();
  if (!text) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  if (/^-/.test(text) || /-$/.test(text)) negative = true;
  text = text.replace(/[+-]/g, "").trim();
  if (!/^[\d.,]+$/.test(text)) return null;
  let normalized: string;
  if (text.includes(",")) {
    // 1.234,56 ou 1234,56
    normalized = text.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
    normalized = text.replace(/\./g, "");
  } else {
    normalized = text;
  }
  const value = Number(normalized);
  if (!Number.isFinite(value) || value === 0) return null;
  const cents = Math.round(value * 100);
  return negative ? -cents : cents;
}

/** Data dd/mm/aaaa, dd-mm-aaaa, aaaa-mm-dd ou OFX aaaammdd -> ISO. */
export function parseStatementDate(raw: string): string | null {
  const text = String(raw || "").trim();
  const ofx = text.match(/^(\d{4})(\d{2})(\d{2})/);
  const br = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  let year: number, month: number, day: number;
  if (iso) [, year, month, day] = iso.map(Number) as unknown as [string, number, number, number];
  else if (ofx) [, year, month, day] = ofx.map(Number) as unknown as [string, number, number, number];
  else if (br) {
    day = Number(br[1]);
    month = Number(br[2]);
    year = Number(br[3].length === 2 ? `20${br[3]}` : br[3]);
  } else return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;
  return date.toISOString().slice(0, 10);
}

const GENERIC_PREFIX =
  /^(pix\s+(enviado|recebido|enviada|recebida)|transferencia\s+(enviada|recebida)|ted\s+(enviada|recebida)|doc\s+(enviado|recebido)|compra\s+(no\s+)?(cartao|debito|credito)|pagamento\s+(de\s+)?(boleto|conta)|debito\s+automatico|saque|deposito|pagamento|compra|venda)\b[\s\-–—:]*/i;

/**
 * Limpa a descrição do banco para pessoa/estabelecimento:
 * "PIX ENVIADO - JOAO SILVA" -> "Joao Silva",
 * "COMPRA CARTAO IFOOD *RESTAURANTE" -> "Ifood Restaurante".
 * É essa descrição que salva e vira chave de aprendizado.
 */
export function cleanStatementDescription(raw: string): string {
  let text = String(raw || "").replace(/\s+/g, " ").trim();
  text = text.replace(GENERIC_PREFIX, "").trim();
  text = text
    .replace(/\b\d{2}\/\d{2}(\/\d{2,4})?\b/g, " ")
    .replace(/\b\d{6,}\b/g, " ") // códigos longos do banco
    .replace(/[*#]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—:.,]+|[\s\-–—:.,]+$/g, "")
    .trim();
  if (text.length < 3) text = String(raw || "").trim();
  const titled = text
    .toLowerCase()
    .replace(/(^|\s)\p{L}/gu, (letter) => letter.toUpperCase());
  return titled.slice(0, 240);
}

function detectPaymentMethod(raw: string, kind: StatementKind): string | null {
  if (kind === "cartao") return "cartao";
  const text = fold(raw);
  if (/\bpix\b/.test(text)) return "pix";
  if (/\bboleto\b/.test(text)) return "boleto";
  if (/\b(ted|doc|transferencia)\b/.test(text)) return "transferencia";
  if (/\b(cartao|debito|credito)\b/.test(text)) return "outro"; // conta: saída já realizada; não cria dívida de cartão
  return null;
}

const CARD_BILL_PAYMENT =
  /\b(pgto|pagamento|pag)\b.*\b(fat|fatura)\b.*\b(cartao|c6|credito)?\b|\bfatura\s+(do\s+)?cartao\b/;

export function isStatementCardPayment(description: string) {
  const text = fold(description).trim();
  return CARD_BILL_PAYMENT.test(text) || /^(?:(?:pagamento|pgto)\s+(?:recebido|efetuado|realizado|confirmado)|inclusao de pagamento)$/.test(text);
}

type RawRow = {
  date: string;
  description: string;
  signedCents: number;
  bankId: string | null;
  invoiceDate?: string | null;
  purchaseDate?: string | null;
  sourceCardLast4?: string | null;
};

function parseOfx(text: string): RawRow[] {
  const rows: RawRow[] = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  for (const block of blocks) {
    const field = (name: string) => {
      const match = block.match(new RegExp(`<${name}>([^<\\r\\n]+)`, "i"));
      return match ? match[1].trim() : "";
    };
    const date = parseStatementDate(field("DTPOSTED"));
    const signedCents = parseStatementAmountCents(field("TRNAMT"));
    const description = field("MEMO") || field("NAME") || field("TRNTYPE");
    if (!date || signedCents === null || !description) continue;
    rows.push({ date, description, signedCents, bankId: field("FITID") || null });
  }
  return rows;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else current += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) {
      cells.push(current.trim());
      current = "";
    } else current += char;
  }
  cells.push(current.trim());
  return cells;
}

function parseCsv(text: string): RawRow[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];
  const delimiter = [";", "\t", ","]
    .map((candidate) => ({
      candidate,
      count: lines.slice(0, 5).reduce((sum, line) => sum + line.split(candidate).length - 1, 0),
    }))
    .sort((a, b) => b.count - a.count)[0].candidate;

  const table = lines.map((line) => splitCsvLine(line, delimiter));
  const header = table[0].map((cell) => fold(cell));
  const headerIndex = (patterns: RegExp[]) =>
    header.findIndex((cell) => patterns.some((pattern) => pattern.test(cell)));
  const dateCol = headerIndex([/\bdata\b/, /\bdate\b/]);
  const descCol = headerIndex([/descricao/, /historico/, /lancamento/, /detalhe/, /memo/, /nome/]);
  const amountCol = headerIndex([/\bvalor\b/, /amount/, /\btotal\b/]);
  const creditCol = headerIndex([/credito/, /entrada/]);
  const debitCol = headerIndex([/debito/, /saida/]);
  const invoiceCol = header.indexOf("vencimentofatura");
  const purchaseCol = header.indexOf("datacompra");
  const cardCol = header.indexOf("finalcartao");
  const hasHeader = dateCol >= 0 || descCol >= 0 || amountCol >= 0;
  const body = hasHeader ? table.slice(1) : table;

  const rows: RawRow[] = [];
  for (const cells of body) {
    // Sem cabeçalho confiável, descobre pelas células: data, valor e o
    // texto mais longo como descrição.
    let date: string | null = null;
    let signedCents: number | null = null;
    let description = "";
    if (hasHeader) {
      date = dateCol >= 0 ? parseStatementDate(cells[dateCol] || "") : null;
      description = descCol >= 0 ? cells[descCol] || "" : "";
      if (amountCol >= 0) signedCents = parseStatementAmountCents(cells[amountCol] || "");
      if (signedCents === null && (creditCol >= 0 || debitCol >= 0)) {
        const credit = creditCol >= 0 ? parseStatementAmountCents(cells[creditCol] || "") : null;
        const debit = debitCol >= 0 ? parseStatementAmountCents(cells[debitCol] || "") : null;
        if (credit !== null) signedCents = Math.abs(credit);
        else if (debit !== null) signedCents = -Math.abs(debit);
      }
      if (!description) {
        description = cells
          .filter((cell) => parseStatementDate(cell) === null && parseStatementAmountCents(cell) === null)
          .sort((a, b) => b.length - a.length)[0] || "";
      }
    } else {
      for (const cell of cells) {
        if (!date) date = parseStatementDate(cell);
        else if (signedCents === null) signedCents = parseStatementAmountCents(cell);
      }
      description = cells
        .filter((cell) => parseStatementDate(cell) === null && parseStatementAmountCents(cell) === null)
        .sort((a, b) => b.length - a.length)[0] || "";
    }
    if (!date || signedCents === null || !description) continue;
    // Linha de saldo não é lançamento.
    if (/^\s*saldo\b/i.test(fold(description))) continue;
    rows.push({ date, description, signedCents, bankId: null,
      invoiceDate: invoiceCol >= 0 ? parseStatementDate(cells[invoiceCol] || "") : null,
      purchaseDate: purchaseCol >= 0 ? parseStatementDate(cells[purchaseCol] || "") : null,
      sourceCardLast4: cardCol >= 0 && /^\d{4}$/.test(cells[cardCol] || "") ? cells[cardCol] : null,
    });
  }
  return rows;
}

/** Chave estável de importação, para reimportar o mesmo arquivo sem duplicar. */
export function statementImportKey(kind: StatementKind, row: {
  date: string;
  amountCents: number;
  type: string;
  cleanDescription: string;
  description?: string;
  bankId?: string | null;
  invoiceDate?: string | null;
  purchaseDate?: string | null;
  sourceCardLast4?: string | null;
}): string {
  if (kind === "cartao" && row.invoiceDate) {
    const desc = row.description || row.cleanDescription;
    const parcel = desc.match(/\b(\d{1,2})\s*\/\s*(\d{1,2})\b/);
    return `extrato:cartao:fatura:${row.invoiceDate}:${row.sourceCardLast4 || "sem-final"}:${row.purchaseDate || row.date}:${row.type}:${row.amountCents}:${statementMerchantKey(desc)}:${parcel ? parcel[1] + "/" + parcel[2] : ""}`;
  }
  if (row.bankId) return `extrato:${kind}:banco:${row.bankId}`;
  return `extrato:${kind}:${row.date}:${row.type}:${row.amountCents}:${financeCategoryLearningKey(row.description ? cleanStatementDescription(row.description) : row.cleanDescription)}`;
}

/** Stable source scope is independent of subsequent edits or card settlement. */
export function statementDedupePayload(kind: StatementKind, accountId: string | null | undefined, row: Parameters<typeof statementImportKey>[1]): string {
  return JSON.stringify([kind, kind === "conta" ? accountId || null : row.sourceCardLast4 || null, statementImportKey(kind, row)]);
}

/** Normalize statement prefixes for matching, without changing historical import keys. */
export function statementMerchantKey(value: string): string {
  return financeCategoryLearningKey(fold(cleanStatementDescription(value.replace(/\s*[-–—]?\s*\bparcela(?:\s*\d{1,2}\s*\/\s*\d{1,2})?\b/gi, "")))
    .replace(/^(?:(?:entrada|saida|pix|enviado|recebido|enviada|recebida|para|transferencia|compra|pagamento|cartao|debito|credito)\b[\s:–—-]*)+/,"")
    .replace(/\b(ltda|eireli|me|epp|s a|sa)\b/g, " "));
}

type ReconcileRow = Pick<StatementRow, "date" | "amountCents" | "type" | "description" | "cleanDescription" | "bankId"> & {
  isCardBillPayment?: boolean; invoiceDate?: string | null; purchaseDate?: string | null; sourceCardLast4?: string | null;
};

/** Card credits are not bank income. An exact same-card, same-date, full refund
 * cancels just one unambiguous purchase in this invoice, without editing the user's history.
 * Partial/unmatched credits remain visible for manual reconciliation. */
export function cardStatementExclusions(rows: readonly ReconcileRow[], kind: StatementKind): Array<StatementRow["cardExclusion"]> {
  const exclusions: Array<StatementRow["cardExclusion"]> = rows.map(() => null);
  if (kind !== "cartao") return exclusions;
  for (const [i, row] of rows.entries()) {
    if (row.type !== "receita" || row.isCardBillPayment || isStatementCardPayment(row.description)) continue;
    exclusions[i] = "refund";
    if (!row.invoiceDate || !row.sourceCardLast4 || !/\bestorno\b/i.test(fold(row.description))) continue;
    const refundMerchant = statementMerchantKey(row.description.replace(/\s*[-–—]?\s*\bestorno\b\s*/gi, " ").trim());
    const equalScope = (other: ReconcileRow) => other.invoiceDate === row.invoiceDate && other.date === row.date &&
      other.sourceCardLast4 === row.sourceCardLast4 && other.amountCents === row.amountCents;
    const candidates = rows.map((other,j) => ({other,j})).filter(({other}) => other.type === "despesa" &&
      equalScope(other) && !isStatementCardPayment(other.description) && statementMerchantKey(other.description) === refundMerchant);
    const credits = rows.filter(other => other.type === "receita" && equalScope(other) &&
      /\bestorno\b/i.test(fold(other.description)) && statementMerchantKey(other.description.replace(/\s*[-–—]?\s*\bestorno\b\s*/gi, " ").trim()) === refundMerchant);
    if (refundMerchant && candidates.length === 1 && credits.length === 1) exclusions[candidates[0].j] = "refunded-purchase";
  }
  return exclusions;
}
type Match = Pick<StatementRow, "duplicate" | "duplicateReason" | "duplicateKind" | "matchedEntryId" | "matchedDescription" | "matchedDate">;

/** Bound a PostgREST GET filter by encoded size, including long merchant names. */
export function statementImportKeyBatches(keys: readonly string[], maxEncodedChars = 2400): string[][] {
  const batches: string[][] = [];
  let batch: string[] = [];
  let size = 0;
  for (const key of new Set(keys)) {
    const length = encodeURIComponent(key).length + 8;
    if (batch.length && size + length > maxEncodedChars) {
      batches.push(batch); batch = []; size = 0;
    }
    batch.push(key); size += length;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

/** Match month-wide against existing entries, consuming each manual record at most once.
 * Same day + direction + amount with a different description is only a possible match.
 * Explicitly different account or card scope is never matched. */
export function reconcileStatementRows(rows: readonly ReconcileRow[], existing: readonly ExistingFinanceEntry[], kind: StatementKind, accountId?: string | null): Match[] {
  const eligible = existing.filter(entry => entry.status !== "cancelado" &&
    (!entry.kind || entry.kind === kind) &&
    (kind !== "conta" || !accountId || !(entry.sourceAccountId || entry.accountId) || (entry.sourceAccountId || entry.accountId) === accountId));
  const matches: Match[] = rows.map(() => ({ duplicate: false, duplicateReason: null, duplicateKind: undefined, matchedEntryId: null, matchedDescription: null, matchedDate: null }));
  const used = new Set<number>();
  const seen = new Set<string>();
  const keys = rows.map(row => statementImportKey(kind, row));
  function mark(index: number, entryIndex: number, duplicateKind: "imported" | "manual" | "possible", reason: string) {
    const entry = eligible[entryIndex];
    used.add(entryIndex);
    matches[index] = {duplicate: true, duplicateReason: reason, duplicateKind, matchedEntryId: entry.id || null, matchedDescription: entry.description, matchedDate: entry.date};
  }
  // Stable import keys take precedence, even if a pre-existing record was renamed.
  rows.forEach((row, i) => {
    if (row.isCardBillPayment) return;
    const scopeKey = statementDedupePayload(kind, accountId, row);
    if (seen.has(scopeKey)) {
      matches[i] = { duplicate: true, duplicateReason: "Mesma chave no arquivo — conferir", duplicateKind: "file" };
      return;
    }
    seen.add(scopeKey);
    const hit = eligible.findIndex(entry => entry.importKey === keys[i] &&
      (!row.sourceCardLast4 || !entry.sourceCardLast4 || row.sourceCardLast4 === entry.sourceCardLast4));
    if (hit >= 0) mark(i, hit, "imported", "Já importado anteriormente");
  });
  const sameTransaction = (row: ReconcileRow, entry: ExistingFinanceEntry) =>
    (entry.date === row.date || (kind === "conta" && entry.paidDate === row.date) ||
      (kind === "cartao" && !!row.invoiceDate && (entry.transactionDate === row.date || (!entry.importKey?.startsWith("extrato:cartao:fatura:") && entry.date === row.invoiceDate)))) &&
    (!row.sourceCardLast4 || !entry.sourceCardLast4 || entry.sourceCardLast4 === row.sourceCardLast4) &&
    // An identical amount/date in another billed month is not this installment.
    (!row.invoiceDate || !entry.importKey?.startsWith("extrato:cartao:fatura:") || (entry.date === row.invoiceDate && entry.transactionDate === row.date)) &&
    entry.amountCents === row.amountCents && entry.type === row.type;
  // Exact merchant match first, across the entire file, before ambiguous amounts.
  rows.forEach((row, i) => {
    if (row.isCardBillPayment || matches[i].duplicate) return;
    const merchant = statementMerchantKey(row.description);
    if (!merchant) return;
    const hit = eligible.findIndex((entry, j) => !used.has(j) && sameTransaction(row, entry) &&
      [entry.description, entry.originalDescription || ""].some(desc => statementMerchantKey(desc) === merchant));
    if (hit >= 0) mark(i, hit, "manual", "Já registrado — mesma data, valor e estabelecimento");
  });
  rows.forEach((row, i) => {
    if (row.isCardBillPayment || matches[i].duplicate) return;
    const hit = eligible.findIndex((entry, j) => !used.has(j) && sameTransaction(row, entry));
    if (hit >= 0) mark(i, hit, "possible", "Possível registro manual — mesma data e valor; confira os nomes");
  });
  return matches;
}

/**
 * Lê o arquivo e monta a revisão: categoria sugerida (aprendizado >
 * Pix recebido = Salário > mapa óbvio), duplicidade marcada e
 * desmarcada, pagamento de fatura marcado para não duplicar.
 */
export function buildStatementReview(input: {
  text: string;
  kind: StatementKind;
  categories: LocalFinanceCategory[];
  learned?: LearnedFinanceCategory[];
  existing?: ExistingFinanceEntry[];
  accountId?: string | null;
}): StatementRow[] {
  const rawRows = /<OFX|<STMTTRN/i.test(input.text) ? parseOfx(input.text) : parseCsv(input.text);
  const learned = input.learned || [];
  const existing = input.existing || [];
  const reviewed: StatementRow[] = rawRows.map((raw, index) => {
    const type = raw.signedCents < 0 ? "despesa" : "receita";
    const amountCents = Math.abs(raw.signedCents);
    const cleanDescription = cleanStatementDescription(raw.invoiceDate ? raw.description.replace(/\s*[-–—]?\s*\bparcela\s*\d{1,2}\s*\/\s*\d{1,2}\b/i, "") : raw.description);
    const folded = fold(raw.description);
    const isCardBillPayment =
      (CARD_BILL_PAYMENT.test(folded) && (input.kind === "cartao" || type === "despesa")) ||
      (input.kind === "cartao" && isStatementCardPayment(raw.description));
    const isPixReceived =
      input.kind === "conta" && type === "receita" && /\bpix\b/.test(folded);
    const learningKey = statementMerchantKey(cleanDescription) || financeCategoryLearningKey(cleanDescription);
    const parcel = input.kind === "cartao" ? raw.description.match(/\b(\d{1,2})\s*\/\s*(\d{1,2})\b/) : null;
    const installment = parcel && +parcel[1] > 0 && +parcel[2] > 1 && +parcel[1] <= +parcel[2] ? { number: +parcel[1], total: +parcel[2] } : undefined;
    const movementHint = /\b(entre (minhas|suas|proprias) contas|mesma titularidade)\b/.test(folded) ? "Transferência própria — conferir" : /\b(aplicacao|resgate|investimento|rendimento)\b/.test(folded) ? "Investimento — conferir" : /\b(estorno|reembolso)\b/.test(folded) ? "Estorno — conferir" : /\b(assinatura|netflix|spotify|mensalidade)\b/.test(folded) ? "Possível assinatura" : undefined;

    let categoryId: string | null = null;
    let categorySource: StatementRow["categorySource"] = null;
    const learnedHit = learned.find(
      (row) =>
        row.type === type && (statementMerchantKey(row.description) || financeCategoryLearningKey(row.description)) === learningKey,
    );
    if (learnedHit && input.categories.some((c) => c.id === learnedHit.categoryId)) {
      categoryId = learnedHit.categoryId;
      categorySource = "aprendizado";
    } else if (isPixReceived) {
      // Regra do dono: Pix recebido = Salário, quando a categoria existe.
      const salary = input.categories.find(
        (c) => c.type === "receita" && fold(c.name).includes("salario"),
      );
      if (salary) {
        categoryId = salary.id;
        categorySource = "pix-salario";
      }
    }
    if (!categoryId) {
      const inferred = inferFinanceCategory(
        `${cleanDescription} ${raw.description}`,
        input.categories,
        type,
        learned,
      );
      if (inferred) {
        categoryId = inferred.id;
        categorySource = "mapa";
      }
    }

    return {
      id: index,
      date: raw.date,
      description: raw.description,
      cleanDescription: learnedHit?.displayName || cleanDescription,
      amountCents,
      type,
      paymentMethod: detectPaymentMethod(raw.description, input.kind),
      bankId: raw.bankId,
      isCardBillPayment,
      isPixReceived,
      categoryId,
      categorySource,
      duplicate: false,
      duplicateReason: null,
      selected: !isCardBillPayment,
      learningKey,
      movementHint,
      installment,
      invoiceDate: input.kind === "cartao" ? raw.invoiceDate || null : null,
      purchaseDate: input.kind === "cartao" ? raw.purchaseDate || null : null,
      sourceCardLast4: input.kind === "cartao" ? raw.sourceCardLast4 || null : null,
    };
  });
  const matches = reconcileStatementRows(reviewed, existing, input.kind, input.accountId);
  const exclusions = cardStatementExclusions(reviewed, input.kind);
  return reviewed.map((row, i) => ({ ...row, ...matches[i], cardExclusion: exclusions[i], selected: !matches[i].duplicate && !row.isCardBillPayment && !exclusions[i] }));
}

/**
 * Grupos que ela não sabe categorizar: linhas iguais/semelhantes juntas
 * para responder uma vez só, com contagem e total.
 */
export function uncertainStatementGroups(rows: StatementRow[]) {
  const groups = new Map<
    string,
    { key: string; type: "receita" | "despesa"; label: string; rowIds: number[]; totalCents: number }
  >();
  for (const row of rows) {
    if (row.categoryId || row.isCardBillPayment || !row.selected) continue;
    const key = `${row.type}:${row.learningKey || row.cleanDescription.toLowerCase()}`;
    const group = groups.get(key) || {
      key,
      type: row.type,
      label: row.cleanDescription,
      rowIds: [],
      totalCents: 0,
    };
    group.rowIds.push(row.id);
    group.totalCents += row.amountCents;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.rowIds.length - a.rowIds.length);
}

/**
 * Resposta da revisão: aplica a categoria a todas as linhas do grupo
 * (e às seguintes do arquivo com a mesma chave) e devolve o aprendizado
 * para valer já nesta importação. Ao salvar, o histórico grava o resto.
 */
export function applyStatementCategoryAnswer(
  rows: StatementRow[],
  groupKey: string,
  categoryId: string,
): { rows: StatementRow[]; learned: LearnedFinanceCategory | null } {
  let learned: LearnedFinanceCategory | null = null;
  const next = rows.map((row) => {
    if (`${row.type}:${row.learningKey || row.cleanDescription.toLowerCase()}` !== groupKey)
      return row;
    learned = {
      description: row.cleanDescription,
      categoryId,
      type: row.type,
      count: 1,
      paymentMethod: row.paymentMethod,
    };
    return { ...row, categoryId, categorySource: "manual" as const };
  });
  return { rows: next, learned };
}

export function statementSelectedTotals(rows: StatementRow[]) {
  const selected = rows.filter((row) => row.selected && !row.isCardBillPayment && !row.cardExclusion);
  return {
    count: selected.length,
    incomeCents: selected
      .filter((row) => row.type === "receita")
      .reduce((sum, row) => sum + row.amountCents, 0),
    expenseCents: selected
      .filter((row) => row.type === "despesa")
      .reduce((sum, row) => sum + row.amountCents, 0),
    uncertainCount: selected.filter((row) => !row.categoryId).length,
    duplicateCount: rows.filter((row) => row.duplicate).length,
    cardBillCount: rows.filter((row) => row.isCardBillPayment).length,
  };
}
