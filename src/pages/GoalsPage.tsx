import { useMemo, useState } from 'react';
import {
  CalendarCheck2,
  CheckCircle2,
  Clock,
  Pencil,
  Plus,
  RotateCcw,
  Target,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { useFinanceStore } from '@/store/useFinanceStore';
import { Goal } from '@/types/finance';
import {
  computeGoalProjection,
  computeGoalsOverview,
} from '@/utils/goalCalculations';
import { formatDateDisplay, formatShortMonthLabel } from '@/utils/formatters';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Money } from '@/components/ui/Money';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { GoalFormModal } from '@/components/goals/GoalFormModal';
import { cn } from '@/utils/cn';

type GoalFilterTab = 'all' | 'short_term' | 'long_term' | 'completed';

export function GoalsPage() {
  const data = useFinanceStore((s) => s.data);
  const selectedMonth = useFinanceStore((s) => s.selectedMonth);
  const deleteGoal = useFinanceStore((s) => s.deleteGoal);
  const completeGoal = useFinanceStore((s) => s.completeGoal);
  const reopenGoal = useFinanceStore((s) => s.reopenGoal);

  const [tab, setTab] = useState<GoalFilterTab>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);
  const [pendingDeleteGoal, setPendingDeleteGoal] = useState<Goal | null>(null);

  const overview = useMemo(
    () => computeGoalsOverview(data, selectedMonth),
    [data, selectedMonth],
  );

  const allProjections = useMemo(
    () =>
      (data.goals ?? [])
        .filter((g) => !g.isDeleted)
        .map((goal) =>
          computeGoalProjection(
            goal,
            data.accounts,
            overview.savingsRate.avgMonthlySavings,
          ),
        ),
    [data.goals, data.accounts, overview.savingsRate.avgMonthlySavings],
  );

  const filteredProjections = useMemo(() => {
    return allProjections.filter((p) => {
      if (tab === 'completed') return p.goal.isCompleted;
      if (p.goal.isCompleted) return false;
      if (tab === 'short_term') return p.goal.type === 'short_term';
      if (tab === 'long_term') return p.goal.type === 'long_term';
      return true;
    });
  }, [allProjections, tab]);

  const formatProjectedMonth = (isoDate: string | null) => {
    if (!isoDate) return null;
    return formatShortMonthLabel(isoDate.slice(0, 7));
  };

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Total Saved for Goals
          </div>
          <div className="mt-2 font-display text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            <Money amount={overview.totalSavedAcrossGoals} />
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Across {overview.activeGoalsCount} active{' '}
            {overview.activeGoalsCount === 1 ? 'goal' : 'goals'}
          </div>
        </Card>

        <Card className="p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Total Goal Target
          </div>
          <div className="mt-2 font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            <Money amount={overview.totalTargetAcrossGoals} />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-blue-600 transition-all"
                style={{ width: `${overview.overallProgressPercent}%` }}
              />
            </div>
            <span className="text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300">
              {overview.overallProgressPercent.toFixed(0)}%
            </span>
          </div>
        </Card>

        <Card className="p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Avg Monthly Savings (6-Mo)
          </div>
          <div
            className={cn(
              'mt-2 font-display text-2xl font-bold',
              overview.savingsRate.avgMonthlySavings >= 0
                ? 'text-blue-600 dark:text-blue-400'
                : 'text-rose-600 dark:text-rose-400',
            )}
          >
            <Money amount={overview.savingsRate.avgMonthlySavings} showSign />
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {overview.savingsRate.monthsWithData > 0
              ? `${overview.savingsRate.avgSavingsRatePercent.toFixed(1)}% of income (${overview.savingsRate.monthsWithData} mo data)`
              : 'Add transactions to calculate'}
          </div>
        </Card>

        <Card className="p-5">
          <div className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Unassigned Asset Funds
          </div>
          <div className="mt-2 font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            <Money amount={overview.unassignedAssetBalance} />
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {overview.unassignedAssetCount}{' '}
            {overview.unassignedAssetCount === 1 ? 'account' : 'accounts'} available to
            assign
          </div>
        </Card>
      </div>

      {/* Filter Tabs & CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { value: 'all', label: `All Active (${overview.activeGoalsCount})` },
              { value: 'short_term', label: 'Short-Term' },
              { value: 'long_term', label: 'Long-Term' },
              { value: 'completed', label: `Completed (${overview.completedGoalsCount})` },
            ] as const
          ).map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setTab(opt.value)}
              className={cn(
                'rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer',
                tab === opt.value
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300',
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <Button
          onClick={() => {
            setEditingGoal(null);
            setModalOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          Add Goal
        </Button>
      </div>

      {/* Goals Grid */}
      {filteredProjections.length === 0 ? (
        <Card className="p-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
            <Target className="h-6 w-6" />
          </div>
          <h3 className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            {tab === 'completed' ? 'No completed goals yet' : 'No goals in this view'}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
            {tab === 'completed'
              ? 'When you mark an active goal as completed, it will appear here and its assigned accounts will be freed for your next goal.'
              : 'Create a short-term or long-term financial goal and assign dedicated checking, savings, or investment accounts to track when you will reach it.'}
          </p>
          {tab !== 'completed' && (
            <Button
              size="sm"
              className="mt-4"
              onClick={() => {
                setEditingGoal(null);
                setModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              Create Your First Goal
            </Button>
          )}
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filteredProjections.map((proj) => {
            const { goal } = proj;
            const statusBadge =
              proj.scheduleStatus === 'completed'
                ? { label: 'Completed', variant: 'success' as const }
                : proj.scheduleStatus === 'achieved'
                  ? { label: 'Goal Reached', variant: 'success' as const }
                  : proj.scheduleStatus === 'behind'
                    ? {
                        label:
                          proj.scheduleDeltaMonths && proj.scheduleDeltaMonths > 0
                            ? `Behind by ${proj.scheduleDeltaMonths} mo`
                            : 'Behind Target',
                        variant: 'warning' as const,
                      }
                    : proj.scheduleStatus === 'on_track'
                      ? { label: 'On Track', variant: 'info' as const }
                      : { label: 'Needs Savings Rate', variant: 'neutral' as const };

            return (
              <Card
                key={goal.id}
                className="flex flex-col justify-between transition hover:shadow-md"
              >
                <CardContent className="space-y-4 pt-5">
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                        style={{
                          backgroundColor: `${goal.color}1A`,
                          color: goal.color,
                        }}
                      >
                        <CategoryIcon name={goal.icon} className="h-5 w-5" />
                      </div>
                      <div>
                        <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                          {goal.name}
                        </h3>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <Badge variant="neutral">
                            {goal.type === 'long_term' ? 'Long-Term' : 'Short-Term'}
                          </Badge>
                          <Badge variant={statusBadge.variant}>{statusBadge.label}</Badge>
                        </div>
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="font-display text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {proj.progressPercent.toFixed(1)}%
                      </div>
                      {goal.targetDate && (
                        <div className="text-[11px] text-slate-400">
                          Target {formatDateDisplay(goal.targetDate)}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div>
                    <div className="mb-1.5 flex items-baseline justify-between text-xs">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        <Money amount={proj.currentSaved} />{' '}
                        <span className="font-normal text-slate-500">
                          of <Money amount={goal.targetAmount} />
                        </span>
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {proj.remainingAmount > 0 ? (
                          <>
                            <Money amount={proj.remainingAmount} /> left
                          </>
                        ) : (
                          '100% funded'
                        )}
                      </span>
                    </div>

                    <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${proj.progressPercent}%`,
                          backgroundColor: goal.color,
                        }}
                      />
                    </div>
                  </div>

                  {/* Assigned Accounts */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      Assigned Accounts
                    </div>
                    {proj.assignedAccounts.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        {goal.isCompleted
                          ? 'Accounts released upon completion.'
                          : 'No accounts assigned yet — edit goal to link checking, savings, or investment accounts.'}
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {proj.assignedAccounts.map((acc) => (
                          <span
                            key={acc.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200"
                          >
                            <span className="font-medium">{acc.name}</span>
                            <span className="text-slate-400">·</span>
                            <span className="font-semibold tabular-nums">
                              <Money amount={acc.balance} />
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Savings Rate & Timeline Projection */}
                  {!goal.isCompleted && (
                    <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/40">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                          {proj.scheduleStatus === 'achieved' ? (
                            <>
                              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                              Target already reached!
                            </>
                          ) : proj.projectedDate && proj.monthsToGoal !== null ? (
                            <>
                              <CalendarCheck2 className="h-4 w-4 text-blue-500" />
                              Projected: {formatProjectedMonth(proj.projectedDate)} (
                              {proj.monthsToGoal}{' '}
                              {proj.monthsToGoal === 1 ? 'month' : 'months'})
                            </>
                          ) : (
                            <>
                              <Clock className="h-4 w-4 text-amber-500" />
                              Add positive monthly savings or a custom contribution to
                              project date
                            </>
                          )}
                        </div>

                        <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <TrendingUp className="h-3.5 w-3.5" />
                          {proj.rateSource === 'custom' ? 'Planned' : '6-mo avg'}:{' '}
                          <Money amount={proj.effectiveMonthlyRate} />/mo
                          {(goal.expectedAnnualReturn ?? 0) > 0 && (
                            <span> · {goal.expectedAnnualReturn}%/yr</span>
                          )}
                        </div>
                      </div>

                      {proj.scheduleStatus === 'behind' &&
                        proj.requiredMonthlyContribution !== null &&
                        proj.requiredMonthlyContribution > 0 && (
                          <div className="mt-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                            Need{' '}
                            <Money amount={proj.requiredMonthlyContribution} />
                            /mo to reach your target by{' '}
                            {goal.targetDate
                              ? formatDateDisplay(goal.targetDate)
                              : 'target date'}
                            .
                          </div>
                        )}
                    </div>
                  )}

                  {goal.notes && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {goal.notes}
                    </p>
                  )}
                </CardContent>

                <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 dark:border-slate-800">
                  {goal.isCompleted ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => reopenGoal(goal.id)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reopen Goal
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => completeGoal(goal.id)}
                      className="text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Mark Completed
                    </Button>
                  )}

                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setEditingGoal(goal);
                        setModalOpen(true);
                      }}
                      aria-label="Edit goal"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setPendingDeleteGoal(goal)}
                      aria-label="Delete goal"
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

      <GoalFormModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        editingGoal={editingGoal}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteGoal)}
        onOpenChange={(o) => !o && setPendingDeleteGoal(null)}
        title={`Delete "${pendingDeleteGoal?.name ?? ''}"?`}
        description="This removes the goal and frees any assigned accounts for other goals. Your accounts and transactions are not affected."
        confirmLabel="Delete Goal"
        onConfirm={() => {
          if (pendingDeleteGoal) {
            deleteGoal(pendingDeleteGoal.id);
          }
        }}
      />
    </div>
  );
}
