import { lazy, Suspense, useEffect } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { useFinanceStore } from '@/store/useFinanceStore';
import { AppShell } from '@/components/layout/AppShell';

const LoginPage = lazy(() =>
  import('@/pages/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const DashboardPage = lazy(() =>
  import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const AccountsPage = lazy(() =>
  import('@/pages/AccountsPage').then((m) => ({ default: m.AccountsPage })),
);
const TransactionsPage = lazy(() =>
  import('@/pages/TransactionsPage').then((m) => ({ default: m.TransactionsPage })),
);
const BudgetPage = lazy(() =>
  import('@/pages/BudgetPage').then((m) => ({ default: m.BudgetPage })),
);
const ReportsPage = lazy(() =>
  import('@/pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const GoalsPage = lazy(() =>
  import('@/pages/GoalsPage').then((m) => ({ default: m.GoalsPage })),
);
const SettingsPage = lazy(() =>
  import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);

function RouteFallback() {
  return (
    <div className="flex min-h-[240px] items-center justify-center">
      <div className="text-xs font-medium text-slate-400">Loading view...</div>
    </div>
  );
}

export function App() {
  const initialized = useFinanceStore((s) => s.initialized);
  const hasCompletedOnboarding = useFinanceStore((s) => s.hasCompletedOnboarding);
  const initialize = useFinanceStore((s) => s.initialize);
  const theme = useFinanceStore((s) => s.theme);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  if (!initialized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-sm font-medium text-slate-500">Loading Personal Finance...</div>
      </div>
    );
  }

  return (
    <>
      <HashRouter>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route
              element={
                hasCompletedOnboarding ? (
                  <AppShell />
                ) : (
                  <Navigate to="/login" replace />
                )
              }
            >
              <Route path="/" element={<DashboardPage />} />
              <Route path="/accounts" element={<AccountsPage />} />
              <Route path="/transactions" element={<TransactionsPage />} />
              <Route path="/budget" element={<BudgetPage />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/goals" element={<GoalsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Route>
          </Routes>
        </Suspense>
      </HashRouter>
      <Toaster position="bottom-left" theme={theme} richColors />
    </>
  );
}

export default App;
