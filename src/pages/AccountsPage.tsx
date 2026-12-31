import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Banknote,
  Building2,
  CreditCard,
  Landmark,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useFinanceStore } from '@/store/useFinanceStore';
import { Account, AccountType, isLiabilityAccount } from '@/types/finance';
import { computeInvestmentPerformance, computeNetWorth } from '@/utils/calculations';
import { formatPercent, formatRelativeTime } from '@/utils/formatters';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Money } from '@/components/ui/Money';
import { AccountFormModal } from '@/components/accounts/AccountFormModal';
import { PayCreditCardModal } from '@/components/accounts/PayCreditCardModal';
import { ReconcileModal } from '@/components/accounts/ReconcileModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

const TYPE_META: Record<
  AccountType,
  { label: string; icon: typeof Wallet; colorClass: string }
> = {
  checking: {
    label: 'Checking',
    icon: Landmark,
    colorClass: 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400',
  },
  savings: {
    label: 'Savings',
    icon: Building2,
    colorClass: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400',
  },
  credit_card: {
    label: 'Credit Card',
    icon: CreditCard,
    colorClass: 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400',
  },
  investment: {
    label: 'Investment',
    icon: TrendingUp,
    colorClass: 'bg-violet-50 text-violet-600 dark:bg-violet-950/60 dark:text-violet-400',
  },
  cash: {
    label: 'Cash',
    icon: Banknote,
    colorClass: 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400',
  },
  loan: {
    label: 'Loan',
    icon: Wallet,
    colorClass: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  },
};

export function AccountsPage() {
  const rawAccounts = useFinanceStore((s) => s.data.accounts);
  const rawTransactions = useFinanceStore((s) => s.data.transactions);
  const accounts = useMemo(() => rawAccounts.filter((a) => !a.isDeleted), [rawAccounts]);
  const deleteAccount = useFinanceStore((s) => s.deleteAccount);

  const [typeFilter, setTypeFilter] = useState<'all' | AccountType>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [reconcilingAccount, setReconcilingAccount] = useState<Account | null>(null);
  const [payingCardAccount, setPayingCardAccount] = useState<Account | null>(null);
  const [pendingDeleteAccount, setPendingDeleteAccount] = useState<Account | null>(null);

  const pendingDeleteTxCount = useMemo(() => {
    if (!pendingDeleteAccount) return 0;
    return rawTransactions.filter(
      (t) => !t.isDeleted && t.accountId === pendingDeleteAccount.id,
    ).length;
  }, [rawTransactions, pendingDeleteAccount]);

  const netWorth = useMemo(() => computeNetWorth(accounts), [accounts]);

  const filteredAccounts = useMemo(
    () =>
      typeFilter === 'all'
        ? accounts
        : accounts.filter((a) => a.type === typeFilter),
    [accounts, typeFilter],
  );

  const assetPct =
    netWorth.totalAssets + netWorth.totalLiabilities > 0
      ? (netWorth.totalAssets / (netWorth.totalAssets + netWorth.totalLiabilities)) * 100
      : 100;

  return (
    <div className="space-y-6">
      {/* Net Worth Summary */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Net Worth
          </div>
          <div className="mt-2 font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            <Money amount={netWorth.netWorth} />
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-rose-200 dark:bg-rose-950">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all"
              style={{ width: `${Math.min(100, Math.max(0, assetPct))}%` }}
            />
          </div>
        </Card>

        <Card className="p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Total Assets
          </div>
          <div className="mt-2 font-display text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            <Money amount={netWorth.totalAssets} />
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {(() => {
              const count = accounts.filter((a) => !isLiabilityAccount(a.type)).length;
              return `${count} ${count === 1 ? 'asset account' : 'asset accounts'}`;
            })()}
          </div>
        </Card>

        <Card className="p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Total Liabilities
          </div>
          <div className="mt-2 font-display text-2xl font-bold text-rose-600 dark:text-rose-400">
            <Money amount={netWorth.totalLiabilities} />
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {(() => {
              const count = accounts.filter((a) => isLiabilityAccount(a.type)).length;
              return `${count} ${count === 1 ? 'credit / loan account' : 'credit / loan accounts'}`;
            })()}
          </div>
        </Card>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'checking', 'savings', 'credit_card', 'investment', 'cash', 'loan'] as const).map(
            (t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  typeFilter === t
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-300'
                }`}
              >
                {t === 'all' ? 'All Accounts' : TYPE_META[t].label}
              </button>
            ),
          )}
        </div>

        <Button
          onClick={() => {
            setEditingAccount(null);
            setFormOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          Add Account
        </Button>
      </div>

      {/* Account Cards */}
      {filteredAccounts.length === 0 ? (
        <Card className="p-10 text-center">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No accounts found. Add your first checking, savings, or credit card account.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredAccounts.map((acc) => {
            const meta = TYPE_META[acc.type];
            const Icon = meta.icon;
            const liability = isLiabilityAccount(acc.type);
            const invPerf = computeInvestmentPerformance(acc);

            return (
              <Card key={acc.id} className="flex flex-col justify-between transition hover:shadow-md">
                <CardContent className="pt-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-10 w-10 items-center justify-center rounded-xl ${meta.colorClass}`}
                      >
                        <Icon className="h-5 w-5" />
                      </div>
                      <div>
                        <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                          {acc.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {acc.institution || meta.label}
                        </p>
                      </div>
                    </div>
                    <Badge variant={liability ? 'danger' : 'neutral'}>{meta.label}</Badge>
                  </div>

                  <div className="mt-5">
                    <div className="text-[11px] uppercase tracking-wider text-slate-400">
                      {liability
                        ? 'Balance Owed'
                        : acc.type === 'investment'
                          ? 'Current Account Value'
                          : 'Current Balance'}
                    </div>
                    <div
                      className={`mt-1 font-display text-2xl font-bold ${
                        liability
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      <Money amount={acc.balance} />
                    </div>
                    {invPerf ? (
                      <div className="mt-2.5 flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs dark:bg-slate-800/60">
                        <span className="text-slate-500 dark:text-slate-400">
                          Invested: <Money amount={invPerf.investedAmount} />
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 font-semibold tabular-nums ${
                            invPerf.gainLoss > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : invPerf.gainLoss < 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {invPerf.gainLoss > 0 ? (
                            <TrendingUp className="h-3.5 w-3.5" />
                          ) : invPerf.gainLoss < 0 ? (
                            <TrendingDown className="h-3.5 w-3.5" />
                          ) : null}
                          <Money amount={invPerf.gainLoss} showSign />
                          {invPerf.gainLossPercent !== null && (
                            <span>({formatPercent(invPerf.gainLossPercent, true)})</span>
                          )}
                        </span>
                      </div>
                    ) : acc.type === 'investment' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingAccount(acc);
                          setFormOpen(true);
                        }}
                        className="mt-2 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400 cursor-pointer"
                      >
                        + Add original investment amount
                      </button>
                    ) : null}
                    <div className="mt-1.5 text-[11px] text-slate-400">
                      Updated {formatRelativeTime(acc.updatedAt)}
                    </div>
                  </div>
                </CardContent>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-5 py-3 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {acc.type === 'credit_card' && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setPayingCardAccount(acc)}
                        className="whitespace-nowrap border-blue-200 text-blue-700 hover:bg-blue-50 dark:border-blue-900/60 dark:text-blue-300 dark:hover:bg-blue-950/50"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" />
                        Pay Bill
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setReconcilingAccount(acc)}
                      className="whitespace-nowrap"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Update Balance
                    </Button>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setEditingAccount(acc);
                        setFormOpen(true);
                      }}
                      aria-label="Edit account"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setPendingDeleteAccount(acc)}
                      aria-label="Delete account"
                      className="text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <AccountFormModal
        open={formOpen}
        onOpenChange={setFormOpen}
        editingAccount={editingAccount}
      />

      <ReconcileModal
        account={reconcilingAccount}
        onClose={() => setReconcilingAccount(null)}
      />

      <PayCreditCardModal
        account={payingCardAccount}
        onClose={() => setPayingCardAccount(null)}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteAccount)}
        onOpenChange={(o) => !o && setPendingDeleteAccount(null)}
        title={`Delete "${pendingDeleteAccount?.name ?? ''}"?`}
        description={
          pendingDeleteTxCount > 0
            ? `This will remove the account and its ${pendingDeleteTxCount} linked transaction${
                pendingDeleteTxCount === 1 ? '' : 's'
              } from your ledger and reports.`
            : 'This account has no linked transactions and will be removed.'
        }
        confirmLabel="Delete Account"
        onConfirm={() => {
          if (pendingDeleteAccount) {
            deleteAccount(pendingDeleteAccount.id);
          }
        }}
      />
    </div>
  );
}
