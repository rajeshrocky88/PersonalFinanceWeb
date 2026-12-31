import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Cloud,
  CloudDownload,
  CloudUpload,
  Globe,
  Layers,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Smartphone,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useFinanceStore } from '@/store/useFinanceStore';
import {
  getTransactionFlowDirection,
  RECURRING_FREQUENCIES,
  RecurringFrequency,
  SUPPORTED_CURRENCIES,
  TransactionType,
} from '@/types/finance';
import { isTokenValid, preloadGis } from '@/services/googleDrive';
import { formatLocalDate, formatRelativeTime } from '@/utils/formatters';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input, Select } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Money } from '@/components/ui/Money';
import { CreateProfileModal } from '@/components/profiles/CreateProfileModal';
import { ProfileManagerModal } from '@/components/profiles/ProfileManagerModal';
import { SignOutConfirmDialog } from '@/components/layout/SignOutConfirmDialog';

export function SettingsPage() {
  const navigate = useNavigate();
  const data = useFinanceStore((s) => s.data);
  const setCurrency = useFinanceStore((s) => s.setCurrency);

  const syncStatus = useFinanceStore((s) => s.syncStatus);
  const syncMeta = useFinanceStore((s) => s.syncMeta);
  const accessToken = useFinanceStore((s) => s.accessToken);
  const tokenExpiresAt = useFinanceStore((s) => s.tokenExpiresAt);
  const syncError = useFinanceStore((s) => s.syncError);
  const connectGoogleDrive = useFinanceStore((s) => s.connectGoogleDrive);
  const disconnectGoogleDrive = useFinanceStore((s) => s.disconnectGoogleDrive);
  const getUnsyncedProfiles = useFinanceStore((s) => s.getUnsyncedProfiles);
  const syncNow = useFinanceStore((s) => s.syncNow);
  const syncMobileCatalogNow = useFinanceStore((s) => s.syncMobileCatalogNow);
  const pullFromDrive = useFinanceStore((s) => s.pullFromDrive);
  const backupToDrive = useFinanceStore((s) => s.backupToDrive);

  const addCategoryRule = useFinanceStore((s) => s.addCategoryRule);
  const deleteCategoryRule = useFinanceStore((s) => s.deleteCategoryRule);
  const addRecurringRule = useFinanceStore((s) => s.addRecurringRule);
  const deleteRecurringRule = useFinanceStore((s) => s.deleteRecurringRule);
  const aiEnabled = useFinanceStore((s) => s.aiEnabled);
  const aiModel = useFinanceStore((s) => s.aiModel);
  const autoCategorizeNewTransactions = useFinanceStore(
    (s) => s.autoCategorizeNewTransactions,
  );
  const setAutoCategorizeNewTransactions = useFinanceStore(
    (s) => s.setAutoCategorizeNewTransactions,
  );
  const profilesRegistry = useFinanceStore((s) => s.profilesRegistry);
  const activeProfileId = useFinanceStore((s) => s.activeProfileId);
  const switchProfile = useFinanceStore((s) => s.switchProfile);

  const [createProfileOpen, setCreateProfileOpen] = useState(false);
  const [manageProfilesOpen, setManageProfilesOpen] = useState(false);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [unsyncedOnSignOut, setUnsyncedOnSignOut] = useState<
    Array<{ id: string; name: string; currency: string }>
  >([]);

  const activeProfiles = useMemo(
    () => profilesRegistry.profiles.filter((p) => !p.isDeleted),
    [profilesRegistry.profiles],
  );

  const hasActiveSession = isTokenValid(accessToken, tokenExpiresAt);

  // New Category Rule form
  const [rulePattern, setRulePattern] = useState('');
  const [ruleCleanMerchant, setRuleCleanMerchant] = useState('');
  const [ruleCategoryId, setRuleCategoryId] = useState(
    () => data.categories.find((c) => !c.isDeleted)?.id ?? '',
  );

  // New Recurring Rule form
  const [recMerchant, setRecMerchant] = useState('');
  const [recAmount, setRecAmount] = useState('');
  const [recType, setRecType] = useState<TransactionType>('debit');
  const [recFreq, setRecFreq] = useState<RecurringFrequency>('monthly');
  const [recNextDate, setRecNextDate] = useState(() => formatLocalDate());
  const [recAccountId, setRecAccountId] = useState(
    () => data.accounts.find((a) => !a.isDeleted)?.id ?? '',
  );
  const [recCategoryId, setRecCategoryId] = useState(
    () =>
      data.categories.find((c) => !c.isDeleted && c.type === 'expense')?.id ??
      data.categories.find((c) => !c.isDeleted)?.id ??
      '',
  );

  useEffect(() => {
    preloadGis();
  }, []);

  const activeCategories = data.categories.filter((c) => !c.isDeleted);
  const activeAccounts = data.accounts.filter((a) => !a.isDeleted);
  const activeCategoryRules = (data.categoryRules ?? []).filter((r) => !r.isDeleted);
  const activeRecurringRules = (data.recurringRules ?? []).filter((r) => !r.isDeleted);

  const effectiveRuleCategoryId = activeCategories.some((c) => c.id === ruleCategoryId)
    ? ruleCategoryId
    : (activeCategories[0]?.id ?? '');
  const effectiveRecAccountId = activeAccounts.some((a) => a.id === recAccountId)
    ? recAccountId
    : (activeAccounts[0]?.id ?? '');
  const effectiveRecCategoryId = activeCategories.some((c) => c.id === recCategoryId)
    ? recCategoryId
    : (activeCategories.find((c) => c.type === 'expense')?.id ??
      activeCategories[0]?.id ??
      '');

  const handleSignOut = async () => {
    const unsynced = await getUnsyncedProfiles();
    if (unsynced.length > 0) {
      setUnsyncedOnSignOut(unsynced);
      setSignOutConfirmOpen(true);
      return;
    }
    await disconnectGoogleDrive(true);
    navigate('/login');
  };

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rulePattern.trim() || !effectiveRuleCategoryId) {
      toast.error('Enter a match pattern and select a valid category');
      return;
    }
    addCategoryRule({
      pattern: rulePattern.trim(),
      matchField: 'both',
      cleanMerchant: ruleCleanMerchant.trim() || undefined,
      categoryId: effectiveRuleCategoryId,
      isActive: true,
    });
    setRulePattern('');
    setRuleCleanMerchant('');
  };

  const handleAddRecurring = (e: React.FormEvent) => {
    e.preventDefault();
    if (activeAccounts.length === 0 || !effectiveRecAccountId) {
      toast.error('Create an account first before adding a recurring rule');
      return;
    }
    if (!effectiveRecCategoryId) {
      toast.error('Create or select a category first');
      return;
    }
    const amt = Number(recAmount);
    if (!recMerchant.trim() || !Number.isFinite(amt) || amt <= 0) {
      toast.error('Enter a valid merchant and amount');
      return;
    }
    addRecurringRule({
      merchant: recMerchant.trim(),
      amount: amt,
      type: recType,
      transferDirection: recType === 'transfer' ? 'debit' : null,
      accountId: effectiveRecAccountId,
      categoryId: effectiveRecCategoryId,
      frequency: recFreq,
      nextDueDate: recNextDate,
      notes: '',
      isActive: true,
    });
    setRecMerchant('');
    setRecAmount('');
  };

  return (
    <div className="space-y-6">
      {/* Google Drive Sync */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Cloud className="h-5 w-5 text-blue-600" />
            <div>
              <CardTitle className="text-base">Google Drive Sync</CardTitle>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your financial data is stored privately in your Google Drive and synced
                automatically.
              </p>
            </div>
          </div>
          <Badge variant={hasActiveSession ? 'success' : 'warning'}>
            {hasActiveSession ? 'Connected' : 'Reconnect Required'}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          {syncMeta.userEmail && (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-400">
              <div className="flex items-center gap-2.5 min-w-0">
                {syncMeta.userPicture ? (
                  <img
                    src={syncMeta.userPicture}
                    alt={syncMeta.userName ?? syncMeta.userEmail}
                    referrerPolicy="no-referrer"
                    className="h-8 w-8 rounded-full"
                  />
                ) : (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                    {(syncMeta.userName ?? syncMeta.userEmail)[0]?.toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="truncate font-semibold text-slate-900 dark:text-slate-100">
                    {syncMeta.userName || syncMeta.userEmail}
                  </div>
                  <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {syncMeta.userEmail}
                  </div>
                </div>
              </div>
              {syncMeta.lastSyncedAt && (
                <div className="shrink-0 text-[11px] text-slate-500 dark:text-slate-400">
                  Last synced {formatRelativeTime(syncMeta.lastSyncedAt)}
                </div>
              )}
            </div>
          )}

          {syncError && (
            <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
              {syncError}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {!hasActiveSession ? (
              <>
                <Button onClick={() => void connectGoogleDrive()}>
                  <Cloud className="h-4 w-4" />
                  Sign in with Google
                </Button>
                <Button variant="ghost" onClick={() => void handleSignOut()}>
                  <LogOut className="h-4 w-4" />
                  Sign Out
                </Button>
              </>
            ) : (
              <>
                <Button
                  onClick={() => void syncNow({ manual: true })}
                  disabled={syncStatus === 'syncing'}
                >
                  <RefreshCw className="h-4 w-4" />
                  Sync Now
                </Button>
                <Button variant="outline" onClick={() => void syncMobileCatalogNow()}>
                  <Smartphone className="h-4 w-4" />
                  Sync Mobile Catalog
                </Button>
                <Button variant="outline" onClick={() => void pullFromDrive()}>
                  <CloudDownload className="h-4 w-4" />
                  Pull from Drive
                </Button>
                <Button variant="outline" onClick={() => void backupToDrive()}>
                  <CloudUpload className="h-4 w-4" />
                  Save Backup Snapshot
                </Button>
                <Button variant="ghost" onClick={() => void handleSignOut()}>
                  <LogOut className="h-4 w-4" />
                  Sign Out
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Finance Profiles */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-blue-600" />
            <div>
              <CardTitle className="text-base">Finance Profiles</CardTitle>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Keep separate ledgers (e.g., US Finances in USD and India Finances in INR) under
                the same Google account.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setManageProfilesOpen(true)}
            >
              <Pencil className="h-3.5 w-3.5" />
              Rename / Manage
            </Button>
            <Button size="sm" onClick={() => setCreateProfileOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              New Profile
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {activeProfiles.map((profile) => {
              const isActive = profile.id === activeProfileId;
              return (
                <div
                  key={profile.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: profile.color }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {profile.name}
                        </span>
                        <Badge variant="neutral">{profile.currency}</Badge>
                      </div>
                      <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {profile.dataFileName}
                      </div>
                    </div>
                  </div>
                  {isActive ? (
                    <Badge variant="info">Active</Badge>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void switchProfile(profile.id)}
                    >
                      Switch
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Preferences */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Globe className="h-5 w-5 text-emerald-600" />
            <CardTitle className="text-base">Preferences</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="max-w-sm">
          <div className="space-y-2">
            <label
              htmlFor="settings-display-currency"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400"
            >
              Display Currency
            </label>
            <Select
              id="settings-display-currency"
              value={data.metadata.currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} ({c.symbol}) — {c.name}
                </option>
              ))}
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* AI Transaction Categorization */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-violet-600" />
            <div>
              <CardTitle className="text-base">AI Transaction Categorization</CardTitle>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Checks local rules and reviewed history first, then batches new merchants to
                Gemini and flags high-confidence updates for review.
              </p>
            </div>
          </div>
          <Badge variant={aiEnabled ? 'success' : 'neutral'}>
            {aiEnabled
              ? `Gemini Connected · ${aiModel || 'gemini-3.5-flash-lite'}`
              : 'Local Rules & History'}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autoCategorizeNewTransactions}
              onChange={(e) => setAutoCategorizeNewTransactions(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            <span>Auto-categorize newly added, CSV-imported, and mobile-synced transactions</span>
          </label>
          {!aiEnabled && (
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-400">
              To enable Gemini AI suggestions, add <code className="font-mono">GEMINI_API_KEY</code>{' '}
              to your <code className="font-mono">.env</code> file and run{' '}
              <code className="font-mono">./scripts/configure-oauth-secret.sh</code>.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Auto-Categorization Rules */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Auto-Categorization & Merchant Rules</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleAddRule} className="grid grid-cols-1 gap-2 md:grid-cols-2 lg:grid-cols-4">
            <Input
              aria-label="Rule match pattern"
              value={rulePattern}
              onChange={(e) => setRulePattern(e.target.value)}
              placeholder="Contains text (e.g. TRADER JOE)"
              required
            />
            <Input
              aria-label="Clean merchant name"
              value={ruleCleanMerchant}
              onChange={(e) => setRuleCleanMerchant(e.target.value)}
              placeholder="Clean Merchant (optional)"
            />
            <Select
              aria-label="Rule category"
              value={effectiveRuleCategoryId}
              onChange={(e) => setRuleCategoryId(e.target.value)}
            >
              {activeCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Button type="submit" size="sm">
              <Plus className="h-4 w-4" />
              Add Rule
            </Button>
          </form>

          <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
            {activeCategoryRules.map((r) => {
              const cat = activeCategories.find((c) => c.id === r.categoryId);
              return (
                <div key={r.id} className="flex items-center justify-between py-2">
                  <div>
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                      "{r.pattern}"
                    </span>
                    {r.cleanMerchant && (
                      <span className="text-slate-500"> → {r.cleanMerchant}</span>
                    )}
                    <span className="ml-2 text-blue-600 dark:text-blue-400">
                      [{cat?.name ?? 'Unknown'}]
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => deleteCategoryRule(r.id)}
                    aria-label={`Delete rule ${r.pattern}`}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                  </Button>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Recurring Bills & Income */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recurring Bills & Income</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <form
            onSubmit={handleAddRecurring}
            className="grid grid-cols-1 gap-2 md:grid-cols-2 lg:grid-cols-4"
          >
            <Input
              aria-label="Recurring merchant"
              value={recMerchant}
              onChange={(e) => setRecMerchant(e.target.value)}
              placeholder="Merchant (e.g. Rent, Payroll)"
              required
            />
            <Input
              aria-label="Recurring amount"
              type="number"
              step="0.01"
              min="0.01"
              value={recAmount}
              onChange={(e) => setRecAmount(e.target.value)}
              placeholder="Amount"
              required
            />
            <Select
              aria-label="Recurring type"
              value={recType}
              onChange={(e) => setRecType(e.target.value as TransactionType)}
            >
              <option value="debit">Debit (Bill / Expense)</option>
              <option value="credit">Credit (Income)</option>
              <option value="transfer">Transfer</option>
            </Select>
            <Select
              aria-label="Recurring category"
              value={effectiveRecCategoryId}
              onChange={(e) => {
                const nextId = e.target.value;
                setRecCategoryId(nextId);
                const picked = activeCategories.find((c) => c.id === nextId);
                if (picked?.type === 'income') {
                  setRecType('credit');
                } else if (picked?.type === 'transfer') {
                  setRecType('transfer');
                } else if (picked?.type === 'expense') {
                  setRecType('debit');
                }
              }}
            >
              {activeCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.type})
                </option>
              ))}
            </Select>
            <Select
              aria-label="Recurring frequency"
              value={recFreq}
              onChange={(e) => setRecFreq(e.target.value as RecurringFrequency)}
            >
              {RECURRING_FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </Select>
            <DatePicker
              value={recNextDate}
              onChange={setRecNextDate}
              ariaLabel="Recurring next due date"
            />
            <Select
              aria-label="Recurring account"
              value={effectiveRecAccountId}
              onChange={(e) => setRecAccountId(e.target.value)}
            >
              {activeAccounts.length === 0 ? (
                <option value="">No accounts yet</option>
              ) : (
                activeAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))
              )}
            </Select>
            <Button type="submit" size="sm">
              <Plus className="h-4 w-4" />
              Add Recurring
            </Button>
          </form>

          <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
            {activeRecurringRules.map((r) => {
              const cat = activeCategories.find((c) => c.id === r.categoryId);
              const flow = getTransactionFlowDirection(r);
              return (
                <div key={r.id} className="flex items-center justify-between py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-slate-900 dark:text-slate-100">{r.merchant}</strong>
                    <Badge
                      variant={
                        r.type === 'credit'
                          ? 'success'
                          : r.type === 'transfer'
                            ? 'info'
                            : 'neutral'
                      }
                    >
                      {r.type}
                    </Badge>
                    {cat && (
                      <span className="text-blue-600 dark:text-blue-400">[{cat.name}]</span>
                    )}
                    <span className="text-slate-500">
                      ({r.frequency} · next {r.nextDueDate})
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-3 whitespace-nowrap">
                    <Money amount={flow === 'credit' ? r.amount : -r.amount} showSign />
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => deleteRecurringRule(r.id)}
                      aria-label={`Delete recurring ${r.merchant}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <CreateProfileModal
        open={createProfileOpen}
        onOpenChange={setCreateProfileOpen}
      />
      <ProfileManagerModal
        open={manageProfilesOpen}
        onOpenChange={setManageProfilesOpen}
        onOpenCreate={() => setCreateProfileOpen(true)}
      />
      <SignOutConfirmDialog
        open={signOutConfirmOpen}
        onOpenChange={setSignOutConfirmOpen}
        unsyncedProfiles={unsyncedOnSignOut}
        onSignedOut={() => navigate('/login')}
      />
    </div>
  );
}
