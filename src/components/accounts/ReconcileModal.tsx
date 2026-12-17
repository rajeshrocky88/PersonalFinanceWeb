import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useFinanceStore } from '@/store/useFinanceStore';
import { Account, isLiabilityAccount } from '@/types/finance';
import { roundCurrency } from '@/utils/calculations';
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
  const [createAdjustmentTx, setCreateAdjustmentTx] = useState(true);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (account) {
      setNewBalance(String(account.balance));
      setCreateAdjustmentTx(true);
      setNote('');
    }
  }, [account]);

  if (!account) return null;

  const parsedNew = Number(newBalance);
  const diff = Number.isFinite(parsedNew) ? roundCurrency(parsedNew - account.balance) : 0;
  const isLiability = isLiabilityAccount(account.type);
  const isPositiveOutcome = isLiability ? diff < 0 : diff > 0;
  const isNegativeOutcome = isLiability ? diff > 0 : diff < 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(parsedNew)) {
      toast.error('Enter a valid balance');
      return;
    }
    reconcileAccountBalance(account.id, parsedNew, createAdjustmentTx, note.trim());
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
              <div className="text-slate-500 dark:text-slate-400">Current Balance</div>
              <div className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100">
                <Money amount={account.balance} />
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Adjustment Difference</div>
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
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Actual Current Balance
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
