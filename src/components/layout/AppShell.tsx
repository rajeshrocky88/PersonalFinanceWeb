import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useFinanceStore } from '@/store/useFinanceStore';
import { Sidebar } from '@/components/layout/Sidebar';
import { TopBar } from '@/components/layout/TopBar';
import { TransactionFormModal } from '@/components/transactions/TransactionFormModal';

export function AppShell() {
  const { pathname } = useLocation();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const syncStatus = useFinanceStore((s) => s.syncStatus);
  const syncNow = useFinanceStore((s) => s.syncNow);
  const refreshSessionIfNeeded = useFinanceStore((s) => s.refreshSessionIfNeeded);
  const togglePrivacyMode = useFinanceStore((s) => s.togglePrivacyMode);
  const activeProfileId = useFinanceStore((s) => s.activeProfileId);

  // Reset scroll position when navigating between routes
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [pathname]);

  // Silently refresh Google Drive token when user returns to tab/window after inactivity
  useEffect(() => {
    const handleWake = () => {
      if (document.visibilityState === 'visible') {
        void refreshSessionIfNeeded();
      }
    };
    document.addEventListener('visibilitychange', handleWake);
    window.addEventListener('focus', handleWake);
    return () => {
      document.removeEventListener('visibilitychange', handleWake);
      window.removeEventListener('focus', handleWake);
    };
  }, [refreshSessionIfNeeded]);

  // Sync automatically when browser comes back online
  useEffect(() => {
    const handleOnline = () => {
      if (syncStatus === 'unsaved') {
        void syncNow();
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [syncStatus, syncNow]);

  // Warn before closing tab if Drive has unsaved changes
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (syncStatus === 'unsaved' || syncStatus === 'syncing') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [syncStatus]);

  // Global keyboard shortcuts: 'n' for new transaction, 'Shift+P' for privacy mode
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isInput) return;

      if (e.key === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (document.querySelector('[role="dialog"]')) return;
        e.preventDefault();
        setQuickAddOpen(true);
      } else if (e.shiftKey && (e.key === 'P' || e.key === 'p')) {
        e.preventDefault();
        togglePrivacyMode();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [togglePrivacyMode]);

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onQuickAdd={() => setQuickAddOpen(true)} />
        <main className="flex-1 p-6">
          <div key={activeProfileId} className="mx-auto max-w-7xl">
            <Outlet />
          </div>
        </main>
      </div>
      <TransactionFormModal open={quickAddOpen} onOpenChange={setQuickAddOpen} />
    </div>
  );
}
