import {
  addMonths,
  addQuarters,
  addWeeks,
  addYears,
  eachDayOfInterval,
  endOfMonth,
  format,
  parseISO,
  startOfMonth,
  subMonths,
  subYears,
} from 'date-fns';
import {
  Account,
  AccountType,
  BudgetGroup,
  Category,
  FinanceDatabase,
  FlowDirection,
  getTransactionFlowDirection,
  isLiabilityAccount,
  RecurringFrequency,
  Transaction,
  TransactionType,
} from '@/types/finance';

export function roundCurrency(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Liability convention:
 * - Asset accounts (checking, savings, cash, investment): credit (+), debit (-)
 * - Liability accounts (credit_card, loan): debit (+ owed), credit (- owed)
 */
export function computeAccountBalanceDelta(
  accountType: AccountType,
  txType: TransactionType,
  amount: number,
  transferDirection?: FlowDirection | null,
): number {
  const flow: FlowDirection =
    txType === 'transfer'
      ? transferDirection === 'credit'
        ? 'credit'
        : 'debit'
      : txType;
  const abs = Math.abs(amount);
  if (isLiabilityAccount(accountType)) {
    return flow === 'debit' ? roundCurrency(abs) : roundCurrency(-abs);
  }
  return flow === 'credit' ? roundCurrency(abs) : roundCurrency(-abs);
}

export interface InvestmentPerformance {
  investedAmount: number;
  currentValue: number;
  gainLoss: number;
  gainLossPercent: number | null;
}

export function computeInvestmentPerformance(
  account: Pick<Account, 'type' | 'balance' | 'investedAmount'>,
): InvestmentPerformance | null {
  if (
    account.type !== 'investment' ||
    account.investedAmount === null ||
    account.investedAmount === undefined ||
    !Number.isFinite(account.investedAmount)
  ) {
    return null;
  }
  const investedAmount = roundCurrency(account.investedAmount);
  const currentValue = roundCurrency(account.balance);
  const gainLoss = roundCurrency(currentValue - investedAmount);
  const gainLossPercent =
    investedAmount > 0 ? roundCurrency((gainLoss / investedAmount) * 100) : null;
  return {
    investedAmount,
    currentValue,
    gainLoss,
    gainLossPercent,
  };
}

export interface NetWorthSummary {
  totalAssets: number;
  totalLiabilities: number;
  netWorth: number;
}

export function computeNetWorth(accounts: Account[]): NetWorthSummary {
  let totalAssets = 0;
  let totalLiabilities = 0;

  for (const acc of accounts) {
    if (acc.isDeleted) continue;
    if (isLiabilityAccount(acc.type)) {
      totalLiabilities += acc.balance;
    } else {
      totalAssets += acc.balance;
    }
  }

  totalAssets = roundCurrency(totalAssets);
  totalLiabilities = roundCurrency(totalLiabilities);
  return {
    totalAssets,
    totalLiabilities,
    netWorth: roundCurrency(totalAssets - totalLiabilities),
  };
}

export interface CategoryNetSpentResult {
  netSpent: number;
  grossDebits: number;
  refunds: number;
  count: number;
}

export function computeCategoryNetSpent(
  transactions: Transaction[],
  categoryId: string,
  startDate: string,
  endDate: string,
  includePending = true,
  categoryType: Category['type'] = 'expense',
): CategoryNetSpentResult {
  if (categoryType === 'transfer') {
    return { netSpent: 0, grossDebits: 0, refunds: 0, count: 0 };
  }
  let grossDebits = 0;
  let refunds = 0;
  let count = 0;

  for (const tx of transactions) {
    if (tx.isDeleted) continue;
    if (tx.type === 'transfer') continue;
    if (!includePending && tx.pending) continue;
    if (tx.categoryId !== categoryId) continue;
    if (tx.date < startDate || tx.date > endDate) continue;

    count++;
    if (getTransactionFlowDirection(tx) === 'debit') {
      grossDebits += tx.amount;
    } else {
      refunds += tx.amount;
    }
  }

  grossDebits = roundCurrency(grossDebits);
  refunds = roundCurrency(refunds);
  return {
    netSpent: roundCurrency(grossDebits - refunds),
    grossDebits,
    refunds,
    count,
  };
}

export interface BudgetCategoryItem {
  category: Category;
  budgetId: string | null;
  budgeted: number;
  netSpent: number;
  grossDebits: number;
  refunds: number;
  remaining: number;
  percentUsed: number;
  status: 'ok' | 'warning' | 'over';
}

export interface BudgetGroupSummary {
  group: BudgetGroup;
  label: string;
  items: BudgetCategoryItem[];
  totalBudgeted: number;
  totalSpent: number;
  totalRemaining: number;
  percentUsed: number;
}

export interface MonthlySummary {
  month: string;
  totalIncome: number;
  totalSpending: number;
  netSavings: number;
  savingsRate: number;
  totalBudgeted: number;
  remainingBudget: number;
  budgetGroups: Record<BudgetGroup, BudgetGroupSummary>;
  allBudgetItems: BudgetCategoryItem[];
  categorySpendMap: Record<string, number>;
}

const GROUP_LABELS: Record<BudgetGroup, string> = {
  fixed: 'Fixed',
  flexible: 'Flexible',
  non_monthly: 'Non-Monthly',
};

export function getMonthDateRange(monthKey: string): { startDate: string; endDate: string } {
  const start = startOfMonth(parseISO(`${monthKey}-01`));
  const end = endOfMonth(start);
  return {
    startDate: format(start, 'yyyy-MM-dd'),
    endDate: format(end, 'yyyy-MM-dd'),
  };
}

export function computeMonthlySummary(
  data: FinanceDatabase,
  monthKey: string,
  includePending = true,
): MonthlySummary {
  const { startDate, endDate } = getMonthDateRange(monthKey);
  const categoryMap = new Map<string, Category>();
  for (const cat of data.categories) {
    if (!cat.isDeleted) categoryMap.set(cat.id, cat);
  }

  const budgetByCat = new Map<string, { id: string; limit: number }>();
  for (const b of data.budgets) {
    if (!b.isDeleted && b.month === monthKey) {
      budgetByCat.set(b.categoryId, { id: b.id, limit: b.limit });
    }
  }

  let totalIncome = 0;
  let totalSpending = 0;
  const catStats = new Map<string, { debits: number; credits: number }>();

  for (const tx of data.transactions) {
    if (tx.isDeleted) continue;
    if (!includePending && tx.pending) continue;
    if (tx.date < startDate || tx.date > endDate) continue;
    if (tx.type === 'transfer') continue;

    const cat = categoryMap.get(tx.categoryId);
    if (cat?.type === 'transfer') continue;

    const flow = getTransactionFlowDirection(tx);
    if (cat) {
      const entry = catStats.get(cat.id) ?? { debits: 0, credits: 0 };
      if (flow === 'debit') {
        entry.debits += tx.amount;
      } else {
        entry.credits += tx.amount;
      }
      catStats.set(cat.id, entry);
    }

    const effectiveCatType = cat ? cat.type : flow === 'credit' ? 'income' : 'expense';
    if (effectiveCatType === 'income') {
      if (flow === 'credit') {
        totalIncome += tx.amount;
      } else {
        totalIncome -= tx.amount;
      }
    } else if (effectiveCatType === 'expense') {
      if (flow === 'debit') {
        totalSpending += tx.amount;
      } else {
        totalSpending -= tx.amount;
      }
    }
  }

  totalIncome = roundCurrency(totalIncome);
  totalSpending = roundCurrency(totalSpending);
  const netSavings = roundCurrency(totalIncome - totalSpending);
  const savingsRate = totalIncome > 0 ? roundCurrency((netSavings / totalIncome) * 100) : 0;

  const budgetGroups: Record<BudgetGroup, BudgetGroupSummary> = {
    fixed: {
      group: 'fixed',
      label: GROUP_LABELS.fixed,
      items: [],
      totalBudgeted: 0,
      totalSpent: 0,
      totalRemaining: 0,
      percentUsed: 0,
    },
    flexible: {
      group: 'flexible',
      label: GROUP_LABELS.flexible,
      items: [],
      totalBudgeted: 0,
      totalSpent: 0,
      totalRemaining: 0,
      percentUsed: 0,
    },
    non_monthly: {
      group: 'non_monthly',
      label: GROUP_LABELS.non_monthly,
      items: [],
      totalBudgeted: 0,
      totalSpent: 0,
      totalRemaining: 0,
      percentUsed: 0,
    },
  };

  const categorySpendMap: Record<string, number> = {};
  const allBudgetItems: BudgetCategoryItem[] = [];

  for (const cat of categoryMap.values()) {
    if (cat.type !== 'expense') continue;
    const stats = catStats.get(cat.id) ?? { debits: 0, credits: 0 };
    const grossDebits = roundCurrency(stats.debits);
    const refunds = roundCurrency(stats.credits);
    const netSpent = roundCurrency(grossDebits - refunds);
    categorySpendMap[cat.id] = netSpent;

    const budgetInfo = budgetByCat.get(cat.id);
    const budgeted = roundCurrency(budgetInfo?.limit ?? 0);
    const remaining = roundCurrency(budgeted - netSpent);
    const percentUsed = budgeted > 0 ? roundCurrency((netSpent / budgeted) * 100) : netSpent > 0 ? 100 : 0;
    const status: BudgetCategoryItem['status'] =
      netSpent > budgeted && budgeted > 0
        ? 'over'
        : budgeted === 0 && netSpent > 0
          ? 'over'
          : percentUsed >= 80 && budgeted > 0
            ? 'warning'
            : 'ok';

    const item: BudgetCategoryItem = {
      category: cat,
      budgetId: budgetInfo?.id ?? null,
      budgeted,
      netSpent,
      grossDebits,
      refunds,
      remaining,
      percentUsed,
      status,
    };

    budgetGroups[cat.budgetGroup].items.push(item);
    allBudgetItems.push(item);
  }

  let totalBudgeted = 0;
  for (const g of Object.values(budgetGroups)) {
    g.items.sort((a, b) => b.percentUsed - a.percentUsed || b.netSpent - a.netSpent);
    g.totalBudgeted = roundCurrency(g.items.reduce((acc, i) => acc + i.budgeted, 0));
    g.totalSpent = roundCurrency(g.items.reduce((acc, i) => acc + i.netSpent, 0));
    g.totalRemaining = roundCurrency(g.totalBudgeted - g.totalSpent);
    g.percentUsed =
      g.totalBudgeted > 0 ? roundCurrency((g.totalSpent / g.totalBudgeted) * 100) : 0;
    totalBudgeted += g.totalBudgeted;
  }

  totalBudgeted = roundCurrency(totalBudgeted);
  const remainingBudget = roundCurrency(totalBudgeted - totalSpending);

  return {
    month: monthKey,
    totalIncome,
    totalSpending,
    netSavings,
    savingsRate,
    totalBudgeted,
    remainingBudget,
    budgetGroups,
    allBudgetItems,
    categorySpendMap,
  };
}

export interface PeriodMover {
  categoryId: string;
  name: string;
  color: string;
  current: number;
  previous: number;
  diff: number;
}

export interface PeriodComparison {
  currentMonth: string;
  previousMonth: string;
  currentSpending: number;
  previousSpending: number;
  spendingDiff: number;
  spendingPercentChange: number | null;
  currentIncome: number;
  previousIncome: number;
  incomeDiff: number;
  incomePercentChange: number | null;
  topMovers: PeriodMover[];
}

function buildComparison(
  data: FinanceDatabase,
  currentMonth: string,
  previousMonth: string,
): PeriodComparison {
  const cur = computeMonthlySummary(data, currentMonth);
  const prev = computeMonthlySummary(data, previousMonth);

  const spendingDiff = roundCurrency(cur.totalSpending - prev.totalSpending);
  const spendingPercentChange =
    prev.totalSpending > 0
      ? roundCurrency((spendingDiff / prev.totalSpending) * 100)
      : null;

  const incomeDiff = roundCurrency(cur.totalIncome - prev.totalIncome);
  const incomePercentChange =
    prev.totalIncome > 0
      ? roundCurrency((incomeDiff / prev.totalIncome) * 100)
      : null;

  const movers: PeriodMover[] = [];
  for (const cat of data.categories) {
    if (cat.isDeleted || cat.type !== 'expense') continue;
    const cVal = cur.categorySpendMap[cat.id] ?? 0;
    const pVal = prev.categorySpendMap[cat.id] ?? 0;
    const diff = roundCurrency(cVal - pVal);
    if (cVal > 0 || pVal > 0) {
      movers.push({
        categoryId: cat.id,
        name: cat.name,
        color: cat.color,
        current: cVal,
        previous: pVal,
        diff,
      });
    }
  }
  movers.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));

  return {
    currentMonth,
    previousMonth,
    currentSpending: cur.totalSpending,
    previousSpending: prev.totalSpending,
    spendingDiff,
    spendingPercentChange,
    currentIncome: cur.totalIncome,
    previousIncome: prev.totalIncome,
    incomeDiff,
    incomePercentChange,
    topMovers: movers.slice(0, 5),
  };
}

export function computeMoMComparison(
  data: FinanceDatabase,
  monthKey: string,
): PeriodComparison {
  const prevMonth = format(subMonths(parseISO(`${monthKey}-01`), 1), 'yyyy-MM');
  return buildComparison(data, monthKey, prevMonth);
}

export function computeYoYComparison(
  data: FinanceDatabase,
  monthKey: string,
): PeriodComparison {
  const prevYearMonth = format(subYears(parseISO(`${monthKey}-01`), 1), 'yyyy-MM');
  return buildComparison(data, monthKey, prevYearMonth);
}

export interface DailySpendPoint {
  date: string;
  dayLabel: string;
  dailySpend: number;
  cumulativeSpend: number;
}

export function computeDailySpendingSeries(
  data: FinanceDatabase,
  monthKey: string,
): DailySpendPoint[] {
  const start = startOfMonth(parseISO(`${monthKey}-01`));
  const end = endOfMonth(start);
  const days = eachDayOfInterval({ start, end });

  const catById = new Map(
    data.categories.filter((c) => !c.isDeleted).map((c) => [c.id, c]),
  );

  const dailyTotals = new Map<string, number>();
  for (const tx of data.transactions) {
    if (tx.isDeleted || tx.type === 'transfer') continue;
    const cat = catById.get(tx.categoryId);
    const flow = getTransactionFlowDirection(tx);
    if (cat) {
      if (cat.type !== 'expense') continue;
    } else if (flow !== 'debit') {
      continue;
    }
    const delta = flow === 'debit' ? tx.amount : -tx.amount;
    dailyTotals.set(tx.date, roundCurrency((dailyTotals.get(tx.date) ?? 0) + delta));
  }

  let running = 0;
  return days.map((d) => {
    const key = format(d, 'yyyy-MM-dd');
    const dailySpend = roundCurrency(dailyTotals.get(key) ?? 0);
    running = roundCurrency(running + dailySpend);
    return {
      date: key,
      dayLabel: format(d, 'MMM d'),
      dailySpend,
      cumulativeSpend: running,
    };
  });
}

export interface MonthlyTrendPoint {
  month: string;
  label: string;
  income: number;
  spending: number;
  net: number;
}

export function computeRollingMonthlySeries(
  data: FinanceDatabase,
  endMonthKey: string,
  count = 12,
): MonthlyTrendPoint[] {
  const anchor = parseISO(`${endMonthKey}-01`);
  const points: MonthlyTrendPoint[] = [];

  for (let i = count - 1; i >= 0; i--) {
    const mDate = subMonths(anchor, i);
    const mKey = format(mDate, 'yyyy-MM');
    const summary = computeMonthlySummary(data, mKey);
    points.push({
      month: mKey,
      label: format(mDate, 'MMM yy'),
      income: summary.totalIncome,
      spending: summary.totalSpending,
      net: summary.netSavings,
    });
  }

  return points;
}

export type ReportTimeframe = 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';

export interface TimeframeReport {
  timeframe: ReportTimeframe;
  rangeLabel: string;
  startDate: string;
  endDate: string;
  totalIncome: number;
  totalSpending: number;
  netSavings: number;
  savingsRate: number;
  series: MonthlyTrendPoint[];
  categoryBreakdown: Array<{
    categoryId: string;
    name: string;
    color: string;
    amount: number;
    percentage: number;
    count: number;
  }>;
}

export function getTimeframeMonths(
  timeframe: ReportTimeframe,
  anchorMonthKey: string,
): { months: string[]; rangeLabel: string } {
  const anchor = parseISO(`${anchorMonthKey}-01`);
  const year = anchor.getFullYear();
  const monthIdx = anchor.getMonth(); // 0-11

  if (timeframe === 'monthly') {
    return {
      months: [anchorMonthKey],
      rangeLabel: format(anchor, 'MMMM yyyy'),
    };
  }

  if (timeframe === 'quarterly') {
    const quarter = Math.floor(monthIdx / 3) + 1;
    const startMonth = (quarter - 1) * 3;
    const months = [0, 1, 2].map((offset) =>
      format(new Date(year, startMonth + offset, 1), 'yyyy-MM'),
    );
    return {
      months,
      rangeLabel: `Q${quarter} ${year}`,
    };
  }

  if (timeframe === 'half_yearly') {
    const half = monthIdx < 6 ? 1 : 2;
    const startMonth = half === 1 ? 0 : 6;
    const months = Array.from({ length: 6 }, (_, i) =>
      format(new Date(year, startMonth + i, 1), 'yyyy-MM'),
    );
    return {
      months,
      rangeLabel: `H${half} ${year} (${half === 1 ? 'Jan–Jun' : 'Jul–Dec'})`,
    };
  }

  // yearly
  const months = Array.from({ length: 12 }, (_, i) =>
    format(new Date(year, i, 1), 'yyyy-MM'),
  );
  return {
    months,
    rangeLabel: `${year}`,
  };
}

export function computeTimeframeReport(
  data: FinanceDatabase,
  timeframe: ReportTimeframe,
  anchorMonthKey: string,
  options: { accountId?: string; includeTransfers?: boolean; includePending?: boolean } = {},
): TimeframeReport {
  const { months, rangeLabel } = getTimeframeMonths(timeframe, anchorMonthKey);
  const firstRange = getMonthDateRange(months[0]);
  const lastRange = getMonthDateRange(months[months.length - 1]);
  const startDate = firstRange.startDate;
  const endDate = lastRange.endDate;

  const categoryMap = new Map<string, Category>();
  for (const cat of data.categories) {
    if (!cat.isDeleted) categoryMap.set(cat.id, cat);
  }

  const monthBuckets = new Map<string, { income: number; spending: number }>();
  for (const m of months) {
    monthBuckets.set(m, { income: 0, spending: 0 });
  }

  const catTotals = new Map<string, { amount: number; count: number }>();
  let totalIncome = 0;
  let totalSpending = 0;

  for (const tx of data.transactions) {
    if (tx.isDeleted) continue;
    if (options.includePending === false && tx.pending) continue;
    if (options.accountId && options.accountId !== 'all' && tx.accountId !== options.accountId) {
      continue;
    }
    if (tx.date < startDate || tx.date > endDate) continue;

    const cat = categoryMap.get(tx.categoryId);
    const isTransfer = tx.type === 'transfer' || cat?.type === 'transfer';
    if (!options.includeTransfers && isTransfer) continue;

    const flow = getTransactionFlowDirection(tx);
    const mKey = tx.date.slice(0, 7);
    const bucket = monthBuckets.get(mKey);
    const effectiveCatType = cat ? cat.type : flow === 'credit' ? 'income' : 'expense';

    if (!isTransfer && effectiveCatType === 'income') {
      const val = flow === 'credit' ? tx.amount : -tx.amount;
      totalIncome += val;
      if (bucket) bucket.income += val;
    } else if (isTransfer) {
      // When includeTransfers is enabled, reflect cash-flow direction in period totals
      // without polluting expense category breakdown charts.
      if (flow === 'credit') {
        totalIncome += tx.amount;
        if (bucket) bucket.income += tx.amount;
      } else {
        totalSpending += tx.amount;
        if (bucket) bucket.spending += tx.amount;
      }
    } else {
      const val = flow === 'debit' ? tx.amount : -tx.amount;
      totalSpending += val;
      if (bucket) bucket.spending += val;

      const bucketCatId = cat ? cat.id : '__uncategorized__';
      const prevCat = catTotals.get(bucketCatId) ?? { amount: 0, count: 0 };
      prevCat.amount += val;
      prevCat.count += 1;
      catTotals.set(bucketCatId, prevCat);
    }
  }

  totalIncome = roundCurrency(totalIncome);
  totalSpending = roundCurrency(totalSpending);
  const netSavings = roundCurrency(totalIncome - totalSpending);
  const savingsRate = totalIncome > 0 ? roundCurrency((netSavings / totalIncome) * 100) : 0;

  const series: MonthlyTrendPoint[] = months.map((m) => {
    const b = monthBuckets.get(m) ?? { income: 0, spending: 0 };
    const inc = roundCurrency(b.income);
    const spd = roundCurrency(b.spending);
    return {
      month: m,
      label: format(parseISO(`${m}-01`), 'MMM yy'),
      income: inc,
      spending: spd,
      net: roundCurrency(inc - spd),
    };
  });

  const categoryBreakdown = Array.from(catTotals.entries())
    .map(([categoryId, stats]) => {
      const cat = categoryMap.get(categoryId);
      const amount = roundCurrency(stats.amount);
      return {
        categoryId,
        name: cat?.name ?? 'Uncategorized',
        color: cat?.color ?? '#64748B',
        amount,
        percentage:
          totalSpending > 0 ? roundCurrency((amount / totalSpending) * 100) : 0,
        count: stats.count,
      };
    })
    .filter((item) => item.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  return {
    timeframe,
    rangeLabel,
    startDate,
    endDate,
    totalIncome,
    totalSpending,
    netSavings,
    savingsRate,
    series,
    categoryBreakdown,
  };
}

export function buildReportTransactionsUrl(params: {
  timeframe: ReportTimeframe;
  anchorMonth: string;
  startDate: string;
  endDate: string;
  rangeLabel: string;
  type: 'credit' | 'debit';
  accountFilter: string;
  includeTransfers?: boolean;
}): string {
  const query = new URLSearchParams();
  query.set('type', params.type);
  if (params.timeframe === 'monthly') {
    query.set('month', params.anchorMonth);
  } else {
    query.set('startDate', params.startDate);
    query.set('endDate', params.endDate);
    query.set('rangeLabel', params.rangeLabel);
  }
  if (params.accountFilter !== 'all') {
    query.set('account', params.accountFilter);
  }
  if (params.includeTransfers) {
    query.set('includeTransfers', '1');
  }
  return `/transactions?${query.toString()}`;
}

export function advanceRecurringDate(
  dateStr: string,
  frequency: RecurringFrequency,
): string {
  const date = parseISO(dateStr);
  switch (frequency) {
    case 'weekly':
      return format(addWeeks(date, 1), 'yyyy-MM-dd');
    case 'biweekly':
      return format(addWeeks(date, 2), 'yyyy-MM-dd');
    case 'monthly':
      return format(addMonths(date, 1), 'yyyy-MM-dd');
    case 'quarterly':
      return format(addQuarters(date, 1), 'yyyy-MM-dd');
    case 'yearly':
      return format(addYears(date, 1), 'yyyy-MM-dd');
  }
}
