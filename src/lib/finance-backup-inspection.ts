export const FINANCE_BACKUP_TABLES = {
  fin_categoria: "Categorias",
  fin_conta: "Contas",
  fin_cartao: "Cartões",
  fin_fatura: "Faturas",
  fin_lancamento: "Lançamentos",
  fin_recorrencia: "Recorrências",
  fin_orcamento: "Orçamentos",
  fin_meta: "Metas",
  fin_investimento: "Investimentos",
  fin_patrimonio_meta: "Meta patrimonial",
} as const;
type Table = keyof typeof FINANCE_BACKUP_TABLES;
type Row = Record<string, unknown>;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const object = (value: unknown): value is Row =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
const tables = Object.keys(FINANCE_BACKUP_TABLES) as Table[];
const relations: [Table, string, Table][] = [
  ["fin_cartao", "conta_id", "fin_conta"],
  ["fin_fatura", "cartao_id", "fin_cartao"],
  ["fin_lancamento", "categoria_id", "fin_categoria"],
  ["fin_lancamento", "conta_id", "fin_conta"],
  ["fin_lancamento", "recorrencia_id", "fin_recorrencia"],
  ["fin_lancamento", "cartao_id", "fin_cartao"],
  ["fin_lancamento", "fatura_id", "fin_fatura"],
  ["fin_recorrencia", "categoria_id", "fin_categoria"],
  ["fin_recorrencia", "conta_id", "fin_conta"],
  ["fin_orcamento", "categoria_id", "fin_categoria"],
];
export type FinanceBackupInspection = {
  exportedAt: string;
  counts: { table: Table; label: string; count: number }[];
  warnings: string[];
};
/** Local-only structural inspection, not an authenticity check or a restore. */
export function inspectFinanceBackup(raw: unknown, companyId: string): FinanceBackupInspection {
  if (
    !object(raw) ||
    raw.format !== "marcia-finance-export" ||
    raw.version !== 1 ||
    !object(raw.data)
  )
    throw new Error("Arquivo de exportação MárciA versão 1 inválido.");
  if (!uuid.test(companyId) || raw.company_id !== companyId)
    throw new Error("Este arquivo pertence a outra conta financeira.");
  if (typeof raw.exported_at !== "string" || Number.isNaN(Date.parse(raw.exported_at)))
    throw new Error("Data da exportação inválida.");
  const rows = {} as Record<Table, Row[]>;
  const ids = {} as Record<Table, Set<string>>;
  const warnings: string[] = [];
  for (const table of tables) {
    const records = raw.data[table];
    if (!Array.isArray(records))
      throw new Error("Tabela ausente ou inválida: " + FINANCE_BACKUP_TABLES[table]);
    const seen = new Set<string>();
    for (const record of records) {
      if (!object(record)) throw new Error("Registro inválido em " + FINANCE_BACKUP_TABLES[table]);
      const id = record[table === "fin_patrimonio_meta" ? "company_id" : "id"];
      if (typeof id !== "string" || !uuid.test(id) || seen.has(id.toLowerCase()))
        throw new Error("Identificador inválido ou duplicado em " + FINANCE_BACKUP_TABLES[table]);
      if (record.company_id != null && record.company_id !== companyId)
        throw new Error("Registro de outra conta encontrado.");
      seen.add(id.toLowerCase());
      for (const [key, value] of Object.entries(record))
        if (
          key.endsWith("_cents") &&
          value !== null &&
          (typeof value !== "number" || !Number.isSafeInteger(value))
        )
          throw new Error("Valor monetário inválido em " + FINANCE_BACKUP_TABLES[table]);
    }
    rows[table] = records;
    ids[table] = seen;
  }
  for (const [table, key, target] of relations) {
    const missing = rows[table].filter(
      (row) =>
        row[key] != null &&
        (typeof row[key] !== "string" || !ids[target].has(String(row[key]).toLowerCase())),
    ).length;
    if (missing)
      warnings.push(
        FINANCE_BACKUP_TABLES[table] +
          ": " +
          missing +
          " referência(s) não encontrada(s) em " +
          FINANCE_BACKUP_TABLES[target] +
          ".",
      );
  }
  return {
    exportedAt: raw.exported_at,
    counts: tables.map((table) => ({
      table,
      label: FINANCE_BACKUP_TABLES[table],
      count: rows[table].length,
    })),
    warnings,
  };
}
