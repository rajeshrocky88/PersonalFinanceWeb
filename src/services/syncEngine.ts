import {
  Account,
  Budget,
  Category,
  createDefaultProfile,
  createUuid,
  FinanceDatabase,
  MobileTransactionItem,
  MobileTransactionsInbox,
  ProfilesRegistry,
  ProfileSummary,
  Transaction,
} from '@/types/finance';
import {
  computeMobileCatalogFingerprint,
  deleteDriveFile,
  DriveConflictError,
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

export function parseTimestampMs(ts: string | null | undefined): number {
  if (!ts || typeof ts !== 'string') return Number.NEGATIVE_INFINITY;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

function canonicalSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalSerialize(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalSerialize(obj[k])}`).join(',')}}`;
}

/**
 * Compares two timestamped records deterministically and order-independently:
 * 1) Parsed UTC instant (`updatedAt`),
 * 2) On equal instant, tombstones (`isDeleted: true`) win over active records,
 * 3) Deterministic canonical serialization tie-breaker so `merge(A,B) === merge(B,A)`.
 */
function shouldIncomingWin<T extends { id: string; updatedAt: string; isDeleted?: boolean }>(
  current: T,
  incoming: T,
): boolean {
  const curMs = parseTimestampMs(current.updatedAt);
  const incMs = parseTimestampMs(incoming.updatedAt);
  if (incMs !== curMs) {
    return incMs > curMs;
  }
  const curDel = Boolean(current.isDeleted);
  const incDel = Boolean(incoming.isDeleted);
  if (incDel !== curDel) {
    return incDel;
  }
  return canonicalSerialize(incoming) > canonicalSerialize(current);
}

/**
 * Deterministic record-level Last-Write-Wins (LWW) merge by `id` comparing parsed `updatedAt` instants.
 * Preserves `isDeleted: true` tombstones so deletions propagate across web & mobile.
 */
export function mergeRecordsLWW<T extends { id: string; updatedAt: string; isDeleted?: boolean }>(
  local: T[],
  remote: T[],
): { merged: T[]; remoteWinsCount: number; sources: Map<string, 'local' | 'remote'> } {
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
    } else if (shouldIncomingWin(existing.item, rItem)) {
      map.set(rItem.id, { item: rItem, source: 'remote' });
      remoteWinsCount++;
    }
  }

  const sources = new Map<string, 'local' | 'remote'>();
  const merged: T[] = [];
  for (const [id, entry] of map.entries()) {
    sources.set(id, entry.source);
    merged.push(entry.item);
  }

  return {
    merged,
    remoteWinsCount,
    sources,
  };
}

/**
 * Merges budgets by `id` first, then deduplicates active records sharing `(categoryId, month)`
 * by keeping the newest parsed `updatedAt` instant and tombstoning the older duplicate.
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
    } else if (shouldIncomingWin(existing, b)) {
      result.push({ ...existing, isDeleted: true });
      activeByKey.set(key, b);
    } else {
      result.push({ ...b, isDeleted: true });
    }
  }

  result.push(...activeByKey.values());
  return { merged: result, remoteWinsCount };
}

function computeAccountPostedDeltaSum(
  accountType: Account['type'],
  transactions: Transaction[],
  accountId: string,
): number {
  let total = 0;
  for (const t of transactions) {
    if (t.isDeleted || t.accountId !== accountId || t.affectsBalance === false) continue;
    total += computeAccountBalanceDelta(
      accountType,
      t.type,
      t.amount,
      t.transferDirection,
    );
  }
  return roundCurrency(total);
}

/**
 * Merges two full FinanceDatabase snapshots without losing non-conflicting records,
 * and reconciles account balances deterministically across merged transactions.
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
  const goals = mergeRecordsLWW(local.goals ?? [], remote.goals ?? []);

  const remoteWinsCount =
    acc.remoteWinsCount +
    cat.remoteWinsCount +
    bud.remoteWinsCount +
    tx.remoteWinsCount +
    rec.remoteWinsCount +
    rules.remoteWinsCount +
    goals.remoteWinsCount;

  const reconciledAccounts = acc.merged.map((account) => {
    if (account.isDeleted) return account;
    const mergedPostedSum = computeAccountPostedDeltaSum(
      account.type,
      tx.merged,
      account.id,
    );
    if (account.openingBalance !== undefined) {
      const recomputedBalance = roundCurrency(account.openingBalance + mergedPostedSum);
      if (recomputedBalance === account.balance) return account;
      return { ...account, balance: recomputedBalance };
    }
    const winnerSource = acc.sources.get(account.id) ?? 'local';
    const winnerTxs =
      winnerSource === 'remote' ? remote.transactions : local.transactions;
    const winnerPostedSum = computeAccountPostedDeltaSum(
      account.type,
      winnerTxs,
      account.id,
    );
    const deltaAdjustment = roundCurrency(mergedPostedSum - winnerPostedSum);
    if (deltaAdjustment === 0) return account;
    return {
      ...account,
      balance: roundCurrency(account.balance + deltaAdjustment),
    };
  });

  const localMetaMs = parseTimestampMs(local.metadata.lastUpdatedAt);
  const remoteMetaMs = parseTimestampMs(remote.metadata.lastUpdatedAt);
  const useRemoteMeta = remoteMetaMs > localMetaMs;

  return {
    merged: {
      metadata: {
        schemaVersion: '1.0.0',
        lastUpdatedAt: new Date().toISOString(),
        lastModifiedBy: 'web',
        currency: useRemoteMeta ? remote.metadata.currency : local.metadata.currency,
      },
      accounts: reconciledAccounts,
      categories: cat.merged,
      budgets: bud.merged,
      transactions: tx.merged,
      recurringRules: rec.merged,
      categoryRules: rules.merged,
      goals: goals.merged,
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
): {
  merged: FinanceDatabase;
  importedCount: number;
  importedIds: string[];
  skippedCount: number;
  unresolvedItems: MobileTransactionItem[];
} {
  if (!inbox.transactions || inbox.transactions.length === 0) {
    return {
      merged: db,
      importedCount: 0,
      importedIds: [],
      skippedCount: 0,
      unresolvedItems: [],
    };
  }

  const now = new Date().toISOString();
  const accounts: Account[] = db.accounts.map((a) => ({ ...a }));
  const categories: Category[] = db.categories.map((c) => ({ ...c }));
  const newTransactions: Transaction[] = [];
  const importedIds: string[] = [];
  const unresolvedItems: MobileTransactionItem[] = [];

  const existingTxIds = new Set(db.transactions.map((t) => t.id));
  const existingExternalIds = new Set(
    db.transactions.map((t) => t.externalId).filter((e): e is string => Boolean(e)),
  );

  const resolveAccount = (
    accountId?: string,
    accountName?: string,
    createIfMissing = true,
  ): Account | null => {
    const trimmedId = accountId?.trim();
    if (trimmedId) {
      const byId = accounts.find((a) => !a.isDeleted && a.id === trimmedId);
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
          openingBalance: 0,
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
    // If an accountId was explicitly supplied and not found (and no name fallback),
    // never silently route the transaction to an unrelated active account (PF-13).
    if (trimmedId) {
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
      openingBalance: 0,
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

    const fromAcc = resolveAccount(item.accountId, item.accountName, true);
    if (!fromAcc) {
      unresolvedItems.push(item);
      continue;
    }
    const hasDestinationSpec = Boolean(item.toAccountId?.trim() || item.toAccountName?.trim());
    const toAcc =
      item.type === 'transfer' && hasDestinationSpec
        ? resolveAccount(item.toAccountId, item.toAccountName, true)
        : null;
    if (item.type === 'transfer' && hasDestinationSpec && !toAcc) {
      unresolvedItems.push(item);
      continue;
    }

    const cat = resolveCategory(item.type, item.categoryId, item.categoryName);
    const absAmount = roundCurrency(Math.abs(item.amount));
    const tags = item.tags && item.tags.length > 0 ? item.tags : ['mobile'];
    const createdAt = item.createdAt ?? now;
    const updatedAt = item.updatedAt ?? createdAt;
    const shouldUpdateBalance = item.updateBalance !== false;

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
        affectsBalance: shouldUpdateBalance,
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
        affectsBalance: shouldUpdateBalance,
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
        affectsBalance: shouldUpdateBalance,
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

    if (item.type !== 'transfer') {
      importedIds.push(item.id);
    }
    existingTxIds.add(item.id);
    if (item.externalId) existingExternalIds.add(item.externalId);
    importedCount++;
  }

  if (importedCount === 0) {
    return {
      merged: db,
      importedCount: 0,
      importedIds: [],
      skippedCount,
      unresolvedItems,
    };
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
    importedIds,
    skippedCount,
    unresolvedItems,
  };
}

export async function syncWithDrive(params: {
  localData: FinanceDatabase;
  accessToken: string;
  syncMeta: DriveSyncMeta;
  profile?: ProfileSummary;
  forceRefreshCatalog?: boolean;
}): Promise<{
  data: FinanceDatabase;
  syncMeta: DriveSyncMeta;
  mergedFromRemote: boolean;
  remoteWinsCount: number;
  mobileImportedCount: number;
  mobileImportedIds: string[];
  mobileInboxDeleted: boolean;
  mobileUnresolvedCount: number;
  mobileCatalogSynced: boolean;
}> {
  const { localData, accessToken, syncMeta, profile, forceRefreshCatalog } = params;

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
  const mobileImportedIds: string[] = [];
  let mobileInboxDeleted = false;
  let mobileUnresolvedCount = 0;
  const processedInboxFiles: Array<{
    fileId: string;
    readModifiedTime: string;
    hasUnresolved: boolean;
  }> = [];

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
      mobileImportedIds.push(...mobileMerge.importedIds);
      mobileUnresolvedCount += mobileMerge.unresolvedItems.length;
      processedInboxFiles.push({
        fileId: inboxFile.fileId,
        readModifiedTime: inboxFile.modifiedTime,
        hasUnresolved: mobileMerge.unresolvedItems.length > 0,
      });
    }
  } catch (err) {
    // Do not block main finance_data.json sync if a mobile inbox file has invalid JSON
    console.warn('Skipping mobile inbox sync:', err);
  }

  const needsRemoteWrite =
    Boolean(syncMeta.hasUnsyncedChanges) ||
    mergedFromRemote ||
    mobileImportedCount > 0;

  let savedModifiedTime = remoteModifiedTime;
  let didUpload = false;

  if ((isNewFile && mobileImportedCount > 0) || (!isNewFile && needsRemoteWrite)) {
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const saved = await saveData(accessToken, fileId, dataToSave, {
          expectedModifiedTime: remoteModifiedTime,
        });
        savedModifiedTime = saved.modifiedTime;
        didUpload = true;
        break;
      } catch (err) {
        if (err instanceof DriveConflictError && attempt < maxAttempts - 1) {
          const latestMeta = await getFileMetadata(accessToken, fileId);
          const latestRemote = await loadData(accessToken, fileId);
          const conflictMerge = mergeFinanceDatabases(dataToSave, latestRemote);
          dataToSave = conflictMerge.merged;
          remoteModifiedTime = latestMeta.modifiedTime;
          mergedFromRemote = true;
          remoteWinsCount += conflictMerge.remoteWinsCount;
          continue;
        }
        throw err;
      }
    }
  }

  const nowIso = new Date().toISOString();

  // Delete processed mobile inbox files only if all entries were resolved and modifiedTime has not changed mid-sync
  for (const inboxRef of processedInboxFiles) {
    if (inboxRef.hasUnresolved) continue;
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

  // Refresh lightweight mobile_catalog.json when data is new, accounts/categories/icons changed, or forced
  const catalogOptions = profile
    ? {
        catalogFileName: profile.mobileCatalogFileName,
        profileId: profile.id,
        profileName: profile.name,
      }
    : undefined;
  const catalogFingerprint = computeMobileCatalogFingerprint(dataToSave, catalogOptions);
  const catalogChanged =
    catalogFingerprint !== (syncMeta.lastMobileCatalogFingerprint ?? null);

  let nextCatalogFingerprint = syncMeta.lastMobileCatalogFingerprint ?? null;
  let mobileCatalogSynced = false;

  if (isNewFile || catalogChanged || Boolean(forceRefreshCatalog) || didUpload) {
    try {
      await saveMobileCatalog(accessToken, dataToSave, catalogOptions);
      nextCatalogFingerprint = catalogFingerprint;
      mobileCatalogSynced = true;
    } catch (err) {
      console.warn('Could not update mobile_catalog.json:', err);
    }
  }

  return {
    data: dataToSave,
    syncMeta: {
      ...syncMeta,
      fileId,
      lastKnownModifiedTime: savedModifiedTime,
      lastSyncedAt: nowIso,
      lastMobileCatalogFingerprint: nextCatalogFingerprint,
    },
    mergedFromRemote,
    remoteWinsCount,
    mobileImportedCount,
    mobileImportedIds,
    mobileInboxDeleted,
    mobileUnresolvedCount,
    mobileCatalogSynced,
  };
}
