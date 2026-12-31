import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyDatabase, FinanceDatabase, Goal, Transaction } from '@/types/finance';
import {
  computeAverageMonthlySavingsRate,
  computeGoalProjection,
  computeGoalsOverview,
  getAssignedAccountOwnerMap,
  projectMonthsToGoal,
} from '@/utils/goalCalculations';
import { mergeFinanceDatabases } from '@/services/syncEngine';
import { buildCopilotContext } from '@/services/financeCopilot';

let memDataset: FinanceDatabase | null = null;
let memSyncMeta: Record<string, unknown> = {
  fileId: null,
  lastKnownModifiedTime: null,
  lastSyncedAt: null,
  userEmail: null,
  userName: null,
  userPicture: null,
  hasUnsyncedChanges: false,
};

vi.mock('@/services/localCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/localCache')>();
  return {
    ...actual,
    loadCachedDataset: vi.fn(async () => (memDataset ? structuredClone(memDataset) : null)),
    saveCachedDataset: vi.fn(async (data: FinanceDatabase) => {
      memDataset = structuredClone(data);
    }),
    loadDriveSyncMeta: vi.fn(async () => ({ ...memSyncMeta })),
    saveDriveSyncMeta: vi.fn(async (meta: Record<string, unknown>) => {
      memSyncMeta = { ...meta };
    }),
    saveProfileStateAtomic: vi.fn(
      async (data: FinanceDatabase, meta: Record<string, unknown>) => {
        memDataset = structuredClone(data);
        memSyncMeta = { ...meta };
      },
    ),
    loadImportUndoRecord: vi.fn(async () => null),
    saveImportUndoRecord: vi.fn(async () => undefined),
    clearImportUndoRecord: vi.fn(async () => undefined),
  };
});

import { useFinanceStore } from '@/store/useFinanceStore';

function buildGoalsDb(): FinanceDatabase {
  const now = '2026-12-01T10:00:00.000Z';
  const db = createEmptyDatabase('USD');

  db.accounts = [
    {
      id: 'acc-checking',
      name: 'Main Checking',
      type: 'checking',
      balance: 3000,
      openingBalance: 3000,
      institution: 'Chase',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'acc-savings',
      name: 'High-Yield Savings',
      type: 'savings',
      balance: 7000,
      openingBalance: 7000,
      institution: 'Ally',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'acc-invest',
      name: 'Brokerage',
      type: 'investment',
      balance: 20000,
      openingBalance: 20000,
      institution: 'Fidelity',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'acc-card',
      name: 'Sapphire Card',
      type: 'credit_card',
      balance: 1500,
      openingBalance: 1500,
      institution: 'Chase',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
  ];

  db.categories = [
    {
      id: 'cat-income',
      name: 'Paychecks',
      budgetGroup: 'fixed',
      type: 'income',
      color: '#10B981',
      icon: 'briefcase',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'cat-expense',
      name: 'Living',
      budgetGroup: 'flexible',
      type: 'expense',
      color: '#2563EB',
      icon: 'shopping-cart',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
  ];

  // 6 months of transactions (2026-07..2026-12): Income 5000, Spending 4000 => Avg savings = 1000/mo
  const txs: Transaction[] = [];
  for (const month of ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']) {
    txs.push(
      {
        id: `inc-${month}`,
        externalId: null,
        accountId: 'acc-checking',
        categoryId: 'cat-income',
        type: 'credit',
        amount: 5000,
        date: `${month}-01`,
        merchant: 'Payroll',
        originalStatement: '',
        notes: '',
        tags: [],
        owner: 'Personal',
        pending: false,
        reviewed: true,
        reviewedAt: now,
        reviewedBy: 'Web',
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      },
      {
        id: `exp-${month}`,
        externalId: null,
        accountId: 'acc-checking',
        categoryId: 'cat-expense',
        type: 'debit',
        amount: 4000,
        date: `${month}-15`,
        merchant: 'Monthly Expenses',
        originalStatement: '',
        notes: '',
        tags: [],
        owner: 'Personal',
        pending: false,
        reviewed: true,
        reviewedAt: now,
        reviewedBy: 'Web',
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      },
    );
  }
  db.transactions = txs;
  return db;
}

describe('Financial Goals feature', () => {
  beforeEach(() => {
    memDataset = buildGoalsDb();
    useFinanceStore.setState({
      initialized: true,
      data: structuredClone(memDataset),
      selectedMonth: '2026-12',
    });
  });

  it('computes 6-month average savings rate, linear & compounded projections, and on-track/behind status', () => {
    const db = buildGoalsDb();
    const rate = computeAverageMonthlySavingsRate(db, '2026-12', 6);
    expect(rate.monthsWithData).toBe(6);
    expect(rate.avgMonthlyIncome).toBe(5000);
    expect(rate.avgMonthlySpending).toBe(4000);
    expect(rate.avgMonthlySavings).toBe(1000);
    expect(rate.avgSavingsRatePercent).toBe(20);

    // Linear 0% return: 7000 saved + 1000/mo -> 10000 in 3 months
    expect(
      projectMonthsToGoal({
        currentSaved: 7000,
        targetAmount: 10000,
        monthlyContribution: 1000,
        expectedAnnualReturn: 0,
      }),
    ).toBe(3);

    // Compounded return reduces months compared to 0%
    const monthsLinear = projectMonthsToGoal({
      currentSaved: 20000,
      targetAmount: 100000,
      monthlyContribution: 1000,
      expectedAnnualReturn: 0,
    })!;
    const monthsCompounded = projectMonthsToGoal({
      currentSaved: 20000,
      targetAmount: 100000,
      monthlyContribution: 1000,
      expectedAnnualReturn: 8,
    })!;
    expect(monthsCompounded).toBeLessThan(monthsLinear);

    const anchor = new Date('2026-12-31T12:00:00Z');
    const goalBehind: Goal = {
      id: 'g-1',
      name: 'Emergency Fund',
      type: 'short_term',
      targetAmount: 15000,
      accountIds: ['acc-savings'],
      targetDate: '2027-03-31',
      monthlyContribution: null,
      expectedAnnualReturn: 0,
      color: '#2563EB',
      icon: 'shield',
      notes: '',
      isCompleted: false,
      completedAt: null,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      isDeleted: false,
    };
    const proj = computeGoalProjection(goalBehind, db.accounts, 1000, anchor);
    expect(proj.currentSaved).toBe(7000);
    expect(proj.remainingAmount).toBe(8000);
    expect(proj.monthsToGoal).toBe(8);
    expect(proj.scheduleStatus).toBe('behind');
    expect(proj.requiredMonthlyContribution).toBeGreaterThan(1000);
  });

  it('enforces exclusive account assignment across active goals, releases accounts on completion, and cleans up deleted accounts', () => {
    const store = useFinanceStore.getState();

    const g1 = store.addGoal({
      name: 'Emergency Fund',
      type: 'short_term',
      targetAmount: 15000,
      accountIds: ['acc-savings', 'acc-card'], // liability acc-card should be stripped
      targetDate: null,
      monthlyContribution: null,
      expectedAnnualReturn: 0,
      color: '#2563EB',
      icon: 'shield',
      notes: '',
    });
    expect(g1).not.toBeNull();
    expect(g1?.accountIds).toEqual(['acc-savings']);

    // For Goal 2, acc-savings is owned by Goal 1 (disabled in UI, rejected in store)
    const ownerMapForNew = getAssignedAccountOwnerMap(useFinanceStore.getState().data.goals);
    expect(ownerMapForNew.get('acc-savings')?.id).toBe(g1!.id);

    // Editing Goal 1 excludes Goal 1 itself so acc-savings remains editable
    const ownerMapForEdit = getAssignedAccountOwnerMap(
      useFinanceStore.getState().data.goals,
      g1!.id,
    );
    expect(ownerMapForEdit.has('acc-savings')).toBe(false);

    // Attempting to assign acc-savings to Goal 2 is rejected
    const conflictGoal = useFinanceStore.getState().addGoal({
      name: 'Vacation',
      type: 'short_term',
      targetAmount: 5000,
      accountIds: ['acc-savings'],
      targetDate: null,
      monthlyContribution: null,
      expectedAnnualReturn: 0,
      color: '#10B981',
      icon: 'plane',
      notes: '',
    });
    expect(conflictGoal).toBeNull();

    // Completing Goal 1 releases acc-savings so Goal 2 can now assign it
    useFinanceStore.getState().completeGoal(g1!.id);
    const g2 = useFinanceStore.getState().addGoal({
      name: 'Vacation',
      type: 'short_term',
      targetAmount: 5000,
      accountIds: ['acc-savings'],
      targetDate: null,
      monthlyContribution: null,
      expectedAnnualReturn: 0,
      color: '#10B981',
      icon: 'plane',
      notes: '',
    });
    expect(g2).not.toBeNull();
    expect(g2?.accountIds).toEqual(['acc-savings']);

    // Deleting acc-savings removes it from g2.accountIds
    useFinanceStore.getState().deleteAccount('acc-savings');
    const updatedG2 = useFinanceStore
      .getState()
      .data.goals.find((g) => g.id === g2!.id);
    expect(updatedG2?.accountIds).toEqual([]);
  });

  it('merges goals via LWW in syncEngine, computes overview, and populates Copilot goalsSummary', () => {
    const localDb = buildGoalsDb();
    const remoteDb = buildGoalsDb();

    localDb.goals = [
      {
        id: 'g-shared',
        name: 'House Down Payment',
        type: 'long_term',
        targetAmount: 50000,
        accountIds: ['acc-invest'],
        targetDate: null,
        monthlyContribution: 1500,
        expectedAnnualReturn: 6,
        color: '#8B5CF6',
        icon: 'home',
        notes: '',
        isCompleted: false,
        completedAt: null,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-10T00:00:00Z',
        isDeleted: false,
      },
    ];
    remoteDb.goals = [
      {
        ...localDb.goals[0],
        targetAmount: 60000,
        updatedAt: '2026-12-20T00:00:00Z',
      },
    ];

    const merged = mergeFinanceDatabases(localDb, remoteDb);
    expect(merged.merged.goals).toHaveLength(1);
    expect(merged.merged.goals[0]?.targetAmount).toBe(60000);

    const overview = computeGoalsOverview(merged.merged, '2026-12');
    expect(overview.totalSavedAcrossGoals).toBe(20000);
    expect(overview.totalTargetAcrossGoals).toBe(60000);
    expect(overview.unassignedAssetBalance).toBe(16000); // checking 9000 (3000 opening + 6000 net txs) + savings 7000
    expect(overview.unassignedAssetCount).toBe(2);

    const copilotCtx = buildCopilotContext(
      merged.merged,
      '2026-12',
      'When will I reach my house goal?',
    );
    expect(copilotCtx.goalsSummary.avgMonthlySavings6m).toBe(1000);
    expect(copilotCtx.goalsSummary.activeGoals).toHaveLength(1);
    expect(copilotCtx.goalsSummary.activeGoals[0]?.name).toBe('House Down Payment');
  });
});
