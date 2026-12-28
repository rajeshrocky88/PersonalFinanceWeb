import Papa from 'papaparse';
import {
  Account,
  Category,
  FinanceDatabase,
  getTransactionFlowDirection,
  Transaction,
} from '@/types/finance';
import { CANONICAL_CSV_COLUMNS } from '@/utils/csvImporter';

const FORMULA_TRIGGER_RE = /^[\s]*[=+\-@\t\r]/;

/**
 * Protects untrusted text cells against spreadsheet formula injection (OWASP CSV Injection)
 * while keeping numeric columns (Amount) untouched.
 */
export function sanitizeCsvFormulaCell(value: string): string {
  if (!value) return value;
  return FORMULA_TRIGGER_RE.test(value) ? `'${value}` : value;
}

export function exportTransactionsToCsv(
  transactions: Transaction[],
  accounts: Account[],
  categories: Category[],
): string {
  const accountMap = new Map(accounts.map((a) => [a.id, a.name]));
  const categoryMap = new Map(categories.map((c) => [c.id, c.name]));

  const rows = transactions
    .filter((t) => !t.isDeleted)
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((tx) => {
      const flow = getTransactionFlowDirection(tx);
      const signedAmount = flow === 'credit' ? tx.amount : -tx.amount;
      return {
        Date: tx.date,
        Merchant: sanitizeCsvFormulaCell(tx.merchant),
        Category: sanitizeCsvFormulaCell(categoryMap.get(tx.categoryId) ?? 'Uncategorized'),
        Account: sanitizeCsvFormulaCell(accountMap.get(tx.accountId) ?? 'Unknown Account'),
        'Original Statement': sanitizeCsvFormulaCell(tx.originalStatement),
        Notes: sanitizeCsvFormulaCell(tx.notes),
        Amount: signedAmount.toFixed(2),
        Tags: sanitizeCsvFormulaCell(tx.tags.join(', ')),
        Owner: sanitizeCsvFormulaCell(tx.owner),
        Reviewed: tx.reviewed ? 'TRUE' : 'FALSE',
        'Reviewed At': tx.reviewedAt ?? '',
        'Reviewed By': sanitizeCsvFormulaCell(tx.reviewedBy ?? ''),
        Pending: tx.pending ? 'TRUE' : 'FALSE',
        Id: sanitizeCsvFormulaCell(tx.externalId ?? tx.id),
      };
    });

  return Papa.unparse({
    fields: [...CANONICAL_CSV_COLUMNS],
    data: rows.map((r) => CANONICAL_CSV_COLUMNS.map((col) => r[col])),
  });
}

export function exportDatabaseToJson(data: FinanceDatabase): string {
  return JSON.stringify(data, null, 2);
}

export function triggerFileDownload(
  content: string,
  filename: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
