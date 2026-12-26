import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sealRefreshSession, unsealRefreshSession } from '../../server/authCrypto.mjs';
import { FinanceDatabase } from '@/types/finance';
import { createStarterDriveDatabase } from '@/utils/demoData';

let memDataset: FinanceDatabase | null = null;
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
    loadImportUndoRecord: vi.fn(async () => null),
    saveImportUndoRecord: vi.fn(async () => undefined),
    clearImportUndoRecord: vi.fn(async () => undefined),
    clearDriveCache: vi.fn(async () => {
      memDataset = null;
      memSyncMeta = { ...actual.EMPTY_DRIVE_SYNC_META };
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

describe('Permanent silent OAuth refresh', () => {
  beforeEach(() => {
    memDataset = createStarterDriveDatabase('USD');
    memSyncMeta = {
      fileId: 'drive-file-1',
      lastKnownModifiedTime: '2026-12-25T10:00:00Z',
      lastSyncedAt: '2026-12-25T10:00:00Z',
      userEmail: 'user@example.com',
      userName: 'Rajesh',
      userPicture: null,
      hasUnsyncedChanges: true,
    };
    syncWithDriveMock.mockReset();
    vi.restoreAllMocks();
    if (typeof localStorage !== 'undefined' && typeof localStorage.clear === 'function') {
      localStorage.clear();
    }
    if (typeof sessionStorage !== 'undefined' && typeof sessionStorage.clear === 'function') {
      sessionStorage.clear();
    }
    useFinanceStore.setState({
      initialized: false,
      accessToken: null,
      tokenExpiresAt: null,
      syncStatus: 'unsaved',
      syncError: null,
      syncMeta: { ...memSyncMeta } as never,
      data: structuredClone(memDataset),
    });
  });

  it('seals and unseals AES-256-GCM refresh cookies and rejects tampering or wrong secrets', () => {
    const secret = 'super-secret-cookie-key';
    const sealed = sealRefreshSession(
      { refreshToken: '1//0gRefreshTokenExample', createdAt: 1735100000000 },
      secret,
    );

    expect(unsealRefreshSession(sealed, secret)).toEqual({
      refreshToken: '1//0gRefreshTokenExample',
      createdAt: 1735100000000,
    });
    expect(unsealRefreshSession(sealed, 'wrong-secret')).toBeNull();
    expect(unsealRefreshSession(`${sealed.slice(0, -4)}AAAA`, secret)).toBeNull();
    expect(unsealRefreshSession('not-a-valid-token', secret)).toBeNull();
  });

  it('silently refreshes expired access token during initialize() and syncNow() without prompting login', async () => {
    const freshExpiry = Date.now() + 3600_000;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/auth/config') {
        return new Response(
          JSON.stringify({ offlineRefreshEnabled: true, hasRefreshSession: true }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/auth/refresh') {
        return new Response(
          JSON.stringify({ accessToken: 'fresh-silent-token', expiresAt: freshExpiry }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    syncWithDriveMock.mockResolvedValue({
      data: structuredClone(memDataset!),
      syncMeta: {
        ...memSyncMeta,
        lastKnownModifiedTime: '2026-12-25T12:00:00Z',
        hasUnsyncedChanges: false,
      },
      mergedFromRemote: false,
      remoteWinsCount: 0,
      mobileImportedCount: 0,
      mobileInboxDeleted: false,
    });

    await useFinanceStore.getState().initialize();

    expect(useFinanceStore.getState().accessToken).toBe('fresh-silent-token');
    expect(useFinanceStore.getState().syncStatus).not.toBe('auth_expired');

    // Simulate token expiring while tab stays open -> syncNow() silently refreshes and succeeds
    useFinanceStore.setState({
      accessToken: 'expired-token',
      tokenExpiresAt: Date.now() - 5000,
    });

    await useFinanceStore.getState().syncNow();

    expect(syncWithDriveMock).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: 'fresh-silent-token' }),
    );
    expect(useFinanceStore.getState().syncStatus).toBe('synced');
  });
});
