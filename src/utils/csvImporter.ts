import Papa from 'papaparse';
import { format, isValid, parse, parseISO } from 'date-fns';
import { CategoryRule, FinanceDatabase, getTransactionFlowDirection } from '@/types/finance';
import { roundCurrency } from '@/utils/calculations';

export const CANONICAL_CSV_COLUMNS = [
  'Date',
  'Merchant',
  'Category',
  'Account',
  'Original Statement',
  'Notes',
  'Amount',
  'Tags',
  'Owner',
  'Reviewed',
  'Reviewed At',
  'Reviewed By',
  'Pending',
  'Id',
] as const;

export type CanonicalCsvColumn = (typeof CANONICAL_CSV_COLUMNS)[number];
export type CsvColumnMapping = Record<CanonicalCsvColumn, string>;

export interface ParsedCsvRow {
  rowIndex: number;
  date: string;
  merchant: string;
  categoryName: string;
  accountName: string;
  originalStatement: string;
  notes: string;
  type: 'debit' | 'credit';
  amount: number;
  tags: string[];
  owner: string;
  reviewed: boolean;
  reviewedAt: string | null;
  reviewedBy: string | null;
  pending: boolean;
  externalId: string | null;
  isDuplicate: boolean;
  duplicateReason: 'externalId' | 'composite' | null;
  matchedRuleMerchant?: string;
}

export interface CsvImportAnalysis {
  headers: string[];
  mapping: CsvColumnMapping;
  validRows: ParsedCsvRow[];
  duplicateRows: ParsedCsvRow[];
  errors: Array<{ rowIndex: number; reason: string; raw: Record<string, string> }>;
  unmatchedCategories: string[];
  unmatchedAccounts: string[];
}

export function isScientificNotation(val: string | null | undefined): boolean {
  if (!val) return false;
  return /^[+-]?\d+(\.\d+)?[eE][+-]?\d+$/.test(val.trim());
}

export function parseFlexibleDate(input: string | null | undefined): string | null {
  const raw = (input ?? '').trim();
  if (!raw) return null;

  // Already YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const d = parse(raw, 'yyyy-MM-dd', new Date());
    return isValid(d) ? format(d, 'yyyy-MM-dd') : null;
  }

  // ISO timestamp: preserve the calendar date prefix so midnight UTC timestamps
  // (e.g. 2026-12-11T00:00:00Z) do not shift back a day in western timezones.
  const isoMatch = /^(\d{4}-\d{2}-\d{2})[T\s]/.exec(raw);
  if (isoMatch) {
    const d = parse(isoMatch[1], 'yyyy-MM-dd', new Date());
    return isValid(d) ? format(d, 'yyyy-MM-dd') : null;
  }

  // YYYY/MM/DD
  const ymdSlash = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(raw);
  if (ymdSlash) {
    const candidate = `${ymdSlash[1]}-${ymdSlash[2].padStart(2, '0')}-${ymdSlash[3].padStart(2, '0')}`;
    const d = parse(candidate, 'yyyy-MM-dd', new Date());
    return isValid(d) ? format(d, 'yyyy-MM-dd') : null;
  }

  // MM/DD/YY or M/D/YY (handle 2-digit year cleanly: < 70 => 20xx, >= 70 => 19xx)
  const shortSlash = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(raw);
  if (shortSlash) {
    const mm = shortSlash[1].padStart(2, '0');
    const dd = shortSlash[2].padStart(2, '0');
    const yy = Number(shortSlash[3]);
    const yyyy = yy < 70 ? 2000 + yy : 1900 + yy;
    const candidate = `${yyyy}-${mm}-${dd}`;
    const d = parse(candidate, 'yyyy-MM-dd', new Date());
    return isValid(d) ? format(d, 'yyyy-MM-dd') : null;
  }

  // MM/DD/YYYY or M/D/YYYY
  const fullSlash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  if (fullSlash) {
    const mm = fullSlash[1].padStart(2, '0');
    const dd = fullSlash[2].padStart(2, '0');
    const yyyy = fullSlash[3];
    const candidate = `${yyyy}-${mm}-${dd}`;
    const d = parse(candidate, 'yyyy-MM-dd', new Date());
    return isValid(d) ? format(d, 'yyyy-MM-dd') : null;
  }

  // MM-DD-YYYY
  const dashUs = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(raw);
  if (dashUs) {
    const mm = dashUs[1].padStart(2, '0');
    const dd = dashUs[2].padStart(2, '0');
    const yyyy = dashUs[3];
    const candidate = `${yyyy}-${mm}-${dd}`;
    const d = parse(candidate, 'yyyy-MM-dd', new Date());
    return isValid(d) ? format(d, 'yyyy-MM-dd') : null;
  }

  const fallback = new Date(raw);
  return isValid(fallback) ? format(fallback, 'yyyy-MM-dd') : null;
}

export function unescapeCsvFormulaCell(value: string): string {
  if (!value) return value;
  return /^'[\s]*[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

export function parseSignedAmount(
  input: string | number | null | undefined,
  invertSigns = false,
): { amount: number; type: 'debit' | 'credit' } | null {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    const adjusted = invertSigns ? -input : input;
    const isNeg = adjusted < 0 || Object.is(adjusted, -0);
    return {
      amount: roundCurrency(Math.abs(adjusted)),
      type: isNeg ? 'debit' : 'credit',
    };
  }

  let str = String(input).trim();
  if (!str) return null;

  let isNegativeParen = false;
  if (str.startsWith('(') && str.endsWith(')')) {
    isNegativeParen = true;
    str = str.slice(1, -1).trim();
  }

  // Strip optional leading sign, then optional currency prefix/suffix
  let explicitSign = 1;
  if (str.startsWith('-')) {
    explicitSign = -1;
    str = str.slice(1).trim();
  } else if (str.startsWith('+')) {
    str = str.slice(1).trim();
  }

  str = str.replace(/^(CA\$|A\$|US\$|[$€£₹])\s*/i, '').replace(/\s*[$€£₹]$/, '').trim();
  // Handle sign placed after currency symbol (e.g. "$-45.50")
  if (explicitSign === 1 && str.startsWith('-')) {
    explicitSign = -1;
    str = str.slice(1).trim();
  } else if (explicitSign === 1 && str.startsWith('+')) {
    str = str.slice(1).trim();
  }

  if (!/\d/.test(str)) return null;

  let normalizedNumeric: string | null = null;
  if (/^\d+(\.\d+)?$/.test(str) || /^\.\d+$/.test(str)) {
    normalizedNumeric = str;
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(str)) {
    normalizedNumeric = str.replace(/,/g, '');
  } else if (/^\d{1,2}(,\d{2})*,\d{3}(\.\d+)?$/.test(str)) {
    // Indian lakh/crore grouping (e.g. 10,00,000.00)
    normalizedNumeric = str.replace(/,/g, '');
  } else if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(str) || /^\d+,\d{1,2}$/.test(str)) {
    // European decimal-comma format (e.g. 12,34 or 1.234,56)
    normalizedNumeric = str.replace(/\./g, '').replace(',', '.');
  } else {
    return null;
  }

  let num = Number(normalizedNumeric);
  if (!Number.isFinite(num)) return null;
  if (explicitSign < 0 || isNegativeParen) num = -Math.abs(num);
  if (invertSigns) num = -num;

  const isNeg = num < 0 || Object.is(num, -0);
  return {
    amount: roundCurrency(Math.abs(num)),
    type: isNeg ? 'debit' : 'credit',
  };
}

export function parseBooleanField(input: string | boolean | null | undefined): boolean {
  if (typeof input === 'boolean') return input;
  const normalized = (input ?? '').trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'y';
}

export function buildCompositeDedupKey(params: {
  date: string;
  amount: number;
  type?: 'debit' | 'credit';
  accountName: string;
  merchant: string;
  originalStatement: string;
}): string {
  return [
    params.date.trim(),
    roundCurrency(Math.abs(params.amount)).toFixed(2),
    params.type ?? '',
    params.accountName.trim().toLowerCase(),
    params.merchant.trim().toLowerCase(),
    params.originalStatement.trim().toLowerCase(),
  ].join('|');
}

export function autoMapCsvHeaders(headers: string[]): CsvColumnMapping {
  const lowerToOriginal = new Map<string, string>();
  for (const h of headers) {
    lowerToOriginal.set(h.trim().toLowerCase(), h);
  }

  const mapping = {} as CsvColumnMapping;
  for (const col of CANONICAL_CSV_COLUMNS) {
    const exact = lowerToOriginal.get(col.toLowerCase());
    mapping[col] = exact ?? '';
  }
  return mapping;
}

function applyCategoryRules(
  merchant: string,
  originalStatement: string,
  rules: CategoryRule[],
  categoryNameById: Map<string, string>,
): { merchant: string; categoryName?: string } {
  for (const rule of rules) {
    if (rule.isDeleted || !rule.isActive) continue;
    const pat = rule.pattern.trim().toLowerCase();
    if (!pat) continue;

    const mMatch =
      (rule.matchField === 'merchant' || rule.matchField === 'both') &&
      merchant.toLowerCase().includes(pat);
    const sMatch =
      (rule.matchField === 'originalStatement' || rule.matchField === 'both') &&
      originalStatement.toLowerCase().includes(pat);

    if (mMatch || sMatch) {
      return {
        merchant: rule.cleanMerchant?.trim() ? rule.cleanMerchant.trim() : merchant,
        categoryName: categoryNameById.get(rule.categoryId),
      };
    }
  }
  return { merchant };
}

export function analyzeCsvImport(
  csvText: string,
  existingData: FinanceDatabase,
  options: {
    invertSigns?: boolean;
    applyRules?: boolean;
    customMapping?: Partial<CsvColumnMapping>;
    accountNameOverrides?: Record<string, string>;
  } = {},
): CsvImportAnalysis {
  const parsed = Papa.parse<Record<string, string>>(csvText, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
  });

  const headers = parsed.meta.fields ?? [];
  const autoMapping = autoMapCsvHeaders(headers);
  const mapping: CsvColumnMapping = { ...autoMapping, ...(options.customMapping ?? {}) };

  const existingCategoryNames = new Set<string>();
  const categoryNameById = new Map<string, string>();
  for (const c of existingData.categories) {
    if (!c.isDeleted) {
      existingCategoryNames.add(c.name.trim().toLowerCase());
      categoryNameById.set(c.id, c.name);
    }
  }

  const existingAccountNames = new Set<string>();
  const accountNameById = new Map<string, string>();
  for (const a of existingData.accounts) {
    if (!a.isDeleted) {
      existingAccountNames.add(a.name.trim().toLowerCase());
      accountNameById.set(a.id, a.name);
    }
  }

  // Build deduplication sets from existing non-deleted transactions
  const seenExternalIds = new Set<string>();
  const seenCompositeKeysAll = new Set<string>();
  const seenCompositeKeysWithoutExtId = new Set<string>();

  for (const tx of existingData.transactions) {
    if (tx.isDeleted) continue;
    seenExternalIds.add(tx.id.trim());
    const hasReliableExtId = Boolean(tx.externalId && !isScientificNotation(tx.externalId));
    if (hasReliableExtId && tx.externalId) {
      seenExternalIds.add(tx.externalId.trim());
    }
    const accName = accountNameById.get(tx.accountId) ?? '';
    const compKey = buildCompositeDedupKey({
      date: tx.date,
      amount: tx.amount,
      type: getTransactionFlowDirection(tx),
      accountName: accName,
      merchant: tx.merchant,
      originalStatement: tx.originalStatement,
    });
    seenCompositeKeysAll.add(compKey);
    if (!hasReliableExtId) {
      seenCompositeKeysWithoutExtId.add(compKey);
    }
  }

  const validRows: ParsedCsvRow[] = [];
  const duplicateRows: ParsedCsvRow[] = [];
  const errors: CsvImportAnalysis['errors'] = [];
  const unmatchedCatSet = new Set<string>();
  const unmatchedAccSet = new Set<string>();

  const getCell = (row: Record<string, string>, col: CanonicalCsvColumn): string => {
    const header = mapping[col];
    const raw = header ? (row[header] ?? '').trim() : '';
    return col === 'Amount' || col === 'Date' || col === 'Reviewed' || col === 'Pending' || col === 'Reviewed At'
      ? raw
      : unescapeCsvFormulaCell(raw);
  };

  parsed.data.forEach((rawRow, idx) => {
    const rowIndex = idx + 2; // 1-based + header row
    const date = parseFlexibleDate(getCell(rawRow, 'Date'));
    if (!date) {
      errors.push({ rowIndex, reason: 'Invalid or missing Date', raw: rawRow });
      return;
    }

    const amountParsed = parseSignedAmount(getCell(rawRow, 'Amount'), options.invertSigns);
    if (!amountParsed) {
      errors.push({ rowIndex, reason: 'Invalid or missing Amount', raw: rawRow });
      return;
    }

    const originalStatement = getCell(rawRow, 'Original Statement');
    let merchant = getCell(rawRow, 'Merchant') || originalStatement || 'Unknown Merchant';
    let categoryName = getCell(rawRow, 'Category') || 'Uncategorized';
    const accountName = getCell(rawRow, 'Account') || 'Imported Account';

    let matchedRuleMerchant: string | undefined;
    if (options.applyRules !== false && (existingData.categoryRules?.length ?? 0) > 0) {
      const ruleMatch = applyCategoryRules(
        merchant,
        originalStatement,
        existingData.categoryRules,
        categoryNameById,
      );
      if (ruleMatch.merchant !== merchant) {
        matchedRuleMerchant = ruleMatch.merchant;
        merchant = ruleMatch.merchant;
      }
      if (
        ruleMatch.categoryName &&
        (!getCell(rawRow, 'Category') ||
          !existingCategoryNames.has(categoryName.trim().toLowerCase()))
      ) {
        categoryName = ruleMatch.categoryName;
      }
    }

    const rawId = getCell(rawRow, 'Id');
    const useExternalId = Boolean(rawId) && !isScientificNotation(rawId);
    const externalId = useExternalId ? rawId : null;
    const effectiveAccountName =
      options.accountNameOverrides?.[accountName] ??
      options.accountNameOverrides?.[accountName.trim()] ??
      accountName;
    const compositeKey = buildCompositeDedupKey({
      date,
      amount: amountParsed.amount,
      type: amountParsed.type,
      accountName: effectiveAccountName,
      merchant,
      originalStatement,
    });

    let isDuplicate = false;
    let duplicateReason: ParsedCsvRow['duplicateReason'] = null;

    if (useExternalId) {
      if (seenExternalIds.has(rawId)) {
        isDuplicate = true;
        duplicateReason = 'externalId';
      } else if (seenCompositeKeysWithoutExtId.has(compositeKey)) {
        isDuplicate = true;
        duplicateReason = 'composite';
      }
    } else if (seenCompositeKeysAll.has(compositeKey)) {
      isDuplicate = true;
      duplicateReason = 'composite';
    }

    const tagsRaw = getCell(rawRow, 'Tags');
    const tags = tagsRaw
      ? tagsRaw
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

    const reviewed = parseBooleanField(getCell(rawRow, 'Reviewed'));
    const reviewedAtRaw = getCell(rawRow, 'Reviewed At');
    const reviewedByRaw = getCell(rawRow, 'Reviewed By');

    let normalizedReviewedAt: string | null = null;
    if (reviewedAtRaw) {
      const parsedIso = parseISO(reviewedAtRaw);
      if (isValid(parsedIso)) {
        normalizedReviewedAt = parsedIso.toISOString();
      } else {
        const flexDate = parseFlexibleDate(reviewedAtRaw);
        normalizedReviewedAt = flexDate ? `${flexDate}T12:00:00.000Z` : null;
      }
    } else if (reviewed) {
      normalizedReviewedAt = new Date().toISOString();
    }

    const parsedRow: ParsedCsvRow = {
      rowIndex,
      date,
      merchant,
      categoryName,
      accountName,
      originalStatement,
      notes: getCell(rawRow, 'Notes'),
      type: amountParsed.type,
      amount: amountParsed.amount,
      tags,
      owner: getCell(rawRow, 'Owner') || 'Personal',
      reviewed,
      reviewedAt: normalizedReviewedAt,
      reviewedBy: reviewedByRaw || (reviewed ? 'Import' : null),
      pending: parseBooleanField(getCell(rawRow, 'Pending')),
      externalId,
      isDuplicate,
      duplicateReason,
      matchedRuleMerchant,
    };

    if (isDuplicate) {
      duplicateRows.push(parsedRow);
    } else {
      if (useExternalId) {
        seenExternalIds.add(rawId);
      } else {
        seenCompositeKeysWithoutExtId.add(compositeKey);
      }
      seenCompositeKeysAll.add(compositeKey);
      validRows.push(parsedRow);

      if (!existingCategoryNames.has(categoryName.trim().toLowerCase())) {
        unmatchedCatSet.add(categoryName.trim());
      }
      if (!existingAccountNames.has(accountName.trim().toLowerCase())) {
        unmatchedAccSet.add(accountName.trim());
      }
    }
  });

  return {
    headers,
    mapping,
    validRows,
    duplicateRows,
    errors,
    unmatchedCategories: Array.from(unmatchedCatSet),
    unmatchedAccounts: Array.from(unmatchedAccSet),
  };
}
