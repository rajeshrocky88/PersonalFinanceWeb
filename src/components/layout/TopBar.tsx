import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  Loader2,
  Moon,
  Plus,
  RefreshCw,
  Sun,
} from 'lucide-react';
import { useFinanceStore } from '@/store/useFinanceStore';
import { Button } from '@/components/ui/Button';
import { cn } from '@/utils/cn';
import { formatRelativeTime } from '@/utils/formatters';

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Dashboard',
  '/accounts': 'Accounts & Net Worth',
  '/transactions': 'Transactions Ledger',
  '/budget': 'Monthly Budget',
  '/reports': 'Reports & Data Portability',
  '/settings': 'Settings',
};

export function TopBar({ onQuickAdd }: { onQuickAdd: () => void }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const syncStatus = useFinanceStore((s) => s.syncStatus);
  const syncError = useFinanceStore((s) => s.syncError);
  const syncMeta = useFinanceStore((s) => s.syncMeta);
  const syncNow = useFinanceStore((s) => s.syncNow);
  const connectGoogleDrive = useFinanceStore((s) => s.connectGoogleDrive);
  const refreshSessionIfNeeded = useFinanceStore((s) => s.refreshSessionIfNeeded);
  const theme = useFinanceStore((s) => s.theme);
  const toggleTheme = useFinanceStore((s) => s.toggleTheme);
  const privacyMode = useFinanceStore((s) => s.privacyMode);
  const togglePrivacyMode = useFinanceStore((s) => s.togglePrivacyMode);

  const pageTitle = ROUTE_TITLES[pathname] ?? 'Personal Finance';

  const renderSyncIndicator = () => {
    if (syncStatus === 'syncing') {
      return (
        <div className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-500" />
          Syncing...
        </div>
      );
    }

    if (syncStatus === 'auth_expired') {
      return (
        <button
          type="button"
          onClick={() => {
            void refreshSessionIfNeeded().then((ok) => {
              if (!ok) {
                void connectGoogleDrive({
                  prompt: syncMeta.userEmail ? '' : 'select_account',
                });
              }
            });
          }}
          className="flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300 cursor-pointer"
        >
          <AlertCircle className="h-3.5 w-3.5" />
          Reconnect Drive
        </button>
      );
    }

    if (syncStatus === 'unsaved') {
      return (
        <div className="flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300">
          <CloudOff className="h-3.5 w-3.5" />
          Unsaved Changes
        </div>
      );
    }

    if (syncStatus === 'error') {
      return (
        <button
          type="button"
          onClick={() => void syncNow({ manual: true })}
          title={syncError || 'Sync failed — click to retry'}
          className="flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300 cursor-pointer"
        >
          <AlertCircle className="h-3.5 w-3.5" />
          Sync Error
        </button>
      );
    }

    return (
      <div
        className="hidden md:flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium whitespace-nowrap text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
        title={
          syncMeta.lastSyncedAt
            ? `Last synced ${formatRelativeTime(syncMeta.lastSyncedAt)}`
            : 'Synced'
        }
      >
        <Cloud className="h-3.5 w-3.5" />
        Synced with Google Drive
      </div>
    );
  };

  return (
    <header className="sticky top-0 z-30 flex min-h-16 items-center justify-between gap-3 border-b border-slate-200/80 bg-white/90 px-4 sm:px-6 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/90">
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
          {pageTitle}
        </h1>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {renderSyncIndicator()}

        <Button
          variant="outline"
          size="sm"
          onClick={() => void syncNow({ manual: true })}
          disabled={syncStatus === 'syncing'}
          title="Sync Now"
          className="whitespace-nowrap"
        >
          <RefreshCw
            className={cn('h-3.5 w-3.5', syncStatus === 'syncing' && 'animate-spin')}
          />
          <span className="hidden md:inline">Sync Now</span>
        </Button>

        {syncMeta.userEmail && (
          <button
            type="button"
            onClick={() => navigate('/login')}
            className="hidden lg:inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 cursor-pointer"
            title="Switch Google Account"
          >
            {syncMeta.userPicture && (
              <img
                src={syncMeta.userPicture}
                alt={syncMeta.userName ?? syncMeta.userEmail}
                referrerPolicy="no-referrer"
                className="h-4 w-4 rounded-full"
              />
            )}
            <span className="max-w-[140px] truncate">{syncMeta.userEmail}</span>
          </button>
        )}

        <Button
          variant="ghost"
          size="icon"
          onClick={togglePrivacyMode}
          title={privacyMode ? 'Show amounts (Shift+P)' : 'Hide amounts (Shift+P)'}
          aria-label="Toggle privacy mode"
        >
          {privacyMode ? (
            <EyeOff className="h-4 w-4 text-amber-500" />
          ) : (
            <Eye className="h-4 w-4" />
          )}
        </Button>

        <Button
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          aria-label="Toggle theme"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </Button>

        <Button size="sm" onClick={onQuickAdd} className="whitespace-nowrap">
          <Plus className="h-4 w-4" />
          <span className="hidden sm:inline">Add Transaction</span>
        </Button>
      </div>
    </header>
  );
}
