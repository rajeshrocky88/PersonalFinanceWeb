import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useFinanceStore } from '@/store/useFinanceStore';
import { Account, isLiabilityAccount } from '@/types/finance';
import { computeInvestmentPerformance, roundCurrency } from '@/utils/calculations';
import { formatPercent } from '@/utils/formatters';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Money } from '@/components/ui/Money';

export function ReconcileModal({
  account,
  onClose,
}: {
  account: Account | null;
  onClose: () => void;
}) {
  const reconcileAccountBalance = useFinanceStore((s) => s.reconcileAccountBalance);
  const [newBalance, setNewBalance] = useState('');
  const [investedAmount, setInvestedAmount] = useState('');
  const [createAdjustmentTx, setCreateAdjustmentTx] = useState(true);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (account) {
      setNewBalance(String(account.balance));
      setInvestedAmount(
        account.type === 'investment' &&
          account.investedAmount !== null &&
          account.investedAmount !== undefined
          ? String(account.investedAmount)
          : '',
      );
      setCreateAdjustmentTx(account.type !== 'investment');
      setNote('');
    }
  }, [account]);

  if (!account) return null;

  const isInvestment = account.type === 'investment';
  const parsedNew = Number(newBalance);
  const diff = Number.isFinite(parsedNew) ? roundCurrency(parsedNew - account.balance) : 0;
  const isLiability = isLiabilityAccount(account.type);
  const isPositiveOutcome = isLiability ? diff < 0 : diff > 0;
  const isNegativeOutcome = isLiability ? diff > 0 : diff < 0;

  const investmentPreview =
    isInvestment &&
    investedAmount.trim() !== '' &&
    Number.isFinite(Number(investedAmount)) &&
    Number(investedAmount) >= 0 &&
    Number.isFinite(parsedNew)
      ? computeInvestmentPerformance({
          type: 'investment',
          balance: parsedNew,
          investedAmount: Number(investedAmount),
        })
      : null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(parsedNew)) {
      toast.error('Enter a valid balance');
      return;
    }
    let nextInvested: number | null | undefined;
    if (isInvestment) {
      if (investedAmount.trim() === '') {
        nextInvested = null;
      } else {
        const invNum = Number(investedAmount);
        if (!Number.isFinite(invNum) || invNum < 0) {
          toast.error('Original investment amount must be 0 or greater');
          return;
        }
        nextInvested = invNum;
      }
    }
    reconcileAccountBalance(
      account.id,
      parsedNew,
      createAdjustmentTx,
      note.trim(),
      nextInvested,
    );
    onClose();
  };

  return (
    <Dialog open={Boolean(account)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Update Balance — ${account.name}`}
        description="Reconcile your recorded balance with your latest bank statement."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/60">
            <div>
              <div className="text-slate-500 dark:text-slate-400">
                {isInvestment ? 'Previous Account Value' : 'Current Balance'}
              </div>
              <div className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100">
                <Money amount={account.balance} />
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">
                {investmentPreview ? 'Profit / Loss' : 'Adjustment Difference'}
              </div>
              {investmentPreview ? (
                <div
                  className={`mt-1 text-base font-semibold ${
                    investmentPreview.gainLoss > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : investmentPreview.gainLoss < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-500'
                  }`}
                >
                  <Money amount={investmentPreview.gainLoss} showSign />
                  {investmentPreview.gainLossPercent !== null && (
                    <span className="ml-1 text-xs">
                      ({formatPercent(investmentPreview.gainLossPercent, true)})
                    </span>
                  )}
                </div>
              ) : (
                <div
                  className={`mt-1 text-base font-semibold ${
                    isPositiveOutcome
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : isNegativeOutcome
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-500'
                  }`}
                >
                  <Money amount={diff} showSign />
                </div>
              )}
            </div>
          </div>

          {isInvestment && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Original Investment Amount
              </label>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={investedAmount}
                onChange={(e) => setInvestedAmount(e.target.value)}
                placeholder="e.g. 10000"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              {isInvestment ? 'Current Account Value' : 'Actual Current Balance'}
            </label>
            <Input
              type="number"
              step="0.01"
              value={newBalance}
              onChange={(e) => setNewBalance(e.target.value)}
              required
              autoFocus
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Note (optional)
            </label>
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Reconciled with December statement"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={createAdjustmentTx}
              onChange={(e) => setCreateAdjustmentTx(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            Log an auto-adjustment transaction for the difference
          </label>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Update Balance</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
