import { escapeSpreadsheetCsvCell } from "@/lib/outreachExport";

export interface FinanceCsvRecord {
  id: string;
  amount: number;
  type: "income" | "expense";
  category: string;
  date: string;
  description?: string;
  seasonId?: number | null;
}

const CSV_HEADERS = [
  "Date",
  "Type",
  "Category",
  "Description",
  "Amount ($)",
  "Season",
] as const;

function isSignedDecimalLiteral(value: string): boolean {
  if (!value) return false;
  const unsigned = value.startsWith("-") ? value.slice(1) : value;
  const parts = unsigned.split(".");
  if (parts.length > 2) return false;
  return parts.every((part) => part.length > 0 && /^\d+$/u.test(part));
}

function csvCell(value: string | number | null | undefined): string {
  if (typeof value === "number") {
    return `"${Number.isFinite(value) ? value : ""}"`;
  }
  const raw = value == null ? "" : String(value);
  if (isSignedDecimalLiteral(raw)) {
    return `"${raw}"`;
  }
  return escapeSpreadsheetCsvCell(raw, { preserveNewlines: true });
}

export function buildFinanceCsv(transactions: readonly FinanceCsvRecord[]): string {
  const rows = transactions.map((tx) => {
    const formattedAmount = (tx.type === "income" ? 1 : -1) * Number(tx.amount || 0);
    const seasonLabel = tx.seasonId ? String(tx.seasonId) : "General";
    return [
      tx.date,
      tx.type === "income" ? "Income" : "Expense",
      tx.category,
      tx.description || "",
      formattedAmount.toFixed(2),
      seasonLabel,
    ];
  });

  return [CSV_HEADERS, ...rows]
    .map((row) => row.map((value) => csvCell(value)).join(","))
    .join("\r\n");
}

export function financeCsvDataUrl(transactions: readonly FinanceCsvRecord[]): string {
  return `data:text/csv;charset=utf-8,%EF%BB%BF${encodeURIComponent(buildFinanceCsv(transactions))}`;
}

export function financeCsvFilename(seasonId?: number | null): string {
  if (seasonId) return `ares-23247-finance-season-${seasonId}.csv`;
  return "ares-23247-finance-ledger.csv";
}
