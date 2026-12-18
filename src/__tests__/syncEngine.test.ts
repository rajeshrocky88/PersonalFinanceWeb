import { describe, expect, it } from 'vitest';
import {
  mergeBudgetsLWW,
  mergeFinanceDatabases,
  mergeMobileTransactions,
  mergeRecordsLWW,
} from '@/services/syncEngine';
import {
  Budget,
  createEmptyDatabase,
  financeDatabaseSchema,
  mobileTransactionsInboxSchema,
} from '@/types/finance';
import { createStarterDriveDatabase } from '@/utils/demoData';

describe('syncEngine LWW merge', () => {
  it('keeps the record with the newer updatedAt timestamp and propagates tombstones', () => {
    const local = [
      { id: '1', name: 'Old Local', updatedAt: '2026-12-10T10:00:00Z', isDeleted: false },
      { id: '2', name: 'Deleted Locally', updatedAt: '2026-12-11T12:00:00Z', isDeleted: true },
      { id: '3', name: 'Local Only', updatedAt: '2026-12-11T09:00:00Z', isDeleted: false },
    ];
    const remote = [
      { id: '1', name: 'Newer Mobile', updatedAt: '2026-12-11T11:00:00Z', isDeleted: false },
      { id: '2', name: 'Stale Mobile', updatedAt: '2026-12-10T10:00:00Z', isDeleted: false },
      { id: '4', name: 'Mobile Only', updatedAt: '2026-12-11T10:00:00Z', isDeleted: false },
    ];

    const { merged, remoteWinsCount } = mergeRecordsLWW(local, remote);
    const byId = new Map(merged.map((r) => [r.id, r]));

    expect(remoteWinsCount).toBe(2);
    expect(byId.get('1')?.name).toBe('Newer Mobile');
    expect(byId.get('2')?.isDeleted).toBe(true);
    expect(byId.get('3')?.name).toBe('Local Only');
    expect(byId.get('4')?.name).toBe('Mobile Only');
  });

  it('resolves duplicate active budgets for the same categoryId + month by keeping newest', () => {
    const local: Budget[] = [
      {
        id: 'b-local',
        categoryId: 'cat-1',
        month: '2026-12',
        limit: 500,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-02T00:00:00Z',
        isDeleted: false,
      },
    ];
    const remote: Budget[] = [
      {
        id: 'b-remote',
        categoryId: 'cat-1',
        month: '2026-12',
        limit: 650,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-05T00:00:00Z',
        isDeleted: false,
      },
    ];

    const { merged } = mergeBudgetsLWW(local, remote);
    const active = merged.filter((b) => !b.isDeleted);
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe('b-remote');
    expect(active[0].limit).toBe(650);
  });

  it('merges full FinanceDatabase snapshots and stamps lastModifiedBy as web', () => {
    const local = createEmptyDatabase('USD');
    const remote = createEmptyDatabase('USD');
    remote.metadata.lastUpdatedAt = '2099-01-01T00:00:00Z';
    remote.metadata.currency = 'EUR';

    const { merged } = mergeFinanceDatabases(local, remote);
    expect(merged.metadata.lastModifiedBy).toBe('web');
    expect(merged.metadata.currency).toBe('EUR');
  });

  it('creates a valid clean starter Drive database with zero fake accounts or transactions', () => {
    const starter = createStarterDriveDatabase('USD');
    const parsed = financeDatabaseSchema.parse(starter);
    expect(parsed.accounts).toHaveLength(0);
    expect(parsed.transactions).toHaveLength(0);
    expect(parsed.categories.length).toBeGreaterThanOrEqual(10);
  });

  it('merges mobile debit, credit, and paired transfer transactions idempotently and updates balances', () => {
    const db = createStarterDriveDatabase('USD');
    const now = '2026-12-18T10:00:00Z';
    db.accounts.push(
      {
        id: 'acc-checking',
        name: 'Main Checking',
        type: 'checking',
        balance: 1000,
        institution: 'Chase',
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      },
      {
        id: 'acc-card',
        name: 'Sapphire Card',
        type: 'credit_card',
        balance: 300,
        institution: 'Chase',
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      },
    );

    const inbox = mobileTransactionsInboxSchema.parse({
      schemaVersion: '1.0.0',
      source: 'mobile',
      transactions: [
        {
          id: 'mob-tx-1',
          date: '2026-12-18',
          type: 'debit',
          amount: 42.5,
          merchant: "Trader Joe's",
          accountName: 'Main Checking',
          categoryName: 'Groceries',
        },
        {
          id: 'mob-tx-2',
          date: '2026-12-18',
          type: 'credit',
          amount: 200,
          merchant: 'Side Gig',
          accountName: 'Main Checking',
          categoryName: 'Consulting Income',
        },
        {
          id: 'mob-tx-3',
          date: '2026-12-18',
          type: 'transfer',
          amount: 100,
          merchant: 'CC Payment',
          accountName: 'Main Checking',
          toAccountName: 'Sapphire Card',
        },
      ],
    });

    const first = mergeMobileTransactions(db, inbox);
    expect(first.importedCount).toBe(3);
    expect(first.skippedCount).toBe(0);

    // 1000 - 42.5 + 200 - 100 = 1057.5
    expect(first.merged.accounts.find((a) => a.id === 'acc-checking')?.balance).toBe(1057.5);
    // 300 - 100 = 200
    expect(first.merged.accounts.find((a) => a.id === 'acc-card')?.balance).toBe(200);
    // Paired transfer produces 2 legs + 2 single tx = 4 records, all marked reviewed: false
    expect(first.merged.transactions).toHaveLength(4);
    expect(first.merged.transactions.every((t) => t.reviewed === false)).toBe(true);
    // Auto-created 'Consulting Income' category as income
    expect(
      first.merged.categories.find((c) => c.name === 'Consulting Income')?.type,
    ).toBe('income');

    // Re-merging the exact same inbox is 100% idempotent (no duplicates or double balance changes)
    const second = mergeMobileTransactions(first.merged, inbox);
    expect(second.importedCount).toBe(0);
    expect(second.skippedCount).toBe(3);
    expect(second.merged.accounts.find((a) => a.id === 'acc-checking')?.balance).toBe(1057.5);
  });
});
