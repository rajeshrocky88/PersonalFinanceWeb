import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  DEFAULT_PROFILE_ID,
  FinanceDatabase,
  ProfilesRegistry,
  profilesRegistrySchema,
} from '@/types/finance';

export interface DriveSyncMeta {
  fileId: string | null;
  lastKnownModifiedTime: string | null;
  lastSyncedAt: string | null;
  userEmail?: string | null;
  userName?: string | null;
  userPicture?: string | null;
  hasUnsyncedChanges?: boolean;
  lastMobileCatalogFingerprint?: string | null;
}

export interface ImportUndoRecord {
  batchId: string;
  scopeKey: string;
  createdAt: string;
  addedCount: number;
  createdCategoryIds: string[];
  createdAccountIds: string[];
  updatedBalances: boolean;
}

interface FinanceDBSchema extends DBSchema {
  datasets: {
    key: string;
    value: FinanceDatabase;
  };
  syncMeta: {
    key: string;
    value: DriveSyncMeta;
  };
  snapshots: {
    key: string;
    value: ImportUndoRecord;
  };
}

const PROFILES_REGISTRY_STORAGE_KEY = 'gf_profiles_registry';
const ACTIVE_PROFILE_STORAGE_KEY = 'gf_active_profile_id';

export const EMPTY_DRIVE_SYNC_META: DriveSyncMeta = {
  fileId: null,
  lastKnownModifiedTime: null,
  lastSyncedAt: null,
  userEmail: null,
  userName: null,
  userPicture: null,
  hasUnsyncedChanges: false,
  lastMobileCatalogFingerprint: null,
};

export function getProfileStorageKey(profileId?: string | null): string {
  if (!profileId || profileId === DEFAULT_PROFILE_ID) {
    return 'drive';
  }
  return `drive:${profileId}`;
}

export function getUndoScopeKey(
  userEmail?: string | null,
  profileId?: string | null,
): string {
  const normalized = userEmail?.trim().toLowerCase() || 'anonymous';
  if (!profileId || profileId === DEFAULT_PROFILE_ID) {
    return `undo:drive:${normalized}`;
  }
  return `undo:drive:${normalized}:${profileId}`;
}

let dbPromise: Promise<IDBPDatabase<FinanceDBSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<FinanceDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<FinanceDBSchema>('gemini-finance-db', 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('datasets')) {
          db.createObjectStore('datasets');
        }
        if (!db.objectStoreNames.contains('syncMeta')) {
          db.createObjectStore('syncMeta');
        }
        if (!db.objectStoreNames.contains('snapshots')) {
          db.createObjectStore('snapshots');
        }
      },
    });
  }
  return dbPromise;
}

export async function loadCachedDataset(
  profileId?: string | null,
): Promise<FinanceDatabase | null> {
  const db = await getDb();
  const res = await db.get('datasets', getProfileStorageKey(profileId));
  return res ?? null;
}

export async function saveCachedDataset(
  data: FinanceDatabase,
  profileId?: string | null,
): Promise<void> {
  const db = await getDb();
  await db.put('datasets', data, getProfileStorageKey(profileId));
}

export async function loadDriveSyncMeta(
  profileId?: string | null,
): Promise<DriveSyncMeta> {
  const db = await getDb();
  const res = await db.get('syncMeta', getProfileStorageKey(profileId));
  return res ? { ...EMPTY_DRIVE_SYNC_META, ...res } : { ...EMPTY_DRIVE_SYNC_META };
}

export async function saveDriveSyncMeta(
  meta: DriveSyncMeta,
  profileId?: string | null,
): Promise<void> {
  const db = await getDb();
  await db.put('syncMeta', meta, getProfileStorageKey(profileId));
}

/**
 * Atomically persists both dataset and sync metadata in a single IndexedDB
 * readwrite transaction so local data and its dirty flag never diverge on failure.
 */
export async function saveProfileStateAtomic(
  data: FinanceDatabase,
  meta: DriveSyncMeta,
  profileId?: string | null,
): Promise<void> {
  const db = await getDb();
  const key = getProfileStorageKey(profileId);
  const tx = db.transaction(['datasets', 'syncMeta'], 'readwrite');
  tx.objectStore('datasets').put(data, key);
  tx.objectStore('syncMeta').put(meta, key);
  await tx.done;
}

export async function clearProfileCache(profileId: string): Promise<void> {
  const db = await getDb();
  const key = getProfileStorageKey(profileId);
  await db.delete('datasets', key);
  await db.delete('syncMeta', key);
  const snapKeys = await db.getAllKeys('snapshots');
  for (const snapKey of snapKeys) {
    if (
      typeof snapKey === 'string' &&
      snapKey.endsWith(`:${profileId}`) &&
      snapKey.startsWith('undo:drive:')
    ) {
      await db.delete('snapshots', snapKey);
    }
  }
}

export function loadCachedProfilesRegistry(): ProfilesRegistry | null {
  try {
    if (typeof localStorage === 'undefined' || typeof localStorage.getItem !== 'function') {
      return null;
    }
    const raw = localStorage.getItem(PROFILES_REGISTRY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = profilesRegistrySchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveCachedProfilesRegistry(registry: ProfilesRegistry): void {
  try {
    if (typeof localStorage === 'undefined' || typeof localStorage.setItem !== 'function') {
      return;
    }
    localStorage.setItem(PROFILES_REGISTRY_STORAGE_KEY, JSON.stringify(registry));
  } catch {
    // ignore
  }
}

export function loadActiveProfileId(): string | null {
  try {
    if (typeof localStorage === 'undefined' || typeof localStorage.getItem !== 'function') {
      return null;
    }
    return localStorage.getItem(ACTIVE_PROFILE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function saveActiveProfileId(profileId: string): void {
  try {
    if (typeof localStorage === 'undefined' || typeof localStorage.setItem !== 'function') {
      return;
    }
    localStorage.setItem(ACTIVE_PROFILE_STORAGE_KEY, profileId);
  } catch {
    // ignore
  }
}

export async function saveImportUndoRecord(record: ImportUndoRecord): Promise<void> {
  const db = await getDb();
  await db.put('snapshots', record, record.scopeKey);
}

export async function loadImportUndoRecord(scopeKey: string): Promise<ImportUndoRecord | null> {
  const db = await getDb();
  const res = await db.get('snapshots', scopeKey);
  if (!res || !('batchId' in res) || !('scopeKey' in res)) return null;
  return res;
}

export async function clearImportUndoRecord(scopeKey: string): Promise<void> {
  const db = await getDb();
  await db.delete('snapshots', scopeKey);
}

/**
 * Wipes cached Google Drive financial data, sync metadata, profile registry,
 * and drive-scoped undo records when signing out so shared computers never
 * retain a previous user's data.
 */
export async function clearDriveCache(): Promise<void> {
  const db = await getDb();
  const datasetKeys = await db.getAllKeys('datasets');
  for (const key of datasetKeys) {
    if (typeof key === 'string' && (key === 'drive' || key.startsWith('drive:'))) {
      await db.delete('datasets', key);
    }
  }
  const metaKeys = await db.getAllKeys('syncMeta');
  for (const key of metaKeys) {
    if (typeof key === 'string' && (key === 'drive' || key.startsWith('drive:'))) {
      await db.delete('syncMeta', key);
    }
  }
  const keys = await db.getAllKeys('snapshots');
  for (const key of keys) {
    if (typeof key === 'string' && (key.startsWith('undo:drive:') || key === 'lastImportUndo')) {
      await db.delete('snapshots', key);
    }
  }
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.removeItem === 'function') {
      localStorage.removeItem(PROFILES_REGISTRY_STORAGE_KEY);
      localStorage.removeItem(ACTIVE_PROFILE_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}
