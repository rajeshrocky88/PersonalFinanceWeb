import { format } from 'date-fns';
import { create } from 'zustand';
import { toast } from 'sonner';
import {
  Account,
  AiSuggestion,
  Budget,
  Category,
  CategoryRule,
  createDefaultProfile,
  createDefaultProfilesRegistry,
  createProfileSummary,
  createUuid,
  DEFAULT_PROFILE_ID,
  FinanceDatabase,
  getEffectiveTransactionType,
  getTransactionFlowDirection,
  Goal,
  ProfilesRegistry,
  ProfileSummary,
  ProfileTemplate,
  RecurringRule,
  Transaction,
} from '@/types/finance';
import {
  categorizeTransactionsWithAgent,
  fetchAiConfig,
  HIGH_CONFIDENCE_THRESHOLD,
  SUGGESTION_MIN_CONFIDENCE,
  suggestRulePattern,
} from '@/services/aiCategorizer';
import {
  advanceRecurringDate,
  computeAccountBalanceDelta,
  roundCurrency,
} from '@/utils/calculations';
import {
  getAssignedAccountOwnerMap,
  isGoalEligibleAccount,
} from '@/utils/goalCalculations';
import {
  createFreshProfileDatabase,
  createStarterDriveDatabase,
} from '@/utils/demoData';
import {
  clearDriveCache,
  clearImportUndoRecord,
  clearProfileCache,
  DriveSyncMeta,
  EMPTY_DRIVE_SYNC_META,
  getUndoScopeKey,
  loadActiveProfileId,
  loadCachedDataset,
  loadCachedProfilesRegistry,
  loadDriveSyncMeta,
  loadImportUndoRecord,
  saveActiveProfileId,
  saveCachedDataset,
  saveCachedProfilesRegistry,
  saveDriveSyncMeta,
  saveImportUndoRecord,
  saveProfileStateAtomic,
} from '@/services/localCache';
import {
  authenticate,
  clearTokenSession,
  computeMobileCatalogFingerprint,
  createBackupSnapshot,
  DriveAuthError,
  DriveScopeError,
  fetchGoogleUserProfile,
  findOrCreateDataFile,
  getConfiguredClientId,
  isTokenValid,
  loadData,
  loadProfilesRegistryFromDrive,
  loadTokenSession,
  OAuthPrompt,
  preloadGis,
  refreshAccessTokenSilently,
  saveMobileCatalog,
  saveProfilesRegistryToDrive,
  saveTokenSession,
  signOut,
} from '@/services/googleDrive';
import {
  mergeFinanceDatabases,
  mergeProfilesRegistries,
  parseTimestampMs,
  syncWithDrive,
} from '@/services/syncEngine';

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
const AI_AUTO_CATEGORIZE_KEY = 'gf_ai_auto_categorize';

function getInitialAutoCategorize(): boolean {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      const saved = localStorage.getItem(AI_AUTO_CATEGORIZE_KEY);
      if (saved === 'false') return false;
    }
  } catch {
    // ignore
  }
  return true;
}

function hasAutoCategorizationSources(state: {
  aiEnabled: boolean;
  data: FinanceDatabase;
}): boolean {
  if (state.aiEnabled) return true;
  if ((state.data.categoryRules ?? []).some((r) => !r.isDeleted && r.isActive)) {
    return true;
  }
  let reviewedCount = 0;
  for (const t of state.data.transactions) {
    if (!t.isDeleted && t.reviewed && t.type !== 'transfer') {
      reviewedCount += 1;
      if (reviewedCount >= 2) return true;
    }
  }
  return false;
}

function upsertLocalCategoryRule(
  rules: CategoryRule[],
  params: {
    pattern: string;
    categoryId: string;
    cleanMerchant?: string;
    now: string;
  },
): CategoryRule[] {
  const cleanPattern = params.pattern.trim();
  if (!cleanPattern) return rules;
  const lower = cleanPattern.toLowerCase();
  const existingIdx = rules.findIndex(
    (r) => !r.isDeleted && r.pattern.trim().toLowerCase() === lower,
  );
  if (existingIdx >= 0) {
    return rules.map((r, idx) =>
      idx === existingIdx
        ? {
            ...r,
            categoryId: params.categoryId,
            cleanMerchant: params.cleanMerchant?.trim() || r.cleanMerchant,
            isActive: true,
            updatedAt: params.now,
          }
        : r,
    );
  }
  const created: CategoryRule = {
    id: createUuid(),
    pattern: cleanPattern,
    matchField: 'both',
    ...(params.cleanMerchant?.trim() ? { cleanMerchant: params.cleanMerchant.trim() } : {}),
    categoryId: params.categoryId,
    isActive: true,
    createdAt: params.now,
    updatedAt: params.now,
    isDeleted: false,
  };
  return [...rules, created];
}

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

  // Multi-profile state
  profilesRegistry: ProfilesRegistry;
  activeProfileId: string;
  isSwitchingProfile: boolean;
  localSaveError: string | null;

  // Import undo metadata (scoped to current Google account & profile)
  lastImportUndoMeta: { batchId: string; addedCount: number; createdAt: string } | null;

  // AI Categorization state
  aiEnabled: boolean;
  aiModel: string | null;
  aiCategorizing: boolean;
  autoCategorizeNewTransactions: boolean;

  // Lifecycle & UI
  initialize: () => Promise<void>;
  completeOnboarding: () => void;
  setCurrency: (currency: string) => void;
  toggleTheme: () => void;
  togglePrivacyMode: () => void;
  toggleSidebar: () => void;
  setSelectedMonth: (month: string) => void;

  // Profiles
  createProfile: (input: {
    name: string;
    currency: string;
    color: string;
    preset: ProfileTemplate;
    firstAccount?: {
      name: string;
      type: Account['type'];
      institution: string;
      balance: number;
    };
  }) => Promise<ProfileSummary>;
  updateProfile: (
    profileId: string,
    patch: { name?: string; currency?: string; color?: string },
  ) => Promise<void>;
  switchProfile: (
    profileId: string,
    options?: { skipFlushCurrent?: boolean },
  ) => Promise<void>;
  deleteProfile: (profileId: string) => Promise<boolean>;
  getUnsyncedProfiles: () => Promise<
    Array<{ id: string; name: string; currency: string }>
  >;

  // Accounts
  addAccount: (input: Omit<Account, 'id' | 'createdAt' | 'updatedAt' | 'isDeleted'>) => Account;
  updateAccount: (id: string, patch: Partial<Omit<Account, 'id' | 'createdAt'>>) => void;
  deleteAccount: (id: string) => void;
  reconcileAccountBalance: (
    accountId: string,
    newBalance: number,
    createAdjustmentTx: boolean,
    note?: string,
    updatedInvestedAmount?: number | null,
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
  payCreditCardBill: (input: {
    creditCardAccountId: string;
    fromAccountId: string;
    amount: number;
    date: string;
    notes?: string;
    pending?: boolean;
  }) => boolean;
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

  // Goals
  addGoal: (
    input: Omit<
      Goal,
      'id' | 'createdAt' | 'updatedAt' | 'isDeleted' | 'isCompleted' | 'completedAt'
    >,
  ) => Goal | null;
  updateGoal: (
    id: string,
    patch: Partial<Omit<Goal, 'id' | 'createdAt'>>,
  ) => boolean;
  deleteGoal: (id: string) => void;
  completeGoal: (id: string) => void;
  reopenGoal: (id: string) => void;

  // AI Categorization
  refreshAiConfig: () => Promise<void>;
  setAutoCategorizeNewTransactions: (enabled: boolean) => void;
  runAiCategorization: (options?: {
    month?: string;
    transactionIds?: string[];
    includeReviewed?: boolean;
    silent?: boolean;
  }) => Promise<{ updatedCount: number; flaggedCount: number }>;
  approveAiSuggestion: (txId: string, options?: { saveAsRule?: boolean }) => void;
  correctAiSuggestion: (
    txId: string,
    correctedCategoryId: string,
    options?: { saveAsRule?: boolean; pattern?: string },
  ) => void;
  revertAiSuggestion: (txId: string, options?: { saveAsRule?: boolean }) => void;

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
  syncMobileCatalogNow: () => Promise<boolean>;
  pullFromDrive: () => Promise<void>;
  backupToDrive: () => Promise<void>;
}

let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let tokenRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let mutationVersion = 0;
let sessionGeneration = 0;
let activeSyncPromise: Promise<void> | null = null;
let resyncQueued = false;
let forceConsentOnNextLogin = false;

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

function applyThemeClass(theme: 'light' | 'dark') {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }
}

export const useFinanceStore = create<FinanceStoreState>((set, get) => {
  const loadScopedUndoMeta = async (
    userEmail?: string | null,
    profileId?: string | null,
  ) => {
    const scopeKey = getUndoScopeKey(userEmail, profileId);
    const rec = await loadImportUndoRecord(scopeKey);
    return rec
      ? {
          batchId: rec.batchId,
          addedCount: rec.addedCount,
          createdAt: rec.createdAt,
        }
      : null;
  };

  const getActiveProfileSummary = (
    registry = get().profilesRegistry,
    profileId = get().activeProfileId,
  ): ProfileSummary => {
    const activeProfiles = registry.profiles.filter((p) => !p.isDeleted);
    return (
      activeProfiles.find((p) => p.id === profileId) ??
      activeProfiles[0] ??
      createDefaultProfile()
    );
  };

  const persistProfileState = async (
    data: FinanceDatabase,
    meta: DriveSyncMeta,
    profileId: string,
    surfaceError = true,
  ): Promise<boolean> => {
    try {
      await saveProfileStateAtomic(data, meta, profileId);
      if (get().localSaveError) {
        set({ localSaveError: null });
      }
      return true;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to save changes to local browser storage';
      set({ localSaveError: msg });
      if (surfaceError) {
        toast.error(
          'Could not save changes locally (browser storage full or restricted). Export a JSON backup or sync to Drive.',
        );
      }
      return false;
    }
  };

  const syncProfilesRegistryWithDrive = async (accessToken: string) => {
    const genAtStart = sessionGeneration;
    try {
      const remote = await loadProfilesRegistryFromDrive(accessToken);
      if (sessionGeneration !== genAtStart) return;

      const local = get().profilesRegistry;
      const merged = remote ? mergeProfilesRegistries(local, remote.registry) : local;

      const localJson = JSON.stringify(local.profiles);
      const remoteJson = remote ? JSON.stringify(remote.registry.profiles) : '';
      const mergedJson = JSON.stringify(merged.profiles);

      if (!remote || mergedJson !== remoteJson) {
        await saveProfilesRegistryToDrive(accessToken, merged, remote?.fileId);
        if (sessionGeneration !== genAtStart) return;
      }

      if (mergedJson !== localJson) {
        saveCachedProfilesRegistry(merged);
        const activeList = merged.profiles.filter((p) => !p.isDeleted);
        const currentActiveId = get().activeProfileId;
        const activeStillExists = activeList.some((p) => p.id === currentActiveId);

        if (!activeStillExists) {
          const fallbackId = activeList[0]?.id ?? DEFAULT_PROFILE_ID;
          set({ profilesRegistry: merged });
          await get().switchProfile(fallbackId, { skipFlushCurrent: true });
          return;
        }

        const activeMerged = activeList.find((p) => p.id === currentActiveId);
        const currentData = get().data;
        if (
          activeMerged &&
          activeMerged.currency !== currentData.metadata.currency &&
          parseTimestampMs(activeMerged.updatedAt) >
            parseTimestampMs(currentData.metadata.lastUpdatedAt)
        ) {
          const syncedCurrencyData: FinanceDatabase = {
            ...currentData,
            metadata: {
              ...currentData.metadata,
              currency: activeMerged.currency,
            },
          };
          await saveCachedDataset(syncedCurrencyData, currentActiveId);
          set({
            profilesRegistry: merged,
            data: syncedCurrencyData,
          });
        } else {
          set({ profilesRegistry: merged });
        }
      }
    } catch {
      // Best-effort registry sync — never fail primary data sync
    }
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
      const refreshedEmail = refreshed.userEmail?.trim().toLowerCase();
      const activeEmail = current.syncMeta.userEmail?.trim().toLowerCase();
      if (refreshedEmail && activeEmail && refreshedEmail !== activeEmail) {
        clearTokenSession();
        return null;
      }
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
    if (state.isSwitchingProfile) return;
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
    void persistProfileState(stamped, nextMeta, state.activeProfileId);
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
    profilesRegistry: createDefaultProfilesRegistry(),
    activeProfileId: DEFAULT_PROFILE_ID,
    isSwitchingProfile: false,
    localSaveError: null,
    lastImportUndoMeta: null,
    aiEnabled: false,
    aiModel: null,
    aiCategorizing: false,
    autoCategorizeNewTransactions: getInitialAutoCategorize(),

    initialize: async () => {
      if (get().initialized) return;
      applyThemeClass(get().theme);
      preloadGis();
      void get().refreshAiConfig();

      let registry = loadCachedProfilesRegistry();
      const storedActiveId = loadActiveProfileId() || DEFAULT_PROFILE_ID;
      let activeProfileId = storedActiveId;

      if (registry) {
        const activeProfiles = registry.profiles.filter((p) => !p.isDeleted);
        if (activeProfiles.length === 0) {
          registry = null;
        } else if (!activeProfiles.some((p) => p.id === activeProfileId)) {
          activeProfileId = activeProfiles[0].id;
        }
      }

      let cached = await loadCachedDataset(activeProfileId);
      if (!cached) {
        const targetCurrency =
          registry?.profiles.find((p) => !p.isDeleted && p.id === activeProfileId)?.currency ||
          'USD';
        cached = createStarterDriveDatabase(targetCurrency);
        await saveCachedDataset(cached, activeProfileId);
      } else {
        const hydrated = ensureDriveHasCategories(cached);
        if (hydrated !== cached) {
          cached = hydrated;
          await saveCachedDataset(cached, activeProfileId);
        }
      }

      const syncMeta = await loadDriveSyncMeta(activeProfileId);
      if (!registry) {
        registry = createDefaultProfilesRegistry(
          syncMeta.userName?.trim() || 'Primary',
          cached.metadata.currency || 'USD',
        );
        saveCachedProfilesRegistry(registry);
        activeProfileId = registry.profiles[0].id;
      }
      saveActiveProfileId(activeProfileId);

      const undoMeta = await loadScopedUndoMeta(syncMeta.userEmail, activeProfileId);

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
        const refreshedEmail = refreshed?.userEmail?.trim().toLowerCase();
        const activeEmail = syncMeta.userEmail?.trim().toLowerCase();
        const emailMatches =
          !refreshedEmail || !activeEmail || refreshedEmail === activeEmail;
        if (refreshed && emailMatches) {
          activeAccessToken = refreshed.accessToken;
          activeExpiresAt = refreshed.expiresAt;
          refreshedOnInit = true;
          saveTokenSession({
            accessToken: refreshed.accessToken,
            expiresAt: refreshed.expiresAt,
            userEmail: syncMeta.userEmail,
          });
        } else if (refreshed && !emailMatches) {
          clearTokenSession();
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
        profilesRegistry: registry,
        activeProfileId,
        lastImportUndoMeta: undoMeta,
      });

      if (activeExpiresAt) {
        scheduleProactiveTokenRefresh(activeExpiresAt);
      }
      if (activeAccessToken && (syncMeta.fileId || syncMeta.userEmail)) {
        void syncProfilesRegistryWithDrive(activeAccessToken);
      }
      if (refreshedOnInit && syncMeta.hasUnsyncedChanges) {
        void get().syncNow();
      }
    },

    completeOnboarding: () => {
      try {
        localStorage.setItem(ONBOARDING_STORAGE_KEY, 'true');
      } catch {
        // ignore
      }
      set({ hasCompletedOnboarding: true });
    },

    setCurrency: (currency) => {
      const state = get();
      const now = new Date().toISOString();
      const nextRegistry: ProfilesRegistry = {
        ...state.profilesRegistry,
        profiles: state.profilesRegistry.profiles.map((p) =>
          p.id === state.activeProfileId
            ? { ...p, currency, updatedAt: now }
            : p,
        ),
      };
      saveCachedProfilesRegistry(nextRegistry);
      set({ profilesRegistry: nextRegistry });

      commitMutation((prev) => ({
        ...prev,
        metadata: { ...prev.metadata, currency },
      }));

      if (isTokenValid(state.accessToken, state.tokenExpiresAt) && state.accessToken) {
        void syncProfilesRegistryWithDrive(state.accessToken);
      }
      toast.success(`Display currency set to ${currency}`);
    },

    createProfile: async (input) => {
      if (syncDebounceTimer) {
        clearTimeout(syncDebounceTimer);
        syncDebounceTimer = null;
      }

      const stateBefore = get();
      const validExistingToken =
        isTokenValid(stateBefore.accessToken, stateBefore.tokenExpiresAt) &&
        stateBefore.accessToken;
      if (stateBefore.syncMeta.hasUnsyncedChanges && validExistingToken) {
        await get().syncNow();
      }

      const newProfile = createProfileSummary({
        name: input.name,
        currency: input.currency,
        color: input.color,
      });
      const freshDb = createFreshProfileDatabase({
        currency: input.currency,
        preset: input.preset,
        firstAccount: input.firstAccount,
      });

      const current = get();
      const nextRegistry: ProfilesRegistry = {
        schemaVersion: '1.0.0',
        profiles: [...current.profilesRegistry.profiles, newProfile],
      };
      saveCachedProfilesRegistry(nextRegistry);
      saveActiveProfileId(newProfile.id);

      const newMeta: DriveSyncMeta = {
        fileId: null,
        lastKnownModifiedTime: null,
        lastSyncedAt: null,
        userEmail: current.syncMeta.userEmail ?? null,
        userName: current.syncMeta.userName ?? null,
        userPicture: current.syncMeta.userPicture ?? null,
        hasUnsyncedChanges: true,
      };

      await saveCachedDataset(freshDb, newProfile.id);
      await saveDriveSyncMeta(newMeta, newProfile.id);

      set({
        profilesRegistry: nextRegistry,
        activeProfileId: newProfile.id,
        data: freshDb,
        syncMeta: newMeta,
        syncStatus: 'unsaved',
        syncError: null,
        lastImportUndoMeta: null,
      });

      const token = await ensureValidAccessToken();
      if (token) {
        await syncProfilesRegistryWithDrive(token);
        await get().syncNow();
      }

      toast.success(`Created profile "${newProfile.name}" (${newProfile.currency})`);
      return newProfile;
    },

    updateProfile: async (profileId, patch) => {
      const trimmedName = patch.name !== undefined ? patch.name.trim() : undefined;
      if (trimmedName !== undefined && !trimmedName) {
        toast.error('Profile name cannot be empty');
        return;
      }

      const state = get();
      const existing = state.profilesRegistry.profiles.find(
        (p) => p.id === profileId && !p.isDeleted,
      );
      if (!existing) return;

      const now = new Date().toISOString();
      const nextRegistry: ProfilesRegistry = {
        ...state.profilesRegistry,
        profiles: state.profilesRegistry.profiles.map((p) =>
          p.id === profileId
            ? {
                ...p,
                name: trimmedName ?? p.name,
                currency: patch.currency ?? p.currency,
                color: patch.color ?? p.color,
                updatedAt: now,
              }
            : p,
        ),
      };

      saveCachedProfilesRegistry(nextRegistry);
      set({ profilesRegistry: nextRegistry });

      if (profileId === state.activeProfileId) {
        if (trimmedName && trimmedName !== existing.name) {
          const invalidatedMeta: DriveSyncMeta = {
            ...get().syncMeta,
            lastMobileCatalogFingerprint: null,
          };
          set({ syncMeta: invalidatedMeta });
          void saveDriveSyncMeta(invalidatedMeta, profileId);
        }
        if (patch.currency && patch.currency !== state.data.metadata.currency) {
          commitMutation((prev) => ({
            ...prev,
            metadata: { ...prev.metadata, currency: patch.currency! },
          }));
        }
      } else if (patch.currency && patch.currency !== existing.currency) {
        const cachedOther = await loadCachedDataset(profileId);
        if (cachedOther) {
          const updatedOther: FinanceDatabase = {
            ...cachedOther,
            metadata: {
              ...cachedOther.metadata,
              currency: patch.currency,
              lastUpdatedAt: now,
              lastModifiedBy: 'web',
            },
          };
          await saveCachedDataset(updatedOther, profileId);
          const otherMeta = await loadDriveSyncMeta(profileId);
          await saveDriveSyncMeta({ ...otherMeta, hasUnsyncedChanges: true }, profileId);
        }
      }

      const token = await ensureValidAccessToken();
      if (token) {
        void syncProfilesRegistryWithDrive(token);
        if (profileId === state.activeProfileId && trimmedName && trimmedName !== existing.name) {
          void get().syncMobileCatalogNow();
        }
      }
      toast.success('Profile updated');
    },

    switchProfile: async (profileId, options) => {
      const state = get();
      if (profileId === state.activeProfileId) return;

      const target = state.profilesRegistry.profiles.find(
        (p) => p.id === profileId && !p.isDeleted,
      );
      if (!target) {
        toast.error('Profile not found');
        return;
      }

      if (syncDebounceTimer) {
        clearTimeout(syncDebounceTimer);
        syncDebounceTimer = null;
      }

      set({ isSwitchingProfile: true });
      try {
        const validCurrentToken =
          isTokenValid(state.accessToken, state.tokenExpiresAt) && state.accessToken;
        if (
          !options?.skipFlushCurrent &&
          state.syncMeta.hasUnsyncedChanges &&
          validCurrentToken
        ) {
          await get().syncNow();
        }

        const identitySource = get().syncMeta;
        let targetData = await loadCachedDataset(profileId);
        const targetMeta = await loadDriveSyncMeta(profileId);

        const mergedMeta: DriveSyncMeta = {
          ...targetMeta,
          userEmail: targetMeta.userEmail ?? identitySource.userEmail ?? null,
          userName: targetMeta.userName ?? identitySource.userName ?? null,
          userPicture: targetMeta.userPicture ?? identitySource.userPicture ?? null,
        };

        if (!targetData) {
          const token = await ensureValidAccessToken();
          if (!token) {
            toast.error('Connect to Google Drive to load this profile for the first time.');
            return;
          }
          try {
            // Keep remote file metadata strictly provisional until download & validation succeed (PF-01).
            const starter = createStarterDriveDatabase(target.currency);
            const found = await findOrCreateDataFile(
              token,
              starter,
              target.dataFileName,
            );
            const downloaded = found.isNew
              ? starter
              : ensureDriveHasCategories(await loadData(token, found.fileId));

            mergedMeta.fileId = found.fileId;
            mergedMeta.lastKnownModifiedTime = found.modifiedTime;
            mergedMeta.lastSyncedAt = new Date().toISOString();
            mergedMeta.hasUnsyncedChanges = false;
            targetData = downloaded;
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Download failed';
            toast.error(`Failed to load "${target.name}" from Google Drive: ${msg}. Please retry.`);
            return;
          }
          await persistProfileState(targetData, mergedMeta, profileId);
        } else {
          targetData = ensureDriveHasCategories(targetData);
          if (
            mergedMeta.userEmail !== targetMeta.userEmail ||
            mergedMeta.userName !== targetMeta.userName ||
            mergedMeta.userPicture !== targetMeta.userPicture
          ) {
            await saveDriveSyncMeta(mergedMeta, profileId);
          }
        }

        saveActiveProfileId(profileId);
        const undoMeta = await loadScopedUndoMeta(mergedMeta.userEmail, profileId);

        set({
          activeProfileId: profileId,
          data: targetData,
          syncMeta: mergedMeta,
          syncStatus: deriveInitialDriveSyncStatus(mergedMeta),
          syncError: null,
          lastImportUndoMeta: undoMeta,
          isSwitchingProfile: false,
        });

        toast.success(`Switched to "${target.name}" (${target.currency})`);

        if (isTokenValid(get().accessToken, get().tokenExpiresAt)) {
          void get().syncNow();
        }
      } finally {
        set({ isSwitchingProfile: false });
      }
    },

    deleteProfile: async (profileId) => {
      const state = get();
      const activeProfiles = state.profilesRegistry.profiles.filter((p) => !p.isDeleted);
      if (activeProfiles.length <= 1) {
        toast.error('You must keep at least one profile.');
        return false;
      }

      const target = activeProfiles.find((p) => p.id === profileId);
      if (!target) return false;

      if (syncDebounceTimer) {
        clearTimeout(syncDebounceTimer);
        syncDebounceTimer = null;
      }

      const now = new Date().toISOString();
      const nextRegistry: ProfilesRegistry = {
        ...state.profilesRegistry,
        profiles: state.profilesRegistry.profiles.map((p) =>
          p.id === profileId ? { ...p, isDeleted: true, updatedAt: now } : p,
        ),
      };
      saveCachedProfilesRegistry(nextRegistry);
      set({ profilesRegistry: nextRegistry });

      await clearProfileCache(profileId);

      if (profileId === state.activeProfileId) {
        const nextActive = nextRegistry.profiles.find((p) => !p.isDeleted);
        if (nextActive) {
          saveActiveProfileId(nextActive.id);
          let nextData = await loadCachedDataset(nextActive.id);
          const loadedMeta = await loadDriveSyncMeta(nextActive.id);
          const nextMeta: DriveSyncMeta = {
            ...loadedMeta,
            userEmail: loadedMeta.userEmail ?? state.syncMeta.userEmail ?? null,
            userName: loadedMeta.userName ?? state.syncMeta.userName ?? null,
            userPicture: loadedMeta.userPicture ?? state.syncMeta.userPicture ?? null,
          };
          if (
            nextMeta.userEmail !== loadedMeta.userEmail ||
            nextMeta.userName !== loadedMeta.userName ||
            nextMeta.userPicture !== loadedMeta.userPicture
          ) {
            await saveDriveSyncMeta(nextMeta, nextActive.id);
          }
          if (!nextData) {
            nextData = createStarterDriveDatabase(nextActive.currency);
            await saveCachedDataset(nextData, nextActive.id);
          }
          const undoMeta = await loadScopedUndoMeta(nextMeta.userEmail, nextActive.id);
          set({
            activeProfileId: nextActive.id,
            data: nextData,
            syncMeta: nextMeta,
            syncStatus: deriveInitialDriveSyncStatus(nextMeta),
            syncError: null,
            lastImportUndoMeta: undoMeta,
          });
        }
      }

      const token = await ensureValidAccessToken();
      if (token) {
        void syncProfilesRegistryWithDrive(token);
      }

      toast.success(`Profile "${target.name}" removed`);
      return true;
    },

    getUnsyncedProfiles: async () => {
      const state = get();
      const activeProfiles = state.profilesRegistry.profiles.filter((p) => !p.isDeleted);
      const unsynced: Array<{ id: string; name: string; currency: string }> = [];
      for (const p of activeProfiles) {
        if (p.id === state.activeProfileId) {
          if (state.syncMeta.hasUnsyncedChanges || state.syncStatus === 'unsaved') {
            unsynced.push({ id: p.id, name: p.name, currency: p.currency });
          }
        } else {
          try {
            const meta = await loadDriveSyncMeta(p.id);
            if (meta.hasUnsyncedChanges) {
              unsynced.push({ id: p.id, name: p.name, currency: p.currency });
            }
          } catch {
            // ignore
          }
        }
      }
      return unsynced;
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
      const cleanBalance = roundCurrency(input.balance);
      const cleanInvested =
        input.type === 'investment' &&
        input.investedAmount !== null &&
        input.investedAmount !== undefined &&
        Number.isFinite(input.investedAmount)
          ? roundCurrency(Math.max(0, input.investedAmount))
          : null;
      const account: Account = {
        ...input,
        id: createUuid(),
        balance: cleanBalance,
        openingBalance: cleanBalance,
        ...(cleanInvested !== null ? { investedAmount: cleanInvested } : {}),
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
        accounts: prev.accounts.map((a) => {
          if (a.id !== id) return a;
          const nextType = patch.type ?? a.type;
          const nextBalance =
            patch.balance !== undefined ? roundCurrency(patch.balance) : a.balance;
          let nextOpening = a.openingBalance;
          if (patch.balance !== undefined) {
            const postedSum = computeAccountPostedDeltaSum(
              nextType,
              prev.transactions,
              a.id,
            );
            nextOpening = roundCurrency(nextBalance - postedSum);
          }
          const nextInvested =
            nextType !== 'investment'
              ? null
              : patch.investedAmount !== undefined
                ? patch.investedAmount !== null && Number.isFinite(patch.investedAmount)
                  ? roundCurrency(Math.max(0, patch.investedAmount))
                  : null
                : a.investedAmount;
          return {
            ...a,
            ...patch,
            balance: nextBalance,
            ...(nextOpening !== undefined ? { openingBalance: nextOpening } : {}),
            ...(nextInvested !== undefined ? { investedAmount: nextInvested } : {}),
            updatedAt: now,
          };
        }),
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
          goals: (prev.goals ?? []).map((g) =>
            !g.isDeleted && g.accountIds.includes(id)
              ? {
                  ...g,
                  accountIds: g.accountIds.filter((accId) => accId !== id),
                  updatedAt: now,
                }
              : g,
          ),
        };
      });
      toast.success('Account and its linked transactions removed');
    },

    reconcileAccountBalance: (
      accountId,
      newBalance,
      createAdjustmentTx,
      note = '',
      updatedInvestedAmount,
    ) => {
      const now = new Date().toISOString();
      const today = format(new Date(), 'yyyy-MM-dd');
      const targetBalance = roundCurrency(newBalance);

      commitMutation((prev) => {
        const account = prev.accounts.find((a) => a.id === accountId && !a.isDeleted);
        if (!account) return prev;

        const diff = roundCurrency(targetBalance - account.balance);
        const postedSum = computeAccountPostedDeltaSum(
          account.type,
          prev.transactions,
          accountId,
        );
        const updatedAccounts = prev.accounts.map((a) => {
          if (a.id !== accountId) return a;
          // If no adjustment transaction is created, shift openingBalance so merges preserve the reconciled balance (PF-05).
          const nextOpening =
            !createAdjustmentTx || diff === 0
              ? roundCurrency(targetBalance - postedSum)
              : a.openingBalance;
          const nextInvested =
            a.type === 'investment' && updatedInvestedAmount !== undefined
              ? updatedInvestedAmount !== null && Number.isFinite(updatedInvestedAmount)
                ? roundCurrency(Math.max(0, updatedInvestedAmount))
                : null
              : a.investedAmount;
          return {
            ...a,
            balance: targetBalance,
            ...(nextOpening !== undefined ? { openingBalance: nextOpening } : {}),
            ...(nextInvested !== undefined ? { investedAmount: nextInvested } : {}),
            updatedAt: now,
          };
        });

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
          affectsBalance: true,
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
      commitMutation((prev) => {
        const existing = prev.categories.find((c) => c.id === id);
        if (!existing) return prev;
        const typeChangedFromExpense =
          existing.type === 'expense' &&
          patch.type !== undefined &&
          patch.type !== 'expense';
        const changedToTransfer =
          existing.type !== 'transfer' && patch.type === 'transfer';

        return {
          ...prev,
          categories: prev.categories.map((c) =>
            c.id === id ? { ...c, ...patch, updatedAt: now } : c,
          ),
          budgets: typeChangedFromExpense
            ? prev.budgets.map((b) =>
                !b.isDeleted && b.categoryId === id
                  ? { ...b, isDeleted: true, updatedAt: now }
                  : b,
              )
            : prev.budgets,
          transactions: changedToTransfer
            ? prev.transactions.map((t) =>
                !t.isDeleted && t.categoryId === id && t.type !== 'transfer'
                  ? {
                      ...t,
                      type: 'transfer',
                      transferDirection: getTransactionFlowDirection(t),
                      updatedAt: now,
                    }
                  : t,
              )
            : prev.transactions,
        };
      });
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
        transactions: prev.transactions.map((t) => {
          if (t.isDeleted) return t;
          const needsCategoryFallback = t.categoryId === id;
          const needsClearSuggestion = t.aiSuggestion?.suggestedCategoryId === id;
          const needsNullPrevious = t.aiSuggestion?.previousCategoryId === id;
          if (!needsCategoryFallback && !needsClearSuggestion && !needsNullPrevious) {
            return t;
          }
          const nextSuggestion = needsClearSuggestion
            ? null
            : needsNullPrevious && t.aiSuggestion
              ? { ...t.aiSuggestion, previousCategoryId: null }
              : t.aiSuggestion;
          return {
            ...t,
            ...(needsCategoryFallback ? { categoryId: fallbackId } : {}),
            aiSuggestion: nextSuggestion,
            updatedAt: now,
          };
        }),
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
        affectsBalance: autoUpdateBalance,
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
      if (
        tx.type !== 'transfer' &&
        get().autoCategorizeNewTransactions &&
        hasAutoCategorizationSources(get())
      ) {
        void get().runAiCategorization({
          transactionIds: [tx.id],
          includeReviewed: true,
          silent: true,
        });
      }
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
          affectsBalance: true,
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
          affectsBalance: true,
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

    payCreditCardBill: ({
      creditCardAccountId,
      fromAccountId,
      amount,
      date,
      notes = '',
      pending = false,
    }) => {
      const absAmount = roundCurrency(Math.abs(amount));
      if (!Number.isFinite(amount) || absAmount <= 0) {
        toast.error('Enter a valid positive payment amount');
        return false;
      }
      if (fromAccountId === creditCardAccountId) {
        toast.error('Source account and credit card must be different');
        return false;
      }

      const currentAccounts = get().data.accounts;
      const fromAcc = currentAccounts.find((a) => !a.isDeleted && a.id === fromAccountId);
      const creditCard = currentAccounts.find(
        (a) => !a.isDeleted && a.id === creditCardAccountId,
      );

      if (!creditCard || creditCard.type !== 'credit_card') {
        toast.error('Target account must be an active credit card');
        return false;
      }
      if (!fromAcc || (fromAcc.type !== 'checking' && fromAcc.type !== 'savings')) {
        toast.error('Select a valid checking or savings account');
        return false;
      }

      const now = new Date().toISOString();
      const transferGroupId = createUuid();
      let recorded = false;

      commitMutation((prev) => {
        const liveFrom = prev.accounts.find((a) => !a.isDeleted && a.id === fromAccountId);
        const liveCard = prev.accounts.find(
          (a) => !a.isDeleted && a.id === creditCardAccountId,
        );
        if (
          !liveFrom ||
          (liveFrom.type !== 'checking' && liveFrom.type !== 'savings') ||
          !liveCard ||
          liveCard.type !== 'credit_card'
        ) {
          return prev;
        }

        const categories = [...prev.categories];
        let ccPaymentCat =
          categories.find(
            (c) =>
              !c.isDeleted &&
              c.type === 'transfer' &&
              c.name.trim().toLowerCase() === 'credit card payment',
          ) ??
          categories.find(
            (c) =>
              !c.isDeleted &&
              c.name.trim().toLowerCase() === 'credit card payment',
          ) ??
          categories.find(
            (c) =>
              !c.isDeleted &&
              c.type === 'transfer' &&
              c.name.trim().toLowerCase().includes('credit card'),
          );

        if (!ccPaymentCat) {
          ccPaymentCat = {
            id: createUuid(),
            name: 'Credit Card Payment',
            budgetGroup: 'fixed',
            type: 'transfer',
            color: '#64748B',
            icon: 'credit-card',
            createdAt: now,
            updatedAt: now,
            isDeleted: false,
          };
          categories.push(ccPaymentCat);
        }

        const outTx: Transaction = {
          id: createUuid(),
          externalId: null,
          accountId: fromAccountId,
          categoryId: ccPaymentCat.id,
          type: 'transfer',
          transferDirection: 'debit',
          amount: absAmount,
          date,
          merchant: `Credit Card Payment — ${liveCard.name}`,
          originalStatement: `CREDIT CARD PAYMENT TO ${liveCard.name.toUpperCase()}`,
          notes,
          tags: ['credit-card-payment', 'transfer'],
          owner: 'Personal',
          pending,
          reviewed: true,
          reviewedAt: now,
          reviewedBy: 'Web',
          transferGroupId,
          affectsBalance: true,
          createdAt: now,
          updatedAt: now,
          isDeleted: false,
        };

        const inTx: Transaction = {
          id: createUuid(),
          externalId: null,
          accountId: creditCardAccountId,
          categoryId: ccPaymentCat.id,
          type: 'transfer',
          transferDirection: 'credit',
          amount: absAmount,
          date,
          merchant: `Payment from ${liveFrom.name}`,
          originalStatement: `CREDIT CARD PAYMENT FROM ${liveFrom.name.toUpperCase()}`,
          notes,
          tags: ['credit-card-payment', 'transfer'],
          owner: 'Personal',
          pending,
          reviewed: true,
          reviewedAt: now,
          reviewedBy: 'Web',
          transferGroupId,
          affectsBalance: true,
          createdAt: now,
          updatedAt: now,
          isDeleted: false,
        };

        const accounts = prev.accounts.map((a) => {
          if (a.id === fromAccountId) {
            const delta = computeAccountBalanceDelta(a.type, 'transfer', absAmount, 'debit');
            return { ...a, balance: roundCurrency(a.balance + delta), updatedAt: now };
          }
          if (a.id === creditCardAccountId) {
            const delta = computeAccountBalanceDelta(a.type, 'transfer', absAmount, 'credit');
            return { ...a, balance: roundCurrency(a.balance + delta), updatedAt: now };
          }
          return a;
        });

        recorded = true;
        return {
          ...prev,
          categories,
          accounts,
          transactions: [outTx, inTx, ...prev.transactions],
        };
      });

      if (recorded) {
        toast.success(`Paid ${creditCard.name} from ${fromAcc.name}`);
      }
      return recorded;
    },

    updateTransaction: (id, patch, autoUpdateBalance = true) => {
      const now = new Date().toISOString();
      let rejectedSelfTransfer = false;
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
          affectsBalance: autoUpdateBalance,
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

        const unlinkingTransfer = Boolean(sibling && updated.type !== 'transfer');
        if (sibling && !unlinkingTransfer && updated.accountId === sibling.accountId) {
          rejectedSelfTransfer = true;
          return prev;
        }

        if (unlinkingTransfer) {
          updated.transferGroupId = null;
        }

        const updatedSibling: Transaction | undefined = sibling
          ? unlinkingTransfer
            ? {
                ...sibling,
                transferGroupId: null,
                updatedAt: now,
              }
            : {
                ...sibling,
                amount: updated.amount,
                date: updated.date,
                transferDirection:
                  updated.transferDirection === 'credit' ? 'debit' : 'credit',
                notes: patch.notes !== undefined ? updated.notes : sibling.notes,
                pending: patch.pending !== undefined ? updated.pending : sibling.pending,
                affectsBalance: autoUpdateBalance,
                updatedAt: now,
              }
          : undefined;

        let accounts = prev.accounts;
        if (!existing.isDeleted) {
          accounts = prev.accounts.map((a) => {
            let bal = a.balance;
            let touched = false;
            if (existing.affectsBalance !== false && a.id === existing.accountId) {
              bal -= computeAccountBalanceDelta(
                a.type,
                existing.type,
                existing.amount,
                existing.transferDirection,
              );
              touched = true;
            }
            if (autoUpdateBalance && a.id === updated.accountId) {
              bal += computeAccountBalanceDelta(
                a.type,
                updated.type,
                updated.amount,
                updated.transferDirection,
              );
              touched = true;
            }
            if (sibling && updatedSibling && !unlinkingTransfer) {
              if (sibling.affectsBalance !== false && a.id === sibling.accountId) {
                bal -= computeAccountBalanceDelta(
                  a.type,
                  sibling.type,
                  sibling.amount,
                  sibling.transferDirection,
                );
                touched = true;
              }
              if (autoUpdateBalance && a.id === updatedSibling.accountId) {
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
      if (rejectedSelfTransfer) {
        toast.error('Paired transfer legs must use different accounts');
        return;
      }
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
            if (t.affectsBalance === false) continue;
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
          accounts:
            accountDeltas.size > 0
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
        transactions: prev.transactions.map((t) => {
          if (!idSet.has(t.id)) return t;
          const finalizeAi =
            patch.reviewed === true &&
            t.aiSuggestion?.status === 'pending' &&
            t.aiSuggestion.applied
              ? { aiSuggestion: { ...t.aiSuggestion, status: 'approved' as const } }
              : {};
          return { ...t, ...patch, ...finalizeAi, updatedAt: now };
        }),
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
            if (t.affectsBalance === false) continue;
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
          const nextAiSuggestion =
            nextReviewed &&
            t.aiSuggestion?.status === 'pending' &&
            t.aiSuggestion.applied
              ? { ...t.aiSuggestion, status: 'approved' as const }
              : t.aiSuggestion;
          return {
            ...t,
            reviewed: nextReviewed,
            reviewedAt: nextReviewed ? now : null,
            reviewedBy: nextReviewed ? 'Web' : null,
            ...(nextAiSuggestion !== t.aiSuggestion ? { aiSuggestion: nextAiSuggestion } : {}),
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
        affectsBalance: true,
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

    addGoal: (input) => {
      const name = input.name.trim();
      const targetAmount = roundCurrency(Number(input.targetAmount));
      if (!name) {
        toast.error('Goal name is required');
        return null;
      }
      if (!Number.isFinite(targetAmount) || targetAmount <= 0) {
        toast.error('Target amount must be greater than 0');
        return null;
      }

      const state = get();
      const eligibleIds = new Set(
        state.data.accounts.filter(isGoalEligibleAccount).map((a) => a.id),
      );
      const uniqueAccountIds = Array.from(new Set(input.accountIds)).filter((accId) =>
        eligibleIds.has(accId),
      );
      const ownerMap = getAssignedAccountOwnerMap(state.data.goals ?? []);
      const conflictId = uniqueAccountIds.find((accId) => ownerMap.has(accId));
      if (conflictId) {
        const ownerGoal = ownerMap.get(conflictId);
        toast.error(
          `One of the selected accounts is already assigned to "${ownerGoal?.name ?? 'another goal'}"`,
        );
        return null;
      }

      const now = new Date().toISOString();
      const goal: Goal = {
        ...input,
        id: createUuid(),
        name,
        targetAmount,
        accountIds: uniqueAccountIds,
        monthlyContribution:
          input.monthlyContribution !== null &&
          input.monthlyContribution !== undefined &&
          Number.isFinite(input.monthlyContribution) &&
          input.monthlyContribution > 0
            ? roundCurrency(input.monthlyContribution)
            : null,
        expectedAnnualReturn:
          input.expectedAnnualReturn !== undefined &&
          Number.isFinite(input.expectedAnnualReturn)
            ? Math.min(50, Math.max(0, roundCurrency(input.expectedAnnualReturn)))
            : 0,
        isCompleted: false,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      };

      commitMutation((prev) => ({
        ...prev,
        goals: [...(prev.goals ?? []), goal],
      }));
      toast.success(`Goal "${goal.name}" created`);
      return goal;
    },

    updateGoal: (id, patch) => {
      const state = get();
      const existing = (state.data.goals ?? []).find(
        (g) => g.id === id && !g.isDeleted,
      );
      if (!existing) return false;

      const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
      if (!nextName) {
        toast.error('Goal name cannot be empty');
        return false;
      }

      const nextTarget =
        patch.targetAmount !== undefined
          ? roundCurrency(Number(patch.targetAmount))
          : existing.targetAmount;
      if (!Number.isFinite(nextTarget) || nextTarget <= 0) {
        toast.error('Target amount must be greater than 0');
        return false;
      }

      let nextAccountIds = existing.accountIds;
      if (patch.accountIds !== undefined) {
        const eligibleIds = new Set(
          state.data.accounts.filter(isGoalEligibleAccount).map((a) => a.id),
        );
        nextAccountIds = Array.from(new Set(patch.accountIds)).filter((accId) =>
          eligibleIds.has(accId),
        );
        const ownerMap = getAssignedAccountOwnerMap(state.data.goals ?? [], id);
        const conflictId = nextAccountIds.find((accId) => ownerMap.has(accId));
        if (conflictId) {
          const ownerGoal = ownerMap.get(conflictId);
          toast.error(
            `One of the selected accounts is already assigned to "${ownerGoal?.name ?? 'another goal'}"`,
          );
          return false;
        }
      }

      const now = new Date().toISOString();
      commitMutation((prev) => ({
        ...prev,
        goals: (prev.goals ?? []).map((g) => {
          if (g.id !== id) return g;
          return {
            ...g,
            ...patch,
            name: nextName,
            targetAmount: nextTarget,
            accountIds: nextAccountIds,
            monthlyContribution:
              patch.monthlyContribution !== undefined
                ? patch.monthlyContribution !== null &&
                  Number.isFinite(patch.monthlyContribution) &&
                  patch.monthlyContribution > 0
                  ? roundCurrency(patch.monthlyContribution)
                  : null
                : g.monthlyContribution,
            expectedAnnualReturn:
              patch.expectedAnnualReturn !== undefined
                ? Math.min(50, Math.max(0, roundCurrency(patch.expectedAnnualReturn)))
                : g.expectedAnnualReturn,
            updatedAt: now,
          };
        }),
      }));
      toast.success('Goal updated');
      return true;
    },

    deleteGoal: (id) => {
      const now = new Date().toISOString();
      commitMutation((prev) => ({
        ...prev,
        goals: (prev.goals ?? []).map((g) =>
          g.id === id ? { ...g, isDeleted: true, updatedAt: now } : g,
        ),
      }));
      toast.success('Goal deleted');
    },

    completeGoal: (id) => {
      const now = new Date().toISOString();
      commitMutation((prev) => ({
        ...prev,
        goals: (prev.goals ?? []).map((g) =>
          g.id === id
            ? {
                ...g,
                isCompleted: true,
                completedAt: now,
                accountIds: [],
                updatedAt: now,
              }
            : g,
        ),
      }));
      toast.success('Goal marked completed — assigned accounts are now available');
    },

    reopenGoal: (id) => {
      const now = new Date().toISOString();
      commitMutation((prev) => ({
        ...prev,
        goals: (prev.goals ?? []).map((g) =>
          g.id === id
            ? {
                ...g,
                isCompleted: false,
                completedAt: null,
                updatedAt: now,
              }
            : g,
        ),
      }));
      toast.success('Goal reopened');
    },

    refreshAiConfig: async () => {
      const cfg = await fetchAiConfig();
      set({
        aiEnabled: cfg.enabled,
        aiModel: cfg.model,
      });
    },

    setAutoCategorizeNewTransactions: (enabled) => {
      try {
        if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
          localStorage.setItem(AI_AUTO_CATEGORIZE_KEY, String(enabled));
        }
      } catch {
        // ignore
      }
      set({ autoCategorizeNewTransactions: enabled });
    },

    runAiCategorization: async (options) => {
      const stateAtStart = get();
      if (stateAtStart.isSwitchingProfile) {
        return { updatedCount: 0, flaggedCount: 0 };
      }

      const genAtStart = sessionGeneration;
      const profileIdAtStart = stateAtStart.activeProfileId;
      const activeCatMap = new Map(
        stateAtStart.data.categories.filter((c) => !c.isDeleted).map((c) => [c.id, c]),
      );

      const targetIdSet = options?.transactionIds
        ? new Set(options.transactionIds)
        : null;
      const targetMonth = options?.month ?? stateAtStart.selectedMonth;
      const includeReviewed = Boolean(options?.includeReviewed);

      const candidates = stateAtStart.data.transactions.filter((t) => {
        if (t.isDeleted) return false;
        const cat = activeCatMap.get(t.categoryId);
        if (getEffectiveTransactionType(t, cat) === 'transfer') return false;
        if (targetIdSet) {
          if (!targetIdSet.has(t.id)) return false;
        } else {
          if (!t.date.startsWith(targetMonth)) return false;
        }
        if (!includeReviewed && t.reviewed) return false;
        if (
          !includeReviewed &&
          t.aiSuggestion &&
          (t.aiSuggestion.status === 'approved' || t.aiSuggestion.status === 'rejected')
        ) {
          return false;
        }
        return true;
      });

      if (candidates.length === 0) {
        if (!options?.silent) {
          toast.info(
            targetIdSet
              ? 'No eligible transactions to categorize.'
              : `No unreviewed transactions found in ${targetMonth}.`,
          );
        }
        return { updatedCount: 0, flaggedCount: 0 };
      }

      set({ aiCategorizing: true });
      try {
        const { suggestionsByTxId, stats } = await categorizeTransactionsWithAgent({
          candidates,
          allTransactions: stateAtStart.data.transactions,
          categories: stateAtStart.data.categories,
          categoryRules: stateAtStart.data.categoryRules ?? [],
          currency: stateAtStart.data.metadata.currency || 'USD',
          aiEnabled: stateAtStart.aiEnabled,
          aiModel: stateAtStart.aiModel,
        });

        const current = get();
        if (
          sessionGeneration !== genAtStart ||
          current.activeProfileId !== profileIdAtStart ||
          current.isSwitchingProfile
        ) {
          return { updatedCount: 0, flaggedCount: 0 };
        }

        const now = new Date().toISOString();
        let updatedCount = 0;
        let flaggedCount = 0;
        const currentActiveCatIds = new Set(
          current.data.categories.filter((c) => !c.isDeleted).map((c) => c.id),
        );

        commitMutation((prev) => {
          let changed = false;
          const nextTransactions = prev.transactions.map((tx) => {
            const outcome = suggestionsByTxId.get(tx.id);
            if (!outcome || !currentActiveCatIds.has(outcome.categoryId)) return tx;
            if (outcome.confidence < SUGGESTION_MIN_CONFIDENCE) return tx;

            const categoryDiffers = outcome.categoryId !== tx.categoryId;
            const cleanMerchant =
              outcome.cleanMerchant &&
              outcome.cleanMerchant.trim() &&
              outcome.cleanMerchant.trim() !== tx.merchant
                ? outcome.cleanMerchant.trim()
                : undefined;

            if (!categoryDiffers && !cleanMerchant) {
              return tx;
            }

            const isHighConfidence = outcome.confidence >= HIGH_CONFIDENCE_THRESHOLD;
            changed = true;

            if (isHighConfidence) {
              updatedCount += 1;
              flaggedCount += 1;
              const suggestion: AiSuggestion = {
                status: 'pending',
                suggestedCategoryId: outcome.categoryId,
                previousCategoryId:
                  tx.aiSuggestion?.previousCategoryId ?? tx.categoryId,
                ...(cleanMerchant ? { suggestedMerchant: cleanMerchant } : {}),
                ...(outcome.pattern ? { suggestedPattern: outcome.pattern } : {}),
                confidence: outcome.confidence,
                reason: outcome.reason,
                source: outcome.source,
                ...(outcome.model ? { model: outcome.model } : {}),
                applied: true,
                suggestedAt: now,
              };
              return {
                ...tx,
                categoryId: outcome.categoryId,
                ...(cleanMerchant ? { merchant: cleanMerchant } : {}),
                reviewed: false,
                reviewedAt: null,
                reviewedBy: null,
                aiSuggestion: suggestion,
                updatedAt: now,
              };
            }

            flaggedCount += 1;
            const suggestion: AiSuggestion = {
              status: 'pending',
              suggestedCategoryId: outcome.categoryId,
              previousCategoryId: tx.categoryId,
              ...(cleanMerchant ? { suggestedMerchant: cleanMerchant } : {}),
              ...(outcome.pattern ? { suggestedPattern: outcome.pattern } : {}),
              confidence: outcome.confidence,
              reason: outcome.reason,
              source: outcome.source,
              ...(outcome.model ? { model: outcome.model } : {}),
              applied: false,
              suggestedAt: now,
            };
            return {
              ...tx,
              reviewed: false,
              reviewedAt: null,
              reviewedBy: null,
              aiSuggestion: suggestion,
              updatedAt: now,
            };
          });

          if (!changed) return prev;
          return { ...prev, transactions: nextTransactions };
        });

        if (!options?.silent) {
          if (stats.aiError && updatedCount === 0 && flaggedCount === 0) {
            toast.error(`AI categorization failed: ${stats.aiError}`);
          } else if (updatedCount > 0 || flaggedCount > 0) {
            const parts: string[] = [];
            if (updatedCount > 0) parts.push(`${updatedCount} auto-updated`);
            const suggestOnly = flaggedCount - updatedCount;
            if (suggestOnly > 0) parts.push(`${suggestOnly} suggested`);
            toast.success(`AI Categorize: ${parts.join(', ')} (flagged for review)`);
          } else {
            toast.info('All evaluated transactions already match their best category.');
          }
        }

        return { updatedCount, flaggedCount };
      } finally {
        set({ aiCategorizing: false });
      }
    },

    approveAiSuggestion: (txId, options) => {
      const now = new Date().toISOString();
      let savedRule = false;
      commitMutation((prev) => {
        const tx = prev.transactions.find((t) => t.id === txId && !t.isDeleted);
        if (!tx || !tx.aiSuggestion) return prev;

        const activeCatIds = new Set(
          prev.categories.filter((c) => !c.isDeleted).map((c) => c.id),
        );
        const targetCategoryId = activeCatIds.has(tx.aiSuggestion.suggestedCategoryId)
          ? tx.aiSuggestion.suggestedCategoryId
          : tx.categoryId;
        const nextMerchant = tx.aiSuggestion.suggestedMerchant?.trim() || tx.merchant;

        let nextRules = prev.categoryRules ?? [];
        if (options?.saveAsRule) {
          const pattern =
            tx.aiSuggestion.suggestedPattern?.trim() ||
            suggestRulePattern(nextMerchant, tx.originalStatement);
          if (pattern) {
            nextRules = upsertLocalCategoryRule(nextRules, {
              pattern,
              categoryId: targetCategoryId,
              cleanMerchant: tx.aiSuggestion.suggestedMerchant?.trim(),
              now,
            });
            savedRule = true;
          }
        }

        return {
          ...prev,
          categoryRules: nextRules,
          transactions: prev.transactions.map((t) =>
            t.id === txId
              ? {
                  ...t,
                  categoryId: targetCategoryId,
                  merchant: nextMerchant,
                  reviewed: true,
                  reviewedAt: now,
                  reviewedBy: 'Web',
                  aiSuggestion: {
                    ...t.aiSuggestion!,
                    status: 'approved',
                    applied: true,
                  },
                  updatedAt: now,
                }
              : t,
          ),
        };
      });
      toast.success(
        savedRule
          ? 'Suggestion approved & saved as local rule'
          : 'Suggestion approved',
      );
    },

    correctAiSuggestion: (txId, correctedCategoryId, options) => {
      const now = new Date().toISOString();
      let savedRule = false;
      commitMutation((prev) => {
        const tx = prev.transactions.find((t) => t.id === txId && !t.isDeleted);
        if (!tx) return prev;
        const isValidCat = prev.categories.some(
          (c) => !c.isDeleted && c.id === correctedCategoryId,
        );
        if (!isValidCat) return prev;

        let nextRules = prev.categoryRules ?? [];
        if (options?.saveAsRule) {
          const pattern =
            options.pattern?.trim() ||
            tx.aiSuggestion?.suggestedPattern?.trim() ||
            suggestRulePattern(tx.merchant, tx.originalStatement);
          if (pattern) {
            nextRules = upsertLocalCategoryRule(nextRules, {
              pattern,
              categoryId: correctedCategoryId,
              now,
            });
            savedRule = true;
          }
        }

        return {
          ...prev,
          categoryRules: nextRules,
          transactions: prev.transactions.map((t) =>
            t.id === txId
              ? {
                  ...t,
                  categoryId: correctedCategoryId,
                  reviewed: true,
                  reviewedAt: now,
                  reviewedBy: 'Web',
                  ...(t.aiSuggestion
                    ? {
                        aiSuggestion: {
                          ...t.aiSuggestion,
                          status: 'rejected' as const,
                          applied: false,
                        },
                      }
                    : {}),
                  updatedAt: now,
                }
              : t,
          ),
        };
      });
      toast.success(
        savedRule
          ? 'Category corrected & saved as local rule'
          : 'Category corrected',
      );
    },

    revertAiSuggestion: (txId, options) => {
      const state = get();
      const tx = state.data.transactions.find((t) => t.id === txId && !t.isDeleted);
      const prevCatId = tx?.aiSuggestion?.previousCategoryId;
      if (!tx || !prevCatId) return;
      const isValid = state.data.categories.some((c) => !c.isDeleted && c.id === prevCatId);
      if (!isValid) {
        toast.error('Previous category is no longer active');
        return;
      }
      get().correctAiSuggestion(txId, prevCatId, options);
    },

    commitCsvImport: async (payload) => {
      const stateBefore = get();
      const scopeKey = getUndoScopeKey(
        stateBefore.syncMeta.userEmail,
        stateBefore.activeProfileId,
      );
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
              openingBalance: 0,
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
            affectsBalance: payload.updateBalances,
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

      const currentMonth = format(new Date(), 'yyyy-MM');
      const selectedMonth = get().selectedMonth;
      const recentIds = get()
        .data.transactions.filter(
          (t) =>
            !t.isDeleted &&
            t.importBatchId === batchId &&
            t.type !== 'transfer' &&
            (t.date.startsWith(currentMonth) || t.date.startsWith(selectedMonth)),
        )
        .map((t) => t.id);

      toast.success(
        `Import completed — ${payload.rows.length} added, ${payload.duplicatesSkipped} duplicates skipped`,
      );
      if (
        recentIds.length > 0 &&
        get().autoCategorizeNewTransactions &&
        hasAutoCategorizationSources(get())
      ) {
        void get().runAiCategorization({
          transactionIds: recentIds,
          includeReviewed: false,
          silent: true,
        });
      }
      return payload.rows.length;
    },

    undoLastImport: async () => {
      const state = get();
      const scopeKey = getUndoScopeKey(state.syncMeta.userEmail, state.activeProfileId);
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
        for (const t of batchTxs) {
          const rowApplied =
            t.affectsBalance !== undefined ? t.affectsBalance : record.updatedBalances;
          if (!rowApplied) continue;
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
        for (const b of prev.budgets) {
          if (!b.isDeleted) activeCatRefs.add(b.categoryId);
        }
        for (const r of prev.recurringRules ?? []) {
          if (!r.isDeleted) {
            activeCatRefs.add(r.categoryId);
            activeAccRefs.add(r.accountId);
          }
        }
        for (const r of prev.categoryRules ?? []) {
          if (!r.isDeleted) activeCatRefs.add(r.categoryId);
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
      const state = get();
      const updatedCurrency = state.data.metadata.currency;
      const activeProfile = getActiveProfileSummary(
        state.profilesRegistry,
        state.activeProfileId,
      );
      if (updatedCurrency && updatedCurrency !== activeProfile.currency) {
        const now = new Date().toISOString();
        const nextRegistry: ProfilesRegistry = {
          ...state.profilesRegistry,
          profiles: state.profilesRegistry.profiles.map((p) =>
            p.id === state.activeProfileId
              ? { ...p, currency: updatedCurrency, updatedAt: now }
              : p,
          ),
        };
        saveCachedProfilesRegistry(nextRegistry);
        set({ profilesRegistry: nextRegistry });
        if (isTokenValid(state.accessToken, state.tokenExpiresAt) && state.accessToken) {
          void syncProfilesRegistryWithDrive(state.accessToken);
        }
      }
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

        // Require verified ownership before passing cached local data to findOrCreateDataFile or merging (PF-02).
        const ownerVerifiedSame = Boolean(
          prevMeta.userEmail &&
            profile?.email &&
            prevMeta.userEmail.trim().toLowerCase() === profile.email.trim().toLowerCase(),
        );
        const isEmailSwitchOrUnverified = !ownerVerifiedSame;

        let targetProfileId = isEmailSwitchOrUnverified
          ? DEFAULT_PROFILE_ID
          : get().activeProfileId;

        let nextRegistry = isEmailSwitchOrUnverified
          ? createDefaultProfilesRegistry(profile?.name?.trim() || 'Primary', 'USD')
          : get().profilesRegistry;

        if (!isEmailSwitchOrUnverified) {
          try {
            const remoteReg = await loadProfilesRegistryFromDrive(accessToken);
            if (remoteReg) {
              nextRegistry = mergeProfilesRegistries(nextRegistry, remoteReg.registry);
            }
          } catch {
            // ignore optional registry read error during connect
          }
        } else {
          try {
            const remoteReg = await loadProfilesRegistryFromDrive(accessToken);
            if (remoteReg && remoteReg.registry.profiles.some((p) => !p.isDeleted)) {
              nextRegistry = remoteReg.registry;
            }
          } catch {
            // ignore
          }
        }

        const activeProfiles = nextRegistry.profiles.filter((p) => !p.isDeleted);
        const activeProfile =
          activeProfiles.find((p) => p.id === targetProfileId) ??
          activeProfiles[0] ??
          createDefaultProfile(profile?.name?.trim() || 'Primary', 'USD');
        targetProfileId = activeProfile.id;

        const cachedDrive = isEmailSwitchOrUnverified
          ? null
          : await loadCachedDataset(targetProfileId);
        const starterDb = createStarterDriveDatabase(activeProfile.currency || 'USD');
        const candidateLocal = cachedDrive ? ensureDriveHasCategories(cachedDrive) : starterDb;

        // Create new remote files with clean starter DB whenever ownership is unverified or switched
        const found = await findOrCreateDataFile(
          accessToken,
          isEmailSwitchOrUnverified ? starterDb : candidateLocal,
          activeProfile.dataFileName,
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
        if (isAccountSwitch) {
          sessionGeneration += 1;
          await clearDriveCache();
        }
        await persistProfileState(nextData, nextMeta, targetProfileId);
        try {
          localStorage.setItem(ONBOARDING_STORAGE_KEY, 'true');
        } catch {
          // ignore
        }
        saveCachedProfilesRegistry(nextRegistry);
        saveActiveProfileId(targetProfileId);
        saveTokenSession({ accessToken, expiresAt, userEmail: resolvedEmail });
        scheduleProactiveTokenRefresh(expiresAt);
        const undoMeta = await loadScopedUndoMeta(resolvedEmail, targetProfileId);

        set({
          hasCompletedOnboarding: true,
          profilesRegistry: nextRegistry,
          activeProfileId: targetProfileId,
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
        // Bump session generation so any in-flight sync/pull aborts and cannot repopulate cleared cache (PF-16).
        sessionGeneration += 1;
        resyncQueued = false;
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
          profilesRegistry: createDefaultProfilesRegistry(),
          activeProfileId: DEFAULT_PROFILE_ID,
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
        const genAtStart = sessionGeneration;
        const emailAtStart = snapState.syncMeta.userEmail;
        const profileIdAtStart = snapState.activeProfileId;
        const profileAtStart = getActiveProfileSummary(
          snapState.profilesRegistry,
          profileIdAtStart,
        );

        set({ syncStatus: 'syncing', syncError: null });
        try {
          let result;
          try {
            result = await syncWithDrive({
              localData: snapState.data,
              accessToken: snapState.accessToken,
              syncMeta: snapState.syncMeta,
              ...(profileAtStart.id !== DEFAULT_PROFILE_ID ? { profile: profileAtStart } : {}),
              ...(options?.manual ? { forceRefreshCatalog: true } : {}),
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
                  ...(profileAtStart.id !== DEFAULT_PROFILE_ID ? { profile: profileAtStart } : {}),
                  ...(options?.manual ? { forceRefreshCatalog: true } : {}),
                });
              } else {
                throw innerErr;
              }
            } else {
              throw innerErr;
            }
          }

          // Abort applying stale result if user signed out, switched account, or switched profile mid-flight
          const current = get();
          if (
            sessionGeneration !== genAtStart ||
            current.syncMeta.userEmail !== emailAtStart ||
            current.activeProfileId !== profileIdAtStart
          ) {
            return;
          }

          if (mutationVersion !== versionAtStart) {
            const mergedLive = mergeFinanceDatabases(current.data, result.data).merged;
            const pendingMeta: DriveSyncMeta = {
              ...result.syncMeta,
              hasUnsyncedChanges: true,
            };
            await persistProfileState(mergedLive, pendingMeta, profileIdAtStart);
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
            await persistProfileState(result.data, cleanMeta, profileIdAtStart);
            set({
              data: result.data,
              syncMeta: cleanMeta,
              syncStatus: 'synced',
              syncError: null,
            });
          }

          const latestToken = get().accessToken;
          if (latestToken) {
            void syncProfilesRegistryWithDrive(latestToken);
          }

          if (result.mobileUnresolvedCount && result.mobileUnresolvedCount > 0) {
            toast.warning(
              `Synced with Drive — ${result.mobileUnresolvedCount} mobile ${
                result.mobileUnresolvedCount === 1 ? 'entry' : 'entries'
              } had unresolved account IDs and stayed in the mobile inbox`,
            );
          } else if (result.mobileImportedCount && result.mobileImportedCount > 0) {
            toast.success(
              `Synced with Drive — imported ${result.mobileImportedCount} mobile ${
                result.mobileImportedCount === 1 ? 'transaction' : 'transactions'
              }`,
            );
            if (
              result.mobileImportedIds &&
              result.mobileImportedIds.length > 0 &&
              get().autoCategorizeNewTransactions &&
              hasAutoCategorizationSources(get())
            ) {
              void get().runAiCategorization({
                transactionIds: result.mobileImportedIds,
                includeReviewed: true,
                silent: true,
              });
            }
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

    syncMobileCatalogNow: async () => {
      const token = await ensureValidAccessToken();
      if (!token) {
        toast.error('Connect Google Drive first');
        return false;
      }
      const state = get();
      const activeProfile = getActiveProfileSummary(
        state.profilesRegistry,
        state.activeProfileId,
      );
      const catalogOpts =
        activeProfile.id !== DEFAULT_PROFILE_ID
          ? {
              catalogFileName: activeProfile.mobileCatalogFileName,
              profileId: activeProfile.id,
              profileName: activeProfile.name,
            }
          : undefined;
      try {
        const res = await saveMobileCatalog(token, state.data, catalogOpts);
        const nextMeta: DriveSyncMeta = {
          ...get().syncMeta,
          lastMobileCatalogFingerprint: res.fingerprint,
        };
        await saveDriveSyncMeta(nextMeta, state.activeProfileId);
        set({ syncMeta: nextMeta });
        toast.success(
          `Mobile catalog synced (${res.accountCount} accounts, ${res.categoryCount} categories)`,
        );
        return true;
      } catch (err) {
        if (err instanceof DriveAuthError) {
          clearTokenSession();
          set({ syncStatus: 'auth_expired', accessToken: null, tokenExpiresAt: null });
          toast.warning('Google Drive session expired');
          return false;
        }
        const message = err instanceof Error ? err.message : 'Failed to sync mobile catalog';
        toast.error(message);
        return false;
      }
    },

    pullFromDrive: async () => {
      if (activeSyncPromise) {
        await activeSyncPromise.catch(() => {});
      }
      const state = get();
      const token = await ensureValidAccessToken();
      if (!token || !state.syncMeta.fileId) {
        toast.error('Connect Google Drive first');
        return;
      }
      const versionAtStart = mutationVersion;
      const genAtStart = sessionGeneration;
      const hadPendingBefore = Boolean(
        state.syncMeta.hasUnsyncedChanges || state.syncStatus === 'unsaved',
      );
      const profileIdAtStart = state.activeProfileId;
      const emailAtStart = state.syncMeta.userEmail;
      set({ syncStatus: 'syncing' });
      try {
        const remote = await loadData(token, state.syncMeta.fileId);
        const current = get();
        if (
          sessionGeneration !== genAtStart ||
          current.activeProfileId !== profileIdAtStart ||
          current.syncMeta.userEmail !== emailAtStart
        ) {
          return;
        }
        const hasPending = hadPendingBefore || mutationVersion !== versionAtStart;
        const nextData = hasPending
          ? mergeFinanceDatabases(current.data, remote).merged
          : ensureDriveHasCategories(remote);
        const nextMeta: DriveSyncMeta = {
          ...current.syncMeta,
          lastSyncedAt: new Date().toISOString(),
          hasUnsyncedChanges: hasPending,
        };
        const activeProfile = getActiveProfileSummary(
          current.profilesRegistry,
          current.activeProfileId,
        );
        const catalogOpts =
          activeProfile.id !== DEFAULT_PROFILE_ID
            ? {
                catalogFileName: activeProfile.mobileCatalogFileName,
                profileId: activeProfile.id,
                profileName: activeProfile.name,
              }
            : undefined;
        const catalogFp = computeMobileCatalogFingerprint(nextData, catalogOpts);
        if (catalogFp !== nextMeta.lastMobileCatalogFingerprint) {
          try {
            const catRes = await saveMobileCatalog(token, nextData, catalogOpts);
            nextMeta.lastMobileCatalogFingerprint = catRes.fingerprint;
          } catch {
            // best-effort catalog refresh after pull
          }
        }
        await persistProfileState(nextData, nextMeta, current.activeProfileId);
        set({
          data: nextData,
          syncMeta: nextMeta,
          syncStatus: hasPending ? 'unsaved' : 'synced',
        });
        if (hasPending) {
          scheduleDebouncedSync();
        }
        toast.success(
          hasPending
            ? 'Merged remote Drive data with your pending changes'
            : 'Pulled latest data from Google Drive',
        );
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
        const activeProfile = getActiveProfileSummary();
        const prefix = activeProfile.dataFileName.replace(/\.json$/i, '');
        const res = await createBackupSnapshot(token, get().data, prefix);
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
