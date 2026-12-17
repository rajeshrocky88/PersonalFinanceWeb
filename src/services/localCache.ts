import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { FinanceDatabase } from '@/types/finance';

export interface DriveSyncMeta {
  fileId: string | null;
  lastKnownModifiedTime: string | null;
  lastSyncedAt: string | null;
  userEmail?: string | null;
  userName?: string | null;
  userPicture?: string | null;
  hasUnsyncedChanges?: boolean;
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
    key: 'drive';
    value: FinanceDatabase;
  };
  syncMeta: {
    key: 'drive';
    value: DriveSyncMeta;
  };
  snapshots: {
    key: string;
    value: ImportUndoRecord;
  };
}

export const EMPTY_DRIVE_SYNC_META: DriveSyncMeta = {
  fileId: null,
  lastKnownModifiedTime: null,
  lastSyncedAt: null,
  userEmail: null,
  userName: null,
  userPicture: null,
  hasUnsyncedChanges: false,
};

export function getUndoScopeKey(userEmail?: string | null): string {
  const normalized = userEmail?.trim().toLowerCase() || 'anonymous';
  return `undo:drive:${normalized}`;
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

export async function loadCachedDataset(): Promise<FinanceDatabase | null> {
  const db = await getDb();
  const res = await db.get('datasets', 'drive');
  return res ?? null;
}

export async function saveCachedDataset(data: FinanceDatabase): Promise<void> {
  const db = await getDb();
  await db.put('datasets', data, 'drive');
}

export async function loadDriveSyncMeta(): Promise<DriveSyncMeta> {
  const db = await getDb();
  const res = await db.get('syncMeta', 'drive');
  return res ? { ...EMPTY_DRIVE_SYNC_META, ...res } : { ...EMPTY_DRIVE_SYNC_META };
}

export async function saveDriveSyncMeta(meta: DriveSyncMeta): Promise<void> {
  const db = await getDb();
  await db.put('syncMeta', meta, 'drive');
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
 * Wipes cached Google Drive financial data, sync metadata, and drive-scoped undo records
 * when signing out so shared computers never retain a previous user's data.
 */
export async function clearDriveCache(): Promise<void> {
  const db = await getDb();
  await db.delete('datasets', 'drive');
  await db.delete('syncMeta', 'drive');
  const keys = await db.getAllKeys('snapshots');
  for (const key of keys) {
    if (typeof key === 'string' && (key.startsWith('undo:drive:') || key === 'lastImportUndo')) {
      await db.delete('snapshots', key);
    }
  }
}
