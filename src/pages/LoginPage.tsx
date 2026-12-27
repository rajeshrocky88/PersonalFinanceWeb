import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  HardDrive,
  Loader2,
  Moon,
  ShieldCheck,
  Smartphone,
  Sun,
} from 'lucide-react';
import { useFinanceStore } from '@/store/useFinanceStore';
import { isTokenValid, preloadGis } from '@/services/googleDrive';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';

function GoogleLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.14 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.02A7.2 7.2 0 0 1 4.65 12c0-.7.13-1.38.38-2.02V6.84H1.03A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.03 5.16l4-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.04 2.86 1.03 6.84l4 3.14C6.01 6.94 8.76 4.75 12 4.75Z"
      />
    </svg>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const theme = useFinanceStore((s) => s.theme);
  const toggleTheme = useFinanceStore((s) => s.toggleTheme);
  const connectGoogleDrive = useFinanceStore((s) => s.connectGoogleDrive);
  const completeOnboarding = useFinanceStore((s) => s.completeOnboarding);
  const accessToken = useFinanceStore((s) => s.accessToken);
  const tokenExpiresAt = useFinanceStore((s) => s.tokenExpiresAt);
  const syncMeta = useFinanceStore((s) => s.syncMeta);
  const syncStatus = useFinanceStore((s) => s.syncStatus);
  const syncError = useFinanceStore((s) => s.syncError);
  const hasActiveSession = isTokenValid(accessToken, tokenExpiresAt);
  const hasLinkedAccount = hasActiveSession || Boolean(syncMeta.userEmail || syncMeta.fileId);

  const [isConnecting, setIsConnecting] = useState(false);

  useEffect(() => {
    preloadGis();
  }, []);

  const handleGoogleSignIn = async () => {
    setIsConnecting(true);
    try {
      const ok = await connectGoogleDrive({ silentErrorToast: true });
      if (ok) {
        navigate('/', { replace: true });
      }
    } finally {
      setIsConnecting(false);
    }
  };

  const handleOpenApp = () => {
    completeOnboarding();
    navigate('/', { replace: true });
  };

  return (
    <div className="relative flex min-h-screen flex-col justify-center bg-slate-50 px-4 py-10 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Theme Toggle */}
      <div className="absolute top-5 right-5">
        <Button
          variant="outline"
          size="icon"
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          aria-label="Toggle theme"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </Button>
      </div>

      <div className="mx-auto grid w-full max-w-5xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
        {/* Left Value Proposition */}
        <div className="space-y-6 lg:col-span-6">
          <div className="inline-flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-600 font-display text-xl font-bold text-white shadow-sm">
              P
            </div>
            <div>
              <div className="font-display text-xl font-bold tracking-tight">Personal Finance</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Finance Tracker
              </div>
            </div>
          </div>

          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl dark:text-slate-100">
            Your personal finances, privately synced with Google Drive.
          </h1>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            Track accounts, daily transactions, monthly budgets, and spending trends in one clean
            workspace. Your financial data stays securely in your own Google Drive—never on
            third-party servers.
          </p>

          <div className="space-y-3 pt-2">
            {[
              {
                icon: ShieldCheck,
                title: 'Private by Design',
                desc: 'Only accesses the dedicated data file it creates in your Google Drive.',
              },
              {
                icon: Smartphone,
                title: 'Seamless Multi-Device Sync',
                desc: 'Keeps your accounts, budgets, and transactions safely merged across devices.',
              },
              {
                icon: HardDrive,
                title: 'Fast & Offline-Ready',
                desc: 'Instant responsiveness with automatic background sync whenever you are online.',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {item.desc}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Sign-In Card */}
        <div className="lg:col-span-6">
          <Card className="p-6 sm:p-8 shadow-lg">
            <div className="space-y-5">
              <div>
                <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
                  Welcome to Personal Finance
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Sign in with your Google account to access your personal finance workspace.
                </p>
              </div>

              {hasLinkedAccount && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs dark:border-emerald-900/50 dark:bg-emerald-950/40">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {syncMeta.userPicture ? (
                      <img
                        src={syncMeta.userPicture}
                        alt={syncMeta.userName ?? syncMeta.userEmail ?? 'Google Account'}
                        referrerPolicy="no-referrer"
                        className="h-8 w-8 rounded-full"
                      />
                    ) : (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-emerald-900 dark:text-emerald-200">
                        {hasActiveSession ? 'Signed in as ' : 'Linked account: '}
                        {syncMeta.userEmail ?? 'Google Account'}
                      </div>
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                        {hasActiveSession
                          ? 'Google Drive connected & active'
                          : 'Saved locally — sign in to sync with Google Drive'}
                      </div>
                    </div>
                  </div>
                  <Button size="sm" variant="primary" onClick={handleOpenApp}>
                    Open App
                  </Button>
                </div>
              )}

              <Button
                size="lg"
                variant="outline"
                className="w-full h-11 border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                onClick={() => void handleGoogleSignIn()}
                disabled={isConnecting || syncStatus === 'syncing'}
              >
                {isConnecting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <GoogleLogo />
                )}
                <span>
                  {isConnecting
                    ? 'Connecting to Google Drive...'
                    : hasActiveSession
                      ? 'Switch Google Account'
                      : 'Sign in with Google'}
                </span>
              </Button>

              {syncError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
                  {syncError}
                </div>
              )}

              <p className="text-center text-[11px] text-slate-400 dark:text-slate-500">
                Your data is stored privately in your Google Drive account.
              </p>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
