import {
  addMonths,
  differenceInCalendarMonths,
  endOfMonth,
  format,
  parseISO,
  startOfMonth,
  subMonths,
} from 'date-fns';
import {
  Account,
  FinanceDatabase,
  Goal,
  isLiabilityAccount,
} from '@/types/finance';
import { computeMonthlySummary, roundCurrency } from '@/utils/calculations';

export interface SavingsRateSummary {
  avgMonthlySavings: number;
  avgMonthlyIncome: number;
  avgMonthlySpending: number;
  avgSavingsRatePercent: number;
  monthsWithData: number;
  windowMonths: number;
}

export type GoalScheduleStatus =
  | 'completed'
  | 'achieved'
  | 'on_track'
  | 'behind'
  | 'unprojected';

export interface GoalProjection {
  goal: Goal;
  assignedAccounts: Account[];
  currentSaved: number;
  remainingAmount: number;
  progressPercent: number;
  effectiveMonthlyRate: number;
  rateSource: 'custom' | 'ledger_6m';
  monthsToGoal: number | null;
  projectedDate: string | null;
  monthsUntilTarget: number | null;
  requiredMonthlyContribution: number | null;
  scheduleStatus: GoalScheduleStatus;
  scheduleDeltaMonths: number | null;
}

export interface GoalsOverview {
  totalSavedAcrossGoals: number;
  totalTargetAcrossGoals: number;
  overallProgressPercent: number;
  unassignedAssetBalance: number;
  unassignedAssetCount: number;
  savingsRate: SavingsRateSummary;
  activeGoalsCount: number;
  completedGoalsCount: number;
}

export function isGoalEligibleAccount(account: Account): boolean {
  return !account.isDeleted && !isLiabilityAccount(account.type);
}

/**
 * Maps each accountId assigned to an active (non-deleted, non-completed) goal
 * to the owning Goal, optionally excluding `excludeGoalId` (used when editing a goal).
 */
export function getAssignedAccountOwnerMap(
  goals: Goal[],
  excludeGoalId?: string,
): Map<string, Goal> {
  const ownerMap = new Map<string, Goal>();
  for (const g of goals) {
    if (g.isDeleted || g.isCompleted) continue;
    if (excludeGoalId && g.id === excludeGoalId) continue;
    for (const accId of g.accountIds) {
      if (!ownerMap.has(accId)) {
        ownerMap.set(accId, g);
      }
    }
  }
  return ownerMap;
}

/**
 * Computes average monthly net savings (Income - Spending) over the last `lookbackMonths` (default 6),
 * averaging across months in that window that have at least one non-deleted non-transfer transaction.
 */
export function computeAverageMonthlySavingsRate(
  data: FinanceDatabase,
  anchorMonth: string,
  lookbackMonths = 6,
): SavingsRateSummary {
  const anchorDate = parseISO(`${anchorMonth}-01`);
  const catMap = new Map(
    data.categories.filter((c) => !c.isDeleted).map((c) => [c.id, c]),
  );

  let totalIncome = 0;
  let totalSpending = 0;
  let monthsWithData = 0;

  for (let i = 0; i < lookbackMonths; i += 1) {
    const mDate = subMonths(anchorDate, i);
    const mKey = format(mDate, 'yyyy-MM');
    const mStart = format(startOfMonth(mDate), 'yyyy-MM-dd');
    const mEnd = format(endOfMonth(mDate), 'yyyy-MM-dd');

    const hasActivity = data.transactions.some((tx) => {
      if (tx.isDeleted || tx.date < mStart || tx.date > mEnd) return false;
      const cat = catMap.get(tx.categoryId);
      return tx.type !== 'transfer' && !tx.transferGroupId && cat?.type !== 'transfer';
    });
    if (!hasActivity) continue;

    const summary = computeMonthlySummary(data, mKey);
    totalIncome += summary.totalIncome;
    totalSpending += summary.totalSpending;
    monthsWithData += 1;
  }

  if (monthsWithData === 0) {
    return {
      avgMonthlySavings: 0,
      avgMonthlyIncome: 0,
      avgMonthlySpending: 0,
      avgSavingsRatePercent: 0,
      monthsWithData: 0,
      windowMonths: lookbackMonths,
    };
  }

  const avgMonthlyIncome = roundCurrency(totalIncome / monthsWithData);
  const avgMonthlySpending = roundCurrency(totalSpending / monthsWithData);
  const avgMonthlySavings = roundCurrency(avgMonthlyIncome - avgMonthlySpending);
  const avgSavingsRatePercent =
    avgMonthlyIncome > 0
      ? roundCurrency((avgMonthlySavings / avgMonthlyIncome) * 100)
      : 0;

  return {
    avgMonthlySavings,
    avgMonthlyIncome,
    avgMonthlySpending,
    avgSavingsRatePercent,
    monthsWithData,
    windowMonths: lookbackMonths,
  };
}

export function projectMonthsToGoal(params: {
  currentSaved: number;
  targetAmount: number;
  monthlyContribution: number;
  expectedAnnualReturn?: number;
}): number | null {
  const { currentSaved, targetAmount, monthlyContribution, expectedAnnualReturn = 0 } =
    params;

  if (currentSaved >= targetAmount) return 0;
  const r = Math.max(0, expectedAnnualReturn) / 100 / 12;
  if (monthlyContribution <= 0 && (currentSaved <= 0 || r <= 0)) {
    return null;
  }

  let balance = currentSaved;
  for (let month = 1; month <= 1200; month += 1) {
    balance = balance * (1 + r) + monthlyContribution;
    if (balance >= targetAmount) {
      return month;
    }
  }
  return null;
}

export function computeRequiredMonthlyContribution(params: {
  currentSaved: number;
  targetAmount: number;
  monthsUntilTarget: number;
  expectedAnnualReturn?: number;
}): number | null {
  const { currentSaved, targetAmount, monthsUntilTarget, expectedAnnualReturn = 0 } =
    params;

  const remaining = roundCurrency(Math.max(0, targetAmount - currentSaved));
  if (remaining === 0) return 0;
  if (monthsUntilTarget <= 0) return remaining;

  const r = Math.max(0, expectedAnnualReturn) / 100 / 12;
  if (r === 0) {
    return roundCurrency(remaining / monthsUntilTarget);
  }

  const growthFactor = Math.pow(1 + r, monthsUntilTarget);
  const futureValueCurrent = currentSaved * growthFactor;
  const neededFromContributions = Math.max(0, targetAmount - futureValueCurrent);
  if (neededFromContributions === 0) return 0;

  const annuityFactor = (growthFactor - 1) / r;
  return roundCurrency(neededFromContributions / annuityFactor);
}

export function computeGoalProjection(
  goal: Goal,
  accounts: Account[],
  avgMonthlySavings: number,
  anchorDate: Date = new Date(),
): GoalProjection {
  const accountMap = new Map(
    accounts.filter(isGoalEligibleAccount).map((a) => [a.id, a]),
  );
  const assignedAccounts = goal.accountIds
    .map((id) => accountMap.get(id))
    .filter((a): a is Account => Boolean(a));

  const currentSaved = roundCurrency(
    assignedAccounts.reduce((sum, a) => sum + a.balance, 0),
  );
  const remainingAmount = roundCurrency(Math.max(0, goal.targetAmount - currentSaved));
  const progressPercent =
    goal.targetAmount > 0
      ? roundCurrency(Math.min(100, Math.max(0, (currentSaved / goal.targetAmount) * 100)))
      : 0;

  const hasCustomRate =
    goal.monthlyContribution !== null &&
    goal.monthlyContribution !== undefined &&
    goal.monthlyContribution > 0;
  const rateSource: 'custom' | 'ledger_6m' = hasCustomRate ? 'custom' : 'ledger_6m';
  const effectiveMonthlyRate = hasCustomRate
    ? roundCurrency(goal.monthlyContribution!)
    : roundCurrency(avgMonthlySavings);

  const monthsUntilTarget = goal.targetDate
    ? Math.max(0, differenceInCalendarMonths(parseISO(goal.targetDate), anchorDate))
    : null;

  const requiredMonthlyContribution =
    goal.targetDate && monthsUntilTarget !== null
      ? computeRequiredMonthlyContribution({
          currentSaved,
          targetAmount: goal.targetAmount,
          monthsUntilTarget,
          expectedAnnualReturn: goal.expectedAnnualReturn ?? 0,
        })
      : null;

  if (goal.isCompleted) {
    return {
      goal,
      assignedAccounts,
      currentSaved,
      remainingAmount,
      progressPercent: 100,
      effectiveMonthlyRate,
      rateSource,
      monthsToGoal: 0,
      projectedDate: goal.completedAt ? goal.completedAt.slice(0, 10) : null,
      monthsUntilTarget,
      requiredMonthlyContribution: 0,
      scheduleStatus: 'completed',
      scheduleDeltaMonths: 0,
    };
  }

  if (currentSaved >= goal.targetAmount) {
    return {
      goal,
      assignedAccounts,
      currentSaved,
      remainingAmount: 0,
      progressPercent: 100,
      effectiveMonthlyRate,
      rateSource,
      monthsToGoal: 0,
      projectedDate: format(anchorDate, 'yyyy-MM-dd'),
      monthsUntilTarget,
      requiredMonthlyContribution: 0,
      scheduleStatus: 'achieved',
      scheduleDeltaMonths: 0,
    };
  }

  const monthsToGoal = projectMonthsToGoal({
    currentSaved,
    targetAmount: goal.targetAmount,
    monthlyContribution: effectiveMonthlyRate,
    expectedAnnualReturn: goal.expectedAnnualReturn ?? 0,
  });

  const projectedDate =
    monthsToGoal !== null
      ? format(addMonths(anchorDate, monthsToGoal), 'yyyy-MM-dd')
      : null;

  let scheduleStatus: GoalScheduleStatus = 'unprojected';
  let scheduleDeltaMonths: number | null = null;

  if (monthsToGoal !== null) {
    if (goal.targetDate && monthsUntilTarget !== null) {
      scheduleDeltaMonths = monthsToGoal - monthsUntilTarget;
      scheduleStatus = scheduleDeltaMonths <= 0 ? 'on_track' : 'behind';
    } else {
      scheduleStatus = 'on_track';
    }
  } else if (goal.targetDate) {
    scheduleStatus = 'behind';
  }

  return {
    goal,
    assignedAccounts,
    currentSaved,
    remainingAmount,
    progressPercent,
    effectiveMonthlyRate,
    rateSource,
    monthsToGoal,
    projectedDate,
    monthsUntilTarget,
    requiredMonthlyContribution,
    scheduleStatus,
    scheduleDeltaMonths,
  };
}

export function computeGoalsOverview(
  data: FinanceDatabase,
  anchorMonth: string,
): GoalsOverview {
  const allGoals = (data.goals ?? []).filter((g) => !g.isDeleted);
  const activeGoals = allGoals.filter((g) => !g.isCompleted);
  const completedGoals = allGoals.filter((g) => g.isCompleted);

  const eligibleAccounts = data.accounts.filter(isGoalEligibleAccount);
  const eligibleMap = new Map(eligibleAccounts.map((a) => [a.id, a]));
  const assignedIds = new Set<string>();

  let totalSavedAcrossGoals = 0;
  let totalTargetAcrossGoals = 0;

  for (const g of activeGoals) {
    totalTargetAcrossGoals += g.targetAmount;
    for (const accId of g.accountIds) {
      if (assignedIds.has(accId)) continue;
      const acc = eligibleMap.get(accId);
      if (acc) {
        assignedIds.add(accId);
        totalSavedAcrossGoals += acc.balance;
      }
    }
  }

  let unassignedAssetBalance = 0;
  let unassignedAssetCount = 0;
  for (const acc of eligibleAccounts) {
    if (!assignedIds.has(acc.id)) {
      unassignedAssetBalance += acc.balance;
      unassignedAssetCount += 1;
    }
  }

  totalSavedAcrossGoals = roundCurrency(totalSavedAcrossGoals);
  totalTargetAcrossGoals = roundCurrency(totalTargetAcrossGoals);
  unassignedAssetBalance = roundCurrency(unassignedAssetBalance);

  const overallProgressPercent =
    totalTargetAcrossGoals > 0
      ? roundCurrency(
          Math.min(100, Math.max(0, (totalSavedAcrossGoals / totalTargetAcrossGoals) * 100)),
        )
      : 0;

  const savingsRate = computeAverageMonthlySavingsRate(data, anchorMonth, 6);

  return {
    totalSavedAcrossGoals,
    totalTargetAcrossGoals,
    overallProgressPercent,
    unassignedAssetBalance,
    unassignedAssetCount,
    savingsRate,
    activeGoalsCount: activeGoals.length,
    completedGoalsCount: completedGoals.length,
  };
}
