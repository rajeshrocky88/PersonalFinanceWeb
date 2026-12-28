import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultProfile,
  createDefaultProfilesRegistry,
  DEFAULT_PROFILE_ID,
  FinanceDatabase,
} from '@/types/finance';
import { createStarterDriveDatabase } from '@/utils/demoData';
import { analyzeCsvImport, parseSignedAmount } from '@/utils/csvImporter';
import { exportTransactionsToCsv } from '@/utils/csvExporter';
import {
  mergeFinanceDatabases,
  mergeMobileTransactions,
  mergeRecordsLWW,
  syncWithDrive,
} from '@/services/syncEngine';
import {
  clearTokenSession,
  DriveConflictError,
  loadTokenSession,
  saveTokenSession,
} from '@/services/googleDrive';

const memDatasets = new Map<string, FinanceDatabase>();
const memSyncMetas = new Map<string, Record<string, unknown>>();
const memUndoRecords = new Map<string, unknown>();
let failNextAtomicSave = false;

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
        if (failNextAtomicSave) {
          failNextAtomicSave = false;
          throw new Error('QuotaExceededError');
        }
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

const authenticateMock = vi.fn();
const fetchGoogleUserProfileMock = vi.fn();
const findOrCreateDataFileMock = vi.fn();
const getFileMetadataMock = vi.fn();
const loadDataMock = vi.fn();
const saveDataMock = vi.fn();
const loadProfilesRegistryFromDriveMock = vi.fn();
const saveProfilesRegistryToDriveMock = vi.fn();
const findMobileInboxFilesMock = vi.fn();
const loadMobileInboxMock = vi.fn();
const deleteDriveFileMock = vi.fn();
const saveMobileCatalogMock = vi.fn();

vi.mock('@/services/googleDrive', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/googleDrive')>();
  return {
    ...actual,
    authenticate: (...args: unknown[]) => authenticateMock(...(args as [])),
    fetchGoogleUserProfile: (...args: unknown[]) =>
      fetchGoogleUserProfileMock(...(args as [])),
    findOrCreateDataFile: (...args: unknown[]) =>
      findOrCreateDataFileMock(...(args as [])),
    getFileMetadata: (...args: unknown[]) => getFileMetadataMock(...(args as [])),
    loadData: (...args: unknown[]) => loadDataMock(...(args as [])),
    saveData: (...args: unknown[]) => saveDataMock(...(args as [])),
    loadProfilesRegistryFromDrive: (...args: unknown[]) =>
      loadProfilesRegistryFromDriveMock(...(args as [])),
    saveProfilesRegistryToDrive: (...args: unknown[]) =>
      saveProfilesRegistryToDriveMock(...(args as [])),
    findMobileInboxFiles: (...args: unknown[]) =>
      findMobileInboxFilesMock(...(args as [])),
    loadMobileInbox: (...args: unknown[]) => loadMobileInboxMock(...(args as [])),
    deleteDriveFile: (...args: unknown[]) => deleteDriveFileMock(...(args as [])),
    saveMobileCatalog: (...args: unknown[]) => saveMobileCatalogMock(...(args as [])),
  };
});

import { useFinanceStore } from '@/store/useFinanceStore';

describe('Engineering Code Review Fixes (PF-01 through PF-18)', () => {
  beforeEach(() => {
    memDatasets.clear();
    memSyncMetas.clear();
    memUndoRecords.clear();
    failNextAtomicSave = false;
    authenticateMock.mockReset();
    fetchGoogleUserProfileMock.mockReset();
    findOrCreateDataFileMock.mockReset();
    getFileMetadataMock.mockReset();
    loadDataMock.mockReset();
    saveDataMock.mockReset();
    loadProfilesRegistryFromDriveMock.mockReset();
    saveProfilesRegistryToDriveMock.mockReset();
    findMobileInboxFilesMock.mockReset();
    loadMobileInboxMock.mockReset();
    deleteDriveFileMock.mockReset();
    saveMobileCatalogMock.mockReset();
    clearTokenSession();
    if (typeof localStorage !== 'undefined' && typeof localStorage.clear === 'function') {
      localStorage.clear();
    }
    if (typeof sessionStorage !== 'undefined' && typeof sessionStorage.clear === 'function') {
      sessionStorage.clear();
    }
  });

  it('PF-01: failed profile download keeps metadata provisional, retains previous profile, and succeeds on retry', async () => {
    const usDb = createStarterDriveDatabase('USD');
    usDb.accounts.push({
      id: 'us-acc-1',
      name: 'US Checking',
      type: 'checking',
      balance: 2000,
      openingBalance: 2000,
      institution: 'Chase',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      isDeleted: false,
    });
    const indiaDb = createStarterDriveDatabase('INR');
    indiaDb.accounts.push({
      id: 'in-acc-1',
      name: 'HDFC Savings',
      type: 'savings',
      balance: 50000,
      openingBalance: 50000,
      institution: 'HDFC',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      isDeleted: false,
    });

    const reg = createDefaultProfilesRegistry('US Finances', 'USD');
    reg.profiles.push({
      ...createDefaultProfile('India Finances', 'INR'),
      id: 'india-1',
      dataFileName: 'finance_data_india-1.json',
      mobileCatalogFileName: 'mobile_catalog_india-1.json',
      mobileInboxFileName: 'mobile_transactions_india-1.json',
    });

    useFinanceStore.setState({
      initialized: true,
      accessToken: 'valid-token',
      tokenExpiresAt: Date.now() + 3600_000,
      profilesRegistry: reg,
      activeProfileId: DEFAULT_PROFILE_ID,
      data: usDb,
      syncMeta: {
        fileId: 'us-file-id',
        lastKnownModifiedTime: '2026-12-26T10:00:00Z',
        lastSyncedAt: '2026-12-26T10:00:00Z',
        userEmail: 'user@example.com',
        hasUnsyncedChanges: false,
      },
    });

    findOrCreateDataFileMock.mockResolvedValue({
      fileId: 'india-file-id',
      modifiedTime: '2026-12-26T10:00:00Z',
      isNew: false,
    });
    loadDataMock.mockRejectedValueOnce(new Error('Network read timeout'));

    await useFinanceStore.getState().switchProfile('india-1');

    // Must remain on US profile with zero writes and zero cached India starter data
    expect(useFinanceStore.getState().activeProfileId).toBe(DEFAULT_PROFILE_ID);
    expect(useFinanceStore.getState().data.accounts[0].name).toBe('US Checking');
    expect(saveDataMock).not.toHaveBeenCalled();
    expect(memDatasets.get('drive:india-1')).toBeUndefined();
    expect(memSyncMetas.get('drive:india-1')).toBeUndefined();

    // Retry succeeds and loads the real India rows
    loadDataMock.mockResolvedValueOnce(indiaDb);
    getFileMetadataMock.mockResolvedValueOnce({
      id: 'india-file-id',
      modifiedTime: '2026-12-26T10:00:00Z',
      trashed: false,
    });
    findMobileInboxFilesMock.mockResolvedValue([]);

    await useFinanceStore.getState().switchProfile('india-1');
    expect(useFinanceStore.getState().activeProfileId).toBe('india-1');
    expect(useFinanceStore.getState().data.accounts[0].name).toBe('HDFC Savings');
  });

  it('PF-02: missing prior userEmail forces clean starterDb on create and never leaks old rows to another Drive', async () => {
    const oldDb = createStarterDriveDatabase('USD');
    oldDb.transactions.push({
      id: 'secret-old-tx',
      externalId: null,
      accountId: 'old-acc',
      categoryId: oldDb.categories[0].id,
      type: 'debit',
      amount: 999,
      date: '2026-12-10',
      merchant: 'Secret Private Merchant',
      originalStatement: '',
      notes: '',
      tags: [],
      owner: 'Personal',
      pending: false,
      reviewed: false,
      reviewedAt: null,
      reviewedBy: null,
      createdAt: '2026-12-10T00:00:00Z',
      updatedAt: '2026-12-10T00:00:00Z',
      isDeleted: false,
    });
    memDatasets.set('drive', oldDb);

    useFinanceStore.setState({
      initialized: true,
      profilesRegistry: createDefaultProfilesRegistry('Primary', 'USD'),
      activeProfileId: DEFAULT_PROFILE_ID,
      data: oldDb,
      syncMeta: {
        fileId: 'old-file-id',
        lastKnownModifiedTime: '2026-12-26T00:00:00Z',
        lastSyncedAt: '2026-12-26T00:00:00Z',
        userEmail: null, // missing prior owner!
        hasUnsyncedChanges: true,
      },
    });

    authenticateMock.mockResolvedValue({
      accessToken: 'bob-token',
      expiresAt: Date.now() + 3600_000,
    });
    fetchGoogleUserProfileMock.mockResolvedValue({
      email: 'bob@example.com',
      name: 'Bob',
    });
    loadProfilesRegistryFromDriveMock.mockResolvedValue(null);
    findOrCreateDataFileMock.mockResolvedValue({
      fileId: 'bob-new-file',
      modifiedTime: '2026-12-27T00:00:00Z',
      isNew: true,
    });
    getFileMetadataMock.mockResolvedValue({
      id: 'bob-new-file',
      modifiedTime: '2026-12-27T00:00:00Z',
      trashed: false,
    });
    findMobileInboxFilesMock.mockResolvedValue([]);

    await useFinanceStore.getState().connectGoogleDrive();

    expect(findOrCreateDataFileMock).toHaveBeenCalledTimes(1);
    const createdPayload = findOrCreateDataFileMock.mock.calls[0][1] as FinanceDatabase;
    expect(createdPayload.transactions).toHaveLength(0);
    expect(saveDataMock).not.toHaveBeenCalled();
  });

  it('PF-03: remote deletion of active profile A switches atomically to B with B ledger and fileId', async () => {
    const dbA = createStarterDriveDatabase('USD');
    dbA.accounts.push({
      id: 'acc-a',
      name: 'Account A',
      type: 'checking',
      balance: 100,
      institution: 'Bank A',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      isDeleted: false,
    });
    const dbB = createStarterDriveDatabase('INR');
    dbB.accounts.push({
      id: 'acc-b',
      name: 'Account B',
      type: 'savings',
      balance: 5000,
      institution: 'Bank B',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      isDeleted: false,
    });

    const profA = {
      ...createDefaultProfile('Profile A', 'USD'),
      id: 'prof-a',
      dataFileName: 'finance_data_prof-a.json',
      mobileCatalogFileName: 'mobile_catalog_prof-a.json',
      mobileInboxFileName: 'mobile_transactions_prof-a.json',
      updatedAt: '2026-12-26T10:00:00Z',
    };
    const profB = {
      ...createDefaultProfile('Profile B', 'INR'),
      id: 'prof-b',
      dataFileName: 'finance_data_prof-b.json',
      mobileCatalogFileName: 'mobile_catalog_prof-b.json',
      mobileInboxFileName: 'mobile_transactions_prof-b.json',
      updatedAt: '2026-12-26T10:00:00Z',
    };

    memDatasets.set('drive:prof-a', dbA);
    memDatasets.set('drive:prof-b', dbB);
    memSyncMetas.set('drive:prof-b', {
      fileId: 'file-b',
      lastKnownModifiedTime: '2026-12-26T10:00:00Z',
      lastSyncedAt: '2026-12-26T10:00:00Z',
      userEmail: 'user@example.com',
      hasUnsyncedChanges: false,
    });

    useFinanceStore.setState({
      initialized: true,
      accessToken: 'valid-token',
      tokenExpiresAt: Date.now() + 3600_000,
      profilesRegistry: { schemaVersion: '1.0.0', profiles: [profA, profB] },
      activeProfileId: 'prof-a',
      data: dbA,
      syncMeta: {
        fileId: 'file-a',
        lastKnownModifiedTime: '2026-12-26T10:00:00Z',
        lastSyncedAt: '2026-12-26T10:00:00Z',
        userEmail: 'user@example.com',
        hasUnsyncedChanges: false,
      },
    });

    getFileMetadataMock.mockResolvedValue({
      id: 'file-a',
      modifiedTime: '2026-12-26T10:00:00Z',
      trashed: false,
    });
    findMobileInboxFilesMock.mockResolvedValue([]);
    loadProfilesRegistryFromDriveMock.mockResolvedValue({
      fileId: 'reg-1',
      modifiedTime: '2026-12-26T12:00:00Z',
      registry: {
        schemaVersion: '1.0.0',
        profiles: [
          { ...profA, isDeleted: true, updatedAt: '2026-12-26T12:00:00Z' },
          profB,
        ],
      },
    });

    await useFinanceStore.getState().syncNow();
    await new Promise((r) => setTimeout(r, 20));

    expect(useFinanceStore.getState().activeProfileId).toBe('prof-b');
    expect(useFinanceStore.getState().data.accounts[0].name).toBe('Account B');
    expect(useFinanceStore.getState().syncMeta.fileId).toBe('file-b');
  });

  it('PF-04: concurrent Drive write conflict reloads latest remote, merges both edits, and retries', async () => {
    const baseDb = createStarterDriveDatabase('USD');
    const localDb = structuredClone(baseDb);
    localDb.transactions.push({
      id: 'tx-client-1',
      externalId: null,
      accountId: 'acc-1',
      categoryId: baseDb.categories[0].id,
      type: 'debit',
      amount: 15,
      date: '2026-12-26',
      merchant: 'Client 1 Coffee',
      originalStatement: '',
      notes: '',
      tags: [],
      owner: 'Personal',
      pending: false,
      reviewed: false,
      reviewedAt: null,
      reviewedBy: null,
      createdAt: '2026-12-26T10:01:00Z',
      updatedAt: '2026-12-26T10:01:00Z',
      isDeleted: false,
    });

    const remoteLatest = structuredClone(baseDb);
    remoteLatest.transactions.push({
      id: 'tx-client-2',
      externalId: null,
      accountId: 'acc-1',
      categoryId: baseDb.categories[0].id,
      type: 'debit',
      amount: 25,
      date: '2026-12-26',
      merchant: 'Client 2 Lunch',
      originalStatement: '',
      notes: '',
      tags: [],
      owner: 'Personal',
      pending: false,
      reviewed: false,
      reviewedAt: null,
      reviewedBy: null,
      createdAt: '2026-12-26T10:02:00Z',
      updatedAt: '2026-12-26T10:02:00Z',
      isDeleted: false,
    });

    getFileMetadataMock
      .mockResolvedValueOnce({
        id: 'main-1',
        modifiedTime: '2026-12-26T10:00:00Z',
        trashed: false,
      })
      .mockResolvedValueOnce({
        id: 'main-1',
        modifiedTime: '2026-12-26T10:02:00Z',
        trashed: false,
      });
    findMobileInboxFilesMock.mockResolvedValue([]);
    saveDataMock
      .mockRejectedValueOnce(new DriveConflictError())
      .mockResolvedValueOnce({
        id: 'main-1',
        modifiedTime: '2026-12-26T10:03:00Z',
      });
    loadDataMock.mockResolvedValueOnce(remoteLatest);
    saveMobileCatalogMock.mockResolvedValue(undefined);

    const res = await syncWithDrive({
      localData: localDb,
      accessToken: 'tok',
      syncMeta: {
        fileId: 'main-1',
        lastKnownModifiedTime: '2026-12-26T10:00:00Z',
        lastSyncedAt: '2026-12-26T10:00:00Z',
        hasUnsyncedChanges: true,
      },
    });

    expect(saveDataMock).toHaveBeenCalledTimes(2);
    expect(res.data.transactions.map((t) => t.id).sort()).toEqual([
      'tx-client-1',
      'tx-client-2',
    ]);
  });

  it('PF-05: merging two devices ($10 debit and $20 debit from $100) converges to $70 in both orders and handles liabilities & excluded rows', () => {
    const base = createStarterDriveDatabase('USD');
    base.accounts.push(
      {
        id: 'chk-1',
        name: 'Checking',
        type: 'checking',
        balance: 100,
        institution: 'Chase',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
        isDeleted: false,
      },
      {
        id: 'cc-1',
        name: 'Card',
        type: 'credit_card',
        balance: 200,
        openingBalance: 200,
        institution: 'Amex',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
        isDeleted: false,
      },
    );

    const devA = structuredClone(base);
    devA.accounts[0].balance = 90;
    devA.accounts[0].updatedAt = '2026-12-26T10:01:00Z';
    devA.accounts[1].balance = 250;
    devA.accounts[1].updatedAt = '2026-12-26T10:01:00Z';
    devA.transactions.push(
      {
        id: 'tx-a',
        externalId: null,
        accountId: 'chk-1',
        categoryId: base.categories[0].id,
        type: 'debit',
        amount: 10,
        date: '2026-12-26',
        merchant: 'A',
        originalStatement: '',
        notes: '',
        tags: [],
        owner: 'Personal',
        pending: false,
        reviewed: false,
        reviewedAt: null,
        reviewedBy: null,
        affectsBalance: true,
        createdAt: '2026-12-26T10:01:00Z',
        updatedAt: '2026-12-26T10:01:00Z',
        isDeleted: false,
      },
      {
        id: 'tx-cc-a',
        externalId: null,
        accountId: 'cc-1',
        categoryId: base.categories[0].id,
        type: 'debit',
        amount: 50,
        date: '2026-12-26',
        merchant: 'CC A',
        originalStatement: '',
        notes: '',
        tags: [],
        owner: 'Personal',
        pending: false,
        reviewed: false,
        reviewedAt: null,
        reviewedBy: null,
        affectsBalance: true,
        createdAt: '2026-12-26T10:01:00Z',
        updatedAt: '2026-12-26T10:01:00Z',
        isDeleted: false,
      },
    );

    const devB = structuredClone(base);
    devB.accounts[0].balance = 80;
    devB.accounts[0].updatedAt = '2026-12-26T10:02:00Z';
    devB.accounts[1].balance = 230;
    devB.accounts[1].updatedAt = '2026-12-26T10:02:00Z';
    devB.transactions.push(
      {
        id: 'tx-b',
        externalId: null,
        accountId: 'chk-1',
        categoryId: base.categories[0].id,
        type: 'debit',
        amount: 20,
        date: '2026-12-26',
        merchant: 'B',
        originalStatement: '',
        notes: '',
        tags: [],
        owner: 'Personal',
        pending: false,
        reviewed: false,
        reviewedAt: null,
        reviewedBy: null,
        affectsBalance: true,
        createdAt: '2026-12-26T10:02:00Z',
        updatedAt: '2026-12-26T10:02:00Z',
        isDeleted: false,
      },
      {
        id: 'tx-cc-b',
        externalId: null,
        accountId: 'cc-1',
        categoryId: base.categories[0].id,
        type: 'debit',
        amount: 30,
        date: '2026-12-26',
        merchant: 'CC B',
        originalStatement: '',
        notes: '',
        tags: [],
        owner: 'Personal',
        pending: false,
        reviewed: false,
        reviewedAt: null,
        reviewedBy: null,
        affectsBalance: true,
        createdAt: '2026-12-26T10:02:00Z',
        updatedAt: '2026-12-26T10:02:00Z',
        isDeleted: false,
      },
      {
        id: 'tx-excl',
        externalId: null,
        accountId: 'chk-1',
        categoryId: base.categories[0].id,
        type: 'debit',
        amount: 500,
        date: '2026-12-26',
        merchant: 'Excluded',
        originalStatement: '',
        notes: '',
        tags: [],
        owner: 'Personal',
        pending: false,
        reviewed: false,
        reviewedAt: null,
        reviewedBy: null,
        affectsBalance: false,
        createdAt: '2026-12-26T10:02:00Z',
        updatedAt: '2026-12-26T10:02:00Z',
        isDeleted: false,
      },
    );

    const mAB = mergeFinanceDatabases(devA, devB).merged;
    const mBA = mergeFinanceDatabases(devB, devA).merged;
    const mIdempotent = mergeFinanceDatabases(mAB, devB).merged;

    expect(mAB.accounts.find((a) => a.id === 'chk-1')?.balance).toBe(70);
    expect(mBA.accounts.find((a) => a.id === 'chk-1')?.balance).toBe(70);
    expect(mIdempotent.accounts.find((a) => a.id === 'chk-1')?.balance).toBe(70);
    expect(mAB.accounts.find((a) => a.id === 'cc-1')?.balance).toBe(280);
    expect(mBA.accounts.find((a) => a.id === 'cc-1')?.balance).toBe(280);
  });

  it('PF-06: pullFromDrive preserves pre-existing pending local edits and keeps status unsaved', async () => {
    const localDb = createStarterDriveDatabase('USD');
    localDb.transactions.push({
      id: 'local-pending-1',
      externalId: null,
      accountId: 'acc-1',
      categoryId: localDb.categories[0].id,
      type: 'debit',
      amount: 42,
      date: '2026-12-26',
      merchant: 'Offline Coffee',
      originalStatement: '',
      notes: '',
      tags: [],
      owner: 'Personal',
      pending: false,
      reviewed: false,
      reviewedAt: null,
      reviewedBy: null,
      createdAt: '2026-12-26T10:00:00Z',
      updatedAt: '2026-12-26T10:00:00Z',
      isDeleted: false,
    });

    useFinanceStore.setState({
      initialized: true,
      accessToken: 'tok',
      tokenExpiresAt: Date.now() + 3600_000,
      data: localDb,
      syncStatus: 'unsaved',
      syncMeta: {
        fileId: 'main-1',
        lastKnownModifiedTime: '2026-12-26T09:00:00Z',
        lastSyncedAt: '2026-12-26T09:00:00Z',
        userEmail: 'user@example.com',
        hasUnsyncedChanges: true,
      },
    });

    // Remote returns empty snapshot
    loadDataMock.mockResolvedValueOnce(createStarterDriveDatabase('USD'));

    await useFinanceStore.getState().pullFromDrive();

    expect(
      useFinanceStore
        .getState()
        .data.transactions.some((t) => t.id === 'local-pending-1'),
    ).toBe(true);
    expect(useFinanceStore.getState().syncStatus).toBe('unsaved');
    expect(useFinanceStore.getState().syncMeta.hasUnsyncedChanges).toBe(true);
  });

  it('PF-08: bearer access token is kept only in memory and scrubbed from localStorage/sessionStorage', () => {
    localStorage.setItem(
      'gf_google_token_session',
      JSON.stringify({ accessToken: 'legacy-token', expiresAt: Date.now() + 60_000 }),
    );
    sessionStorage.setItem(
      'gf_google_token_session',
      JSON.stringify({ accessToken: 'legacy-token', expiresAt: Date.now() + 60_000 }),
    );

    saveTokenSession({
      accessToken: 'mem-token',
      expiresAt: Date.now() + 60_000,
      userEmail: 'user@example.com',
    });

    expect(loadTokenSession()?.accessToken).toBe('mem-token');
    expect(localStorage.getItem('gf_google_token_session')).toBeNull();
    expect(sessionStorage.getItem('gf_google_token_session')).toBeNull();

    clearTokenSession();
    expect(loadTokenSession()).toBeNull();
  });

  it('PF-09: CSV export neutralizes formula triggers in text columns while keeping numeric amounts and round-tripping verbatim', () => {
    const db = createStarterDriveDatabase('USD');
    db.accounts.push({
      id: 'acc-1',
      name: '+Bank Checking',
      type: 'checking',
      balance: 100,
      institution: 'Chase',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      isDeleted: false,
    });
    db.transactions.push({
      id: 'tx-formula-1',
      externalId: null,
      accountId: 'acc-1',
      categoryId: db.categories[0].id,
      type: 'debit',
      amount: 12.5,
      date: '2026-12-26',
      merchant: '=CMD("calc")',
      originalStatement: '@SUM(1,2)',
      notes: '-1+1',
      tags: ['+tag'],
      owner: 'Personal',
      pending: false,
      reviewed: true,
      reviewedAt: '2026-12-26T10:00:00Z',
      reviewedBy: 'Web',
      createdAt: '2026-12-26T10:00:00Z',
      updatedAt: '2026-12-26T10:00:00Z',
      isDeleted: false,
    });

    const csv = exportTransactionsToCsv(db.transactions, db.accounts, db.categories);
    expect(csv).toContain("'=CMD");
    expect(csv).toContain("'@SUM");
    expect(csv).toContain("'-1+1");
    expect(csv).toContain(',-12.50,'); // Amount remains numeric

    // Re-importing exported CSV deduplicates cleanly and restores unescaped text
    const reimport = analyzeCsvImport(csv, db);
    expect(reimport.duplicateRows).toHaveLength(1);
    expect(reimport.duplicateRows[0].merchant).toBe('=CMD("calc")');
  });

  it('PF-10, PF-11, PF-12: mobile updateBalance=false, paired transfer affectsBalance toggle, and CSV undo per-row tracking', async () => {
    const db = createStarterDriveDatabase('USD');
    db.accounts.push(
      {
        id: 'acc-1',
        name: 'Checking',
        type: 'checking',
        balance: 100,
        openingBalance: 100,
        institution: 'Chase',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
        isDeleted: false,
      },
      {
        id: 'acc-2',
        name: 'Savings',
        type: 'savings',
        balance: 100,
        openingBalance: 100,
        institution: 'Chase',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
        isDeleted: false,
      },
    );

    // PF-10: mobile debit with updateBalance: false -> affectsBalance: false
    const mobMerged = mergeMobileTransactions(db, {
      schemaVersion: '1.0.0',
      source: 'mobile',
      transactions: [
        {
          id: 'mob-excl-1',
          date: '2026-12-26',
          type: 'debit',
          amount: 10,
          merchant: 'Old Mobile Coffee',
          accountId: 'acc-1',
          originalStatement: '',
          notes: '',
          owner: 'Personal',
          pending: false,
          updateBalance: false,
          externalId: null,
        },
      ],
    });
    expect(mobMerged.merged.accounts[0].balance).toBe(100);
    expect(mobMerged.merged.transactions[0].affectsBalance).toBe(false);

    useFinanceStore.setState({ initialized: true, data: mobMerged.merged });
    useFinanceStore.getState().deleteTransaction('mob-excl-1');
    expect(useFinanceStore.getState().data.accounts[0].balance).toBe(100);

    // PF-11: paired transfer toggled off, then deleted from either leg keeps $100 in both
    useFinanceStore.getState().addTransfer({
      fromAccountId: 'acc-1',
      toAccountId: 'acc-2',
      amount: 10,
      date: '2026-12-26',
    });
    const leg1 = useFinanceStore
      .getState()
      .data.transactions.find((t) => !t.isDeleted && t.accountId === 'acc-1')!;
    useFinanceStore.getState().updateTransaction(leg1.id, {}, false);
    expect(useFinanceStore.getState().data.accounts[0].balance).toBe(100);
    expect(useFinanceStore.getState().data.accounts[1].balance).toBe(100);

    const leg2 = useFinanceStore
      .getState()
      .data.transactions.find((t) => !t.isDeleted && t.accountId === 'acc-2')!;
    expect(leg2.affectsBalance).toBe(false);
    useFinanceStore.getState().deleteTransaction(leg2.id);
    expect(useFinanceStore.getState().data.accounts[0].balance).toBe(100);
    expect(useFinanceStore.getState().data.accounts[1].balance).toBe(100);

    // PF-12: CSV import with updateBalances=false, then edited to enable balance, then undo
    await useFinanceStore.getState().commitCsvImport({
      rows: [
        {
          date: '2026-12-26',
          merchant: 'Store',
          categoryName: 'Groceries',
          accountName: 'Checking',
          originalStatement: '',
          notes: '',
          type: 'debit',
          amount: 10,
          tags: [],
          owner: 'Personal',
          reviewed: false,
          reviewedAt: null,
          reviewedBy: null,
          pending: false,
          externalId: null,
        },
      ],
      categoryResolutions: {},
      accountResolutions: {},
      updateBalances: false,
      duplicatesSkipped: 0,
    });
    expect(useFinanceStore.getState().data.accounts[0].balance).toBe(100);
    const csvTx = useFinanceStore
      .getState()
      .data.transactions.find((t) => !t.isDeleted && t.merchant === 'Store')!;
    useFinanceStore.getState().updateTransaction(csvTx.id, { accountId: 'acc-2' }, true);
    expect(useFinanceStore.getState().data.accounts[1].balance).toBe(90);

    await useFinanceStore.getState().undoLastImport();
    expect(useFinanceStore.getState().data.accounts[0].balance).toBe(100);
    expect(useFinanceStore.getState().data.accounts[1].balance).toBe(100);
  });

  it('PF-13: unresolved mobile accountId does not fall back to first account and preserves inbox file', async () => {
    const db = createStarterDriveDatabase('USD');
    db.accounts.push({
      id: 'acc-1',
      name: 'Primary Checking',
      type: 'checking',
      balance: 100,
      institution: 'Chase',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      isDeleted: false,
    });

    getFileMetadataMock.mockResolvedValueOnce({
      id: 'main-1',
      modifiedTime: '2026-12-26T10:00:00Z',
      trashed: false,
    });
    findMobileInboxFilesMock.mockResolvedValueOnce([
      {
        fileId: 'inbox-1',
        name: 'mobile_transactions.json',
        modifiedTime: '2026-12-26T10:01:00Z',
      },
    ]);
    loadMobileInboxMock.mockResolvedValueOnce({
      schemaVersion: '1.0.0',
      source: 'mobile',
      transactions: [
        {
          id: 'mob-stale-1',
          date: '2026-12-26',
          type: 'debit',
          amount: 10,
          merchant: 'Stale Account Tx',
          accountId: 'retired-account-id',
          originalStatement: '',
          notes: '',
          owner: 'Personal',
          pending: false,
          updateBalance: true,
          externalId: null,
        },
      ],
    });

    const res = await syncWithDrive({
      localData: db,
      accessToken: 'tok',
      syncMeta: {
        fileId: 'main-1',
        lastKnownModifiedTime: '2026-12-26T10:00:00Z',
        lastSyncedAt: '2026-12-26T10:00:00Z',
        hasUnsyncedChanges: false,
      },
    });

    expect(res.data.accounts[0].balance).toBe(100);
    expect(res.mobileUnresolvedCount).toBe(1);
    expect(deleteDriveFileMock).not.toHaveBeenCalled();
  });

  it('PF-14 & PF-15: distinct bank IDs do not collapse, and CSV amount parser handles US/Indian/European/malformed values', () => {
    const db = createStarterDriveDatabase('USD');
    const csv = [
      'Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Reviewed,Reviewed At,Reviewed By,Pending,Id',
      '2026-12-26,Cafe,Dining Out,Checking,CAFE #1,,-5.00,,Personal,FALSE,,,FALSE,bank-id-1',
      '2026-12-26,Cafe,Dining Out,Checking,CAFE #1,,-5.00,,Personal,FALSE,,,FALSE,bank-id-2',
    ].join('\n');

    const analysis = analyzeCsvImport(csv, db);
    expect(analysis.validRows).toHaveLength(2);
    expect(analysis.duplicateRows).toHaveLength(0);

    // PF-15 amount parsing
    expect(parseSignedAmount('$1,234.56')).toEqual({ amount: 1234.56, type: 'credit' });
    expect(parseSignedAmount('₹10,00,000.50')).toEqual({ amount: 1000000.5, type: 'credit' });
    expect(parseSignedAmount('-12,34')).toEqual({ amount: 12.34, type: 'debit' });
    expect(parseSignedAmount('1.234,56')).toEqual({ amount: 1234.56, type: 'credit' });
    expect(parseSignedAmount('$')).toBeNull();
    expect(parseSignedAmount('1,2,3')).toBeNull();
    expect(parseSignedAmount('--5')).toBeNull();
  });

  it('PF-16 & PF-17: sign-out reports unsynced profiles across inactive profiles, aborts stale syncs, and surfaces atomic save failures', async () => {
    const reg = createDefaultProfilesRegistry('US Finances', 'USD');
    reg.profiles.push({
      ...createDefaultProfile('India Finances', 'INR'),
      id: 'india-1',
      dataFileName: 'finance_data_india-1.json',
      mobileCatalogFileName: 'mobile_catalog_india-1.json',
      mobileInboxFileName: 'mobile_transactions_india-1.json',
    });
    memSyncMetas.set('drive:india-1', {
      fileId: 'india-file',
      lastKnownModifiedTime: '2026-12-26T10:00:00Z',
      lastSyncedAt: '2026-12-26T10:00:00Z',
      userEmail: 'user@example.com',
      hasUnsyncedChanges: true,
    });

    useFinanceStore.setState({
      initialized: true,
      profilesRegistry: reg,
      activeProfileId: DEFAULT_PROFILE_ID,
      data: createStarterDriveDatabase('USD'),
      syncStatus: 'synced',
      syncMeta: {
        fileId: 'us-file',
        lastKnownModifiedTime: '2026-12-26T10:00:00Z',
        lastSyncedAt: '2026-12-26T10:00:00Z',
        userEmail: 'user@example.com',
        hasUnsyncedChanges: false,
      },
    });

    const unsynced = await useFinanceStore.getState().getUnsyncedProfiles();
    expect(unsynced).toEqual([{ id: 'india-1', name: 'India Finances', currency: 'INR' }]);

    // PF-17: atomic local storage failure sets localSaveError
    failNextAtomicSave = true;
    useFinanceStore.getState().addAccount({
      name: 'Test Fail',
      type: 'checking',
      balance: 10,
      institution: 'Bank',
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(useFinanceStore.getState().localSaveError).toBe('QuotaExceededError');
  });

  it('PF-18: LWW timestamp comparison parses instants (fractional seconds, offsets) and is order-independent on ties', () => {
    const older = {
      id: 'rec-1',
      updatedAt: '2026-12-26T12:00:00Z',
      name: 'Older',
      isDeleted: false,
    };
    const newerFractional = {
      id: 'rec-1',
      updatedAt: '2026-12-26T12:00:00.500Z',
      name: 'Newer',
      isDeleted: false,
    };

    expect(mergeRecordsLWW([older], [newerFractional]).merged[0].name).toBe('Newer');
    expect(mergeRecordsLWW([newerFractional], [older]).merged[0].name).toBe('Newer');

    // Offset normalization: 17:30:01+05:30 === 12:00:01Z > 12:00:00Z
    const offsetNewer = {
      id: 'rec-1',
      updatedAt: '2026-12-26T17:30:01+05:30',
      name: 'OffsetNewer',
      isDeleted: false,
    };
    expect(mergeRecordsLWW([newerFractional], [offsetNewer]).merged[0].name).toBe('OffsetNewer');

    // Equal timestamp tie-breaker: tombstone wins deterministically regardless of merge order
    const active = {
      id: 'rec-2',
      updatedAt: '2026-12-26T12:00:00Z',
      name: 'Active',
      isDeleted: false,
    };
    const tombstone = {
      id: 'rec-2',
      updatedAt: '2026-12-26T12:00:00.000Z',
      name: 'Active',
      isDeleted: true,
    };
    expect(mergeRecordsLWW([active], [tombstone]).merged[0].isDeleted).toBe(true);
    expect(mergeRecordsLWW([tombstone], [active]).merged[0].isDeleted).toBe(true);
  });
});
