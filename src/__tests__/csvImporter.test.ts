import { describe, expect, it } from 'vitest';
import {
  analyzeCsvImport,
  isScientificNotation,
  parseBooleanField,
  parseFlexibleDate,
  parseSignedAmount,
} from '@/utils/csvImporter';
import { exportTransactionsToCsv } from '@/utils/csvExporter';
import { generateDemoDatabase } from '@/utils/demoData';

describe('csvImporter', () => {
  it('parses flexible dates to ISO YYYY-MM-DD', () => {
    expect(parseFlexibleDate('12/11/26')).toBe('2026-12-11');
    expect(parseFlexibleDate('1/5/2026')).toBe('2026-01-05');
    expect(parseFlexibleDate('2026-12-11')).toBe('2026-12-11');
    expect(parseFlexibleDate('2026-12-11T18:30:00Z')).toBe('2026-12-11');
    expect(parseFlexibleDate('')).toBeNull();
  });

  it('parses signed amounts and supports sign inversion', () => {
    expect(parseSignedAmount('700')).toEqual({ amount: 700, type: 'credit' });
    expect(parseSignedAmount('-45.50')).toEqual({ amount: 45.5, type: 'debit' });
    expect(parseSignedAmount('($1,234.56)')).toEqual({ amount: 1234.56, type: 'debit' });
    expect(parseSignedAmount('45.50', true)).toEqual({ amount: 45.5, type: 'debit' });
  });

  it('parses booleans case-insensitively', () => {
    expect(parseBooleanField('TRUE')).toBe(true);
    expect(parseBooleanField('true')).toBe(true);
    expect(parseBooleanField('FALSE')).toBe(false);
    expect(parseBooleanField('')).toBe(false);
  });

  it('detects Excel scientific notation IDs and falls back to composite deduplication', () => {
    expect(isScientificNotation('2.62908E+17')).toBe(true);
    expect(isScientificNotation('262908000000000001')).toBe(false);

    const db = generateDemoDatabase(new Date('2026-12-11T12:00:00Z'));
    const csv = [
      'Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Reviewed,Reviewed At,Reviewed By,Pending,Id',
      '12/11/26,Test Coffee,Dining Out,CREDIT CARD (...6922),TEST COFFEE #1,, -6.50,"coffee, morning",Personal,FALSE,,,FALSE,2.62908E+17',
      '12/11/26,Test Coffee,Dining Out,CREDIT CARD (...6922),TEST COFFEE #1,, -6.50,"coffee, morning",Personal,FALSE,,,FALSE,2.62908E+17',
      '12/11/26,Another Cafe,Dining Out,CREDIT CARD (...6922),ANOTHER CAFE #2,, -12.00,,Personal,TRUE,,,FALSE,2.62908E+17',
    ].join('\n');

    const analysis = analyzeCsvImport(csv, db);
    // First Test Coffee + Another Cafe (even with same sci-notation Id) should be valid; second Test Coffee is duplicate via composite key
    expect(analysis.validRows).toHaveLength(2);
    expect(analysis.duplicateRows).toHaveLength(1);
    expect(analysis.duplicateRows[0].duplicateReason).toBe('composite');
  });

  it('deduplicates by exact non-scientific Id and detects unmatched categories/accounts', () => {
    const db = generateDemoDatabase(new Date('2026-12-11T12:00:00Z'));
    const csv = [
      'Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Reviewed,Reviewed At,Reviewed By,Pending,Id',
      '12/11/26,Cognizant,Paychecks,Free Checking (...6777),ELECTRONIC DEPOSIT,,700.00,,Shared,FALSE,,,FALSE,26290820261201',
      '12/11/26,PetSmart,Pet Supplies,New Venture Card,PETSMART #10,, -54.20,pets,Shared,TRUE,,,FALSE,unique-ext-id-999',
    ].join('\n');

    const analysis = analyzeCsvImport(csv, db);
    expect(analysis.duplicateRows).toHaveLength(1);
    expect(analysis.duplicateRows[0].duplicateReason).toBe('externalId');
    expect(analysis.validRows).toHaveLength(1);
    expect(analysis.unmatchedCategories).toContain('Pet Supplies');
    expect(analysis.unmatchedAccounts).toContain('New Venture Card');
  });

  it('round-trips exported CSV through analyzeCsvImport with 0 new rows when re-imported', () => {
    const db = generateDemoDatabase(new Date('2026-12-11T12:00:00Z'));
    const csv = exportTransactionsToCsv(db.transactions, db.accounts, db.categories);
    const analysis = analyzeCsvImport(csv, db);

    expect(analysis.errors).toHaveLength(0);
    expect(analysis.validRows).toHaveLength(0);
    expect(analysis.duplicateRows.length).toBe(
      db.transactions.filter((t) => !t.isDeleted).length,
    );
  });
});
