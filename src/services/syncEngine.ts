import { Budget, FinanceDatabase } from '@/types/finance';
import {
  DriveNotFoundError,
  findOrCreateDataFile,
  getFileMetadata,
  loadData,
  saveData,
} from '@/services/googleDrive';
import { DriveSyncMeta } from '@/services/localCache';

/**
 * Deterministic record-level Last-Write-Wins (LWW) merge by `id` comparing `updatedAt`.
 * Preserves `isDeleted: true` tombstones so deletions propagate across web & mobile.
 */
export function mergeRecordsLWW<T extends { id: string; updatedAt: string }>(
  local: T[],
  remote: T[],
): { merged: T[]; remoteWinsCount: number } {
  const map = new Map<string, { item: T; source: 'local' | 'remote' }>();
  let remoteWinsCount = 0;

  for (const item of local) {
    map.set(item.id, { item, source: 'local' });
  }

  for (const rItem of remote) {
    const existing = map.get(rItem.id);
    if (!existing) {
      map.set(rItem.id, { item: rItem, source: 'remote' });
      remoteWinsCount++;
    } else if (rItem.updatedAt > existing.item.updatedAt) {
      map.set(rItem.id, { item: rItem, source: 'remote' });
      remoteWinsCount++;
    }
  }

  return {
    merged: Array.from(map.values()).map((entry) => entry.item),
    remoteWinsCount,
  };
}

/**
 * Merges budgets by `id` first, then deduplicates active records sharing `(categoryId, month)`
 * by keeping the newest `updatedAt` and tombstoning the older duplicate.
 */
export function mergeBudgetsLWW(
  local: Budget[],
  remote: Budget[],
): { merged: Budget[]; remoteWinsCount: number } {
  const { merged, remoteWinsCount } = mergeRecordsLWW(local, remote);
  const activeByKey = new Map<string, Budget>();
  const result: Budget[] = [];

  for (const b of merged) {
    if (b.isDeleted) {
      result.push(b);
      continue;
    }
    const key = `${b.categoryId}::${b.month}`;
    const existing = activeByKey.get(key);
    if (!existing) {
      activeByKey.set(key, b);
    } else if (b.updatedAt > existing.updatedAt) {
      result.push({ ...existing, isDeleted: true });
      activeByKey.set(key, b);
    } else {
      result.push({ ...b, isDeleted: true });
    }
  }

  result.push(...activeByKey.values());
  return { merged: result, remoteWinsCount };
}

/**
 * Merges two full FinanceDatabase snapshots without losing non-conflicting records.
 */
export function mergeFinanceDatabases(
  local: FinanceDatabase,
  remote: FinanceDatabase,
): { merged: FinanceDatabase; remoteWinsCount: number } {
  const acc = mergeRecordsLWW(local.accounts, remote.accounts);
  const cat = mergeRecordsLWW(local.categories, remote.categories);
  const bud = mergeBudgetsLWW(local.budgets, remote.budgets);
  const tx = mergeRecordsLWW(local.transactions, remote.transactions);
  const rec = mergeRecordsLWW(local.recurringRules ?? [], remote.recurringRules ?? []);
  const rules = mergeRecordsLWW(local.categoryRules ?? [], remote.categoryRules ?? []);

  const remoteWinsCount =
    acc.remoteWinsCount +
    cat.remoteWinsCount +
    bud.remoteWinsCount +
    tx.remoteWinsCount +
    rec.remoteWinsCount +
    rules.remoteWinsCount;

  const useRemoteMeta = remote.metadata.lastUpdatedAt > local.metadata.lastUpdatedAt;

  return {
    merged: {
      metadata: {
        schemaVersion: '1.0.0',
        lastUpdatedAt: new Date().toISOString(),
        lastModifiedBy: 'web',
        currency: useRemoteMeta ? remote.metadata.currency : local.metadata.currency,
      },
      accounts: acc.merged,
      categories: cat.merged,
      budgets: bud.merged,
      transactions: tx.merged,
      recurringRules: rec.merged,
      categoryRules: rules.merged,
    },
    remoteWinsCount,
  };
}

export async function syncWithDrive(params: {
  localData: FinanceDatabase;
  accessToken: string;
  syncMeta: DriveSyncMeta;
}): Promise<{
  data: FinanceDatabase;
  syncMeta: DriveSyncMeta;
  mergedFromRemote: boolean;
  remoteWinsCount: number;
}> {
  const { localData, accessToken, syncMeta } = params;

  let fileId = syncMeta.fileId;
  let remoteModifiedTime = syncMeta.lastKnownModifiedTime;
  let isNewFile = false;

  if (!fileId) {
    const found = await findOrCreateDataFile(accessToken, localData);
    fileId = found.fileId;
    remoteModifiedTime = found.modifiedTime;
    isNewFile = found.isNew;
  } else {
    try {
      const meta = await getFileMetadata(accessToken, fileId);
      if (meta.trashed) {
        // File was moved to Trash in Google Drive — re-locate or recreate cleanly
        const found = await findOrCreateDataFile(accessToken, localData);
        fileId = found.fileId;
        remoteModifiedTime = found.modifiedTime;
        isNewFile = found.isNew;
      } else {
        remoteModifiedTime = meta.modifiedTime;
      }
    } catch (err) {
      if (err instanceof DriveNotFoundError) {
        // Cached fileId no longer exists (e.g., deleted or switched account) — recover cleanly
        const found = await findOrCreateDataFile(accessToken, localData);
        fileId = found.fileId;
        remoteModifiedTime = found.modifiedTime;
        isNewFile = found.isNew;
      } else {
        throw err;
      }
    }
  }

  let dataToSave = localData;
  let mergedFromRemote = false;
  let remoteWinsCount = 0;

  // If file already existed on Drive and remote modifiedTime differs from our last sync, merge first
  if (!isNewFile && remoteModifiedTime !== syncMeta.lastKnownModifiedTime) {
    const remoteData = await loadData(accessToken, fileId);
    const mergeResult = mergeFinanceDatabases(localData, remoteData);
    dataToSave = mergeResult.merged;
    mergedFromRemote = true;
    remoteWinsCount = mergeResult.remoteWinsCount;
  }

  const saved = await saveData(accessToken, fileId, dataToSave);
  const nowIso = new Date().toISOString();

  return {
    data: dataToSave,
    syncMeta: {
      ...syncMeta,
      fileId,
      lastKnownModifiedTime: saved.modifiedTime,
      lastSyncedAt: nowIso,
    },
    mergedFromRemote,
    remoteWinsCount,
  };
}
