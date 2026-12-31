import { endOfMonth, format, parseISO, startOfMonth, subMonths } from 'date-fns';
import {
  Category,
  FinanceDatabase,
  getEffectiveTransactionType,
  getTransactionFlowDirection,
  RecurringRule,
  Transaction,
} from '@/types/finance';
import {
  computeCategoryNetSpent,
  computeMoMComparison,
  computeMonthlySummary,
  computeNetWorth,
  computeYoYComparison,
  roundCurrency,
} from '@/utils/calculations';
import {
  computeGoalProjection,
  computeGoalsOverview,
} from '@/utils/goalCalculations';
import { maskSensitiveDigits, normalizeMerchantKey } from '@/services/aiCategorizer';

export interface CopilotTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface CopilotHighlight {
  label: string;
  value: string;
  tone: 'neutral' | 'positive' | 'negative' | 'warning';
}

export interface CopilotChart {
  title: string;
  data: Array<{ label: string; value: number }>;
}

export interface CopilotDrillDown {
  label: string;
  month?: string;
  startDate?: string;
  endDate?: string;
  categoryId?: string;
  type?: 'debit' | 'credit' | 'transfer';
  q?: string;
}

export interface CopilotResponse {
  model?: string;
  answer: string;
  highlights: CopilotHighlight[];
  chart: CopilotChart | null;
  drillDown: CopilotDrillDown | null;
  followUps: string[];
}

export interface SubscriptionIncrease {
  merchant: string;
  categoryName: string;
  previousAmount: number;
  latestAmount: number;
  increaseAmount: number;
  increasePercent: number;
  monthsObserved: number;
  latestDate: string;
}

export interface CopilotContext {
  asOfMonth: string;
  previousMonthKey: string;
  currency: string;
  accountsSummary: {
    checking: number;
    savings: number;
    liquidCash: number;
    creditCardDebt: number;
    loans: number;
    investments: number;
    totalAssets: number;
    totalLiabilities: number;
    netWorth: number;
    accounts: Array<{
      name: string;
      type: string;
      balance: number;
    }>;
  };
  categories: Array<{
    id: string;
    name: string;
    type: string;
    budgetGroup: string;
  }>;
  currentMonth: {
    month: string;
    totalIncome: number;
    totalSpending: number;
    totalBudgeted: number;
    remainingBudget: number;
    netCashFlow: number;
  };
  previousMonth: {
    month: string;
    totalIncome: number;
    totalSpending: number;
    remainingBudget: number;
  };
  momDrivers: {
    spendingDelta: number;
    spendingPercentChange: number | null;
    topCategoryIncreases: Array<{
      categoryId: string;
      categoryName: string;
      previous: number;
      current: number;
      delta: number;
    }>;
    topCategoryDecreases: Array<{
      categoryId: string;
      categoryName: string;
      previous: number;
      current: number;
      delta: number;
    }>;
    topMerchantIncreases: Array<{
      merchant: string;
      previous: number;
      current: number;
      delta: number;
    }>;
  };
  yoyComparison: {
    previousMonth: string;
    previousSpending: number;
    currentSpending: number;
    spendingDelta: number;
    spendingPercentChange: number | null;
  };
  monthlyCategoryMatrix: Array<{
    month: string;
    totalSpending: number;
    totalIncome: number;
    categories: Array<{
      categoryId: string;
      categoryName: string;
      spent: number;
    }>;
  }>;
  topDiscretionaryExpenses: {
    month: string;
    topFlexibleCategories: Array<{
      categoryId: string;
      categoryName: string;
      spent: number;
      budgeted: number;
    }>;
    topFlexibleTransactions: Array<{
      date: string;
      merchant: string;
      categoryName: string;
      amount: number;
    }>;
  };
  subscriptionIncreases: SubscriptionIncrease[];
  questionMatches: {
    timeframeLabel: string;
    startDate: string;
    endDate: string;
    keywordsUsed: string[];
    matchCount: number;
    totalDebits: number;
    totalCredits: number;
    totalTransfersOut: number;
    totalTransfersIn: number;
    sampleTransactions: Array<{
      date: string;
      merchant: string;
      categoryName: string;
      type: string;
      flowDirection: string;
      amount: number;
      notes: string;
    }>;
  };
  whatIfSimulation: {
    purchaseAmount: number;
    checkingBefore: number;
    checkingAfter: number;
    liquidCashBefore: number;
    liquidCashAfter: number;
    remainingBudgetBefore: number;
    remainingBudgetAfter: number;
    wouldExceedMonthlyBudget: boolean;
  } | null;
  goalsSummary: {
    avgMonthlySavings6m: number;
    unassignedAssetBalance: number;
    activeGoals: Array<{
      name: string;
      type: string;
      targetAmount: number;
      currentSaved: number;
      remainingAmount: number;
      progressPercent: number;
      effectiveMonthlyRate: number;
      projectedDate: string | null;
      targetDate: string | null;
      scheduleStatus: string;
      assignedAccounts: string[];
    }>;
  };
}

const STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'can',
  'compare',
  'cost',
  'did',
  'do',
  'does',
  'expense',
  'expenses',
  'five',
  'for',
  'from',
  'have',
  'how',
  'i',
  'if',
  'in',
  'increase',
  'increased',
  'into',
  'is',
  'it',
  'last',
  'me',
  'month',
  'months',
  'much',
  'my',
  'of',
  'on',
  'or',
  'price',
  'purchase',
  'purchased',
  'six',
  'spend',
  'spending',
  'spent',
  'that',
  'the',
  'this',
  'to',
  'top',
  'unnecessary',
  'what',
  'which',
  'why',
  'with',
  'would',
  'year',
  'you',
  'your',
  'balance',
]);

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

export function detectSubscriptionPriceIncreases(
  transactions: Transaction[],
  categories: Category[],
  recurringRules: RecurringRule[],
  anchorMonth: string,
): SubscriptionIncrease[] {
  const anchorDate = parseISO(`${anchorMonth}-01`);
  const windowStart = format(startOfMonth(subMonths(anchorDate, 11)), 'yyyy-MM-dd');
  const windowEnd = format(endOfMonth(anchorDate), 'yyyy-MM-dd');

  const categoryMap = new Map(
    categories.filter((c) => !c.isDeleted).map((c) => [c.id, c]),
  );
  const recurringMerchantKeys = new Set(
    recurringRules
      .filter((r) => !r.isDeleted && r.isActive)
      .map((r) => normalizeMerchantKey(r.merchant)),
  );

  const byMerchant = new Map<
    string,
    {
      displayMerchant: string;
      categoryName: string;
      isFixedOrSubCategory: boolean;
      byMonth: Map<string, { amount: number; latestDate: string }>;
    }
  >();

  for (const tx of transactions) {
    if (tx.isDeleted || tx.date < windowStart || tx.date > windowEnd) continue;
    const cat = categoryMap.get(tx.categoryId);
    const effType = getEffectiveTransactionType(tx, cat);
    if (effType !== 'debit') continue;

    const key = normalizeMerchantKey(tx.merchant, tx.originalStatement);
    if (!key) continue;

    const catNameLower = (cat?.name ?? '').toLowerCase();
    const isFixedOrSub =
      cat?.budgetGroup === 'fixed' ||
      catNameLower.includes('subscription') ||
      catNameLower.includes('internet') ||
      catNameLower.includes('phone') ||
      catNameLower.includes('insurance') ||
      catNameLower.includes('utilities') ||
      catNameLower.includes('streaming') ||
      catNameLower.includes('membership');

    let entry = byMerchant.get(key);
    if (!entry) {
      entry = {
        displayMerchant: maskSensitiveDigits(tx.merchant),
        categoryName: cat?.name ?? 'Uncategorized',
        isFixedOrSubCategory: isFixedOrSub || recurringMerchantKeys.has(key),
        byMonth: new Map(),
      };
      byMerchant.set(key, entry);
    }

    const mKey = tx.date.slice(0, 7);
    const prevMonthRec = entry.byMonth.get(mKey);
    if (!prevMonthRec) {
      entry.byMonth.set(mKey, { amount: tx.amount, latestDate: tx.date });
    } else {
      entry.byMonth.set(mKey, {
        amount: roundCurrency(prevMonthRec.amount + tx.amount),
        latestDate: tx.date > prevMonthRec.latestDate ? tx.date : prevMonthRec.latestDate,
      });
    }
  }

  const increases: SubscriptionIncrease[] = [];

  for (const entry of byMerchant.values()) {
    const sortedMonths = Array.from(entry.byMonth.entries()).sort((a, b) =>
      a[0].localeCompare(b[0]),
    );
    if (sortedMonths.length < 3) continue;

    const latest = sortedMonths[sortedMonths.length - 1][1];
    const earlierAmounts = sortedMonths.slice(0, -1).map(([, rec]) => rec.amount);
    const baseline = roundCurrency(median(earlierAmounts));
    if (baseline <= 0) continue;

    const increaseAmount = roundCurrency(latest.amount - baseline);
    const increasePercent = roundCurrency((increaseAmount / baseline) * 100);
    if (increaseAmount < 0.5 || increasePercent < 3) continue;

    const minEarlier = Math.min(...earlierAmounts);
    const maxEarlier = Math.max(...earlierAmounts);
    const baselineSpread = (maxEarlier - minEarlier) / baseline;

    // Require either consistent earlier charges (<= 8% spread) or a subscription/fixed-bill category
    if (baselineSpread > 0.08 && !entry.isFixedOrSubCategory) continue;

    increases.push({
      merchant: entry.displayMerchant,
      categoryName: entry.categoryName,
      previousAmount: baseline,
      latestAmount: roundCurrency(latest.amount),
      increaseAmount,
      increasePercent,
      monthsObserved: sortedMonths.length,
      latestDate: latest.latestDate,
    });
  }

  return increases
    .sort((a, b) => b.increaseAmount - a.increaseAmount)
    .slice(0, 8);
}

export function searchQuestionMatchingTransactions(
  question: string,
  data: FinanceDatabase,
  selectedMonth: string,
): CopilotContext['questionMatches'] {
  const lower = question.toLowerCase();
  const anchorDate = parseISO(`${selectedMonth}-01`);
  const anchorYear = Number(selectedMonth.slice(0, 4));

  let startDate = format(startOfMonth(subMonths(anchorDate, 11)), 'yyyy-MM-dd');
  let endDate = format(endOfMonth(anchorDate), 'yyyy-MM-dd');
  let timeframeLabel = 'Last 12 months';

  const explicitYearMatch = /\b(20\d{2})\b/.exec(lower);
  if (explicitYearMatch) {
    const yr = explicitYearMatch[1];
    startDate = `${yr}-01-01`;
    endDate = `${yr}-12-31`;
    timeframeLabel = `Year ${yr}`;
  } else if (lower.includes('this year') || lower.includes('ytd')) {
    startDate = `${anchorYear}-01-01`;
    endDate = `${anchorYear}-12-31`;
    timeframeLabel = `Year ${anchorYear}`;
  } else if (lower.includes('last year')) {
    const prevYr = anchorYear - 1;
    startDate = `${prevYr}-01-01`;
    endDate = `${prevYr}-12-31`;
    timeframeLabel = `Year ${prevYr}`;
  } else if (lower.includes('last month')) {
    const lm = subMonths(anchorDate, 1);
    startDate = format(startOfMonth(lm), 'yyyy-MM-dd');
    endDate = format(endOfMonth(lm), 'yyyy-MM-dd');
    timeframeLabel = format(lm, 'MMMM yyyy');
  } else if (lower.includes('this month') || lower.includes('current month')) {
    startDate = format(startOfMonth(anchorDate), 'yyyy-MM-dd');
    endDate = format(endOfMonth(anchorDate), 'yyyy-MM-dd');
    timeframeLabel = format(anchorDate, 'MMMM yyyy');
  } else if (lower.includes('last 6 months') || lower.includes('last six months')) {
    startDate = format(startOfMonth(subMonths(anchorDate, 5)), 'yyyy-MM-dd');
    endDate = format(endOfMonth(anchorDate), 'yyyy-MM-dd');
    timeframeLabel = 'Last 6 months';
  }

  const rawTokens = lower.match(/[a-z0-9]{2,}/g) ?? [];
  const keywordSet = new Set<string>();
  let mentionsTransfer = false;

  for (const tok of rawTokens) {
    if (
      tok === 'transfer' ||
      tok === 'transfers' ||
      tok === 'transferred' ||
      tok === 'remit' ||
      tok === 'remittance' ||
      tok === 'sent'
    ) {
      mentionsTransfer = true;
      continue;
    }
    if (STOPWORDS.has(tok) || /^\d+$/.test(tok)) continue;
    keywordSet.add(tok);
    if (tok === 'restaurant' || tok === 'restaurants') {
      keywordSet.add('dining');
    }
    if (tok === 'grocery' || tok === 'groceries') {
      keywordSet.add('grocery');
      keywordSet.add('groceries');
    }
  }

  const keywordsUsed = Array.from(keywordSet);
  const categoryMap = new Map(
    data.categories.filter((c) => !c.isDeleted).map((c) => [c.id, c]),
  );

  const matches: Array<{
    date: string;
    merchant: string;
    categoryName: string;
    type: string;
    flowDirection: string;
    amount: number;
    notes: string;
  }> = [];

  let totalDebits = 0;
  let totalCredits = 0;
  let totalTransfersOut = 0;
  let totalTransfersIn = 0;

  if (keywordsUsed.length > 0 || mentionsTransfer) {
    const sortedTxs = data.transactions
      .filter((t) => !t.isDeleted && t.date >= startDate && t.date <= endDate)
      .sort((a, b) => b.date.localeCompare(a.date));

    for (const tx of sortedTxs) {
      const cat = categoryMap.get(tx.categoryId);
      const effType = getEffectiveTransactionType(tx, cat);
      const flow = getTransactionFlowDirection(tx);

      if (effType === 'transfer' && !mentionsTransfer && keywordsUsed.length === 0) {
        continue;
      }

      const hay = [
        tx.merchant,
        tx.originalStatement,
        tx.notes,
        cat?.name ?? '',
        ...tx.tags,
      ]
        .join(' ')
        .toLowerCase();

      const matched =
        keywordsUsed.length > 0
          ? keywordsUsed.some((kw) => hay.includes(kw))
          : effType === 'transfer';

      if (!matched) continue;

      if (effType === 'transfer') {
        if (flow === 'debit') totalTransfersOut += tx.amount;
        else totalTransfersIn += tx.amount;
      } else if (flow === 'debit') {
        totalDebits += tx.amount;
      } else {
        totalCredits += tx.amount;
      }

      matches.push({
        date: tx.date,
        merchant: maskSensitiveDigits(tx.merchant),
        categoryName: cat?.name ?? 'Uncategorized',
        type: effType,
        flowDirection: flow,
        amount: tx.amount,
        notes: maskSensitiveDigits(tx.notes).slice(0, 80),
      });
    }
  }

  return {
    timeframeLabel,
    startDate,
    endDate,
    keywordsUsed,
    matchCount: matches.length,
    totalDebits: roundCurrency(totalDebits),
    totalCredits: roundCurrency(totalCredits),
    totalTransfersOut: roundCurrency(totalTransfersOut),
    totalTransfersIn: roundCurrency(totalTransfersIn),
    sampleTransactions: matches.slice(0, 15),
  };
}

export function computeWhatIfSimulation(
  question: string,
  accountsSummary: CopilotContext['accountsSummary'],
  currentMonth: CopilotContext['currentMonth'],
): CopilotContext['whatIfSimulation'] {
  const lower = question.toLowerCase();
  const isWhatIf =
    /(what if|would my balance|afford|purchase|purchased|buy|bought|spend|if i spent|if i buy)/.test(
      lower,
    );
  if (!isWhatIf) return null;

  const amountMatch =
    /(?:[$€£₹]|rs\.?|cad|aud|usd|inr)?\s*([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/i.exec(
      question,
    );
  if (!amountMatch) return null;

  const parsed = Number(amountMatch[1].replace(/,/g, ''));
  if (!Number.isFinite(parsed) || parsed <= 0) return null;

  const purchaseAmount = roundCurrency(parsed);
  const remainingBudgetAfter = roundCurrency(currentMonth.remainingBudget - purchaseAmount);

  return {
    purchaseAmount,
    checkingBefore: accountsSummary.checking,
    checkingAfter: roundCurrency(accountsSummary.checking - purchaseAmount),
    liquidCashBefore: accountsSummary.liquidCash,
    liquidCashAfter: roundCurrency(accountsSummary.liquidCash - purchaseAmount),
    remainingBudgetBefore: currentMonth.remainingBudget,
    remainingBudgetAfter,
    wouldExceedMonthlyBudget:
      currentMonth.totalBudgeted > 0 && remainingBudgetAfter < 0,
  };
}

export function buildCopilotContext(
  data: FinanceDatabase,
  selectedMonth: string,
  question: string,
): CopilotContext {
  const activeAccounts = data.accounts.filter((a) => !a.isDeleted);
  const activeCategories = data.categories.filter((c) => !c.isDeleted);
  const categoryMap = new Map(activeCategories.map((c) => [c.id, c]));

  const netWorth = computeNetWorth(data.accounts);
  let checking = 0;
  let savings = 0;
  let cash = 0;
  let creditCardDebt = 0;
  let loans = 0;
  let investments = 0;

  for (const acc of activeAccounts) {
    if (acc.type === 'checking') checking += acc.balance;
    else if (acc.type === 'savings') savings += acc.balance;
    else if (acc.type === 'cash') cash += acc.balance;
    else if (acc.type === 'credit_card') creditCardDebt += acc.balance;
    else if (acc.type === 'loan') loans += acc.balance;
    else if (acc.type === 'investment') investments += acc.balance;
  }

  const accountsSummary: CopilotContext['accountsSummary'] = {
    checking: roundCurrency(checking),
    savings: roundCurrency(savings),
    liquidCash: roundCurrency(checking + savings + cash),
    creditCardDebt: roundCurrency(creditCardDebt),
    loans: roundCurrency(loans),
    investments: roundCurrency(investments),
    totalAssets: netWorth.totalAssets,
    totalLiabilities: netWorth.totalLiabilities,
    netWorth: netWorth.netWorth,
    accounts: activeAccounts.map((a) => ({
      name: maskSensitiveDigits(a.name),
      type: a.type,
      balance: a.balance,
    })),
  };

  const curSummary = computeMonthlySummary(data, selectedMonth);
  const prevMonthKey = format(subMonths(parseISO(`${selectedMonth}-01`), 1), 'yyyy-MM');
  const prevSummary = computeMonthlySummary(data, prevMonthKey);
  const mom = computeMoMComparison(data, selectedMonth);
  const yoy = computeYoYComparison(data, selectedMonth);

  const curCatSpentMap = new Map(
    curSummary.allBudgetItems.map((i) => [i.category.id, i.netSpent]),
  );
  const prevCatSpentMap = new Map(
    prevSummary.allBudgetItems.map((i) => [i.category.id, i.netSpent]),
  );

  const catDeltas = activeCategories
    .filter((c) => c.type === 'expense')
    .map((c) => {
      const current = curCatSpentMap.get(c.id) ?? 0;
      const previous = prevCatSpentMap.get(c.id) ?? 0;
      return {
        categoryId: c.id,
        categoryName: c.name,
        previous,
        current,
        delta: roundCurrency(current - previous),
      };
    });

  const topCategoryIncreases = catDeltas
    .filter((d) => d.delta > 0)
    .sort((a, b) => b.delta - a.delta)
    .slice(0, 5);
  const topCategoryDecreases = catDeltas
    .filter((d) => d.delta < 0)
    .sort((a, b) => a.delta - b.delta)
    .slice(0, 3);

  // Merchant MoM deltas
  const merchantSpendByMonth = (monthKey: string): Map<string, { name: string; total: number }> => {
    const out = new Map<string, { name: string; total: number }>();
    for (const tx of data.transactions) {
      if (tx.isDeleted || !tx.date.startsWith(monthKey)) continue;
      const cat = categoryMap.get(tx.categoryId);
      if (getEffectiveTransactionType(tx, cat) === 'transfer') continue;
      if (cat?.type === 'income') continue;
      const key = normalizeMerchantKey(tx.merchant, tx.originalStatement);
      if (!key) continue;
      const sign = getTransactionFlowDirection(tx) === 'debit' ? 1 : -1;
      const existing = out.get(key);
      if (!existing) {
        out.set(key, {
          name: maskSensitiveDigits(tx.merchant),
          total: roundCurrency(sign * tx.amount),
        });
      } else {
        existing.total = roundCurrency(existing.total + sign * tx.amount);
      }
    }
    return out;
  };

  const curMerchants = merchantSpendByMonth(selectedMonth);
  const prevMerchants = merchantSpendByMonth(prevMonthKey);
  const topMerchantIncreases = Array.from(curMerchants.entries())
    .map(([key, cur]) => {
      const prev = prevMerchants.get(key)?.total ?? 0;
      return {
        merchant: cur.name,
        previous: prev,
        current: cur.total,
        delta: roundCurrency(cur.total - prev),
      };
    })
    .filter((m) => m.delta > 0)
    .sort((a, b) => b.delta - a.delta)
    .slice(0, 5);

  // Last 12 months category spending matrix
  const anchorDate = parseISO(`${selectedMonth}-01`);
  const expenseCategories = activeCategories.filter((c) => c.type === 'expense');
  const monthlyCategoryMatrix: CopilotContext['monthlyCategoryMatrix'] = [];
  for (let i = 11; i >= 0; i--) {
    const mDate = subMonths(anchorDate, i);
    const mKey = format(mDate, 'yyyy-MM');
    const mStart = format(startOfMonth(mDate), 'yyyy-MM-dd');
    const mEnd = format(endOfMonth(mDate), 'yyyy-MM-dd');
    const mSummary = computeMonthlySummary(data, mKey);

    const cats = expenseCategories
      .map((c) => ({
        categoryId: c.id,
        categoryName: c.name,
        spent: computeCategoryNetSpent(data.transactions, c.id, mStart, mEnd, true, c.type)
          .netSpent,
      }))
      .filter((c) => c.spent > 0);

    monthlyCategoryMatrix.push({
      month: mKey,
      totalSpending: mSummary.totalSpending,
      totalIncome: mSummary.totalIncome,
      categories: cats,
    });
  }

  // Discretionary / flexible expenses in selected month
  const topFlexibleCategories = curSummary.allBudgetItems
    .filter((item) => item.category.budgetGroup === 'flexible' && item.netSpent > 0)
    .sort((a, b) => b.netSpent - a.netSpent)
    .slice(0, 5)
    .map((item) => ({
      categoryId: item.category.id,
      categoryName: item.category.name,
      spent: item.netSpent,
      budgeted: item.budgeted,
    }));

  const topFlexibleTransactions = data.transactions
    .filter((tx) => {
      if (tx.isDeleted || !tx.date.startsWith(selectedMonth)) return false;
      const cat = categoryMap.get(tx.categoryId);
      if (!cat || cat.budgetGroup !== 'flexible' || cat.type !== 'expense') return false;
      return getTransactionFlowDirection(tx) === 'debit';
    })
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 10)
    .map((tx) => ({
      date: tx.date,
      merchant: maskSensitiveDigits(tx.merchant),
      categoryName: categoryMap.get(tx.categoryId)?.name ?? 'Flexible',
      amount: tx.amount,
    }));

  const currentMonth = {
    month: selectedMonth,
    totalIncome: curSummary.totalIncome,
    totalSpending: curSummary.totalSpending,
    totalBudgeted: curSummary.totalBudgeted,
    remainingBudget: curSummary.remainingBudget,
    netCashFlow: curSummary.netSavings,
  };

  return {
    asOfMonth: selectedMonth,
    previousMonthKey: prevMonthKey,
    currency: data.metadata.currency || 'USD',
    accountsSummary,
    categories: activeCategories.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      budgetGroup: c.budgetGroup,
    })),
    currentMonth,
    previousMonth: {
      month: prevMonthKey,
      totalIncome: prevSummary.totalIncome,
      totalSpending: prevSummary.totalSpending,
      remainingBudget: prevSummary.remainingBudget,
    },
    momDrivers: {
      spendingDelta: roundCurrency(mom.currentSpending - mom.previousSpending),
      spendingPercentChange: mom.spendingPercentChange,
      topCategoryIncreases,
      topCategoryDecreases,
      topMerchantIncreases,
    },
    yoyComparison: {
      previousMonth: yoy.previousMonth,
      previousSpending: yoy.previousSpending,
      currentSpending: yoy.currentSpending,
      spendingDelta: roundCurrency(yoy.currentSpending - yoy.previousSpending),
      spendingPercentChange: yoy.spendingPercentChange,
    },
    monthlyCategoryMatrix,
    topDiscretionaryExpenses: {
      month: selectedMonth,
      topFlexibleCategories,
      topFlexibleTransactions,
    },
    subscriptionIncreases: detectSubscriptionPriceIncreases(
      data.transactions,
      data.categories,
      data.recurringRules ?? [],
      selectedMonth,
    ),
    questionMatches: searchQuestionMatchingTransactions(question, data, selectedMonth),
    whatIfSimulation: computeWhatIfSimulation(question, accountsSummary, currentMonth),
    goalsSummary: (() => {
      const overview = computeGoalsOverview(data, selectedMonth);
      const activeGoals = (data.goals ?? [])
        .filter((g) => !g.isDeleted && !g.isCompleted)
        .map((g) => {
          const proj = computeGoalProjection(
            g,
            data.accounts,
            overview.savingsRate.avgMonthlySavings,
          );
          return {
            name: g.name,
            type: g.type,
            targetAmount: g.targetAmount,
            currentSaved: proj.currentSaved,
            remainingAmount: proj.remainingAmount,
            progressPercent: proj.progressPercent,
            effectiveMonthlyRate: proj.effectiveMonthlyRate,
            projectedDate: proj.projectedDate,
            targetDate: g.targetDate ?? null,
            scheduleStatus: proj.scheduleStatus,
            assignedAccounts: proj.assignedAccounts.map((a) =>
              maskSensitiveDigits(a.name),
            ),
          };
        });
      return {
        avgMonthlySavings6m: overview.savingsRate.avgMonthlySavings,
        unassignedAssetBalance: overview.unassignedAssetBalance,
        activeGoals,
      };
    })(),
  };
}

export async function askFinanceCopilotApi(params: {
  question: string;
  history: CopilotTurn[];
  context: CopilotContext;
}): Promise<CopilotResponse> {
  const response = await fetch('/api/ai/copilot', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(params),
  });

  const payload = (await response.json().catch(() => null)) as
    | (Partial<CopilotResponse> & { error?: string; message?: string })
    | null;

  if (!response.ok) {
    throw new Error(
      payload?.message ||
        payload?.error ||
        `Copilot request failed (HTTP ${response.status})`,
    );
  }

  return {
    model: payload?.model,
    answer: payload?.answer || 'No answer returned.',
    highlights: Array.isArray(payload?.highlights) ? payload.highlights : [],
    chart: payload?.chart ?? null,
    drillDown: payload?.drillDown ?? null,
    followUps: Array.isArray(payload?.followUps) ? payload.followUps : [],
  };
}
