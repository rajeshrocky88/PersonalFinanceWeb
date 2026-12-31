import { lazy, Suspense, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { addMonths, format, parseISO, subMonths } from 'date-fns';
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Sparkles,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useFinanceStore } from '@/store/useFinanceStore';
import {
  getEffectiveTransactionType,
  getTransactionFlowDirection,
} from '@/types/finance';
import {
  computeDailySpendingSeries,
  computeMoMComparison,
  computeMonthlySummary,
  computeNetWorth,
  computeRollingMonthlySeries,
  computeYoYComparison,
} from '@/utils/calculations';
import {
  formatCurrency,
  formatDateDisplay,
  formatMonthLabel,
  formatPercent,
  formatShortMonthLabel,
} from '@/utils/formatters';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Money } from '@/components/ui/Money';
import { CategoryIcon } from '@/components/ui/CategoryIcon';

const YearReviewModal = lazy(() =>
  import('@/components/dashboard/YearReviewModal').then((m) => ({
    default: m.YearReviewModal,
  })),
);

const FinanceCopilotDrawer = lazy(() =>
  import('@/components/dashboard/FinanceCopilotDrawer').then((m) => ({
    default: m.FinanceCopilotDrawer,
  })),
);

export function DashboardPage() {
  const navigate = useNavigate();
  const data = useFinanceStore((s) => s.data);
  const selectedMonth = useFinanceStore((s) => s.selectedMonth);
  const setSelectedMonth = useFinanceStore((s) => s.setSelectedMonth);
  const logRecurringRule = useFinanceStore((s) => s.logRecurringRule);
  const privacyMode = useFinanceStore((s) => s.privacyMode);
  const aiEnabled = useFinanceStore((s) => s.aiEnabled);

  const [trendMode, setTrendMode] = useState<'monthly' | 'daily'>('monthly');
  const [yearReviewOpen, setYearReviewOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const currency = data.metadata.currency;
  const isDecember = selectedMonth.endsWith('-12');
  const selectedYear = Number(selectedMonth.slice(0, 4));

  const netWorth = useMemo(() => computeNetWorth(data.accounts), [data.accounts]);
  const summary = useMemo(
    () => computeMonthlySummary(data, selectedMonth),
    [data, selectedMonth],
  );
  const mom = useMemo(
    () => computeMoMComparison(data, selectedMonth),
    [data, selectedMonth],
  );
  const yoy = useMemo(
    () => computeYoYComparison(data, selectedMonth),
    [data, selectedMonth],
  );
  const dailySeries = useMemo(
    () => computeDailySpendingSeries(data, selectedMonth),
    [data, selectedMonth],
  );
  const monthlySeries = useMemo(
    () => computeRollingMonthlySeries(data, selectedMonth, 12),
    [data, selectedMonth],
  );

  const categoryMap = useMemo(
    () => new Map(data.categories.filter((c) => !c.isDeleted).map((c) => [c.id, c])),
    [data.categories],
  );

  const topBudgetItems = useMemo(
    () =>
      summary.allBudgetItems
        .filter((i) => i.budgeted > 0 || i.netSpent > 0)
        .sort((a, b) => b.percentUsed - a.percentUsed)
        .slice(0, 6),
    [summary.allBudgetItems],
  );

  const upcomingRecurring = useMemo(
    () =>
      (data.recurringRules ?? [])
        .filter((r) => !r.isDeleted && r.isActive)
        .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate))
        .slice(0, 4),
    [data.recurringRules],
  );

  const recentTransactions = useMemo(
    () =>
      data.transactions
        .filter((t) => !t.isDeleted)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 6),
    [data.transactions],
  );

  const needsReviewCount = useMemo(
    () => data.transactions.filter((t) => !t.isDeleted && !t.reviewed).length,
    [data.transactions],
  );

  const shiftMonth = (delta: number) => {
    const d = parseISO(`${selectedMonth}-01`);
    setSelectedMonth(format(delta > 0 ? addMonths(d, 1) : subMonths(d, 1), 'yyyy-MM'));
  };

  const momComparisonChartData = [
    { name: formatShortMonthLabel(mom.previousMonth), spending: mom.previousSpending },
    { name: formatShortMonthLabel(mom.currentMonth), spending: mom.currentSpending },
  ];

  const yoyComparisonChartData = [
    { name: formatShortMonthLabel(yoy.previousMonth), spending: yoy.previousSpending },
    { name: formatShortMonthLabel(yoy.currentMonth), spending: yoy.currentSpending },
  ];

  return (
    <div className="space-y-6">
      {/* Month Navigator */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            onClick={() => shiftMonth(-1)}
            aria-label="Previous month"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-[150px] text-center font-display text-base font-bold">
            {formatMonthLabel(selectedMonth)}
          </div>
          <Button
            variant="outline"
            size="icon"
            onClick={() => shiftMonth(1)}
            aria-label="Next month"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCopilotOpen(true)}
            className="group relative inline-flex rounded-full p-[1.5px] ai-copilot-btn-ring shadow-sm transition-all duration-300 hover:scale-[1.02] hover:shadow-lg hover:shadow-violet-500/25 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 cursor-pointer"
            aria-label="Open Personal Finance Copilot"
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -inset-0.5 rounded-full ai-copilot-btn-ring opacity-35 blur-md transition-opacity duration-300 group-hover:opacity-70"
            />
            <span className="relative inline-flex items-center gap-2 overflow-hidden rounded-full bg-slate-950 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-white dark:bg-slate-950/95">
              <span
                aria-hidden="true"
                className="ai-copilot-btn-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/2 -translate-x-[140%] bg-gradient-to-r from-transparent via-white/25 to-transparent"
              />
              <Sparkles className="h-3.5 w-3.5 text-violet-300 transition-transform duration-300 group-hover:rotate-12 group-hover:scale-110" />
              <span className="bg-gradient-to-r from-white via-violet-100 to-cyan-200 bg-clip-text text-transparent">
                Ask AI
              </span>
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  aiEnabled
                    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                    : 'bg-cyan-400/80'
                }`}
              />
            </span>
          </button>

          {isDecember && (
            <Button
              size="sm"
              onClick={() => setYearReviewOpen(true)}
              className="bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm hover:from-indigo-700 hover:to-violet-700"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Your {selectedYear} Year Review
            </Button>
          )}

          {needsReviewCount > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/transactions?status=needs_review')}
              className="border-amber-300 bg-amber-50/70 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {needsReviewCount} transactions need review
            </Button>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Net Worth
          </div>
          <div className="mt-1.5 font-display text-xl font-bold text-slate-900 dark:text-slate-100">
            <Money amount={netWorth.netWorth} />
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            Assets <Money amount={netWorth.totalAssets} compact /> · Debt{' '}
            <Money amount={netWorth.totalLiabilities} compact />
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Monthly Income
          </div>
          <div className="mt-1.5 font-display text-xl font-bold text-emerald-600 dark:text-emerald-400">
            <Money amount={summary.totalIncome} />
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            MoM: {formatPercent(mom.incomePercentChange, true)}
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Monthly Spending
          </div>
          <div className="mt-1.5 font-display text-xl font-bold text-slate-900 dark:text-slate-100">
            <Money amount={summary.totalSpending} />
          </div>
          <div className="mt-1 flex items-center gap-1 text-[11px]">
            <span
              className={
                mom.spendingDiff <= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }
            >
              {formatPercent(mom.spendingPercentChange, true)} MoM
            </span>
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Net Cash Flow
          </div>
          <div
            className={`mt-1.5 font-display text-xl font-bold ${
              summary.netSavings >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            <Money amount={summary.netSavings} showSign />
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Savings Rate: {summary.savingsRate.toFixed(1)}%
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Remaining Budget
          </div>
          <div
            className={`mt-1.5 font-display text-xl font-bold ${
              summary.remainingBudget >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            <Money amount={summary.remainingBudget} />
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            of <Money amount={summary.totalBudgeted} compact /> budgeted
          </div>
        </Card>
      </div>

      {/* Spending Trend Chart */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="text-base">
              {trendMode === 'monthly'
                ? '12-Month Spending & Income Trend'
                : `Daily Cumulative Spending — ${formatMonthLabel(selectedMonth)}`}
            </CardTitle>
          </div>
          <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setTrendMode('monthly')}
              className={`rounded-md px-3 py-1 font-medium transition cursor-pointer ${
                trendMode === 'monthly'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-500'
              }`}
            >
              12 Months
            </button>
            <button
              type="button"
              onClick={() => setTrendMode('daily')}
              className={`rounded-md px-3 py-1 font-medium transition cursor-pointer ${
                trendMode === 'daily'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-500'
              }`}
            >
              Daily
            </button>
          </div>
        </CardHeader>
        <CardContent className="min-w-0">
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {trendMode === 'monthly' ? (
                <AreaChart data={monthlySeries}>
                  <defs>
                    <linearGradient id="spendGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563EB" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#2563EB" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="incGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10B981" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#10B981" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.18} />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    stroke="#94a3b8"
                    tickFormatter={(v: number) =>
                      privacyMode ? '••' : formatCurrency(v, currency, true)
                    }
                  />
                  <Tooltip
                    formatter={(value: number) =>
                      privacyMode ? '••••••' : formatCurrency(value, currency)
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey="income"
                    name="Income"
                    stroke="#10B981"
                    strokeWidth={2}
                    fill="url(#incGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="spending"
                    name="Spending"
                    stroke="#2563EB"
                    strokeWidth={2.5}
                    fill="url(#spendGrad)"
                  />
                </AreaChart>
              ) : (
                <AreaChart data={dailySeries}>
                  <defs>
                    <linearGradient id="dailyGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563EB" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#2563EB" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.18} />
                  <XAxis dataKey="dayLabel" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    stroke="#94a3b8"
                    tickFormatter={(v: number) =>
                      privacyMode ? '••' : formatCurrency(v, currency, true)
                    }
                  />
                  <Tooltip
                    formatter={(value: number) =>
                      privacyMode ? '••••••' : formatCurrency(value, currency)
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey="cumulativeSpend"
                    name="Cumulative Spend"
                    stroke="#2563EB"
                    strokeWidth={2.5}
                    fill="url(#dailyGrad)"
                  />
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* MoM & YoY Period Comparisons */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {[
          {
            title: 'Month-over-Month (MoM)',
            subtitle: `${formatMonthLabel(mom.currentMonth)} vs ${formatMonthLabel(mom.previousMonth)}`,
            comp: mom,
            chartData: momComparisonChartData,
          },
          {
            title: 'Year-over-Year (YoY)',
            subtitle: `${formatMonthLabel(yoy.currentMonth)} vs ${formatMonthLabel(yoy.previousMonth)}`,
            comp: yoy,
            chartData: yoyComparisonChartData,
          },
        ].map(({ title, subtitle, comp, chartData }) => {
          const isLowerSpend = comp.spendingDiff <= 0;
          return (
            <Card key={title}>
              <CardHeader>
                <div>
                  <CardTitle className="text-base">{title}</CardTitle>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
                </div>
                <Badge variant={isLowerSpend ? 'success' : 'danger'}>
                  {isLowerSpend ? (
                    <ArrowDownRight className="h-3.5 w-3.5" />
                  ) : (
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  )}
                  {formatPercent(comp.spendingPercentChange, true)}
                </Badge>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-center">
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Current Month</span>
                    <strong className="text-slate-900 dark:text-slate-100">
                      <Money amount={comp.currentSpending} />
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Comparison Month</span>
                    <strong className="text-slate-700 dark:text-slate-300">
                      <Money amount={comp.previousSpending} />
                    </strong>
                  </div>
                  <div className="flex justify-between border-t border-slate-100 pt-2 dark:border-slate-800">
                    <span className="text-slate-500">Difference</span>
                    <strong
                      className={
                        isLowerSpend
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }
                    >
                      <Money amount={comp.spendingDiff} showSign />
                    </strong>
                  </div>
                </div>
                <div className="h-28 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                      <Tooltip
                        formatter={(v: number) =>
                          privacyMode ? '••••••' : formatCurrency(v, currency)
                        }
                      />
                      <Bar dataKey="spending" fill="#2563EB" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Bottom Grid: Budget Progress + Recurring + Recent */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Budget Tracking Widget */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Budget Tracking</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => navigate('/budget')}>
              View All
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {topBudgetItems.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">
                No budget activity yet for {formatMonthLabel(selectedMonth)}.
              </p>
            ) : (
              topBudgetItems.map((item) => {
                const barColor =
                  item.status === 'over'
                    ? 'bg-rose-500'
                    : item.status === 'warning'
                      ? 'bg-amber-500'
                      : 'bg-emerald-500';
                return (
                  <div key={item.category.id} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                        <span
                          className="flex h-5 w-5 items-center justify-center rounded text-white"
                          style={{ backgroundColor: item.category.color }}
                        >
                          <CategoryIcon name={item.category.icon} className="h-3 w-3" />
                        </span>
                        {item.category.name}
                      </div>
                      <div className="text-slate-500">
                        <strong className="text-slate-900 dark:text-slate-100">
                          <Money amount={item.netSpent} />
                        </strong>{' '}
                        / <Money amount={item.budgeted} />
                      </div>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className={`h-full rounded-full ${barColor}`}
                        style={{ width: `${Math.min(100, item.percentUsed)}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Upcoming Bills & Recent Transactions */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <CalendarClock className="h-4 w-4 text-blue-500" />
                Upcoming Recurring
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {upcomingRecurring.length === 0 ? (
                <p className="text-xs text-slate-400">No recurring rules configured.</p>
              ) : (
                upcomingRecurring.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800/60"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                        {rule.merchant}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Due {formatDateDisplay(rule.nextDueDate)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">
                        <Money amount={rule.amount} />
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-[11px]"
                        onClick={() => logRecurringRule(rule.id)}
                      >
                        Log
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Recent Transactions</CardTitle>
              <Button variant="ghost" size="sm" onClick={() => navigate('/transactions')}>
                All
              </Button>
            </CardHeader>
            <CardContent className="space-y-2">
              {recentTransactions.map((tx) => {
                const cat = categoryMap.get(tx.categoryId);
                const effType = getEffectiveTransactionType(tx, cat);
                const flow = getTransactionFlowDirection(tx);
                return (
                  <div
                    key={tx.id}
                    className="flex items-center justify-between gap-2 py-1 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                        {tx.merchant}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {formatDateDisplay(tx.date)} · {cat?.name ?? 'Uncategorized'}
                      </div>
                    </div>
                    <span
                      className={`font-semibold ${
                        effType === 'transfer'
                          ? 'text-blue-600 dark:text-blue-400'
                          : flow === 'credit'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      <Money
                        amount={flow === 'credit' ? tx.amount : -tx.amount}
                        showSign
                      />
                    </span>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>
      </div>

      <Suspense fallback={null}>
        {yearReviewOpen && isDecember && (
          <YearReviewModal
            open={yearReviewOpen && isDecember}
            onOpenChange={setYearReviewOpen}
            year={selectedYear}
          />
        )}
      </Suspense>

      <Suspense fallback={null}>
        <FinanceCopilotDrawer
          open={copilotOpen}
          onClose={() => setCopilotOpen(false)}
        />
      </Suspense>
    </div>
  );
}
