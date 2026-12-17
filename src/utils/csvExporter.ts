import Papa from 'papaparse';
import {
  Account,
  Category,
  FinanceDatabase,
  getTransactionFlowDirection,
  Transaction,
} from '@/types/finance';
import { CANONICAL_CSV_COLUMNS } from '@/utils/csvImporter';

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
        Merchant: tx.merchant,
        Category: categoryMap.get(tx.categoryId) ?? 'Uncategorized',
        Account: accountMap.get(tx.accountId) ?? 'Unknown Account',
        'Original Statement': tx.originalStatement,
        Notes: tx.notes,
        Amount: signedAmount.toFixed(2),
        Tags: tx.tags.join(', '),
        Owner: tx.owner,
        Reviewed: tx.reviewed ? 'TRUE' : 'FALSE',
        'Reviewed At': tx.reviewedAt ?? '',
        'Reviewed By': tx.reviewedBy ?? '',
        Pending: tx.pending ? 'TRUE' : 'FALSE',
        Id: tx.externalId ?? tx.id,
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
