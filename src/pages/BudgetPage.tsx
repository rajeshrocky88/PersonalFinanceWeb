import React, { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { addMonths, format, parseISO, subMonths } from 'date-fns';
import { ChevronLeft, ChevronRight, Copy, FolderCog } from 'lucide-react';
import { useFinanceStore } from '@/store/useFinanceStore';
import { BUDGET_GROUPS } from '@/types/finance';
import { BudgetCategoryItem, computeMonthlySummary } from '@/utils/calculations';
import { formatMonthLabel } from '@/utils/formatters';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Money } from '@/components/ui/Money';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { CategoryManagerModal } from '@/components/transactions/CategoryManagerModal';

function BudgetCategoryRow({
  item,
  month,
  onSaveLimit,
  onInspectTransactions,
}: {
  item: BudgetCategoryItem;
  month: string;
  onSaveLimit: (categoryId: string, limit: number) => void;
  onInspectTransactions: (categoryId: string, month: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(item.budgeted));
  const skipBlurRef = useRef(false);

  const commitEdit = () => {
    const trimmed = draft.trim();
    if (trimmed !== '') {
      const val = Number(trimmed);
      if (Number.isFinite(val) && val >= 0) {
        onSaveLimit(item.category.id, val);
      }
    } else {
      setDraft(String(item.budgeted));
    }
    setEditing(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      skipBlurRef.current = true;
      commitEdit();
    }
    if (e.key === 'Escape') {
      skipBlurRef.current = true;
      setDraft(String(item.budgeted));
      setEditing(false);
    }
  };

  const barWidth = Math.min(100, Math.max(0, item.percentUsed));
  const barColor =
    item.status === 'over'
      ? 'bg-rose-500'
      : item.status === 'warning'
        ? 'bg-amber-500'
        : 'bg-emerald-500';

  return (
    <div className="grid grid-cols-1 items-center gap-3 py-3 md:grid-cols-12 md:gap-4">
      <div className="flex items-center gap-3 md:col-span-3 min-w-0">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white"
          style={{ backgroundColor: item.category.color }}
        >
          <CategoryIcon name={item.category.icon} className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
            {item.category.name}
          </div>
          {item.refunds > 0 && (
            <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
              Includes <Money amount={item.refunds} /> refund
            </div>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="md:col-span-3">
        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1">
          <span>{item.percentUsed.toFixed(0)}% used</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          <div
            className={`h-full rounded-full transition-all ${barColor}`}
            style={{ width: `${barWidth}%` }}
          />
        </div>
      </div>

      {/* Budgeted (Click to Edit) */}
      <div className="flex items-center justify-between md:col-span-2 md:justify-end">
        <span className="text-xs text-slate-400 md:hidden">Budgeted</span>
        {editing ? (
          <Input
            type="number"
            step="1"
            min="0"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (skipBlurRef.current) {
                skipBlurRef.current = false;
                return;
              }
              commitEdit();
            }}
            onKeyDown={handleKeyDown}
            className="h-7 w-24 text-right text-xs"
            autoFocus
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraft(String(item.budgeted));
              setEditing(true);
            }}
            className="rounded-md px-2 py-1 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            title="Click to edit monthly target"
          >
            <Money amount={item.budgeted} />
          </button>
        )}
      </div>

      {/* Actual Spent */}
      <div className="flex items-center justify-between md:col-span-2 md:justify-end">
        <span className="text-xs text-slate-400 md:hidden">Spent</span>
        <button
          type="button"
          onClick={() => onInspectTransactions(item.category.id, month)}
          className="text-sm font-medium text-slate-900 hover:text-blue-600 hover:underline dark:text-slate-100 dark:hover:text-blue-400 cursor-pointer"
          title="View transactions in this category"
        >
          <Money amount={item.netSpent} />
        </button>
      </div>

      {/* Remaining */}
      <div className="flex items-center justify-between md:col-span-2 md:justify-end">
        <span className="text-xs text-slate-400 md:hidden">Remaining</span>
        <span
          className={`text-sm font-semibold ${
            item.remaining < 0
              ? 'text-rose-600 dark:text-rose-400'
              : 'text-emerald-600 dark:text-emerald-400'
          }`}
        >
          <Money amount={item.remaining} />
        </span>
      </div>
    </div>
  );
}

export function BudgetPage() {
  const navigate = useNavigate();
  const data = useFinanceStore((s) => s.data);
  const selectedMonth = useFinanceStore((s) => s.selectedMonth);
  const setSelectedMonth = useFinanceStore((s) => s.setSelectedMonth);
  const upsertBudget = useFinanceStore((s) => s.upsertBudget);
  const copyBudgetsFromMonth = useFinanceStore((s) => s.copyBudgetsFromMonth);

  const [includePending, setIncludePending] = useState(true);
  const [catModalOpen, setCatModalOpen] = useState(false);

  const summary = useMemo(
    () => computeMonthlySummary(data, selectedMonth, includePending),
    [data, selectedMonth, includePending],
  );

  const shiftMonth = (delta: number) => {
    const d = parseISO(`${selectedMonth}-01`);
    const next = delta > 0 ? addMonths(d, 1) : subMonths(d, 1);
    setSelectedMonth(format(next, 'yyyy-MM'));
  };

  const prevMonthKey = format(subMonths(parseISO(`${selectedMonth}-01`), 1), 'yyyy-MM');

  const overallPercent =
    summary.totalBudgeted > 0
      ? Math.min(100, (summary.totalSpending / summary.totalBudgeted) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Header Bar */}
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
          <div className="min-w-[150px] text-center font-display text-base font-bold text-slate-900 dark:text-slate-100">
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
          <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includePending}
              onChange={(e) => setIncludePending(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300"
            />
            Include Pending
          </label>
          <Button
            variant="outline"
            size="sm"
            onClick={() => copyBudgetsFromMonth(prevMonthKey, selectedMonth)}
          >
            <Copy className="h-3.5 w-3.5" />
            Copy from {prevMonthKey}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setCatModalOpen(true)}>
            <FolderCog className="h-4 w-4" />
            Manage Categories
          </Button>
        </div>
      </div>

      {/* Overall Summary */}
      <Card className="p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <div className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Total Budgeted
            </div>
            <div className="mt-1 font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
              <Money amount={summary.totalBudgeted} />
            </div>
          </div>
          <div>
            <div className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Total Spent (Net)
            </div>
            <div className="mt-1 font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
              <Money amount={summary.totalSpending} />
            </div>
          </div>
          <div>
            <div className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Remaining Budget
            </div>
            <div
              className={`mt-1 font-display text-2xl font-bold ${
                summary.remainingBudget < 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              <Money amount={summary.remainingBudget} />
            </div>
          </div>
        </div>
        <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          <div
            className={`h-full rounded-full transition-all ${
              summary.remainingBudget < 0 ? 'bg-rose-500' : 'bg-blue-600'
            }`}
            style={{ width: `${overallPercent}%` }}
          />
        </div>
      </Card>

      {/* Three-Tier Groups: Fixed, Flexible, Non-Monthly */}
      {BUDGET_GROUPS.map((groupKey) => {
        const group = summary.budgetGroups[groupKey];
        return (
          <Card key={groupKey}>
            <CardHeader className="border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <CardTitle className="text-base">{group.label}</CardTitle>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                  {group.items.length}
                </span>
              </div>
              <div className="flex items-center gap-4 text-xs">
                <span className="text-slate-500">
                  Budgeted:{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    <Money amount={group.totalBudgeted} />
                  </strong>
                </span>
                <span className="text-slate-500">
                  Spent:{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    <Money amount={group.totalSpent} />
                  </strong>
                </span>
                <span
                  className={
                    group.totalRemaining < 0
                      ? 'font-semibold text-rose-600 dark:text-rose-400'
                      : 'font-semibold text-emerald-600 dark:text-emerald-400'
                  }
                >
                  Left: <Money amount={group.totalRemaining} />
                </span>
              </div>
            </CardHeader>

            <CardContent className="pt-2">
              {group.items.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400">
                  No expense categories assigned to {group.label}.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  <div className="hidden grid-cols-12 gap-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400 md:grid">
                    <div className="col-span-3">Category</div>
                    <div className="col-span-3">Progress</div>
                    <div className="col-span-2 text-right">Budgeted</div>
                    <div className="col-span-2 text-right">Actual</div>
                    <div className="col-span-2 text-right">Remaining</div>
                  </div>
                  {group.items.map((item) => (
                    <BudgetCategoryRow
                      key={item.category.id}
                      item={item}
                      month={selectedMonth}
                      onSaveLimit={(catId, limit) =>
                        upsertBudget(catId, selectedMonth, limit)
                      }
                      onInspectTransactions={(catId, m) =>
                        navigate(`/transactions?category=${catId}&month=${m}`)
                      }
                    />
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}

      <CategoryManagerModal open={catModalOpen} onOpenChange={setCatModalOpen} />
    </div>
  );
}
