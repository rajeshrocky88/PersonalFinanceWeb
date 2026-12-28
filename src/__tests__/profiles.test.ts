import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultProfile,
  createDefaultProfilesRegistry,
  DEFAULT_PROFILE_ID,
  FinanceDatabase,
  ProfilesRegistry,
} from '@/types/finance';
import { formatCurrency } from '@/utils/formatters';
import {
  createFreshProfileDatabase,
  createStarterDriveDatabase,
} from '@/utils/demoData';
import { mergeProfilesRegistries } from '@/services/syncEngine';

const memDatasets = new Map<string, FinanceDatabase>();
const memSyncMetas = new Map<string, Record<string, unknown>>();

vi.mock('@/services/localCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/localCache')>();
  return {
    ...actual,
    loadCachedDataset: vi.fn(async (profileId?: string | null) => {
      const key = actual.getProfileStorageKey(profileId);
      const found = memDatasets.get(key);
      return found ? structuredClone(found) : null;
    }),
    saveCachedDataset: vi.fn(async (data: FinanceDatabase, profileId?: string | null) => {
      const key = actual.getProfileStorageKey(profileId);
      memDatasets.set(key, structuredClone(data));
    }),
    loadDriveSyncMeta: vi.fn(async (profileId?: string | null) => {
      const key = actual.getProfileStorageKey(profileId);
      const found = memSyncMetas.get(key);
      return found ? { ...found } : { ...actual.EMPTY_DRIVE_SYNC_META };
    }),
    saveDriveSyncMeta: vi.fn(async (meta: Record<string, unknown>, profileId?: string | null) => {
      const key = actual.getProfileStorageKey(profileId);
      memSyncMetas.set(key, { ...meta });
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
      const key = actual.getProfileStorageKey(profileId);
      memDatasets.delete(key);
      memSyncMetas.delete(key);
    }),
    loadImportUndoRecord: vi.fn(async () => null),
    saveImportUndoRecord: vi.fn(async () => undefined),
    clearImportUndoRecord: vi.fn(async () => undefined),
    clearDriveCache: vi.fn(async () => {
      memDatasets.clear();
      memSyncMetas.clear();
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

const loadProfilesRegistryFromDriveMock = vi.fn();
const saveProfilesRegistryToDriveMock = vi.fn();
vi.mock('@/services/googleDrive', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/googleDrive')>();
  return {
    ...actual,
    loadProfilesRegistryFromDrive: (...args: unknown[]) =>
      loadProfilesRegistryFromDriveMock(...args),
    saveProfilesRegistryToDrive: (...args: unknown[]) =>
      saveProfilesRegistryToDriveMock(...args),
  };
});

import { useFinanceStore } from '@/store/useFinanceStore';

describe('Multi-profile support', () => {
  beforeEach(() => {
    memDatasets.clear();
    memSyncMetas.clear();
    syncWithDriveMock.mockReset();
    loadProfilesRegistryFromDriveMock.mockReset();
    saveProfilesRegistryToDriveMock.mockReset();
    if (typeof localStorage !== 'undefined' && typeof localStorage.clear === 'function') {
      localStorage.clear();
    }

    const defaultDb = createStarterDriveDatabase('USD');
    defaultDb.accounts.push({
      id: 'us-checking-1',
      name: 'Chase Checking',
      type: 'checking',
      balance: 5000,
      institution: 'Chase',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      isDeleted: false,
    });
    memDatasets.set('drive', defaultDb);
    memSyncMetas.set('drive', {
      fileId: 'drive-us-file',
      lastKnownModifiedTime: '2026-12-25T10:00:00Z',
      lastSyncedAt: '2026-12-25T10:00:00Z',
      userEmail: 'rajesh@example.com',
      userName: 'Rajesh',
      userPicture: null,
      hasUnsyncedChanges: false,
    });

    useFinanceStore.setState({
      initialized: false,
      accessToken: null,
      tokenExpiresAt: null,
      syncStatus: 'idle',
      syncError: null,
      profilesRegistry: createDefaultProfilesRegistry('Primary', 'USD'),
      activeProfileId: DEFAULT_PROFILE_ID,
      isSwitchingProfile: false,
      data: structuredClone(defaultDb),
    });
  });

  it('formats INR with en-IN lakh/crore grouping and USD with standard grouping', () => {
    expect(formatCurrency(1000000, 'INR')).toBe('₹10,00,000.00');
    expect(formatCurrency(1000000, 'USD')).toBe('$1,000,000.00');
  });

  it('creates fresh profile databases with India, Standard, or Blank presets and optional first account', () => {
    const indiaDb = createFreshProfileDatabase({
      currency: 'INR',
      preset: 'india',
      firstAccount: {
        name: 'HDFC Savings',
        type: 'savings',
        institution: 'HDFC Bank',
        balance: 250000,
      },
    });
    expect(indiaDb.metadata.currency).toBe('INR');
    expect(indiaDb.accounts).toHaveLength(1);
    expect(indiaDb.accounts[0].name).toBe('HDFC Savings');
    expect(indiaDb.accounts[0].balance).toBe(250000);
    expect(indiaDb.categories.some((c) => c.name === 'Home / Loan EMI')).toBe(true);
    expect(indiaDb.categories.some((c) => c.name === 'Remittance Received')).toBe(true);
    expect(indiaDb.transactions).toHaveLength(0);

    const blankDb = createFreshProfileDatabase({ currency: 'EUR', preset: 'blank' });
    expect(blankDb.metadata.currency).toBe('EUR');
    expect(blankDb.accounts).toHaveLength(0);
    expect(blankDb.categories).toHaveLength(4);
  });

  it('merges ProfilesRegistry manifests with LWW and never leaves zero active profiles', () => {
    const p1 = createDefaultProfile('US Finances', 'USD');
    p1.updatedAt = '2026-12-26T10:00:00Z';

    const p1Remote = {
      ...p1,
      name: 'US & Loans',
      updatedAt: '2026-12-26T12:00:00Z',
    };
    const p2Remote = {
      ...createDefaultProfile('India Finances', 'INR'),
      id: 'india-1',
      dataFileName: 'finance_data_india-1.json',
      mobileCatalogFileName: 'mobile_catalog_india-1.json',
      mobileInboxFileName: 'mobile_transactions_india-1.json',
      updatedAt: '2026-12-26T11:00:00Z',
    };

    const local: ProfilesRegistry = { schemaVersion: '1.0.0', profiles: [p1] };
    const remote: ProfilesRegistry = {
      schemaVersion: '1.0.0',
      profiles: [p1Remote, p2Remote],
    };

    const merged = mergeProfilesRegistries(local, remote);
    expect(merged.profiles).toHaveLength(2);
    expect(merged.profiles.find((p) => p.id === DEFAULT_PROFILE_ID)?.name).toBe('US & Loans');
    expect(merged.profiles.find((p) => p.id === 'india-1')?.currency).toBe('INR');

    const emptyMerged = mergeProfilesRegistries(
      { schemaVersion: '1.0.0', profiles: [] },
      { schemaVersion: '1.0.0', profiles: [] },
    );
    expect(emptyMerged.profiles.some((p) => !p.isDeleted)).toBe(true);
  });

  it('bootstraps, renames, creates a fresh INR profile, switches with full isolation, and blocks deleting the last profile', async () => {
    await useFinanceStore.getState().initialize();

    expect(useFinanceStore.getState().activeProfileId).toBe(DEFAULT_PROFILE_ID);
    expect(useFinanceStore.getState().data.accounts[0].name).toBe('Chase Checking');

    // Rename current profile to US Finances
    await useFinanceStore.getState().updateProfile(DEFAULT_PROFILE_ID, {
      name: 'US Finances',
    });
    expect(
      useFinanceStore
        .getState()
        .profilesRegistry.profiles.find((p) => p.id === DEFAULT_PROFILE_ID)?.name,
    ).toBe('US Finances');

    // Create a fresh INR profile
    const indiaProfile = await useFinanceStore.getState().createProfile({
      name: 'India Finances',
      currency: 'INR',
      color: '#10B981',
      preset: 'india',
      firstAccount: {
        name: 'HDFC Savings',
        type: 'savings',
        institution: 'HDFC Bank',
        balance: 500000,
      },
    });

    expect(useFinanceStore.getState().activeProfileId).toBe(indiaProfile.id);
    expect(useFinanceStore.getState().data.metadata.currency).toBe('INR');
    expect(useFinanceStore.getState().data.accounts).toHaveLength(1);
    expect(useFinanceStore.getState().data.accounts[0].name).toBe('HDFC Savings');
    expect(indiaProfile.dataFileName).toBe(`finance_data_${indiaProfile.id}.json`);

    // Switch back to US Finances -> completely separate data, no combined net worth
    await useFinanceStore.getState().switchProfile(DEFAULT_PROFILE_ID);
    expect(useFinanceStore.getState().activeProfileId).toBe(DEFAULT_PROFILE_ID);
    expect(useFinanceStore.getState().data.metadata.currency).toBe('USD');
    expect(useFinanceStore.getState().data.accounts).toHaveLength(1);
    expect(useFinanceStore.getState().data.accounts[0].name).toBe('Chase Checking');

    // Delete secondary profile succeeds
    const deletedIndia = await useFinanceStore.getState().deleteProfile(indiaProfile.id);
    expect(deletedIndia).toBe(true);

    // Deleting the last remaining profile is blocked
    const deletedLast = await useFinanceStore.getState().deleteProfile(DEFAULT_PROFILE_ID);
    expect(deletedLast).toBe(false);
  });
});
