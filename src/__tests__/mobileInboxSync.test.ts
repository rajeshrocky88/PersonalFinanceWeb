import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStarterDriveDatabase } from '@/utils/demoData';
import { DriveSyncMeta } from '@/services/localCache';

const callOrder: string[] = [];
const findMobileInboxFilesMock = vi.fn();
const loadMobileInboxMock = vi.fn();
const getFileMetadataMock = vi.fn();
const saveDataMock = vi.fn();
const deleteDriveFileMock = vi.fn();
const saveMobileCatalogMock = vi.fn();

vi.mock('@/services/googleDrive', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/googleDrive')>();
  return {
    ...actual,
    findMobileInboxFiles: (...args: unknown[]) => findMobileInboxFilesMock(...args),
    loadMobileInbox: (...args: unknown[]) => loadMobileInboxMock(...args),
    getFileMetadata: (...args: unknown[]) => getFileMetadataMock(...args),
    saveData: (...args: unknown[]) => {
      callOrder.push('saveData');
      return saveDataMock(...args);
    },
    deleteDriveFile: (...args: unknown[]) => {
      callOrder.push('deleteDriveFile');
      return deleteDriveFileMock(...args);
    },
    saveMobileCatalog: (...args: unknown[]) => saveMobileCatalogMock(...args),
  };
});

import { syncWithDrive } from '@/services/syncEngine';
import {
  buildMobileCatalogPayload,
  computeMobileCatalogFingerprint,
} from '@/services/googleDrive';

describe('syncWithDrive mobile inbox deletion', () => {
  const baseMeta: DriveSyncMeta = {
    fileId: 'main-file-1',
    lastKnownModifiedTime: '2026-12-18T10:00:00Z',
    lastSyncedAt: '2026-12-18T10:00:00Z',
    userEmail: 'user@example.com',
    hasUnsyncedChanges: false,
  };

  beforeEach(() => {
    callOrder.length = 0;
    findMobileInboxFilesMock.mockReset();
    loadMobileInboxMock.mockReset();
    getFileMetadataMock.mockReset();
    saveDataMock.mockReset();
    deleteDriveFileMock.mockReset();
    saveMobileCatalogMock.mockReset();

    saveDataMock.mockResolvedValue({
      id: 'main-file-1',
      modifiedTime: '2026-12-18T10:05:00Z',
    });
    deleteDriveFileMock.mockResolvedValue(undefined);
    saveMobileCatalogMock.mockResolvedValue(undefined);
  });

  it('merges mobile_transactions.json, saves finance_data.json first, then deletes the inbox file when modifiedTime is unchanged', async () => {
    const db = createStarterDriveDatabase('USD');
    db.accounts.push({
      id: 'acc-1',
      name: 'Main Checking',
      type: 'checking',
      balance: 500,
      institution: 'Chase',
      createdAt: '2026-12-18T00:00:00Z',
      updatedAt: '2026-12-18T00:00:00Z',
      isDeleted: false,
    });

    findMobileInboxFilesMock.mockResolvedValue([
      {
        fileId: 'inbox-1',
        name: 'mobile_transactions.json',
        modifiedTime: '2026-12-18T10:02:00Z',
      },
    ]);
    loadMobileInboxMock.mockResolvedValue({
      schemaVersion: '1.0.0',
      source: 'mobile',
      transactions: [
        {
          id: 'mob-1',
          date: '2026-12-18',
          type: 'debit',
          amount: 25,
          merchant: 'Coffee',
          accountName: 'Main Checking',
          categoryName: 'Dining Out',
          originalStatement: '',
          notes: '',
          owner: 'Personal',
          pending: false,
          updateBalance: true,
          externalId: null,
        },
      ],
    });

    // 1st call: main-file-1 metadata; 2nd call: inbox-1 metadata before delete (unchanged)
    getFileMetadataMock
      .mockResolvedValueOnce({
        id: 'main-file-1',
        modifiedTime: '2026-12-18T10:00:00Z',
        trashed: false,
      })
      .mockResolvedValueOnce({
        id: 'inbox-1',
        modifiedTime: '2026-12-18T10:02:00Z',
        trashed: false,
      });

    const result = await syncWithDrive({
      localData: db,
      accessToken: 'token-123',
      syncMeta: baseMeta,
    });

    expect(result.mobileImportedCount).toBe(1);
    expect(result.mobileInboxDeleted).toBe(true);
    expect(result.data.accounts[0].balance).toBe(475);
    expect(callOrder).toEqual(['saveData', 'deleteDriveFile']);
    expect(deleteDriveFileMock).toHaveBeenCalledWith('token-123', 'inbox-1');
    expect(saveMobileCatalogMock).toHaveBeenCalledTimes(1);
  });

  it('skips deleting mobile_transactions.json if its modifiedTime changed mid-sync', async () => {
    const db = createStarterDriveDatabase('USD');
    findMobileInboxFilesMock.mockResolvedValue([
      {
        fileId: 'inbox-1',
        name: 'mobile_transactions.json',
        modifiedTime: '2026-12-18T10:02:00Z',
      },
    ]);
    loadMobileInboxMock.mockResolvedValue({
      schemaVersion: '1.0.0',
      source: 'mobile',
      transactions: [
        {
          id: 'mob-2',
          date: '2026-12-18',
          type: 'debit',
          amount: 10,
          merchant: 'Snack',
          accountName: 'Main Checking',
          categoryName: 'Groceries',
          originalStatement: '',
          notes: '',
          owner: 'Personal',
          pending: false,
          updateBalance: true,
          externalId: null,
        },
      ],
    });

    // 1st call: main-file-1 metadata; 2nd call: inbox-1 modifiedTime changed while syncing!
    getFileMetadataMock
      .mockResolvedValueOnce({
        id: 'main-file-1',
        modifiedTime: '2026-12-18T10:00:00Z',
        trashed: false,
      })
      .mockResolvedValueOnce({
        id: 'inbox-1',
        modifiedTime: '2026-12-18T10:04:00Z',
        trashed: false,
      });

    const result = await syncWithDrive({
      localData: db,
      accessToken: 'token-123',
      syncMeta: baseMeta,
    });

    expect(result.mobileImportedCount).toBe(1);
    expect(result.mobileInboxDeleted).toBe(false);
    expect(deleteDriveFileMock).not.toHaveBeenCalled();
  });

  it('syncs mobile_catalog.json whenever category icons or accounts change, retries on transient failure, and skips unchanged background syncs', async () => {
    const db = createStarterDriveDatabase('USD');
    db.accounts.push({
      id: 'acc-1',
      name: 'Main Checking',
      type: 'checking',
      balance: 1000,
      institution: 'Chase',
      createdAt: '2026-12-18T00:00:00Z',
      updatedAt: '2026-12-18T00:00:00Z',
      isDeleted: false,
    });
    // Include a soft-deleted account that must be excluded from catalog
    db.accounts.push({
      id: 'acc-deleted',
      name: 'Old Closed Account',
      type: 'checking',
      balance: 0,
      institution: 'Old',
      createdAt: '2026-12-18T00:00:00Z',
      updatedAt: '2026-12-18T00:00:00Z',
      isDeleted: true,
    });

    // Update a category icon
    db.categories[0] = {
      ...db.categories[0],
      icon: 'sparkles',
      color: '#EC4899',
    };

    const payload = buildMobileCatalogPayload(db);
    expect(payload.accounts).toHaveLength(1);
    expect(payload.accounts[0]?.id).toBe('acc-1');
    expect(payload.categories[0]?.icon).toBe('sparkles');
    expect(payload.categories[0]?.color).toBe('#EC4899');

    findMobileInboxFilesMock.mockResolvedValue([]);
    getFileMetadataMock.mockResolvedValue({
      id: 'main-file-1',
      modifiedTime: '2026-12-18T10:00:00Z',
      trashed: false,
    });

    // 1) Transient failure on saveMobileCatalog -> lastMobileCatalogFingerprint stays null so next sync retries
    saveMobileCatalogMock.mockRejectedValueOnce(new Error('Drive 503'));
    const firstRes = await syncWithDrive({
      localData: db,
      accessToken: 'token-123',
      syncMeta: { ...baseMeta, hasUnsyncedChanges: false, lastMobileCatalogFingerprint: null },
    });
    expect(firstRes.mobileCatalogSynced).toBe(false);
    expect(firstRes.syncMeta.lastMobileCatalogFingerprint).toBeNull();
    expect(saveMobileCatalogMock).toHaveBeenCalledTimes(1);

    // 2) Next sync retries and succeeds even with hasUnsyncedChanges: false
    saveMobileCatalogMock.mockResolvedValueOnce({
      accountCount: 1,
      categoryCount: db.categories.length,
      fingerprint: computeMobileCatalogFingerprint(db),
    });
    const secondRes = await syncWithDrive({
      localData: db,
      accessToken: 'token-123',
      syncMeta: firstRes.syncMeta,
    });
    expect(secondRes.mobileCatalogSynced).toBe(true);
    expect(secondRes.syncMeta.lastMobileCatalogFingerprint).toBe(
      computeMobileCatalogFingerprint(db),
    );
    expect(saveMobileCatalogMock).toHaveBeenCalledTimes(2);

    // 3) Background sync with unchanged fingerprint skips redundant saveMobileCatalog
    const thirdRes = await syncWithDrive({
      localData: db,
      accessToken: 'token-123',
      syncMeta: secondRes.syncMeta,
    });
    expect(thirdRes.mobileCatalogSynced).toBe(false);
    expect(saveMobileCatalogMock).toHaveBeenCalledTimes(2);

    // 4) Manual Sync Now (forceRefreshCatalog: true) refreshes mobile_catalog.json even when unchanged
    saveMobileCatalogMock.mockResolvedValueOnce({
      accountCount: 1,
      categoryCount: db.categories.length,
      fingerprint: computeMobileCatalogFingerprint(db),
    });
    const fourthRes = await syncWithDrive({
      localData: db,
      accessToken: 'token-123',
      syncMeta: thirdRes.syncMeta,
      forceRefreshCatalog: true,
    });
    expect(fourthRes.mobileCatalogSynced).toBe(true);
    expect(saveMobileCatalogMock).toHaveBeenCalledTimes(3);
  });
});
