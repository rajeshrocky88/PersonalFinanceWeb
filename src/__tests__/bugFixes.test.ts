import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FinanceDatabase,
  getEffectiveTransactionType,
  getTransactionFlowDirection,
} from '@/types/finance';
import { computeMonthlySummary, computeTimeframeReport } from '@/utils/calculations';
import { exportTransactionsToCsv } from '@/utils/csvExporter';
import { analyzeCsvImport, parseFlexibleDate } from '@/utils/csvImporter';
import { formatLocalDate, formatShortMonthLabel } from '@/utils/formatters';
import { createStarterDriveDatabase, generateDemoDatabase } from '@/utils/demoData';
import {
  clearTokenSession,
  loadTokenSession,
  normalizeClientIdInput,
  saveTokenSession,
  validateGoogleClientId,
} from '@/services/googleDrive';

// In-memory mock of localCache so Zustand store actions can be tested end-to-end in Node/jsdom
let memDataset: FinanceDatabase | null = null;
const memUndoRecords = new Map<string, unknown>();
let memSyncMeta: Record<string, unknown> = {
  fileId: null,
  lastKnownModifiedTime: null,
  lastSyncedAt: null,
  userEmail: null,
  userName: null,
  userPicture: null,
  hasUnsyncedChanges: false,
};

vi.mock('@/services/localCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/localCache')>();
  return {
    ...actual,
    loadCachedDataset: vi.fn(async () => (memDataset ? structuredClone(memDataset) : null)),
    saveCachedDataset: vi.fn(async (data: FinanceDatabase) => {
      memDataset = structuredClone(data);
    }),
    loadDriveSyncMeta: vi.fn(async () => ({ ...memSyncMeta })),
    saveDriveSyncMeta: vi.fn(async (meta: Record<string, unknown>) => {
      memSyncMeta = { ...meta };
    }),
    saveProfileStateAtomic: vi.fn(
      async (data: FinanceDatabase, meta: Record<string, unknown>) => {
        memDataset = structuredClone(data);
        memSyncMeta = { ...meta };
      },
    ),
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
      memDataset = null;
      memSyncMeta = { ...actual.EMPTY_DRIVE_SYNC_META };
      for (const k of Array.from(memUndoRecords.keys())) {
        if (k.startsWith('undo:drive:')) memUndoRecords.delete(k);
      }
    }),
  };
});

const syncWithDriveMock = vi.fn();
vi.mock('@/services/syncEngine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/syncEngine')>();
  return {
    ...actual,
    syncWithDrive: (...args: unknown[]) => syncWithDriveMock(...args),
  };
});

import { useFinanceStore } from '@/store/useFinanceStore';

const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('Bug report regressions', () => {
  beforeEach(() => {
    memDataset = null;
    memUndoRecords.clear();
    memSyncMeta = {
      fileId: null,
      lastKnownModifiedTime: null,
      lastSyncedAt: null,
      userEmail: null,
      userName: null,
      userPicture: null,
      hasUnsyncedChanges: false,
    };
    syncWithDriveMock.mockReset();
    clearTokenSession();
    if (typeof localStorage !== 'undefined' && typeof localStorage.clear === 'function') {
      localStorage.clear();
    }
    useFinanceStore.setState({
      initialized: false,
      accessToken: null,
      tokenExpiresAt: null,
      syncStatus: 'unsaved',
      syncError: null,
      lastImportUndoMeta: null,
      data: createStarterDriveDatabase('USD'),
    });
  });

  it('H1 & H2: preserves local calendar dates in evening US timezones and midnight UTC ISO strings', () => {
    expect(parseFlexibleDate('2026-12-11T00:00:00Z')).toBe('2026-12-11');
    expect(parseFlexibleDate('2026-12-11T23:59:59Z')).toBe('2026-12-11');

    // 18:14 local time (6:14 PM) must return the local date, not tomorrow in UTC
    const eveningLocal = new Date(2026, 11, 11, 18, 14, 0);
    expect(formatLocalDate(eveningLocal)).toBe('2026-12-11');
  });

  it('M1: YoY comparison labels include the year so Dec 2025 vs Dec 2026 are distinct', () => {
    expect(formatShortMonthLabel('2025-12')).toBe('Dec 2025');
    expect(formatShortMonthLabel('2026-12')).toBe('Dec 2026');
    expect(formatShortMonthLabel('2025-12')).not.toBe(formatShortMonthLabel('2026-12'));
  });

  it('L1 & L2: all generated fixture IDs are strict UUID v4 and contain zero future-dated transactions', () => {
    const anchor = new Date(2026, 11, 11, 12, 0, 0);
    const db = generateDemoDatabase(anchor);

    for (const a of db.accounts) expect(a.id).toMatch(UUID_V4_RE);
    for (const c of db.categories) expect(c.id).toMatch(UUID_V4_RE);
    for (const b of db.budgets) expect(b.id).toMatch(UUID_V4_RE);
    for (const t of db.transactions) {
      expect(t.id).toMatch(UUID_V4_RE);
      if (t.transferGroupId) {
        expect(t.transferGroupId).toMatch(UUID_V4_RE);
      }
      expect(t.date <= '2026-12-11').toBe(true);
    }
  });

  it('M5: analyzeCsvImport deduplicates mapped accounts via accountNameOverrides', () => {
    const db = generateDemoDatabase(new Date(2026, 11, 11, 12, 0, 0));
    const existingTx = db.transactions.find(
      (t) => t.accountId === '11111111-1111-4111-8111-111111111103' && !t.externalId,
    )!;
    const cat = db.categories.find((c) => c.id === existingTx.categoryId)!;
    const signed = existingTx.type === 'credit' ? existingTx.amount : -existingTx.amount;

    const csv = [
      'Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Reviewed,Reviewed At,Reviewed By,Pending,Id',
      `${existingTx.date},"${existingTx.merchant}","${cat.name}",My External Sapphire Alias,"${existingTx.originalStatement}",,${signed},,Personal,FALSE,,,FALSE,2.62908E+17`,
    ].join('\n');

    // Without account override: appears as 1 new row under unmatched account
    const unmapped = analyzeCsvImport(csv, db);
    expect(unmapped.validRows).toHaveLength(1);

    // With account override mapped to 'CREDIT CARD (...6922)': recognized as composite duplicate!
    const mapped = analyzeCsvImport(csv, db, {
      accountNameOverrides: { 'My External Sapphire Alias': 'CREDIT CARD (...6922)' },
    });
    expect(mapped.validRows).toHaveLength(0);
    expect(mapped.duplicateRows).toHaveLength(1);
    expect(mapped.duplicateRows[0].duplicateReason).toBe('composite');
  });

  it('C1, C3 & C4: scopes CSV import undo cleanly, preserves post-import edits, and respects category type', async () => {
    memDataset = generateDemoDatabase(new Date(2026, 11, 11, 12, 0, 0));
    memSyncMeta = {
      fileId: 'drive-file-1',
      lastKnownModifiedTime: '2026-12-11T00:00:00Z',
      lastSyncedAt: '2026-12-11T00:00:00Z',
      userEmail: 'user@example.com',
      userName: 'Test User',
      userPicture: null,
      hasUnsyncedChanges: false,
    };
    await useFinanceStore.getState().initialize();

    // Import 1 income row creating a new 'Bonus Income' category with type: 'income'
    await useFinanceStore.getState().commitCsvImport({
      rows: [
        {
          date: '2026-12-10',
          merchant: 'Year-End Bonus',
          categoryName: 'Bonus Income',
          accountName: 'Free Checking (...6777)',
          originalStatement: 'BONUS PAYROLL',
          notes: '',
          type: 'credit',
          amount: 1500,
          tags: [],
          owner: 'Personal',
          reviewed: true,
          reviewedAt: null,
          reviewedBy: null,
          pending: false,
          externalId: 'bonus-1',
        },
      ],
      categoryResolutions: {
        'Bonus Income': { action: 'create', budgetGroup: 'non_monthly', type: 'income' },
      },
      accountResolutions: {},
      updateBalances: true,
      duplicatesSkipped: 0,
    });

    const createdCat = useFinanceStore
      .getState()
      .data.categories.find((c) => c.name === 'Bonus Income' && !c.isDeleted);
    expect(createdCat?.type).toBe('income');

    // Make an unrelated edit AFTER the import
    const postImportTx = useFinanceStore.getState().addTransaction({
      externalId: null,
      accountId: '11111111-1111-4111-8111-111111111101',
      categoryId: '22222222-2222-4222-8222-222222222205',
      type: 'debit',
      amount: 25,
      date: '2026-12-11',
      merchant: 'Post-Import Coffee',
      originalStatement: 'COFFEE SHOP',
      notes: '',
      tags: [],
      owner: 'Personal',
      pending: false,
      reviewed: true,
      reviewedAt: null,
      reviewedBy: null,
    });

    // Undo import: Bonus row is removed, but Post-Import Coffee survives! (C3)
    expect(useFinanceStore.getState().lastImportUndoMeta?.addedCount).toBe(1);
    await useFinanceStore.getState().undoLastImport();

    const activeTxs = useFinanceStore
      .getState()
      .data.transactions.filter((t) => !t.isDeleted);
    expect(activeTxs.some((t) => t.merchant === 'Year-End Bonus')).toBe(false);
    expect(activeTxs.some((t) => t.id === postImportTx.id)).toBe(true);

    // Signing out clears local Drive cache & resets starter categories (H8)
    await useFinanceStore.getState().disconnectGoogleDrive(true);
    expect(useFinanceStore.getState().lastImportUndoMeta).toBeNull();
    expect(
      useFinanceStore.getState().data.categories.filter((c) => !c.isDeleted).length,
    ).toBeGreaterThan(0);
  });

  it('C2: preserves edits made while syncNow is in flight and queues follow-up sync', async () => {
    await useFinanceStore.getState().initialize();
    const acc = useFinanceStore.getState().addAccount({
      name: 'Drive Checking',
      type: 'checking',
      balance: 1000,
      institution: 'Test Bank',
    });

    useFinanceStore.setState({
      accessToken: 'valid-token',
      tokenExpiresAt: Date.now() + 3600_000,
      syncMeta: {
        fileId: 'drive-file-1',
        lastKnownModifiedTime: '2026-12-11T00:00:00Z',
        lastSyncedAt: '2026-12-11T00:00:00Z',
        userEmail: 'user@example.com',
        hasUnsyncedChanges: true,
      },
    });

    let resolveFirstSync!: (val: unknown) => void;
    syncWithDriveMock
      .mockImplementationOnce(
        ({ localData, syncMeta }: { localData: FinanceDatabase; syncMeta: Record<string, unknown> }) =>
          new Promise((resolve) => {
            resolveFirstSync = () =>
              resolve({
                data: structuredClone(localData),
                syncMeta: { ...syncMeta, lastKnownModifiedTime: '2026-12-11T01:00:00Z' },
                mergedFromRemote: false,
                remoteWinsCount: 0,
              });
          }),
      )
      .mockImplementationOnce(
        async ({ localData, syncMeta }: { localData: FinanceDatabase; syncMeta: Record<string, unknown> }) => ({
          data: structuredClone(localData),
          syncMeta: { ...syncMeta, lastKnownModifiedTime: '2026-12-11T01:01:00Z' },
          mergedFromRemote: false,
          remoteWinsCount: 0,
        }),
      );

    const syncPromise = useFinanceStore.getState().syncNow();

    // Mutate state WHILE the first sync network request is still in flight
    const catId = useFinanceStore.getState().data.categories[0].id;
    const inFlightTx = useFinanceStore.getState().addTransaction({
      externalId: null,
      accountId: acc.id,
      categoryId: catId,
      type: 'debit',
      amount: 50,
      date: '2026-12-11',
      merchant: 'In-Flight Grocery',
      originalStatement: '',
      notes: '',
      tags: [],
      owner: 'Personal',
      pending: false,
      reviewed: true,
      reviewedAt: null,
      reviewedBy: null,
    });

    resolveFirstSync(undefined);
    await syncPromise;

    // Both the in-flight transaction AND the follow-up resync must succeed!
    const finalState = useFinanceStore.getState();
    expect(syncWithDriveMock).toHaveBeenCalledTimes(2);
    expect(
      finalState.data.transactions.some((t) => !t.isDeleted && t.id === inFlightTx.id),
    ).toBe(true);
    expect(finalState.syncStatus).toBe('synced');
  });

  it('M2, M3, M4 & L3: keeps paired transfers in sync, cascades account delete, guards last category, and uses Balance Adjustment category', async () => {
    memDataset = generateDemoDatabase(new Date(2026, 11, 11, 12, 0, 0));
    await useFinanceStore.getState().initialize();

    const checkingId = '11111111-1111-4111-8111-111111111101';
    const savingsId = '11111111-1111-4111-8111-111111111102';
    const startChecking = useFinanceStore
      .getState()
      .data.accounts.find((a) => a.id === checkingId)!.balance;
    const startSavings = useFinanceStore
      .getState()
      .data.accounts.find((a) => a.id === savingsId)!.balance;

    // Record $200 transfer from Checking -> Savings
    useFinanceStore.getState().addTransfer({
      fromAccountId: checkingId,
      toAccountId: savingsId,
      amount: 200,
      date: '2026-12-11',
      notes: 'Move to savings',
    });

    const outLeg = useFinanceStore
      .getState()
      .data.transactions.find(
        (t) => !t.isDeleted && t.accountId === checkingId && t.notes === 'Move to savings',
      )!;

    // Edit one leg to $300 -> both legs & both account balances update (M2)
    useFinanceStore.getState().updateTransaction(outLeg.id, { amount: 300 }, true);
    const legsAfterEdit = useFinanceStore
      .getState()
      .data.transactions.filter(
        (t) => !t.isDeleted && t.transferGroupId === outLeg.transferGroupId,
      );
    expect(legsAfterEdit).toHaveLength(2);
    expect(legsAfterEdit.every((l) => l.amount === 300)).toBe(true);
    expect(
      useFinanceStore.getState().data.accounts.find((a) => a.id === checkingId)!.balance,
    ).toBe(startChecking - 300);
    expect(
      useFinanceStore.getState().data.accounts.find((a) => a.id === savingsId)!.balance,
    ).toBe(startSavings + 300);

    // Delete one leg -> both legs soft-delete and both balances restore (M2)
    useFinanceStore.getState().deleteTransaction(outLeg.id, true);
    expect(
      useFinanceStore
        .getState()
        .data.transactions.filter(
          (t) => !t.isDeleted && t.transferGroupId === outLeg.transferGroupId,
        ),
    ).toHaveLength(0);
    expect(
      useFinanceStore.getState().data.accounts.find((a) => a.id === checkingId)!.balance,
    ).toBe(startChecking);
    expect(
      useFinanceStore.getState().data.accounts.find((a) => a.id === savingsId)!.balance,
    ).toBe(startSavings);

    // Reconcile balance -> logs under 'Balance Adjustment', NOT 'Credit Card Payment' (L3)
    useFinanceStore
      .getState()
      .reconcileAccountBalance(checkingId, startChecking + 50, true, 'Audit');
    const adjTx = useFinanceStore
      .getState()
      .data.transactions.find((t) => !t.isDeleted && t.merchant === 'Balance Reconciliation')!;
    const adjCat = useFinanceStore
      .getState()
      .data.categories.find((c) => c.id === adjTx.categoryId)!;
    expect(adjCat.name).toBe('Balance Adjustment');

    // Guard deleting last income category (M4)
    const incomeCats = useFinanceStore
      .getState()
      .data.categories.filter((c) => !c.isDeleted && c.type === 'income');
    for (let i = 0; i < incomeCats.length - 1; i++) {
      expect(useFinanceStore.getState().deleteCategory(incomeCats[i].id)).toBe(true);
    }
    const lastIncome = incomeCats[incomeCats.length - 1];
    expect(useFinanceStore.getState().deleteCategory(lastIncome.id)).toBe(false);

    // Deleting an account cascades to its transactions (M3)
    useFinanceStore.getState().deleteAccount(savingsId);
    expect(
      useFinanceStore
        .getState()
        .data.transactions.filter((t) => !t.isDeleted && t.accountId === savingsId),
    ).toHaveLength(0);
  });

  it('OAuth Client ID sanitizer strips quotes/.env/JSON and rejects secrets, Desktop JSON, or placeholders', () => {
    expect(
      normalizeClientIdInput(
        'VITE_GOOGLE_CLIENT_ID="482910482910-abc123xyz.apps.googleusercontent.com"\n',
      ).clientId,
    ).toBe('482910482910-abc123xyz.apps.googleusercontent.com');

    expect(
      validateGoogleClientId(
        '{"web":{"client_id":"482910482910-abc123xyz.apps.googleusercontent.com"}}',
      ),
    ).toEqual({
      valid: true,
      clientId: '482910482910-abc123xyz.apps.googleusercontent.com',
    });

    // Rejects Desktop ("installed") OAuth JSON
    const desktopRes = validateGoogleClientId(
      '{"installed":{"client_id":"482910482910-desktop.apps.googleusercontent.com"}}',
    );
    expect(desktopRes.valid).toBe(false);
    expect(desktopRes.error).toContain('Web application');

    // Rejects Client Secret (GOCSPX-...)
    const secretRes = validateGoogleClientId('GOCSPX-abcdef123456');
    expect(secretRes.valid).toBe(false);
    expect(secretRes.error).toContain('Client Secret');

    // Rejects placeholders & truncated IDs missing .apps.googleusercontent.com
    expect(validateGoogleClientId('1234567890-abc.apps.googleusercontent.com').valid).toBe(false);
    expect(validateGoogleClientId('482910482910-abc123xyz').valid).toBe(false);
  });

  it('Supports Transfer as a first-class transaction type (paired, single-account, and edit from debit -> transfer)', async () => {
    memDataset = generateDemoDatabase(new Date(2026, 11, 11, 12, 0, 0));
    await useFinanceStore.getState().initialize();

    const checkingId = '11111111-1111-4111-8111-111111111101';
    const creditCardId = '11111111-1111-4111-8111-111111111103';
    const groceriesCatId = '22222222-2222-4222-8222-222222222205';

    const summaryBefore = computeMonthlySummary(useFinanceStore.getState().data, '2026-12');
    const checkingBefore = useFinanceStore
      .getState()
      .data.accounts.find((a) => a.id === checkingId)!.balance;
    const ccBefore = useFinanceStore
      .getState()
      .data.accounts.find((a) => a.id === creditCardId)!.balance;

    // 1. Paired transfer: pay $500 from Checking -> Credit Card
    useFinanceStore.getState().addTransfer({
      fromAccountId: checkingId,
      toAccountId: creditCardId,
      amount: 500,
      date: '2026-12-11',
      notes: 'CC payoff',
    });

    const transferLegs = useFinanceStore
      .getState()
      .data.transactions.filter((t) => !t.isDeleted && t.notes === 'CC payoff');
    expect(transferLegs).toHaveLength(2);
    expect(transferLegs.every((t) => t.type === 'transfer')).toBe(true);

    const outLeg = transferLegs.find((t) => t.accountId === checkingId)!;
    const inLeg = transferLegs.find((t) => t.accountId === creditCardId)!;
    expect(getTransactionFlowDirection(outLeg)).toBe('debit');
    expect(getTransactionFlowDirection(inLeg)).toBe('credit');
    expect(getEffectiveTransactionType(outLeg)).toBe('transfer');

    // Checking decreased by 500; Credit Card owed decreased by 500
    expect(
      useFinanceStore.getState().data.accounts.find((a) => a.id === checkingId)!.balance,
    ).toBe(checkingBefore - 500);
    expect(
      useFinanceStore.getState().data.accounts.find((a) => a.id === creditCardId)!.balance,
    ).toBe(ccBefore - 500);

    // 2. Single-account transfer (even if assigned an expense categoryId, type === 'transfer' excludes it from spending!)
    const singleTransfer = useFinanceStore.getState().addTransaction({
      externalId: null,
      accountId: checkingId,
      categoryId: groceriesCatId,
      type: 'transfer',
      transferDirection: 'debit',
      amount: 300,
      date: '2026-12-11',
      merchant: 'External Brokerage Transfer',
      originalStatement: 'EXT BROKERAGE ACH',
      notes: '',
      tags: [],
      owner: 'Personal',
      pending: false,
      reviewed: true,
      reviewedAt: null,
      reviewedBy: null,
    });

    const summaryAfter = computeMonthlySummary(useFinanceStore.getState().data, '2026-12');
    expect(summaryAfter.totalSpending).toBe(summaryBefore.totalSpending);
    expect(summaryAfter.totalIncome).toBe(summaryBefore.totalIncome);

    // CSV export preserves negative sign for outgoing transfer and positive sign for incoming transfer
    const csv = exportTransactionsToCsv(
      [outLeg, inLeg, singleTransfer],
      useFinanceStore.getState().data.accounts,
      useFinanceStore.getState().data.categories,
    );
    expect(csv).toContain('-500.00');
    expect(csv).toContain('500.00');
    expect(csv).toContain('-300.00');
  });

  it('Retains Google OAuth session across simulated page reloads via sessionStorage', async () => {
    clearTokenSession();
    const futureExpiry = Date.now() + 3600_000;
    saveTokenSession({
      accessToken: 'persisted-google-token',
      expiresAt: futureExpiry,
      userEmail: 'rajesh.rocky88@gmail.com',
    });
    expect(loadTokenSession()?.accessToken).toBe('persisted-google-token');

    memSyncMeta = {
      fileId: 'drive-file-123',
      lastKnownModifiedTime: '2026-12-17T10:00:00Z',
      lastSyncedAt: '2026-12-17T10:00:00Z',
      userEmail: 'rajesh.rocky88@gmail.com',
      userName: 'Rajesh',
      userPicture: null,
      hasUnsyncedChanges: false,
    };
    useFinanceStore.setState({
      initialized: false,
      accessToken: null,
      tokenExpiresAt: null,
    });

    await useFinanceStore.getState().initialize();
    expect(useFinanceStore.getState().accessToken).toBe('persisted-google-token');
    expect(useFinanceStore.getState().syncStatus).toBe('synced');

    // Expired token is automatically discarded
    saveTokenSession({
      accessToken: 'expired-token',
      expiresAt: Date.now() - 1000,
      userEmail: 'rajesh.rocky88@gmail.com',
    });
    expect(loadTokenSession()).toBeNull();
  });

  it('computeTimeframeReport with includeTransfers does not pollute categoryBreakdown', () => {
    const db = generateDemoDatabase(new Date(2026, 11, 11, 12, 0, 0));
    const reportWithoutTransfers = computeTimeframeReport(db, 'monthly', '2026-12', {
      includeTransfers: false,
    });
    const reportWithTransfers = computeTimeframeReport(db, 'monthly', '2026-12', {
      includeTransfers: true,
    });
    expect(reportWithTransfers.categoryBreakdown.map((c) => c.name)).toEqual(
      reportWithoutTransfers.categoryBreakdown.map((c) => c.name),
    );
  });
});
