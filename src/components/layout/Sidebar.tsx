import { useMemo, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ArrowLeftRight,
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  LayoutDashboard,
  LogOut,
  PieChart,
  Plus,
  Settings,
  SlidersHorizontal,
  Target,
  Wallet,
} from 'lucide-react';
import { useFinanceStore } from '@/store/useFinanceStore';
import { isTokenValid } from '@/services/googleDrive';
import { cn } from '@/utils/cn';
import { CreateProfileModal } from '@/components/profiles/CreateProfileModal';
import { ProfileManagerModal } from '@/components/profiles/ProfileManagerModal';
import { SignOutConfirmDialog } from '@/components/layout/SignOutConfirmDialog';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/accounts', label: 'Accounts', icon: Wallet },
  { to: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
  { to: '/budget', label: 'Budget', icon: PieChart },
  { to: '/reports', label: 'Reports', icon: BarChart3 },
  { to: '/goals', label: 'Goals', icon: Target },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function Sidebar() {
  const navigate = useNavigate();
  const collapsed = useFinanceStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useFinanceStore((s) => s.toggleSidebar);
  const accessToken = useFinanceStore((s) => s.accessToken);
  const tokenExpiresAt = useFinanceStore((s) => s.tokenExpiresAt);
  const syncMeta = useFinanceStore((s) => s.syncMeta);
  const disconnectGoogleDrive = useFinanceStore((s) => s.disconnectGoogleDrive);
  const getUnsyncedProfiles = useFinanceStore((s) => s.getUnsyncedProfiles);
  const profilesRegistry = useFinanceStore((s) => s.profilesRegistry);
  const activeProfileId = useFinanceStore((s) => s.activeProfileId);
  const switchProfile = useFinanceStore((s) => s.switchProfile);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [managerModalOpen, setManagerModalOpen] = useState(false);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [unsyncedOnSignOut, setUnsyncedOnSignOut] = useState<
    Array<{ id: string; name: string; currency: string }>
  >([]);

  const handleSignOutClick = async () => {
    const unsynced = await getUnsyncedProfiles();
    if (unsynced.length > 0) {
      setUnsyncedOnSignOut(unsynced);
      setSignOutConfirmOpen(true);
      return;
    }
    await disconnectGoogleDrive(true);
    navigate('/login');
  };

  const activeProfiles = useMemo(
    () => profilesRegistry.profiles.filter((p) => !p.isDeleted),
    [profilesRegistry.profiles],
  );
  const activeProfile =
    activeProfiles.find((p) => p.id === activeProfileId) ?? activeProfiles[0];

  const hasActiveSession = isTokenValid(accessToken, tokenExpiresAt);
  const profileDisplayName = activeProfile?.name || 'Primary';
  const profileCurrency = activeProfile?.currency || 'USD';
  const profileColor = activeProfile?.color || '#2563EB';
  const avatarInitial = profileDisplayName[0]?.toUpperCase() || 'P';
  const needsReviewCount = useFinanceStore(
    (s) => s.data.transactions.filter((t) => !t.isDeleted && !t.reviewed).length,
  );

  return (
    <>
      <aside
        className={cn(
          'sticky top-0 flex h-screen shrink-0 flex-col border-r border-slate-200/80 bg-white transition-all duration-200 dark:border-slate-800 dark:bg-slate-900',
          collapsed ? 'w-[72px]' : 'w-60',
        )}
      >
        <div className="flex h-16 items-center justify-between gap-1 border-b border-slate-100 px-3 dark:border-slate-800">
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                title={`${profileDisplayName} (${profileCurrency}) — Switch or manage profiles`}
                className={cn(
                  'flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1.5 text-left transition hover:bg-slate-100 dark:hover:bg-slate-800/80 cursor-pointer',
                  collapsed && 'justify-center px-0',
                )}
              >
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white shadow-xs"
                  style={{ backgroundColor: profileColor }}
                >
                  {avatarInitial}
                </div>
                {!collapsed && (
                  <>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-display text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
                        {profileDisplayName}
                      </div>
                      <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {profileCurrency} · Personal Finance
                      </div>
                    </div>
                    <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  </>
                )}
              </button>
            </DropdownMenu.Trigger>

            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="start"
                sideOffset={6}
                className="z-50 w-60 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg dark:border-slate-800 dark:bg-slate-900"
              >
                <DropdownMenu.Label className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Finance Profiles
                </DropdownMenu.Label>

                {activeProfiles.map((p) => {
                  const isActive = p.id === activeProfile?.id;
                  return (
                    <DropdownMenu.Item
                      key={p.id}
                      onSelect={() => {
                        if (!isActive) {
                          void switchProfile(p.id);
                        }
                      }}
                      className={cn(
                        'flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs outline-none cursor-pointer',
                        isActive
                          ? 'bg-blue-50 font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: p.color }}
                        />
                        <span className="truncate">{p.name}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {p.currency}
                        </span>
                        {isActive && <Check className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />}
                      </div>
                    </DropdownMenu.Item>
                  );
                })}

                <DropdownMenu.Separator className="my-1.5 h-px bg-slate-100 dark:bg-slate-800" />

                <DropdownMenu.Item
                  onSelect={() => setCreateModalOpen(true)}
                  className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-blue-600 outline-none hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/50 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Profile
                </DropdownMenu.Item>

                <DropdownMenu.Item
                  onSelect={() => setManagerModalOpen(true)}
                  className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-600 outline-none hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Manage / Rename Profiles
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>

          <button
            type="button"
            onClick={toggleSidebar}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
        </div>

      <nav className="flex-1 space-y-1 p-3">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const showBadge = item.to === '/transactions' && needsReviewCount > 0;

          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                cn(
                  'group flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/80 dark:hover:text-slate-100',
                )
              }
            >
              <div className="flex items-center gap-3 overflow-hidden">
                <Icon className="h-4 w-4 shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </div>
              {!collapsed && showBadge && (
                <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/80 dark:text-amber-400">
                  {needsReviewCount}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-slate-100 p-3 dark:border-slate-800">
        {!collapsed ? (
          <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
            {syncMeta.userEmail ? (
              <div className="flex items-center gap-2.5">
                {syncMeta.userPicture ? (
                  <img
                    src={syncMeta.userPicture}
                    alt={syncMeta.userName ?? syncMeta.userEmail}
                    referrerPolicy="no-referrer"
                    className="h-8 w-8 shrink-0 rounded-full"
                  />
                ) : (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white">
                    {(syncMeta.userName ?? syncMeta.userEmail)[0]?.toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {syncMeta.userName || syncMeta.userEmail}
                  </div>
                  <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {syncMeta.userEmail}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200">
                <span>Google Drive</span>
                <span
                  className={cn(
                    'h-2 w-2 rounded-full',
                    hasActiveSession ? 'bg-emerald-500' : 'bg-amber-500',
                  )}
                />
              </div>
            )}
            <div className="mt-2.5 flex items-center justify-between border-t border-slate-200/70 pt-2 dark:border-slate-700/70">
              <button
                type="button"
                onClick={() => navigate('/login')}
                className="text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400 cursor-pointer"
              >
                {syncMeta.userEmail ? 'Switch Account' : 'Sign in'}
              </button>
              <button
                type="button"
                onClick={() => void handleSignOutClick()}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400 cursor-pointer"
                title="Sign out"
              >
                <LogOut className="h-3 w-3" />
                Sign Out
              </button>
            </div>
          </div>
        ) : (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => navigate('/login')}
              title={
                syncMeta.userEmail
                  ? `Signed in as ${syncMeta.userEmail}`
                  : 'Sign in with Google'
              }
              className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 cursor-pointer"
            >
              <span
                className={cn(
                  'h-2.5 w-2.5 rounded-full',
                  hasActiveSession
                    ? 'bg-emerald-500'
                    : syncMeta.userEmail
                      ? 'bg-amber-500'
                      : 'bg-slate-400',
                )}
              />
            </button>
          </div>
        )}
      </div>
    </aside>

    <CreateProfileModal
      open={createModalOpen}
      onOpenChange={setCreateModalOpen}
    />
    <ProfileManagerModal
      open={managerModalOpen}
      onOpenChange={setManagerModalOpen}
      onOpenCreate={() => setCreateModalOpen(true)}
    />
    <SignOutConfirmDialog
      open={signOutConfirmOpen}
      onOpenChange={setSignOutConfirmOpen}
      unsyncedProfiles={unsyncedOnSignOut}
      onSignedOut={() => navigate('/login')}
    />
  </>
  );
}
