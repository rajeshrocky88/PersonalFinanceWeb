import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultProfile,
  createDefaultProfilesRegistry,
  DEFAULT_PROFILE_ID,
  FinanceDatabase,
} from '@/types/finance';
import {
  createFreshProfileDatabase,
  createStarterDriveDatabase,
} from '@/utils/demoData';
import {
  analyzeCsvImport,
  parseSignedAmount,
} from '@/utils/csvImporter';
import { exportTransactionsToCsv } from '@/utils/csvExporter';
import {
  buildReportTransactionsUrl,
  computeCategoryNetSpent,
  computeMonthlySummary,
  computeNetWorth,
  computeTimeframeReport,
} from '@/utils/calculations';
import { computeYearReview } from '@/utils/yearReview';

const memDatasets = new Map<string, FinanceDatabase>();
const memSyncMetas = new Map<string, Record<string, unknown>>();
const memUndoRecords = new Map<string, unknown>();

vi.mock('@/services/localCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/localCache')>();
  return {
    ...actual,
    loadCachedDataset: vi.fn(async (profileId?: string | null) => {
      const k = actual.getProfileStorageKey(profileId);
      const d = memDatasets.get(k);
      return d ? structuredClone(d) : null;
    }),
    saveCachedDataset: vi.fn(async (data: FinanceDatabase, profileId?: string | null) => {
      memDatasets.set(actual.getProfileStorageKey(profileId), structuredClone(data));
    }),
    loadDriveSyncMeta: vi.fn(async (profileId?: string | null) => {
      const m = memSyncMetas.get(actual.getProfileStorageKey(profileId));
      return m ? { ...m } : { ...actual.EMPTY_DRIVE_SYNC_META };
    }),
    saveDriveSyncMeta: vi.fn(async (meta: Record<string, unknown>, profileId?: string | null) => {
      memSyncMetas.set(actual.getProfileStorageKey(profileId), { ...meta });
    }),
    saveProfileStateAtomic: vi.fn(
      async (
        data: FinanceDatabase,
        meta: Record<string, unknown>,
        profileId?: string | null,
      ) => {
        const key = actual.getProfileStorageKey(profileId);
        memDatasets.set(key, structuredClone(data));
        memSyncMetas.set(key, { ...meta });
      },
    ),
    clearProfileCache: vi.fn(async (profileId: string) => {
      const k = actual.getProfileStorageKey(profileId);
      memDatasets.delete(k);
      memSyncMetas.delete(k);
    }),
    saveImportUndoRecord: vi.fn(async (record: { scopeKey: string }) => {
      memUndoRecords.set(record.scopeKey, structuredClone(record));
    }),
    loadImportUndoRecord: vi.fn(async (scopeKey: string) => {
      return (memUndoRecords.get(scopeKey) as never) ?? null;
    }),
    clearImportUndoRecord: vi.fn(async (scopeKey: string) => {
      memUndoRecords.delete(scopeKey);
    }),
    clearDriveCache: vi.fn(async () => {
      memDatasets.clear();
      memSyncMetas.clear();
      memUndoRecords.clear();
    }),
  };
});

const loadProfilesRegistryFromDriveMock = vi.fn();
const saveProfilesRegistryToDriveMock = vi.fn();
const loadDataMock = vi.fn();

vi.mock('@/services/googleDrive', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/googleDrive')>();
  return {
    ...actual,
    loadProfilesRegistryFromDrive: (...args: unknown[]) =>
      loadProfilesRegistryFromDriveMock(...(args as [])),
    saveProfilesRegistryToDrive: (...args: unknown[]) =>
      saveProfilesRegistryToDriveMock(...(args as [])),
    loadData: (...args: unknown[]) => loadDataMock(...(args as [])),
  };
});

import { useFinanceStore } from '@/store/useFinanceStore';

describe('QA Regression Fixes (BUG-02 through BUG-18)', () => {
  beforeEach(() => {
    memDatasets.clear();
    memSyncMetas.clear();
    memUndoRecords.clear();
    loadProfilesRegistryFromDriveMock.mockReset();
    saveProfilesRegistryToDriveMock.mockReset();
    loadDataMock.mockReset();
    if (typeof localStorage !== 'undefined' && typeof localStorage.clear === 'function') {
      localStorage.clear();
    }
  });

  it('BUG-02: updateProfile reads and merges remote profiles.json before writing so remote profiles are never wiped', async () => {
    const remoteIndia = {
      ...createDefaultProfile('India Finances', 'INR'),
      id: 'india-remote',
      dataFileName: 'finance_data_india-remote.json',
      mobileCatalogFileName: 'mobile_catalog_india-remote.json',
      mobileInboxFileName: 'mobile_transactions_india-remote.json',
      updatedAt: '2026-12-26T11:00:00Z',
    };
    loadProfilesRegistryFromDriveMock.mockResolvedValue({
      fileId: 'reg-file-1',
      modifiedTime: '2026-12-26T11:00:00Z',
      registry: {
        schemaVersion: '1.0.0',
        profiles: [createDefaultProfile('Primary', 'USD'), remoteIndia],
      },
    });
    saveProfilesRegistryToDriveMock.mockResolvedValue({
      id: 'reg-file-1',
      modifiedTime: '2026-12-26T12:00:00Z',
    });

    useFinanceStore.setState({
      initialized: true,
      accessToken: 'valid-token',
      tokenExpiresAt: Date.now() + 3600_000,
      profilesRegistry: createDefaultProfilesRegistry('Primary', 'USD'),
      activeProfileId: DEFAULT_PROFILE_ID,
      data: createStarterDriveDatabase('USD'),
    });

    await useFinanceStore.getState().updateProfile(DEFAULT_PROFILE_ID, {
      name: 'US Finances',
    });

    // Wait microtask for fire-and-forget syncProfilesRegistryWithDrive
    await new Promise((r) => setTimeout(r, 10));

    expect(loadProfilesRegistryFromDriveMock).toHaveBeenCalledTimes(1);
    expect(saveProfilesRegistryToDriveMock).toHaveBeenCalledTimes(1);
    const savedRegistry = saveProfilesRegistryToDriveMock.mock.calls[0][1];
    expect(savedRegistry.profiles.some((p: { id: string }) => p.id === 'india-remote')).toBe(true);
    expect(
      savedRegistry.profiles.find((p: { id: string }) => p.id === DEFAULT_PROFILE_ID)?.name,
    ).toBe('US Finances');
  });

  it('BUG-03: pullFromDrive aborts applying remote data if user switched profiles mid-flight', async () => {
    const usDb = createStarterDriveDatabase('USD');
    usDb.accounts.push({
      id: 'us-1',
      name: 'Chase US',
      type: 'checking',
      balance: 9999,
      institution: 'Chase',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      isDeleted: false,
    });
    const indiaDb = createFreshProfileDatabase({ currency: 'INR', preset: 'india' });

    let resolveLoad!: (val: FinanceDatabase) => void;
    loadDataMock.mockImplementation(
      () =>
        new Promise<FinanceDatabase>((res) => {
          resolveLoad = res;
        }),
    );

    const reg = createDefaultProfilesRegistry('US Finances', 'USD');
    reg.profiles.push({
      ...createDefaultProfile('India Finances', 'INR'),
      id: 'india-id',
      dataFileName: 'finance_data_india-id.json',
      mobileCatalogFileName: 'mobile_catalog_india-id.json',
      mobileInboxFileName: 'mobile_transactions_india-id.json',
    });

    useFinanceStore.setState({
      initialized: true,
      accessToken: 'valid-token',
      tokenExpiresAt: Date.now() + 3600_000,
      profilesRegistry: reg,
      activeProfileId: DEFAULT_PROFILE_ID,
      data: createStarterDriveDatabase('USD'),
      syncMeta: {
        fileId: 'us-file',
        lastKnownModifiedTime: '2026-12-26T10:00:00Z',
        lastSyncedAt: '2026-12-26T10:00:00Z',
        userEmail: 'user@example.com',
        hasUnsyncedChanges: false,
      },
    });

    const pullPromise = useFinanceStore.getState().pullFromDrive();
    await Promise.resolve();
    useFinanceStore.setState({
      activeProfileId: 'india-id',
      data: structuredClone(indiaDb),
    });

    resolveLoad(usDb);
    await pullPromise;

    expect(useFinanceStore.getState().activeProfileId).toBe('india-id');
    expect(useFinanceStore.getState().data.metadata.currency).toBe('INR');
    expect(useFinanceStore.getState().data.accounts).toHaveLength(0);
    expect(memDatasets.get('drive:india-id')).toBeUndefined();
  });

  it('BUG-05: deleting or editing historical CSV imports (updateBalances=false) preserves account balance', async () => {
    const db = createStarterDriveDatabase('USD');
    db.accounts.push({
      id: 'acc-1',
      name: 'Checking',
      type: 'checking',
      balance: 5000,
      institution: 'Chase',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      isDeleted: false,
    });
    useFinanceStore.setState({ initialized: true, data: db, accessToken: null });

    await useFinanceStore.getState().commitCsvImport({
      rows: [
        {
          date: '2026-12-10',
          merchant: 'Old Rent',
          categoryName: 'Rent & Housing',
          accountName: 'Checking',
          originalStatement: 'RENT',
          notes: '',
          type: 'debit',
          amount: 1000,
          tags: [],
          owner: 'Personal',
          reviewed: true,
          reviewedAt: null,
          reviewedBy: null,
          pending: false,
          externalId: 'ext-hist-1',
        },
      ],
      categoryResolutions: {},
      accountResolutions: {},
      updateBalances: false,
      duplicatesSkipped: 0,
    });

    expect(useFinanceStore.getState().data.accounts[0].balance).toBe(5000);
    const tx = useFinanceStore.getState().data.transactions[0];
    expect(tx.affectsBalance).toBe(false);

    useFinanceStore.getState().deleteTransaction(tx.id);
    expect(useFinanceStore.getState().data.accounts[0].balance).toBe(5000);
  });

  it('BUG-06: paired transfer edits prevent self-transfers, keep opposite directions, and unlink cleanly when changed to expense', () => {
    const db = createStarterDriveDatabase('USD');
    db.accounts.push(
      {
        id: 'chk',
        name: 'Checking',
        type: 'checking',
        balance: 5000,
        institution: 'Chase',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
        isDeleted: false,
      },
      {
        id: 'sav',
        name: 'Savings',
        type: 'savings',
        balance: 1000,
        institution: 'Chase',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
        isDeleted: false,
      },
    );
    useFinanceStore.setState({ initialized: true, data: db });

    useFinanceStore.getState().addTransfer({
      fromAccountId: 'chk',
      toAccountId: 'sav',
      amount: 500,
      date: '2026-12-15',
    });

    const outLeg = useFinanceStore
      .getState()
      .data.transactions.find((t) => t.accountId === 'chk')!;

    // Reject moving outLeg onto same account as sibling
    useFinanceStore.getState().updateTransaction(outLeg.id, { accountId: 'sav' });
    expect(
      useFinanceStore.getState().data.transactions.find((t) => t.id === outLeg.id)?.accountId,
    ).toBe('chk');

    // Flipping direction keeps sibling opposite & net worth unchanged ($6,000)
    useFinanceStore.getState().updateTransaction(outLeg.id, {
      transferDirection: 'credit',
    });
    expect(computeNetWorth(useFinanceStore.getState().data.accounts).netWorth).toBe(6000);
    const inLeg = useFinanceStore
      .getState()
      .data.transactions.find((t) => t.id !== outLeg.id)!;
    expect(inLeg.transferDirection).toBe('debit');

    // Changing type to 'debit' unlinks sibling cleanly without changing sibling's amount
    const expCat = db.categories.find((c) => c.type === 'expense')!;
    useFinanceStore.getState().updateTransaction(outLeg.id, {
      type: 'debit',
      categoryId: expCat.id,
      amount: 250,
    });
    const updatedSibling = useFinanceStore
      .getState()
      .data.transactions.find((t) => t.id === inLeg.id)!;
    expect(updatedSibling.transferGroupId).toBeNull();
    expect(updatedSibling.amount).toBe(500);
  });

  it('BUG-07 & BUG-15: CSV keeps same-day refunds, drops sci-notation externalId, and parses -0.00 as debit', () => {
    const db = createStarterDriveDatabase('USD');
    const csv = [
      'Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Reviewed,Reviewed At,Reviewed By,Pending,Id',
      '2026-12-11,Amazon,Shopping,Chase Card,AMZN MKTP,,-45.50,,Personal,FALSE,,,FALSE,2.62908E+17',
      '2026-12-11,Amazon,Shopping,Chase Card,AMZN MKTP,,45.50,,Personal,FALSE,,,FALSE,2.62908E+17',
    ].join('\n');

    const analysis = analyzeCsvImport(csv, db);
    expect(analysis.validRows).toHaveLength(2);
    expect(analysis.duplicateRows).toHaveLength(0);
    expect(analysis.validRows[0].externalId).toBeNull();
    expect(parseSignedAmount('-0.00')?.type).toBe('debit');

    const exported = exportTransactionsToCsv(
      [
        {
          id: 'real-uuid-1234',
          externalId: analysis.validRows[0].externalId,
          accountId: 'a1',
          categoryId: db.categories[0].id,
          type: 'debit',
          amount: 45.5,
          date: '2026-12-11',
          merchant: 'Amazon',
          originalStatement: 'AMZN MKTP',
          notes: '',
          tags: [],
          owner: 'Personal',
          pending: false,
          reviewed: false,
          reviewedAt: null,
          reviewedBy: null,
          createdAt: '2026-12-11T00:00:00Z',
          updatedAt: '2026-12-11T00:00:00Z',
          isDeleted: false,
        },
      ],
      [],
      db.categories,
    );
    expect(exported).toContain('real-uuid-1234');
    expect(exported).not.toContain('2.62908E+17');
  });

  it('BUG-08, BUG-13, BUG-18: counts orphaned-category txs, includes includeTransfers in drilldown URL, excludes transfer category from netSpent, and excludes Stock Market from groceries', () => {
    const db = createStarterDriveDatabase('USD');
    db.categories.push({
      id: 'stock-market-cat',
      name: 'Stock Market',
      budgetGroup: 'non_monthly',
      type: 'expense',
      color: '#6366F1',
      icon: 'trending-up',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      isDeleted: false,
    });
    db.transactions.push(
      {
        id: 'orphan-1',
        externalId: null,
        accountId: 'a1',
        categoryId: 'deleted-cat',
        type: 'debit',
        amount: 400,
        date: '2026-12-07',
        merchant: 'Orphaned Expense',
        originalStatement: '',
        notes: '',
        tags: [],
        owner: 'Personal',
        pending: false,
        reviewed: true,
        reviewedAt: null,
        reviewedBy: null,
        createdAt: '2026-12-07T00:00:00Z',
        updatedAt: '2026-12-07T00:00:00Z',
        isDeleted: false,
      },
      {
        id: 'stock-1',
        externalId: null,
        accountId: 'a1',
        categoryId: 'stock-market-cat',
        type: 'debit',
        amount: 1200,
        date: '2026-12-08',
        merchant: 'Fidelity Brokerage',
        originalStatement: '',
        notes: '',
        tags: [],
        owner: 'Personal',
        pending: false,
        reviewed: true,
        reviewedAt: null,
        reviewedBy: null,
        createdAt: '2026-12-08T00:00:00Z',
        updatedAt: '2026-12-08T00:00:00Z',
        isDeleted: false,
      },
    );

    const summary = computeMonthlySummary(db, '2026-12');
    expect(summary.totalSpending).toBe(1600);

    const report = computeTimeframeReport(db, 'monthly', '2026-12');
    expect(report.totalSpending).toBe(1600);
    expect(report.categoryBreakdown.some((c) => c.name === 'Uncategorized')).toBe(true);

    expect(
      buildReportTransactionsUrl({
        timeframe: 'monthly',
        anchorMonth: '2026-12',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        rangeLabel: 'December 2026',
        type: 'debit',
        accountFilter: 'all',
        includeTransfers: true,
      }),
    ).toBe('/transactions?type=debit&month=2026-12&includeTransfers=1');

    expect(
      computeCategoryNetSpent(
        db.transactions,
        'stock-market-cat',
        '2026-12-01',
        '2026-12-31',
        true,
        'transfer',
      ).netSpent,
    ).toBe(0);

    const review = computeYearReview(db, 2026);
    expect(review.groceries.totalSpent).toBe(0);
    expect(review.totalSpending).toBe(1600);
  });

  it('BUG-09: starter database uses epoch timestamps so offline fallback never overrides remote edits', () => {
    const starter = createStarterDriveDatabase('USD');
    expect(starter.metadata.lastUpdatedAt).toBe('1970-01-01T00:00:00.000Z');
    expect(starter.categories[0].updatedAt).toBe('1970-01-01T00:00:00.000Z');
  });
});
