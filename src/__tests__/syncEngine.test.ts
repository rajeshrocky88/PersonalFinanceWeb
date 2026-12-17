import { describe, expect, it } from 'vitest';
import { mergeBudgetsLWW, mergeFinanceDatabases, mergeRecordsLWW } from '@/services/syncEngine';
import { Budget, createEmptyDatabase, financeDatabaseSchema } from '@/types/finance';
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
});
