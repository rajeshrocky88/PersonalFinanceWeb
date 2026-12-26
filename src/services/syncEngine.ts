import {
  Account,
  Budget,
  Category,
  createDefaultProfile,
  createUuid,
  FinanceDatabase,
  MobileTransactionsInbox,
  ProfilesRegistry,
  ProfileSummary,
  Transaction,
} from '@/types/finance';
import {
  deleteDriveFile,
  DriveNotFoundError,
  findMobileInboxFiles,
  findOrCreateDataFile,
  getFileMetadata,
  loadData,
  loadMobileInbox,
  saveData,
  saveMobileCatalog,
} from '@/services/googleDrive';
import { DriveSyncMeta } from '@/services/localCache';
import { computeAccountBalanceDelta, roundCurrency } from '@/utils/calculations';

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

/**
 * Merges two ProfilesRegistry manifests using LWW by profile `id` and `updatedAt`,
 * guaranteeing at least one non-deleted profile remains.
 */
export function mergeProfilesRegistries(
  local: ProfilesRegistry,
  remote: ProfilesRegistry,
): ProfilesRegistry {
  const { merged } = mergeRecordsLWW(local.profiles, remote.profiles);
  const hasActive = merged.some((p) => !p.isDeleted);
  if (hasActive) {
    return { schemaVersion: '1.0.0', profiles: merged };
  }
  if (merged.length > 0) {
    return {
      schemaVersion: '1.0.0',
      profiles: merged.map((p, idx) => (idx === 0 ? { ...p, isDeleted: false } : p)),
    };
  }
  return {
    schemaVersion: '1.0.0',
    profiles: [createDefaultProfile()],
  };
}

/**
 * Merges transactions from a lightweight mobile inbox (`mobile_transactions.json`)
 * into the main `FinanceDatabase` idempotently by `id` (and `externalId`).
 * Resolves accounts/categories by ID or name (auto-creating if missing), updates balances,
 * and marks mobile transactions `reviewed: false` so they surface for review.
 */
export function mergeMobileTransactions(
  db: FinanceDatabase,
  inbox: MobileTransactionsInbox,
): { merged: FinanceDatabase; importedCount: number; skippedCount: number } {
  if (!inbox.transactions || inbox.transactions.length === 0) {
    return { merged: db, importedCount: 0, skippedCount: 0 };
  }

  const now = new Date().toISOString();
  const accounts: Account[] = db.accounts.map((a) => ({ ...a }));
  const categories: Category[] = db.categories.map((c) => ({ ...c }));
  const newTransactions: Transaction[] = [];

  const existingTxIds = new Set(db.transactions.map((t) => t.id));
  const existingExternalIds = new Set(
    db.transactions.map((t) => t.externalId).filter((e): e is string => Boolean(e)),
  );

  const resolveAccount = (
    accountId?: string,
    accountName?: string,
    createIfMissing = true,
  ): Account | null => {
    if (accountId) {
      const byId = accounts.find((a) => !a.isDeleted && a.id === accountId);
      if (byId) return byId;
    }
    const trimmed = accountName?.trim();
    if (trimmed) {
      const byName = accounts.find(
        (a) => !a.isDeleted && a.name.trim().toLowerCase() === trimmed.toLowerCase(),
      );
      if (byName) return byName;
      if (createIfMissing) {
        const inferredType = trimmed.toLowerCase().includes('credit')
          ? 'credit_card'
          : 'checking';
        const created: Account = {
          id: createUuid(),
          name: trimmed,
          type: inferredType,
          balance: 0,
          institution: 'Mobile',
          createdAt: now,
          updatedAt: now,
          isDeleted: false,
        };
        accounts.push(created);
        return created;
      }
      return null;
    }
    if (!createIfMissing) return null;
    const firstActive = accounts.find((a) => !a.isDeleted);
    if (firstActive) return firstActive;

    const fallback: Account = {
      id: createUuid(),
      name: 'Mobile Account',
      type: 'checking',
      balance: 0,
      institution: 'Mobile',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    };
    accounts.push(fallback);
    return fallback;
  };

  const resolveCategory = (
    txType: Transaction['type'],
    categoryId?: string,
    categoryName?: string,
  ): Category => {
    if (categoryId) {
      const byId = categories.find((c) => !c.isDeleted && c.id === categoryId);
      if (byId) return byId;
    }
    const trimmed = categoryName?.trim();
    if (trimmed) {
      const byName = categories.find(
        (c) => !c.isDeleted && c.name.trim().toLowerCase() === trimmed.toLowerCase(),
      );
      if (byName) return byName;

      const created: Category = {
        id: createUuid(),
        name: trimmed,
        budgetGroup: txType === 'credit' ? 'non_monthly' : 'flexible',
        type:
          txType === 'credit' ? 'income' : txType === 'transfer' ? 'transfer' : 'expense',
        color:
          txType === 'credit' ? '#10B981' : txType === 'transfer' ? '#0EA5E9' : '#64748B',
        icon: txType === 'transfer' ? 'arrow-left-right' : 'tag',
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      };
      categories.push(created);
      return created;
    }

    if (txType === 'transfer') {
      const transferCat =
        categories.find(
          (c) =>
            !c.isDeleted &&
            c.type === 'transfer' &&
            c.name.trim().toLowerCase() !== 'balance adjustment',
        ) ?? categories.find((c) => !c.isDeleted && c.type === 'transfer');
      if (transferCat) return transferCat;

      const created: Category = {
        id: createUuid(),
        name: 'Transfer',
        budgetGroup: 'non_monthly',
        type: 'transfer',
        color: '#0EA5E9',
        icon: 'arrow-left-right',
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      };
      categories.push(created);
      return created;
    }

    const expectedType = txType === 'credit' ? 'income' : 'expense';
    const matching =
      categories.find((c) => !c.isDeleted && c.type === expectedType) ??
      categories.find((c) => !c.isDeleted);
    if (matching) return matching;

    const fallback: Category = {
      id: createUuid(),
      name: expectedType === 'income' ? 'Income' : 'General',
      budgetGroup: expectedType === 'income' ? 'non_monthly' : 'flexible',
      type: expectedType,
      color: expectedType === 'income' ? '#10B981' : '#64748B',
      icon: 'tag',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    };
    categories.push(fallback);
    return fallback;
  };

  let importedCount = 0;
  let skippedCount = 0;

  for (const item of inbox.transactions) {
    if (existingTxIds.has(item.id) || (item.externalId && existingExternalIds.has(item.externalId))) {
      skippedCount++;
      continue;
    }

    const fromAcc = resolveAccount(item.accountId, item.accountName, true)!;
    const cat = resolveCategory(item.type, item.categoryId, item.categoryName);
    const absAmount = roundCurrency(Math.abs(item.amount));
    const tags = item.tags && item.tags.length > 0 ? item.tags : ['mobile'];
    const createdAt = item.createdAt ?? now;
    const updatedAt = item.updatedAt ?? createdAt;
    const shouldUpdateBalance = item.updateBalance !== false;

    const toAcc =
      item.type === 'transfer' && (item.toAccountId || item.toAccountName)
        ? resolveAccount(item.toAccountId, item.toAccountName, true)
        : null;

    if (item.type === 'transfer' && toAcc && toAcc.id !== fromAcc.id) {
      const transferGroupId = createUuid();
      const outTx: Transaction = {
        id: item.id,
        externalId: item.externalId ?? null,
        accountId: fromAcc.id,
        categoryId: cat.id,
        type: 'transfer',
        transferDirection: 'debit',
        transferGroupId,
        amount: absAmount,
        date: item.date,
        merchant: item.merchant.trim() || `Transfer to ${toAcc.name}`,
        originalStatement: item.originalStatement ?? '',
        notes: item.notes ?? '',
        tags,
        owner: item.owner ?? 'Personal',
        pending: item.pending ?? false,
        reviewed: false,
        reviewedAt: null,
        reviewedBy: null,
        createdAt,
        updatedAt,
        isDeleted: false,
      };
      const inTx: Transaction = {
        id: createUuid(),
        externalId: null,
        accountId: toAcc.id,
        categoryId: cat.id,
        type: 'transfer',
        transferDirection: 'credit',
        transferGroupId,
        amount: absAmount,
        date: item.date,
        merchant: item.merchant.trim() || `Transfer from ${fromAcc.name}`,
        originalStatement: item.originalStatement ?? '',
        notes: item.notes ?? '',
        tags,
        owner: item.owner ?? 'Personal',
        pending: item.pending ?? false,
        reviewed: false,
        reviewedAt: null,
        reviewedBy: null,
        createdAt,
        updatedAt,
        isDeleted: false,
      };
      newTransactions.push(outTx, inTx);

      if (shouldUpdateBalance) {
        fromAcc.balance = roundCurrency(
          fromAcc.balance + computeAccountBalanceDelta(fromAcc.type, 'transfer', absAmount, 'debit'),
        );
        fromAcc.updatedAt = now;
        toAcc.balance = roundCurrency(
          toAcc.balance + computeAccountBalanceDelta(toAcc.type, 'transfer', absAmount, 'credit'),
        );
        toAcc.updatedAt = now;
      }
    } else {
      const transferDirection =
        item.type === 'transfer' ? (item.transferDirection ?? 'debit') : null;
      const tx: Transaction = {
        id: item.id,
        externalId: item.externalId ?? null,
        accountId: fromAcc.id,
        categoryId: cat.id,
        type: item.type,
        transferDirection,
        amount: absAmount,
        date: item.date,
        merchant: item.merchant.trim(),
        originalStatement: item.originalStatement ?? '',
        notes: item.notes ?? '',
        tags,
        owner: item.owner ?? 'Personal',
        pending: item.pending ?? false,
        reviewed: false,
        reviewedAt: null,
        reviewedBy: null,
        createdAt,
        updatedAt,
        isDeleted: false,
      };
      newTransactions.push(tx);

      if (shouldUpdateBalance) {
        fromAcc.balance = roundCurrency(
          fromAcc.balance +
            computeAccountBalanceDelta(fromAcc.type, item.type, absAmount, transferDirection),
        );
        fromAcc.updatedAt = now;
      }
    }

    existingTxIds.add(item.id);
    if (item.externalId) existingExternalIds.add(item.externalId);
    importedCount++;
  }

  if (importedCount === 0) {
    return { merged: db, importedCount: 0, skippedCount };
  }

  return {
    merged: {
      ...db,
      metadata: {
        ...db.metadata,
        lastUpdatedAt: now,
        lastModifiedBy: 'web',
      },
      accounts,
      categories,
      transactions: [...newTransactions, ...db.transactions],
    },
    importedCount,
    skippedCount,
  };
}

export async function syncWithDrive(params: {
  localData: FinanceDatabase;
  accessToken: string;
  syncMeta: DriveSyncMeta;
  profile?: ProfileSummary;
}): Promise<{
  data: FinanceDatabase;
  syncMeta: DriveSyncMeta;
  mergedFromRemote: boolean;
  remoteWinsCount: number;
  mobileImportedCount: number;
  mobileInboxDeleted: boolean;
}> {
  const { localData, accessToken, syncMeta, profile } = params;

  let fileId = syncMeta.fileId;
  let remoteModifiedTime = syncMeta.lastKnownModifiedTime;
  let isNewFile = false;

  if (!fileId) {
    const found = await findOrCreateDataFile(
      accessToken,
      localData,
      profile?.dataFileName,
    );
    fileId = found.fileId;
    remoteModifiedTime = found.modifiedTime;
    isNewFile = found.isNew;
  } else {
    try {
      const meta = await getFileMetadata(accessToken, fileId);
      if (meta.trashed) {
        // File was moved to Trash in Google Drive — re-locate or recreate cleanly
        const found = await findOrCreateDataFile(
          accessToken,
          localData,
          profile?.dataFileName,
        );
        fileId = found.fileId;
        remoteModifiedTime = found.modifiedTime;
        isNewFile = found.isNew;
      } else {
        remoteModifiedTime = meta.modifiedTime;
      }
    } catch (err) {
      if (err instanceof DriveNotFoundError) {
        // Cached fileId no longer exists (e.g., deleted or switched account) — recover cleanly
        const found = await findOrCreateDataFile(
          accessToken,
          localData,
          profile?.dataFileName,
        );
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

  // Check for mobile transaction inbox file(s) (`mobile_transactions.json` / `mobile_transaction.json`)
  let mobileImportedCount = 0;
  let mobileInboxDeleted = false;
  const processedInboxFiles: Array<{ fileId: string; readModifiedTime: string }> = [];

  try {
    const inboxFiles = await findMobileInboxFiles(
      accessToken,
      profile?.mobileInboxFileName,
    );
    for (const inboxFile of inboxFiles) {
      const inbox = await loadMobileInbox(accessToken, inboxFile.fileId);
      const mobileMerge = mergeMobileTransactions(dataToSave, inbox);
      dataToSave = mobileMerge.merged;
      mobileImportedCount += mobileMerge.importedCount;
      processedInboxFiles.push({
        fileId: inboxFile.fileId,
        readModifiedTime: inboxFile.modifiedTime,
      });
    }
  } catch (err) {
    // Do not block main finance_data.json sync if a mobile inbox file has invalid JSON
    console.warn('Skipping mobile inbox sync:', err);
  }

  // Persist main finance_data.json BEFORE deleting any mobile inbox file
  const saved = await saveData(accessToken, fileId, dataToSave);
  const nowIso = new Date().toISOString();

  // Delete processed mobile inbox files only if their modifiedTime has not changed mid-sync
  for (const inboxRef of processedInboxFiles) {
    try {
      const latestMeta = await getFileMetadata(accessToken, inboxRef.fileId);
      if (!latestMeta.trashed && latestMeta.modifiedTime === inboxRef.readModifiedTime) {
        await deleteDriveFile(accessToken, inboxRef.fileId);
        mobileInboxDeleted = true;
      }
    } catch (err) {
      if (!(err instanceof DriveNotFoundError)) {
        console.warn('Could not delete processed mobile inbox file:', err);
      }
    }
  }

  // Best-effort refresh of lightweight mobile_catalog.json for companion mobile app dropdowns
  try {
    await saveMobileCatalog(
      accessToken,
      dataToSave,
      profile
        ? {
            catalogFileName: profile.mobileCatalogFileName,
            profileId: profile.id,
            profileName: profile.name,
          }
        : undefined,
    );
  } catch (err) {
    console.warn('Could not update mobile_catalog.json:', err);
  }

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
    mobileImportedCount,
    mobileInboxDeleted,
  };
}
