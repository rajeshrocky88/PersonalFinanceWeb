import React, { useEffect, useMemo, useState } from 'react';
import { Lock, X } from 'lucide-react';
import { toast } from 'sonner';
import { useFinanceStore } from '@/store/useFinanceStore';
import {
  GOAL_COLORS,
  Goal,
  GoalType,
} from '@/types/finance';
import {
  computeAverageMonthlySavingsRate,
  getAssignedAccountOwnerMap,
  isGoalEligibleAccount,
} from '@/utils/goalCalculations';
import { roundCurrency } from '@/utils/calculations';
import { formatCurrency } from '@/utils/formatters';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Money } from '@/components/ui/Money';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { cn } from '@/utils/cn';

const GOAL_ICON_OPTIONS = [
  'piggy-bank',
  'home',
  'plane',
  'car',
  'laptop',
  'graduation-cap',
  'shield',
  'trending-up',
  'gem',
  'landmark',
  'gift',
  'sparkles',
] as const;

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  checking: 'Checking',
  savings: 'Savings',
  investment: 'Investment',
  cash: 'Cash',
};

export function GoalFormModal({
  open,
  onOpenChange,
  editingGoal,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingGoal?: Goal | null;
}) {
  const data = useFinanceStore((s) => s.data);
  const selectedMonth = useFinanceStore((s) => s.selectedMonth);
  const addGoal = useFinanceStore((s) => s.addGoal);
  const updateGoal = useFinanceStore((s) => s.updateGoal);

  const currency = data.metadata.currency || 'USD';
  const eligibleAccounts = useMemo(
    () => data.accounts.filter(isGoalEligibleAccount),
    [data.accounts],
  );
  const ownerMap = useMemo(
    () => getAssignedAccountOwnerMap(data.goals ?? [], editingGoal?.id),
    [data.goals, editingGoal?.id],
  );
  const savingsRate = useMemo(
    () => computeAverageMonthlySavingsRate(data, selectedMonth, 6),
    [data, selectedMonth],
  );

  const [name, setName] = useState('');
  const [goalType, setGoalType] = useState<GoalType>('short_term');
  const [targetAmount, setTargetAmount] = useState('');
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [targetDate, setTargetDate] = useState('');
  const [monthlyContribution, setMonthlyContribution] = useState('');
  const [expectedAnnualReturn, setExpectedAnnualReturn] = useState('0');
  const [color, setColor] = useState<string>(GOAL_COLORS[0]);
  const [icon, setIcon] = useState<string>('piggy-bank');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!open) return;
    if (editingGoal) {
      setName(editingGoal.name);
      setGoalType(editingGoal.type);
      setTargetAmount(String(editingGoal.targetAmount));
      setAccountIds(editingGoal.accountIds.filter((id) => !ownerMap.has(id)));
      setTargetDate(editingGoal.targetDate ?? '');
      setMonthlyContribution(
        editingGoal.monthlyContribution ? String(editingGoal.monthlyContribution) : '',
      );
      setExpectedAnnualReturn(String(editingGoal.expectedAnnualReturn ?? 0));
      setColor(editingGoal.color || GOAL_COLORS[0]);
      setIcon(editingGoal.icon || 'piggy-bank');
      setNotes(editingGoal.notes || '');
    } else {
      setName('');
      setGoalType('short_term');
      setTargetAmount('');
      setAccountIds([]);
      setTargetDate('');
      setMonthlyContribution('');
      setExpectedAnnualReturn('0');
      setColor(GOAL_COLORS[(data.goals?.length ?? 0) % GOAL_COLORS.length]);
      setIcon('piggy-bank');
      setNotes('');
    }
  }, [open, editingGoal, ownerMap, data.goals?.length]);

  const toggleAccount = (accId: string) => {
    if (ownerMap.has(accId)) return;
    setAccountIds((prev) =>
      prev.includes(accId) ? prev.filter((id) => id !== accId) : [...prev, accId],
    );
  };

  const assignedTotal = useMemo(
    () =>
      roundCurrency(
        eligibleAccounts
          .filter((a) => accountIds.includes(a.id))
          .reduce((sum, a) => sum + a.balance, 0),
      ),
    [eligibleAccounts, accountIds],
  );

  const parsedTarget = Number(targetAmount);
  const progressPct =
    Number.isFinite(parsedTarget) && parsedTarget > 0
      ? Math.min(100, Math.round((assignedTotal / parsedTarget) * 100))
      : 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error('Enter a goal name');
      return;
    }
    if (!Number.isFinite(parsedTarget) || parsedTarget <= 0) {
      toast.error('Enter a valid target amount greater than 0');
      return;
    }

    const parsedContribution = monthlyContribution.trim()
      ? Number(monthlyContribution)
      : null;
    if (
      parsedContribution !== null &&
      (!Number.isFinite(parsedContribution) || parsedContribution < 0)
    ) {
      toast.error('Monthly contribution must be 0 or greater');
      return;
    }

    const parsedReturn = expectedAnnualReturn.trim()
      ? Number(expectedAnnualReturn)
      : 0;
    if (!Number.isFinite(parsedReturn) || parsedReturn < 0 || parsedReturn > 50) {
      toast.error('Expected annual return must be between 0% and 50%');
      return;
    }

    const payload = {
      name: name.trim(),
      type: goalType,
      targetAmount: parsedTarget,
      accountIds,
      targetDate: targetDate.trim() || null,
      monthlyContribution:
        parsedContribution !== null && parsedContribution > 0 ? parsedContribution : null,
      expectedAnnualReturn: parsedReturn,
      color,
      icon,
      notes: notes.trim(),
    };

    const ok = editingGoal
      ? updateGoal(editingGoal.id, payload)
      : Boolean(addGoal(payload));
    if (ok) {
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={editingGoal ? `Edit Goal — ${editingGoal.name}` : 'Create Financial Goal'}
        description="Assign dedicated asset accounts to track progress without double-counting across goals."
        className="max-w-xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Goal Type */}
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
            {(
              [
                { value: 'short_term', label: 'Short-Term Goal' },
                { value: 'long_term', label: 'Long-Term Goal' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setGoalType(opt.value)}
                className={cn(
                  'rounded-lg py-1.5 text-xs font-semibold transition cursor-pointer',
                  goalType === opt.value
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-slate-100'
                    : 'text-slate-500 hover:text-slate-700 dark:text-slate-400',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Name & Target Amount */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="goal-name"
                className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Goal Name
              </label>
              <Input
                id="goal-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Emergency Fund, Home Down Payment"
                required
                autoFocus
              />
            </div>

            <div>
              <label
                htmlFor="goal-target-amount"
                className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Target Amount ({currency})
              </label>
              <Input
                id="goal-target-amount"
                type="number"
                step="0.01"
                min="1"
                value={targetAmount}
                onChange={(e) => setTargetAmount(e.target.value)}
                placeholder="10000"
                required
              />
            </div>
          </div>

          {/* Optional Target Date & Monthly Contribution */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Target Date (optional)
                </label>
                {targetDate && (
                  <button
                    type="button"
                    onClick={() => setTargetDate('')}
                    className="inline-flex items-center gap-0.5 text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                    Clear
                  </button>
                )}
              </div>
              <DatePicker
                value={targetDate}
                onChange={setTargetDate}
                placeholder="Pick target date"
                ariaLabel="Goal target date"
              />
            </div>

            <div>
              <label
                htmlFor="goal-monthly-contribution"
                className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Monthly Contribution (optional)
              </label>
              <Input
                id="goal-monthly-contribution"
                type="number"
                step="0.01"
                min="0"
                value={monthlyContribution}
                onChange={(e) => setMonthlyContribution(e.target.value)}
                placeholder={
                  savingsRate.avgMonthlySavings > 0
                    ? `Uses 6-mo avg (${formatCurrency(savingsRate.avgMonthlySavings, currency)})`
                    : 'Uses 6-mo avg savings'
                }
              />
            </div>
          </div>

          {/* Expected Annual Return */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="goal-annual-return"
                className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Expected Annual Return % (optional)
              </label>
              <Input
                id="goal-annual-return"
                type="number"
                step="0.1"
                min="0"
                max="50"
                value={expectedAnnualReturn}
                onChange={(e) => setExpectedAnnualReturn(e.target.value)}
                placeholder="0"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Use 0% for checking/cash or ~7% for long-term investment accounts.
              </p>
            </div>

            <div>
              <label
                htmlFor="goal-notes"
                className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Notes (optional)
              </label>
              <Input
                id="goal-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Keep in high-yield savings"
              />
            </div>
          </div>

          {/* Assign Accounts (Exclusive with Disabled State for Other Goals) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Assign Asset Accounts
              </span>
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Selected: <Money amount={assignedTotal} />
                {Number.isFinite(parsedTarget) && parsedTarget > 0 && (
                  <span className="ml-1.5 text-slate-500">({progressPct}%)</span>
                )}
              </span>
            </div>

            {eligibleAccounts.length === 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300">
                No asset accounts (Checking, Savings, Investment, Cash) found. Add an
                account first to track progress automatically.
              </div>
            ) : (
              <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2 dark:border-slate-800">
                {eligibleAccounts.map((acc) => {
                  const owningGoal = ownerMap.get(acc.id);
                  const isDisabled = Boolean(owningGoal);
                  const isChecked = !isDisabled && accountIds.includes(acc.id);

                  return (
                    <label
                      key={acc.id}
                      className={cn(
                        'flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-xs transition',
                        isDisabled
                          ? 'cursor-not-allowed bg-slate-50/70 opacity-60 dark:bg-slate-800/40'
                          : isChecked
                            ? 'cursor-pointer bg-blue-50/80 dark:bg-blue-950/40'
                            : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={isDisabled}
                          onChange={() => toggleAccount(acc.id)}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 disabled:cursor-not-allowed"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                              {acc.name}
                            </span>
                            <Badge variant="neutral">
                              {ACCOUNT_TYPE_LABELS[acc.type] ?? acc.type}
                            </Badge>
                            {owningGoal && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                                <Lock className="h-2.5 w-2.5" />
                                Assigned to {owningGoal.name}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                        <Money amount={acc.balance} />
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Color & Icon */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <span className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Color
              </span>
              <div className="flex flex-wrap gap-1.5">
                {GOAL_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    aria-label={`Select color ${c}`}
                    className={cn(
                      'h-6 w-6 rounded-full transition cursor-pointer',
                      color === c &&
                        'ring-2 ring-slate-900 ring-offset-2 dark:ring-slate-100 dark:ring-offset-slate-900',
                    )}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Icon
              </span>
              <div className="flex flex-wrap gap-1.5">
                {GOAL_ICON_OPTIONS.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    onClick={() => setIcon(ic)}
                    aria-label={`Select icon ${ic}`}
                    className={cn(
                      'flex h-7 w-7 items-center justify-center rounded-lg border transition cursor-pointer',
                      icon === ic
                        ? 'border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400'
                        : 'border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400',
                    )}
                  >
                    <CategoryIcon name={ic} className="h-3.5 w-3.5" />
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">
              {editingGoal ? 'Save Changes' : 'Create Goal'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
