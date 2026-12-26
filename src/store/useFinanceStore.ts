import { format } from 'date-fns';
import { create } from 'zustand';
import { toast } from 'sonner';
import {
  Account,
  Budget,
  Category,
  CategoryRule,
  createUuid,
  FinanceDatabase,
  RecurringRule,
  Transaction,
} from '@/types/finance';
import {
  advanceRecurringDate,
  computeAccountBalanceDelta,
  roundCurrency,
} from '@/utils/calculations';
import { createStarterDriveDatabase } from '@/utils/demoData';
import {
  clearDriveCache,
  clearImportUndoRecord,
  DriveSyncMeta,
  EMPTY_DRIVE_SYNC_META,
  getUndoScopeKey,
  loadCachedDataset,
  loadDriveSyncMeta,
  loadImportUndoRecord,
  saveCachedDataset,
  saveDriveSyncMeta,
  saveImportUndoRecord,
} from '@/services/localCache';
import {
  authenticate,
  clearTokenSession,
  createBackupSnapshot,
  DriveAuthError,
  DriveScopeError,
  fetchGoogleUserProfile,
  findOrCreateDataFile,
  getConfiguredClientId,
  isTokenValid,
  loadData,
  loadTokenSession,
  OAuthPrompt,
  preloadGis,
  refreshAccessTokenSilently,
  saveTokenSession,
  signOut,
} from '@/services/googleDrive';
import { mergeFinanceDatabases, syncWithDrive } from '@/services/syncEngine';

export type SyncStatus =
  | 'idle'
  | 'synced'
  | 'syncing'
  | 'unsaved'
  | 'auth_expired'
  | 'error';

const THEME_STORAGE_KEY = 'gf_theme';
const PRIVACY_STORAGE_KEY = 'gf_privacy_mode';
const ONBOARDING_STORAGE_KEY = 'gf_onboarding_done';

function getInitialOnboarding(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function getInitialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch {
    // ignore
  }
  return 'light';
}

function getInitialPrivacy(): boolean {
  try {
    return localStorage.getItem(PRIVACY_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function deriveInitialDriveSyncStatus(meta: DriveSyncMeta): SyncStatus {
  if (meta.hasUnsyncedChanges) return 'unsaved';
  if (meta.lastSyncedAt) return 'synced';
  return 'idle';
}

function ensureDriveHasCategories(db: FinanceDatabase): FinanceDatabase {
  const hasActiveCategories = db.categories.some((c) => !c.isDeleted);
  if (hasActiveCategories) return db;
  const starter = createStarterDriveDatabase(db.metadata.currency || 'USD');
  return {
    ...db,
    categories: [...db.categories, ...starter.categories],
  };
}

export interface CsvImportCommitPayload {
  rows: Array<{
    date: string;
    merchant: string;
    categoryName: string;
    accountName: string;
    originalStatement: string;
    notes: string;
    type: 'debit' | 'credit';
    amount: number;
    tags: string[];
    owner: string;
    reviewed: boolean;
    reviewedAt: string | null;
    reviewedBy: string | null;
    pending: boolean;
    externalId: string | null;
  }>;
  categoryResolutions: Record<
    string,
    | { action: 'map'; targetId: string }
    | { action: 'create'; budgetGroup: Category['budgetGroup']; type: Category['type'] }
  >;
  accountResolutions: Record<
    string,
    | { action: 'map'; targetId: string }
    | { action: 'create'; type: Account['type']; institution: string }
  >;
  updateBalances: boolean;
  duplicatesSkipped: number;
}

interface FinanceStoreState {
  initialized: boolean;
  hasCompletedOnboarding: boolean;
  data: FinanceDatabase;
  theme: 'light' | 'dark';
  privacyMode: boolean;
  sidebarCollapsed: boolean;
  selectedMonth: string;

  // Drive sync state
  syncStatus: SyncStatus;
  syncMeta: DriveSyncMeta;
  accessToken: string | null;
  tokenExpiresAt: number | null;
  syncError: string | null;

  // Import undo metadata (scoped to current Google account)
  lastImportUndoMeta: { batchId: string; addedCount: number; createdAt: string } | null;

  // Lifecycle & UI
  initialize: () => Promise<void>;
  setCurrency: (currency: string) => void;
  toggleTheme: () => void;
  togglePrivacyMode: () => void;
  toggleSidebar: () => void;
  setSelectedMonth: (month: string) => void;

  // Accounts
  addAccount: (input: Omit<Account, 'id' | 'createdAt' | 'updatedAt' | 'isDeleted'>) => Account;
  updateAccount: (id: string, patch: Partial<Omit<Account, 'id' | 'createdAt'>>) => void;
  deleteAccount: (id: string) => void;
  reconcileAccountBalance: (
    accountId: string,
    newBalance: number,
    createAdjustmentTx: boolean,
    note?: string,
  ) => void;

  // Categories
  addCategory: (input: Omit<Category, 'id' | 'createdAt' | 'updatedAt' | 'isDeleted'>) => Category;
  updateCategory: (id: string, patch: Partial<Omit<Category, 'id' | 'createdAt'>>) => void;
  deleteCategory: (id: string, reassignToCategoryId?: string) => boolean;

  // Transactions
  addTransaction: (
    input: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt' | 'isDeleted'>,
    autoUpdateBalance?: boolean,
  ) => Transaction;
  addTransfer: (input: {
    fromAccountId: string;
    toAccountId: string;
    amount: number;
    date: string;
    notes?: string;
    pending?: boolean;
  }) => void;
  updateTransaction: (
    id: string,
    patch: Partial<Omit<Transaction, 'id' | 'createdAt'>>,
    autoUpdateBalance?: boolean,
  ) => void;
  deleteTransaction: (id: string, autoUpdateBalance?: boolean) => void;
  bulkUpdateTransactions: (ids: string[], patch: Partial<Transaction>) => void;
  bulkDeleteTransactions: (ids: string[], autoUpdateBalance?: boolean) => void;
  toggleReviewed: (id: string) => void;

  // Budgets
  upsertBudget: (categoryId: string, month: string, limit: number) => void;
  copyBudgetsFromMonth: (sourceMonth: string, targetMonth: string) => number;

  // Recurring Rules
  addRecurringRule: (input: Omit<RecurringRule, 'id' | 'createdAt' | 'updatedAt' | 'isDeleted'>) => void;
  updateRecurringRule: (id: string, patch: Partial<RecurringRule>) => void;
  deleteRecurringRule: (id: string) => void;
  logRecurringRule: (ruleId: string) => void;

  // Category Rules
  addCategoryRule: (input: Omit<CategoryRule, 'id' | 'createdAt' | 'updatedAt' | 'isDeleted'>) => void;
  updateCategoryRule: (id: string, patch: Partial<CategoryRule>) => void;
  deleteCategoryRule: (id: string) => void;

  // Import / Export / Undo
  commitCsvImport: (payload: CsvImportCommitPayload) => Promise<number>;
  undoLastImport: () => Promise<void>;
  importJsonDatabase: (incoming: FinanceDatabase, strategy: 'merge' | 'replace') => void;

  // Google Drive Sync
  connectGoogleDrive: (options?: {
    prompt?: OAuthPrompt;
    silentErrorToast?: boolean;
  }) => Promise<boolean>;
  refreshSessionIfNeeded: () => Promise<boolean>;
  disconnectGoogleDrive: (redirectToLogin?: boolean) => Promise<void>;
  syncNow: (options?: { manual?: boolean }) => Promise<void>;
  pullFromDrive: () => Promise<void>;
  backupToDrive: () => Promise<void>;
}

let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let tokenRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let mutationVersion = 0;
let activeSyncPromise: Promise<void> | null = null;
let resyncQueued = false;
let forceConsentOnNextLogin = false;

function applyThemeClass(theme: 'light' | 'dark') {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }
}

export const useFinanceStore = create<FinanceStoreState>((set, get) => {
  const loadScopedUndoMeta = async (userEmail?: string | null) => {
    const scopeKey = getUndoScopeKey(userEmail);
    const rec = await loadImportUndoRecord(scopeKey);
    return rec
      ? {
          batchId: rec.batchId,
          addedCount: rec.addedCount,
          createdAt: rec.createdAt,
        }
      : null;
  };

  const scheduleProactiveTokenRefresh = (expiresAt: number | null | undefined) => {
    if (tokenRefreshTimer) {
      clearTimeout(tokenRefreshTimer);
      tokenRefreshTimer = null;
    }
    if (!expiresAt) return;
    // Refresh 2 minutes before expiry (minimum 15s delay)
    const delayMs = Math.max(15_000, expiresAt - Date.now() - 120_000);
    tokenRefreshTimer = setTimeout(() => {
      void get().refreshSessionIfNeeded();
    }, delayMs);
  };

  const ensureValidAccessToken = async (): Promise<string | null> => {
    const state = get();
    if (
      isTokenValid(state.accessToken, state.tokenExpiresAt) &&
      (!state.tokenExpiresAt || state.tokenExpiresAt - Date.now() > 60_000)
    ) {
      return state.accessToken;
    }

    const refreshed = await refreshAccessTokenSilently();
    if (refreshed) {
      const current = get();
      saveTokenSession({
        accessToken: refreshed.accessToken,
        expiresAt: refreshed.expiresAt,
        userEmail: current.syncMeta.userEmail,
      });
      const recoveredStatus: SyncStatus =
        current.syncStatus === 'auth_expired'
          ? current.syncMeta.hasUnsyncedChanges
            ? 'unsaved'
            : 'synced'
          : current.syncStatus;
      set({
        accessToken: refreshed.accessToken,
        tokenExpiresAt: refreshed.expiresAt,
        syncStatus: recoveredStatus,
        syncError: current.syncStatus === 'auth_expired' ? null : current.syncError,
      });
      scheduleProactiveTokenRefresh(refreshed.expiresAt);
      return refreshed.accessToken;
    }

    if (isTokenValid(state.accessToken, state.tokenExpiresAt)) {
      return state.accessToken;
    }
    return null;
  };

  const scheduleDebouncedSync = () => {
    const state = get();
    if (isTokenValid(state.accessToken, state.tokenExpiresAt) || state.syncMeta.fileId) {
      if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
      syncDebounceTimer = setTimeout(() => {
        void get().syncNow();
      }, 2500);
    }
  };

  const commitMutation = (updater: (prev: FinanceDatabase) => FinanceDatabase) => {
    const state = get();
    const now = new Date().toISOString();
    const next = updater(state.data);
    if (next === state.data) return;

    mutationVersion += 1;
    const stamped: FinanceDatabase = {
      ...next,
      metadata: {
        ...next.metadata,
        lastUpdatedAt: now,
        lastModifiedBy: 'web',
      },
    };

    const nextMeta: DriveSyncMeta = {
      ...state.syncMeta,
      hasUnsyncedChanges: true,
    };
    const nextSyncStatus: SyncStatus =
      state.syncStatus === 'auth_expired'
        ? 'auth_expired'
        : state.syncStatus === 'syncing'
          ? 'syncing'
          : 'unsaved';

    set({ data: stamped, syncMeta: nextMeta, syncStatus: nextSyncStatus });
    void saveCachedDataset(stamped);
    void saveDriveSyncMeta(nextMeta);
    scheduleDebouncedSync();
  };

  return {
    initialized: false,
    hasCompletedOnboarding: getInitialOnboarding(),
    data: createStarterDriveDatabase('USD'),
    theme: getInitialTheme(),
    privacyMode: getInitialPrivacy(),
    sidebarCollapsed: false,
    selectedMonth: format(new Date(), 'yyyy-MM'),

    syncStatus: 'idle',
    syncMeta: { ...EMPTY_DRIVE_SYNC_META },
    accessToken: null,
    tokenExpiresAt: null,
    syncError: null,
    lastImportUndoMeta: null,

    initialize: async () => {
      if (get().initialized) return;
      applyThemeClass(get().theme);
      preloadGis();

      let cached = await loadCachedDataset();
      if (!cached) {
        cached = createStarterDriveDatabase('USD');
        await saveCachedDataset(cached);
      } else {
        const hydrated = ensureDriveHasCategories(cached);
        if (hydrated !== cached) {
          cached = hydrated;
          await saveCachedDataset(cached);
        }
      }

      const syncMeta = await loadDriveSyncMeta();
      const undoMeta = await loadScopedUndoMeta(syncMeta.userEmail);

      // Restore non-expired Google OAuth token from storage so reloads
      // retain the active Google sign-in session, or silently refresh if expired.
      const storedToken = loadTokenSession();
      const canRestoreToken =
        storedToken &&
        (!syncMeta.userEmail ||
          !storedToken.userEmail ||
          storedToken.userEmail.toLowerCase() === syncMeta.userEmail.toLowerCase());

      let activeAccessToken = canRestoreToken ? storedToken.accessToken : null;
      let activeExpiresAt = canRestoreToken ? storedToken.expiresAt : null;
      let refreshedOnInit = false;

      if (!activeAccessToken && (syncMeta.fileId || syncMeta.userEmail)) {
        const refreshed = await refreshAccessTokenSilently();
        if (refreshed) {
          activeAccessToken = refreshed.accessToken;
          activeExpiresAt = refreshed.expiresAt;
          refreshedOnInit = true;
          saveTokenSession({
            accessToken: refreshed.accessToken,
            expiresAt: refreshed.expiresAt,
            userEmail: syncMeta.userEmail,
          });
        }
      }

      const hasLinkedAccount = Boolean(
        activeAccessToken || syncMeta.fileId || syncMeta.userEmail,
      );

      set({
        initialized: true,
        hasCompletedOnboarding: hasLinkedAccount && getInitialOnboarding(),
        data: cached,
        syncMeta,
        accessToken: activeAccessToken,
        tokenExpiresAt: activeExpiresAt,
        syncStatus: deriveInitialDriveSyncStatus(syncMeta),
        lastImportUndoMeta: undoMeta,
      });

      if (activeExpiresAt) {
        scheduleProactiveTokenRefresh(activeExpiresAt);
      }
      if (refreshedOnInit && syncMeta.hasUnsyncedChanges) {
        void get().syncNow();
      }
    },

    setCurrency: (currency) => {
      commitMutation((prev) => ({
        ...prev,
        metadata: { ...prev.metadata, currency },
      }));
      toast.success(`Display currency set to ${currency}`);
    },

    toggleTheme: () => {
      const next = get().theme === 'light' ? 'dark' : 'light';
      applyThemeClass(next);
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // ignore
      }
      set({ theme: next });
    },

    togglePrivacyMode: () => {
      const next = !get().privacyMode;
      try {
        localStorage.setItem(PRIVACY_STORAGE_KEY, String(next));
      } catch {
        // ignore
      }
      set({ privacyMode: next });
    },

    toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

    setSelectedMonth: (month) => set({ selectedMonth: month }),

    addAccount: (input) => {
      const now = new Date().toISOString();
      const account: Account = {
        ...input,
        id: createUuid(),
        balance: roundCurrency(input.balance),
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      };
      commitMutation((prev) => ({
        ...prev,
        accounts: [...prev.accounts, account],
      }));
      toast.success(`Account "${account.name}" added`);
      return account;
    },

    updateAccount: (id, patch) => {
      const now = new Date().toISOString();
      commitMutation((prev) => ({
        ...prev,
        accounts: prev.accounts.map((a) =>
          a.id === id
            ? {
                ...a,
                ...patch,
                balance: patch.balance !== undefined ? roundCurrency(patch.balance) : a.balance,
                updatedAt: now,
              }
            : a,
        ),
      }));
      toast.success('Account updated');
    },

    deleteAccount: (id) => {
      const now = new Date().toISOString();
      commitMutation((prev) => {
        const brokenTransferGroups = new Set<string>();
        for (const t of prev.transactions) {
          if (!t.isDeleted && t.accountId === id && t.transferGroupId) {
            brokenTransferGroups.add(t.transferGroupId);
          }
        }

        return {
          ...prev,
          accounts: prev.accounts.map((a) =>
            a.id === id ? { ...a, isDeleted: true, updatedAt: now } : a,
          ),
          transactions: prev.transactions.map((t) => {
            if (t.isDeleted) return t;
            if (t.accountId === id) {
              return { ...t, isDeleted: true, updatedAt: now };
            }
            if (t.transferGroupId && brokenTransferGroups.has(t.transferGroupId)) {
              return { ...t, transferGroupId: null, updatedAt: now };
            }
            return t;
          }),
          recurringRules: (prev.recurringRules ?? []).map((r) =>
            !r.isDeleted && r.accountId === id
              ? { ...r, isDeleted: true, updatedAt: now }
              : r,
          ),
        };
      });
      toast.success('Account and its linked transactions removed');
    },

    reconcileAccountBalance: (accountId, newBalance, createAdjustmentTx, note = '') => {
      const now = new Date().toISOString();
      const today = format(new Date(), 'yyyy-MM-dd');
      const targetBalance = roundCurrency(newBalance);

      commitMutation((prev) => {
        const account = prev.accounts.find((a) => a.id === accountId && !a.isDeleted);
        if (!account) return prev;

        const diff = roundCurrency(targetBalance - account.balance);
        const updatedAccounts = prev.accounts.map((a) =>
          a.id === accountId ? { ...a, balance: targetBalance, updatedAt: now } : a,
        );

        if (!createAdjustmentTx || diff === 0) {
          return { ...prev, accounts: updatedAccounts };
        }

        const isLiability = account.type === 'credit_card' || account.type === 'loan';
        const txType: 'debit' | 'credit' = isLiability
          ? diff > 0
            ? 'debit'
            : 'credit'
          : diff > 0
            ? 'credit'
            : 'debit';

        const categories = [...prev.categories];
        let adjCategory = categories.find(
          (c) =>
            !c.isDeleted &&
            c.type === 'transfer' &&
            c.name.trim().toLowerCase() === 'balance adjustment',
        );
        if (!adjCategory) {
          adjCategory = {
            id: createUuid(),
            name: 'Balance Adjustment',
            budgetGroup: 'fixed',
            type: 'transfer',
            color: '#94A3B8',
            icon: 'arrow-left-right',
            createdAt: now,
            updatedAt: now,
            isDeleted: false,
          };
          categories.push(adjCategory);
        }

        const adjTx: Transaction = {
          id: createUuid(),
          externalId: null,
          accountId,
          categoryId: adjCategory.id,
          type: 'transfer',
          transferDirection: txType,
          amount: Math.abs(diff),
          date: today,
          merchant: 'Balance Reconciliation',
          originalStatement: 'MANUAL BALANCE ADJUSTMENT',
          notes: note || 'Manual balance reconciliation',
          tags: ['reconciliation'],
          owner: 'Personal',
          pending: false,
          reviewed: true,
          reviewedAt: now,
          reviewedBy: 'Web',
          createdAt: now,
          updatedAt: now,
          isDeleted: false,
        };

        return {
          ...prev,
          categories,
          accounts: updatedAccounts,
          transactions: [adjTx, ...prev.transactions],
        };
      });

      toast.success('Account balance reconciled');
    },

    addCategory: (input) => {
      const now = new Date().toISOString();
      const cat: Category = {
        ...input,
        id: createUuid(),
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      };
      commitMutation((prev) => ({
        ...prev,
        categories: [...prev.categories, cat],
      }));
      toast.success(`Category "${cat.name}" created`);
      return cat;
    },

    updateCategory: (id, patch) => {
      const now = new Date().toISOString();
      commitMutation((prev) => ({
        ...prev,
        categories: prev.categories.map((c) =>
          c.id === id ? { ...c, ...patch, updatedAt: now } : c,
        ),
      }));
      toast.success('Category updated');
    },

    deleteCategory: (id, reassignToCategoryId) => {
      const state = get();
      const target = state.data.categories.find((c) => c.id === id && !c.isDeleted);
      if (!target) return false;

      const sameTypeAlternatives = state.data.categories.filter(
        (c) => !c.isDeleted && c.id !== id && c.type === target.type,
      );
      if (sameTypeAlternatives.length === 0) {
        toast.error(
          `Cannot delete "${target.name}" — at least one ${target.type} category is required.`,
        );
        return false;
      }

      const fallbackId =
        reassignToCategoryId &&
        state.data.categories.some((c) => !c.isDeleted && c.id === reassignToCategoryId && c.id !== id)
          ? reassignToCategoryId
          : sameTypeAlternatives[0].id;

      const now = new Date().toISOString();
      commitMutation((prev) => ({
        ...prev,
        categories: prev.categories.map((c) =>
          c.id === id ? { ...c, isDeleted: true, updatedAt: now } : c,
        ),
        transactions: prev.transactions.map((t) =>
          t.categoryId === id && !t.isDeleted
            ? { ...t, categoryId: fallbackId, updatedAt: now }
            : t,
        ),
        recurringRules: (prev.recurringRules ?? []).map((r) =>
          r.categoryId === id && !r.isDeleted
            ? { ...r, categoryId: fallbackId, updatedAt: now }
            : r,
        ),
        categoryRules: (prev.categoryRules ?? []).map((r) =>
          r.categoryId === id && !r.isDeleted
            ? { ...r, categoryId: fallbackId, updatedAt: now }
            : r,
        ),
      }));
      toast.success('Category deleted');
      return true;
    },

    addTransaction: (input, autoUpdateBalance = true) => {
      const now = new Date().toISOString();
      const tx: Transaction = {
        ...input,
        id: createUuid(),
        amount: roundCurrency(Math.abs(input.amount)),
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      };

      commitMutation((prev) => {
        const accounts = autoUpdateBalance
          ? prev.accounts.map((a) => {
              if (a.id !== tx.accountId) return a;
              const delta = computeAccountBalanceDelta(
                a.type,
                tx.type,
                tx.amount,
                tx.transferDirection,
              );
              return { ...a, balance: roundCurrency(a.balance + delta), updatedAt: now };
            })
          : prev.accounts;

        return {
          ...prev,
          accounts,
          transactions: [tx, ...prev.transactions],
        };
      });

      toast.success('Transaction saved');
      return tx;
    },

    addTransfer: ({ fromAccountId, toAccountId, amount, date, notes = '', pending = false }) => {
      if (fromAccountId === toAccountId) {
        toast.error('Source and destination accounts must be different');
        return;
      }
      const now = new Date().toISOString();
      const absAmount = roundCurrency(Math.abs(amount));
      const transferGroupId = createUuid();

      commitMutation((prev) => {
        const fromAcc = prev.accounts.find((a) => a.id === fromAccountId);
        const toAcc = prev.accounts.find((a) => a.id === toAccountId);
        if (!fromAcc || !toAcc) return prev;

        let transferCat = prev.categories.find(
          (c) =>
            !c.isDeleted &&
            c.type === 'transfer' &&
            c.name.trim().toLowerCase() !== 'balance adjustment',
        ) ?? prev.categories.find((c) => !c.isDeleted && c.type === 'transfer');

        const categories = [...prev.categories];
        if (!transferCat) {
          transferCat = {
            id: createUuid(),
            name: 'Account Transfer',
            budgetGroup: 'fixed',
            type: 'transfer',
            color: '#64748B',
            icon: 'arrow-left-right',
            createdAt: now,
            updatedAt: now,
            isDeleted: false,
          };
          categories.push(transferCat);
        }

        const outTx: Transaction = {
          id: createUuid(),
          externalId: null,
          accountId: fromAccountId,
          categoryId: transferCat.id,
          type: 'transfer',
          transferDirection: 'debit',
          amount: absAmount,
          date,
          merchant: `Transfer to ${toAcc.name}`,
          originalStatement: `TRANSFER TO ${toAcc.name}`,
          notes,
          tags: ['transfer'],
          owner: 'Personal',
          pending,
          reviewed: true,
          reviewedAt: now,
          reviewedBy: 'Web',
          transferGroupId,
          createdAt: now,
          updatedAt: now,
          isDeleted: false,
        };

        const inTx: Transaction = {
          id: createUuid(),
          externalId: null,
          accountId: toAccountId,
          categoryId: transferCat.id,
          type: 'transfer',
          transferDirection: 'credit',
          amount: absAmount,
          date,
          merchant: `Transfer from ${fromAcc.name}`,
          originalStatement: `TRANSFER FROM ${fromAcc.name}`,
          notes,
          tags: ['transfer'],
          owner: 'Personal',
          pending,
          reviewed: true,
          reviewedAt: now,
          reviewedBy: 'Web',
          transferGroupId,
          createdAt: now,
          updatedAt: now,
          isDeleted: false,
        };

        const accounts = prev.accounts.map((a) => {
          if (a.id === fromAccountId) {
            const delta = computeAccountBalanceDelta(a.type, 'transfer', absAmount, 'debit');
            return { ...a, balance: roundCurrency(a.balance + delta), updatedAt: now };
          }
          if (a.id === toAccountId) {
            const delta = computeAccountBalanceDelta(a.type, 'transfer', absAmount, 'credit');
            return { ...a, balance: roundCurrency(a.balance + delta), updatedAt: now };
          }
          return a;
        });

        return {
          ...prev,
          categories,
          accounts,
          transactions: [outTx, inTx, ...prev.transactions],
        };
      });

      toast.success('Transfer recorded');
    },

    updateTransaction: (id, patch, autoUpdateBalance = true) => {
      const now = new Date().toISOString();
      commitMutation((prev) => {
        const existing = prev.transactions.find((t) => t.id === id);
        if (!existing) return prev;

        const updated: Transaction = {
          ...existing,
          ...patch,
          amount:
            patch.amount !== undefined
              ? roundCurrency(Math.abs(patch.amount))
              : existing.amount,
          updatedAt: now,
        };

        // Check for paired transfer sibling so both sides stay synchronized
        const sibling =
          existing.transferGroupId && !existing.isDeleted
            ? prev.transactions.find(
                (t) =>
                  t.id !== id &&
                  !t.isDeleted &&
                  t.transferGroupId === existing.transferGroupId,
              )
            : undefined;

        const updatedSibling: Transaction | undefined = sibling
          ? {
              ...sibling,
              amount: updated.amount,
              date: updated.date,
              notes: patch.notes !== undefined ? updated.notes : sibling.notes,
              pending: patch.pending !== undefined ? updated.pending : sibling.pending,
              updatedAt: now,
            }
          : undefined;

        let accounts = prev.accounts;
        if (autoUpdateBalance && !existing.isDeleted) {
          accounts = prev.accounts.map((a) => {
            let bal = a.balance;
            let touched = false;
            if (a.id === existing.accountId) {
              bal -= computeAccountBalanceDelta(
                a.type,
                existing.type,
                existing.amount,
                existing.transferDirection,
              );
              touched = true;
            }
            if (a.id === updated.accountId) {
              bal += computeAccountBalanceDelta(
                a.type,
                updated.type,
                updated.amount,
                updated.transferDirection,
              );
              touched = true;
            }
            if (sibling && updatedSibling) {
              if (a.id === sibling.accountId) {
                bal -= computeAccountBalanceDelta(
                  a.type,
                  sibling.type,
                  sibling.amount,
                  sibling.transferDirection,
                );
                touched = true;
              }
              if (a.id === updatedSibling.accountId) {
                bal += computeAccountBalanceDelta(
                  a.type,
                  updatedSibling.type,
                  updatedSibling.amount,
                  updatedSibling.transferDirection,
                );
                touched = true;
              }
            }
            return touched ? { ...a, balance: roundCurrency(bal), updatedAt: now } : a;
          });
        }

        return {
          ...prev,
          accounts,
          transactions: prev.transactions.map((t) => {
            if (t.id === id) return updated;
            if (updatedSibling && t.id === updatedSibling.id) return updatedSibling;
            return t;
          }),
        };
      });
      toast.success('Transaction updated');
    },

    deleteTransaction: (id, autoUpdateBalance = true) => {
      const now = new Date().toISOString();
      commitMutation((prev) => {
        const existing = prev.transactions.find((t) => t.id === id);
        if (!existing || existing.isDeleted) return prev;

        const targets = prev.transactions.filter(
          (t) =>
            !t.isDeleted &&
            (t.id === id ||
              (existing.transferGroupId && t.transferGroupId === existing.transferGroupId)),
        );
        const targetIdSet = new Set(targets.map((t) => t.id));

        const accountDeltas = new Map<string, number>();
        if (autoUpdateBalance) {
          for (const t of targets) {
            const acc = prev.accounts.find((a) => a.id === t.accountId);
            if (!acc) continue;
            const delta = computeAccountBalanceDelta(
              acc.type,
              t.type,
              t.amount,
              t.transferDirection,
            );
            accountDeltas.set(acc.id, (accountDeltas.get(acc.id) ?? 0) - delta);
          }
        }

        return {
          ...prev,
          accounts: autoUpdateBalance
            ? prev.accounts.map((a) => {
                const d = accountDeltas.get(a.id);
                return d !== undefined
                  ? { ...a, balance: roundCurrency(a.balance + d), updatedAt: now }
                  : a;
              })
            : prev.accounts,
          transactions: prev.transactions.map((t) =>
            targetIdSet.has(t.id) ? { ...t, isDeleted: true, updatedAt: now } : t,
          ),
        };
      });
      toast.success('Transaction deleted');
    },

    bulkUpdateTransactions: (ids, patch) => {
      const now = new Date().toISOString();
      const idSet = new Set(ids);
      commitMutation((prev) => ({
        ...prev,
        transactions: prev.transactions.map((t) =>
          idSet.has(t.id) ? { ...t, ...patch, updatedAt: now } : t,
        ),
      }));
      toast.success(`Updated ${ids.length} transactions`);
    },

    bulkDeleteTransactions: (ids, autoUpdateBalance = true) => {
      const now = new Date().toISOString();
      const seedIds = new Set(ids);
      commitMutation((prev) => {
        const transferGroups = new Set<string>();
        for (const t of prev.transactions) {
          if (!t.isDeleted && seedIds.has(t.id) && t.transferGroupId) {
            transferGroups.add(t.transferGroupId);
          }
        }

        const expandedTargets = prev.transactions.filter(
          (t) =>
            !t.isDeleted &&
            (seedIds.has(t.id) ||
              (t.transferGroupId && transferGroups.has(t.transferGroupId))),
        );
        const idSet = new Set(expandedTargets.map((t) => t.id));

        const accountDeltas = new Map<string, number>();
        if (autoUpdateBalance) {
          for (const t of expandedTargets) {
            const acc = prev.accounts.find((a) => a.id === t.accountId);
            if (!acc) continue;
            const delta = computeAccountBalanceDelta(
              acc.type,
              t.type,
              t.amount,
              t.transferDirection,
            );
            accountDeltas.set(acc.id, (accountDeltas.get(acc.id) ?? 0) - delta);
          }
        }

        return {
          ...prev,
          accounts: prev.accounts.map((a) => {
            const d = accountDeltas.get(a.id);
            return d !== undefined
              ? { ...a, balance: roundCurrency(a.balance + d), updatedAt: now }
              : a;
          }),
          transactions: prev.transactions.map((t) =>
            idSet.has(t.id) ? { ...t, isDeleted: true, updatedAt: now } : t,
          ),
        };
      });
      toast.success(`Deleted ${ids.length} transactions`);
    },

    toggleReviewed: (id) => {
      const now = new Date().toISOString();
      commitMutation((prev) => ({
        ...prev,
        transactions: prev.transactions.map((t) => {
          if (t.id !== id) return t;
          const nextReviewed = !t.reviewed;
          return {
            ...t,
            reviewed: nextReviewed,
            reviewedAt: nextReviewed ? now : null,
            reviewedBy: nextReviewed ? 'Web' : null,
            updatedAt: now,
          };
        }),
      }));
    },

    upsertBudget: (categoryId, month, limit) => {
      const now = new Date().toISOString();
      const cleanLimit = roundCurrency(Math.max(0, limit));
      commitMutation((prev) => {
        const existing = prev.budgets.find(
          (b) => !b.isDeleted && b.categoryId === categoryId && b.month === month,
        );
        if (existing) {
          return {
            ...prev,
            budgets: prev.budgets.map((b) =>
              b.id === existing.id ? { ...b, limit: cleanLimit, updatedAt: now } : b,
            ),
          };
        }
        const created: Budget = {
          id: createUuid(),
          categoryId,
          month,
          limit: cleanLimit,
          createdAt: now,
          updatedAt: now,
          isDeleted: false,
        };
        return {
          ...prev,
          budgets: [...prev.budgets, created],
        };
      });
    },

    copyBudgetsFromMonth: (sourceMonth, targetMonth) => {
      const now = new Date().toISOString();
      let copiedCount = 0;

      commitMutation((prev) => {
        const sourceBudgets = prev.budgets.filter(
          (b) => !b.isDeleted && b.month === sourceMonth,
        );
        if (sourceBudgets.length === 0) return prev;

        const nextBudgets = [...prev.budgets];
        for (const sb of sourceBudgets) {
          const existingIdx = nextBudgets.findIndex(
            (b) => !b.isDeleted && b.categoryId === sb.categoryId && b.month === targetMonth,
          );
          if (existingIdx >= 0) {
            nextBudgets[existingIdx] = {
              ...nextBudgets[existingIdx],
              limit: sb.limit,
              updatedAt: now,
            };
          } else {
            nextBudgets.push({
              id: createUuid(),
              categoryId: sb.categoryId,
              month: targetMonth,
              limit: sb.limit,
              createdAt: now,
              updatedAt: now,
              isDeleted: false,
            });
          }
          copiedCount++;
        }

        return { ...prev, budgets: nextBudgets };
      });

      if (copiedCount > 0) {
        toast.success(`Copied ${copiedCount} category budgets from ${sourceMonth}`);
      } else {
        toast.info(`No budgets found for ${sourceMonth}`);
      }
      return copiedCount;
    },

    addRecurringRule: (input) => {
      const now = new Date().toISOString();
      const rule: RecurringRule = {
        ...input,
        id: createUuid(),
        amount: roundCurrency(Math.abs(input.amount)),
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      };
      commitMutation((prev) => ({
        ...prev,
        recurringRules: [...(prev.recurringRules ?? []), rule],
      }));
      toast.success(`Recurring rule "${rule.merchant}" added`);
    },

    updateRecurringRule: (id, patch) => {
      const now = new Date().toISOString();
      commitMutation((prev) => ({
        ...prev,
        recurringRules: (prev.recurringRules ?? []).map((r) =>
          r.id === id ? { ...r, ...patch, updatedAt: now } : r,
        ),
      }));
    },

    deleteRecurringRule: (id) => {
      const now = new Date().toISOString();
      commitMutation((prev) => ({
        ...prev,
        recurringRules: (prev.recurringRules ?? []).map((r) =>
          r.id === id ? { ...r, isDeleted: true, updatedAt: now } : r,
        ),
      }));
      toast.success('Recurring rule removed');
    },

    logRecurringRule: (ruleId) => {
      const rule = (get().data.recurringRules ?? []).find(
        (r) => r.id === ruleId && !r.isDeleted,
      );
      if (!rule) return;

      const now = new Date().toISOString();
      const tx: Transaction = {
        id: createUuid(),
        externalId: null,
        accountId: rule.accountId,
        categoryId: rule.categoryId,
        type: rule.type,
        transferDirection: rule.transferDirection ?? null,
        amount: rule.amount,
        date: rule.nextDueDate,
        merchant: rule.merchant,
        originalStatement: `RECURRING: ${rule.merchant}`,
        notes: rule.notes,
        tags: ['recurring'],
        owner: 'Personal',
        pending: false,
        reviewed: false,
        reviewedAt: null,
        reviewedBy: null,
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      };

      const nextDue = advanceRecurringDate(rule.nextDueDate, rule.frequency);
      commitMutation((prev) => ({
        ...prev,
        accounts: prev.accounts.map((a) => {
          if (a.id !== tx.accountId) return a;
          const delta = computeAccountBalanceDelta(
            a.type,
            tx.type,
            tx.amount,
            tx.transferDirection,
          );
          return { ...a, balance: roundCurrency(a.balance + delta), updatedAt: now };
        }),
        transactions: [tx, ...prev.transactions],
        recurringRules: (prev.recurringRules ?? []).map((r) =>
          r.id === ruleId ? { ...r, nextDueDate: nextDue, updatedAt: now } : r,
        ),
      }));

      toast.success(`Logged "${rule.merchant}" & advanced next due date to ${nextDue}`);
    },

    addCategoryRule: (input) => {
      const now = new Date().toISOString();
      const rule: CategoryRule = {
        ...input,
        id: createUuid(),
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      };
      commitMutation((prev) => ({
        ...prev,
        categoryRules: [...(prev.categoryRules ?? []), rule],
      }));
      toast.success('Auto-categorization rule saved');
    },

    updateCategoryRule: (id, patch) => {
      const now = new Date().toISOString();
      commitMutation((prev) => ({
        ...prev,
        categoryRules: (prev.categoryRules ?? []).map((r) =>
          r.id === id ? { ...r, ...patch, updatedAt: now } : r,
        ),
      }));
    },

    deleteCategoryRule: (id) => {
      const now = new Date().toISOString();
      commitMutation((prev) => ({
        ...prev,
        categoryRules: (prev.categoryRules ?? []).map((r) =>
          r.id === id ? { ...r, isDeleted: true, updatedAt: now } : r,
        ),
      }));
      toast.success('Auto-categorization rule deleted');
    },

    commitCsvImport: async (payload) => {
      const stateBefore = get();
      const scopeKey = getUndoScopeKey(stateBefore.syncMeta.userEmail);
      const batchId = createUuid();
      const now = new Date().toISOString();

      const createdCategoryIds: string[] = [];
      const createdAccountIds: string[] = [];

      const CATEGORY_COLORS = [
        '#2563EB',
        '#10B981',
        '#F59E0B',
        '#8B5CF6',
        '#EC4899',
        '#06B6D4',
        '#EF4444',
        '#14B8A6',
      ];

      commitMutation((prev) => {
        const categories = [...prev.categories];
        const accounts = [...prev.accounts];
        const catIdByLower = new Map<string, string>();
        const accIdByLower = new Map<string, string>();

        for (const c of categories) {
          if (!c.isDeleted) catIdByLower.set(c.name.trim().toLowerCase(), c.id);
        }
        for (const a of accounts) {
          if (!a.isDeleted) accIdByLower.set(a.name.trim().toLowerCase(), a.id);
        }

        // Resolve unmatched categories
        for (const [rawName, res] of Object.entries(payload.categoryResolutions)) {
          const key = rawName.trim().toLowerCase();
          if (res.action === 'map') {
            catIdByLower.set(key, res.targetId);
          } else if (!catIdByLower.has(key)) {
            const newCat: Category = {
              id: createUuid(),
              name: rawName.trim(),
              budgetGroup: res.budgetGroup,
              type: res.type,
              color: CATEGORY_COLORS[categories.length % CATEGORY_COLORS.length],
              icon: 'tag',
              createdAt: now,
              updatedAt: now,
              isDeleted: false,
            };
            categories.push(newCat);
            createdCategoryIds.push(newCat.id);
            catIdByLower.set(key, newCat.id);
          }
        }

        // Resolve unmatched accounts
        for (const [rawName, res] of Object.entries(payload.accountResolutions)) {
          const key = rawName.trim().toLowerCase();
          if (res.action === 'map') {
            accIdByLower.set(key, res.targetId);
          } else if (!accIdByLower.has(key)) {
            const newAcc: Account = {
              id: createUuid(),
              name: rawName.trim(),
              type: res.type,
              balance: 0,
              institution: res.institution || 'Imported',
              createdAt: now,
              updatedAt: now,
              isDeleted: false,
            };
            accounts.push(newAcc);
            createdAccountIds.push(newAcc.id);
            accIdByLower.set(key, newAcc.id);
          }
        }

        const fallbackCategoryId = categories.find((c) => !c.isDeleted)?.id ?? '';
        const fallbackAccountId = accounts.find((a) => !a.isDeleted)?.id ?? '';

        const newTxs: Transaction[] = [];
        const accountDeltas = new Map<string, number>();

        for (const row of payload.rows) {
          const accountId =
            accIdByLower.get(row.accountName.trim().toLowerCase()) ?? fallbackAccountId;
          const categoryId =
            catIdByLower.get(row.categoryName.trim().toLowerCase()) ?? fallbackCategoryId;
          const matchedCat = categories.find((c) => c.id === categoryId);
          const isTransferRow = matchedCat?.type === 'transfer';

          const tx: Transaction = {
            id: createUuid(),
            externalId: row.externalId,
            accountId,
            categoryId,
            type: isTransferRow ? 'transfer' : row.type,
            transferDirection: isTransferRow ? row.type : null,
            amount: roundCurrency(row.amount),
            date: row.date,
            merchant: row.merchant,
            originalStatement: row.originalStatement,
            notes: row.notes,
            tags: row.tags,
            owner: row.owner || 'Personal',
            pending: row.pending,
            reviewed: row.reviewed,
            reviewedAt: row.reviewedAt,
            reviewedBy: row.reviewedBy,
            importBatchId: batchId,
            createdAt: now,
            updatedAt: now,
            isDeleted: false,
          };
          newTxs.push(tx);

          if (payload.updateBalances) {
            const acc = accounts.find((a) => a.id === accountId);
            if (acc) {
              const delta = computeAccountBalanceDelta(
                acc.type,
                tx.type,
                tx.amount,
                tx.transferDirection,
              );
              accountDeltas.set(accountId, (accountDeltas.get(accountId) ?? 0) + delta);
            }
          }
        }

        const updatedAccounts = payload.updateBalances
          ? accounts.map((a) => {
              const d = accountDeltas.get(a.id);
              return d !== undefined
                ? { ...a, balance: roundCurrency(a.balance + d), updatedAt: now }
                : a;
            })
          : accounts;

        return {
          ...prev,
          categories,
          accounts: updatedAccounts,
          transactions: [...newTxs, ...prev.transactions],
        };
      });

      await saveImportUndoRecord({
        batchId,
        scopeKey,
        createdAt: now,
        addedCount: payload.rows.length,
        createdCategoryIds,
        createdAccountIds,
        updatedBalances: payload.updateBalances,
      });

      set({
        lastImportUndoMeta: {
          batchId,
          addedCount: payload.rows.length,
          createdAt: now,
        },
      });

      toast.success(
        `Import completed — ${payload.rows.length} added, ${payload.duplicatesSkipped} duplicates skipped`,
      );
      return payload.rows.length;
    },

    undoLastImport: async () => {
      const state = get();
      const scopeKey = getUndoScopeKey(state.syncMeta.userEmail);
      const record = await loadImportUndoRecord(scopeKey);
      if (!record) {
        set({ lastImportUndoMeta: null });
        toast.info('No recent import available to undo in this workspace');
        return;
      }

      const now = new Date().toISOString();
      let removedCount = 0;

      commitMutation((prev) => {
        const batchTxs = prev.transactions.filter(
          (t) => !t.isDeleted && t.importBatchId === record.batchId,
        );
        removedCount = batchTxs.length;
        if (removedCount === 0) return prev;

        const accountDeltas = new Map<string, number>();
        if (record.updatedBalances) {
          for (const t of batchTxs) {
            const acc = prev.accounts.find((a) => a.id === t.accountId);
            if (!acc) continue;
            const delta = computeAccountBalanceDelta(
              acc.type,
              t.type,
              t.amount,
              t.transferDirection,
            );
            accountDeltas.set(acc.id, (accountDeltas.get(acc.id) ?? 0) - delta);
          }
        }

        const nextTransactions = prev.transactions.map((t) =>
          !t.isDeleted && t.importBatchId === record.batchId
            ? { ...t, isDeleted: true, updatedAt: now }
            : t,
        );

        const activeCatRefs = new Set<string>();
        const activeAccRefs = new Set<string>();
        for (const t of nextTransactions) {
          if (!t.isDeleted) {
            activeCatRefs.add(t.categoryId);
            activeAccRefs.add(t.accountId);
          }
        }

        const createdCatSet = new Set(record.createdCategoryIds);
        const createdAccSet = new Set(record.createdAccountIds);

        const nextCategories = prev.categories.map((c) =>
          !c.isDeleted && createdCatSet.has(c.id) && !activeCatRefs.has(c.id)
            ? { ...c, isDeleted: true, updatedAt: now }
            : c,
        );

        const nextAccounts = prev.accounts.map((a) => {
          let updated = a;
          const d = accountDeltas.get(a.id);
          if (d !== undefined) {
            updated = { ...updated, balance: roundCurrency(updated.balance + d), updatedAt: now };
          }
          if (!updated.isDeleted && createdAccSet.has(a.id) && !activeAccRefs.has(a.id)) {
            updated = { ...updated, isDeleted: true, updatedAt: now };
          }
          return updated;
        });

        return {
          ...prev,
          categories: nextCategories,
          accounts: nextAccounts,
          transactions: nextTransactions,
        };
      });

      await clearImportUndoRecord(scopeKey);
      set({ lastImportUndoMeta: null });
      toast.success(`Reverted last import (${removedCount} rows removed)`);
    },

    importJsonDatabase: (incoming, strategy) => {
      commitMutation((prev) =>
        strategy === 'replace' ? incoming : mergeFinanceDatabases(prev, incoming).merged,
      );
      toast.success(
        strategy === 'replace'
          ? 'Database replaced from JSON backup'
          : 'JSON backup merged into current database',
      );
    },

    connectGoogleDrive: async (options) => {
      const clientId = getConfiguredClientId();
      const prompt: OAuthPrompt =
        options?.prompt ??
        (forceConsentOnNextLogin ? 'select_account consent' : 'select_account');
      const hint =
        prompt === '' ? (get().syncMeta.userEmail ?? undefined) : undefined;
      set({ syncStatus: 'syncing', syncError: null });
      try {
        const { accessToken, expiresAt } = await authenticate(clientId, prompt, hint);
        const profile = await fetchGoogleUserProfile(accessToken);
        const prevMeta = get().syncMeta;

        // Treat a missing profile when a previous user was cached OR an explicit email mismatch as an account switch
        const isEmailSwitchOrUnverified = Boolean(
          prevMeta.userEmail && (!profile?.email || prevMeta.userEmail !== profile.email),
        );

        const cachedDrive = isEmailSwitchOrUnverified
          ? null
          : await loadCachedDataset();
        const starterDb = createStarterDriveDatabase('USD');
        const candidateLocal = cachedDrive ? ensureDriveHasCategories(cachedDrive) : starterDb;

        // Create new remote files with clean starter DB if unverified/switched, else candidateLocal
        const found = await findOrCreateDataFile(
          accessToken,
          isEmailSwitchOrUnverified ? starterDb : candidateLocal,
        );

        const isFileIdSwitch = Boolean(prevMeta.fileId && prevMeta.fileId !== found.fileId);
        const isAccountSwitch = isEmailSwitchOrUnverified || isFileIdSwitch;
        const localBaseline = isAccountSwitch ? starterDb : candidateLocal;

        let nextData = localBaseline;
        let shouldPushMerged = false;

        if (!found.isNew) {
          const remoteData = await loadData(accessToken, found.fileId);
          const isLocalEmpty =
            localBaseline.accounts.length === 0 &&
            localBaseline.transactions.length === 0;
          if (isAccountSwitch || isLocalEmpty) {
            nextData = ensureDriveHasCategories(remoteData);
          } else {
            nextData = mergeFinanceDatabases(localBaseline, remoteData).merged;
            shouldPushMerged = true;
          }
        }

        const resolvedEmail =
          profile?.email ?? (isAccountSwitch ? null : prevMeta.userEmail) ?? null;
        const nextMeta: DriveSyncMeta = {
          fileId: found.fileId,
          lastKnownModifiedTime: found.modifiedTime,
          lastSyncedAt: new Date().toISOString(),
          userEmail: resolvedEmail,
          userName: profile?.name ?? (isAccountSwitch ? null : prevMeta.userName) ?? null,
          userPicture:
            profile?.picture ?? (isAccountSwitch ? null : prevMeta.userPicture) ?? null,
          hasUnsyncedChanges: shouldPushMerged,
        };
        await saveDriveSyncMeta(nextMeta);
        try {
          localStorage.setItem(ONBOARDING_STORAGE_KEY, 'true');
        } catch {
          // ignore
        }
        await saveCachedDataset(nextData);
        saveTokenSession({ accessToken, expiresAt, userEmail: resolvedEmail });
        scheduleProactiveTokenRefresh(expiresAt);
        const undoMeta = await loadScopedUndoMeta(resolvedEmail);

        set({
          hasCompletedOnboarding: true,
          data: nextData,
          accessToken,
          tokenExpiresAt: expiresAt,
          syncMeta: nextMeta,
          syncStatus: shouldPushMerged ? 'unsaved' : 'synced',
          syncError: null,
          lastImportUndoMeta: undoMeta,
        });

        await get().syncNow();
        if (get().syncStatus === 'error') {
          return false;
        }

        forceConsentOnNextLogin = false;
        const who = profile?.email ? `as ${profile.email}` : '';
        toast.success(`Connected ${who} — linked to Google Drive`);
        return true;
      } catch (err) {
        if (err instanceof DriveScopeError) {
          forceConsentOnNextLogin = true;
          clearTokenSession();
          set({
            accessToken: null,
            tokenExpiresAt: null,
            syncStatus: 'auth_expired',
            syncError: err.message,
          });
          if (!options?.silentErrorToast) {
            toast.error(err.message);
          }
          return false;
        }
        const message = err instanceof Error ? err.message : 'Failed to connect Google Drive';
        set({ syncStatus: 'error', syncError: message });
        if (!options?.silentErrorToast) {
          toast.error(message);
        }
        return false;
      }
    },

    refreshSessionIfNeeded: async () => {
      const token = await ensureValidAccessToken();
      if (token && get().syncMeta.hasUnsyncedChanges) {
        void get().syncNow();
      }
      return Boolean(token);
    },

    disconnectGoogleDrive: async (redirectToLogin = false) => {
      if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
      if (tokenRefreshTimer) {
        clearTimeout(tokenRefreshTimer);
        tokenRefreshTimer = null;
      }
      signOut(get().accessToken);
      forceConsentOnNextLogin = true;

      if (redirectToLogin) {
        // Full Sign Out: purge cached Drive financial data for privacy on shared computers
        try {
          localStorage.removeItem(ONBOARDING_STORAGE_KEY);
        } catch {
          // ignore
        }
        await clearDriveCache();
        set({
          accessToken: null,
          tokenExpiresAt: null,
          data: createStarterDriveDatabase('USD'),
          syncMeta: { ...EMPTY_DRIVE_SYNC_META },
          hasCompletedOnboarding: false,
          syncStatus: 'idle',
          syncError: null,
          lastImportUndoMeta: null,
        });
        toast.info('Signed out');
        return;
      }

      set({
        accessToken: null,
        tokenExpiresAt: null,
        syncStatus: deriveInitialDriveSyncStatus(get().syncMeta),
      });
      toast.info('Disconnected Google Drive session');
    },

    syncNow: async (options) => {
      const state = get();

      let validToken: string | null =
        isTokenValid(state.accessToken, state.tokenExpiresAt) &&
        (!state.tokenExpiresAt || state.tokenExpiresAt - Date.now() > 60_000)
          ? state.accessToken
          : null;

      if (!validToken) {
        validToken = await ensureValidAccessToken();
      }

      if (!validToken) {
        clearTokenSession();
        set({ syncStatus: 'auth_expired', accessToken: null, tokenExpiresAt: null });
        if (options?.manual) {
          toast.info('Google Drive session expired — reconnecting...');
          await get().connectGoogleDrive({
            prompt: get().syncMeta.userEmail ? '' : 'select_account',
          });
        }
        return;
      }

      if (activeSyncPromise) {
        resyncQueued = true;
        return activeSyncPromise;
      }

      const runSync = async (showSuccessToast: boolean) => {
        const snapState = get();
        if (!snapState.accessToken) return;

        const versionAtStart = mutationVersion;
        const emailAtStart = snapState.syncMeta.userEmail;

        set({ syncStatus: 'syncing', syncError: null });
        try {
          let result;
          try {
            result = await syncWithDrive({
              localData: snapState.data,
              accessToken: snapState.accessToken,
              syncMeta: snapState.syncMeta,
            });
          } catch (innerErr) {
            if (innerErr instanceof DriveAuthError) {
              clearTokenSession();
              set({ accessToken: null, tokenExpiresAt: null });
              const retriedToken = await ensureValidAccessToken();
              if (retriedToken) {
                result = await syncWithDrive({
                  localData: get().data,
                  accessToken: retriedToken,
                  syncMeta: get().syncMeta,
                });
              } else {
                throw innerErr;
              }
            } else {
              throw innerErr;
            }
          }

          // Abort applying stale result if user signed out or switched account mid-flight
          const current = get();
          if (current.syncMeta.userEmail !== emailAtStart) {
            return;
          }

          if (mutationVersion !== versionAtStart) {
            const mergedLive = mergeFinanceDatabases(current.data, result.data).merged;
            const pendingMeta: DriveSyncMeta = {
              ...result.syncMeta,
              hasUnsyncedChanges: true,
            };
            await saveCachedDataset(mergedLive);
            await saveDriveSyncMeta(pendingMeta);
            set({
              data: mergedLive,
              syncMeta: pendingMeta,
              syncStatus: 'unsaved',
              syncError: null,
            });
            resyncQueued = true;
          } else {
            const cleanMeta: DriveSyncMeta = {
              ...result.syncMeta,
              hasUnsyncedChanges: false,
            };
            await saveCachedDataset(result.data);
            await saveDriveSyncMeta(cleanMeta);
            set({
              data: result.data,
              syncMeta: cleanMeta,
              syncStatus: 'synced',
              syncError: null,
            });
          }

          if (result.mobileImportedCount && result.mobileImportedCount > 0) {
            toast.success(
              `Synced with Drive — imported ${result.mobileImportedCount} mobile ${
                result.mobileImportedCount === 1 ? 'transaction' : 'transactions'
              }`,
            );
          } else if (result.mergedFromRemote && result.remoteWinsCount > 0) {
            toast.info(`Synced with Drive (merged ${result.remoteWinsCount} remote updates)`);
          } else if (showSuccessToast) {
            toast.success('Synced with Google Drive');
          }
        } catch (err) {
          if (err instanceof DriveAuthError || err instanceof DriveScopeError) {
            if (err instanceof DriveScopeError) {
              forceConsentOnNextLogin = true;
            }
            clearTokenSession();
            set({
              syncStatus: 'auth_expired',
              accessToken: null,
              tokenExpiresAt: null,
              syncError: err.message,
            });
            toast.warning(
              err instanceof DriveScopeError
                ? err.message
                : 'Google Drive session expired — click Reconnect Drive',
            );
            return;
          }
          const message = err instanceof Error ? err.message : 'Sync failed';
          set({ syncStatus: 'error', syncError: message });
          toast.error(`Drive sync failed: ${message}`);
        }
      };

      activeSyncPromise = (async () => {
        try {
          await runSync(Boolean(options?.manual));
          while (resyncQueued) {
            resyncQueued = false;
            await runSync(false);
          }
        } finally {
          activeSyncPromise = null;
        }
      })();

      return activeSyncPromise;
    },

    pullFromDrive: async () => {
      const state = get();
      const token = await ensureValidAccessToken();
      if (!token || !state.syncMeta.fileId) {
        toast.error('Connect Google Drive first');
        return;
      }
      const versionAtStart = mutationVersion;
      set({ syncStatus: 'syncing' });
      try {
        const remote = await loadData(token, state.syncMeta.fileId);
        const current = get();
        const nextData =
          mutationVersion !== versionAtStart
            ? mergeFinanceDatabases(current.data, remote).merged
            : ensureDriveHasCategories(remote);
        const hasPending = mutationVersion !== versionAtStart;
        const nextMeta: DriveSyncMeta = {
          ...current.syncMeta,
          lastSyncedAt: new Date().toISOString(),
          hasUnsyncedChanges: hasPending,
        };
        await saveCachedDataset(nextData);
        await saveDriveSyncMeta(nextMeta);
        set({
          data: nextData,
          syncMeta: nextMeta,
          syncStatus: hasPending ? 'unsaved' : 'synced',
        });
        if (hasPending) {
          scheduleDebouncedSync();
        }
        toast.success('Pulled latest data from Google Drive');
      } catch (err) {
        if (err instanceof DriveAuthError) {
          clearTokenSession();
          set({ syncStatus: 'auth_expired', accessToken: null, tokenExpiresAt: null });
          toast.warning('Google Drive session expired');
          return;
        }
        set({ syncStatus: 'error' });
        toast.error('Failed to pull from Google Drive');
      }
    },

    backupToDrive: async () => {
      const token = await ensureValidAccessToken();
      if (!token) {
        toast.error('Connect Google Drive first');
        return;
      }
      try {
        const res = await createBackupSnapshot(token, get().data);
        toast.success(`Backup saved to Drive: ${res.name}`);
      } catch (err) {
        if (err instanceof DriveAuthError) {
          clearTokenSession();
          set({ syncStatus: 'auth_expired', accessToken: null, tokenExpiresAt: null });
          toast.warning('Google Drive session expired');
          return;
        }
        toast.error('Failed to create Drive backup');
      }
    },
  };
});
