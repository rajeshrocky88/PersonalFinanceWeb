import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useFinanceStore } from '@/store/useFinanceStore';
import { Account } from '@/types/finance';
import { roundCurrency } from '@/utils/calculations';
import { formatCurrency, formatLocalDate } from '@/utils/formatters';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input, Select } from '@/components/ui/Input';
import { Money } from '@/components/ui/Money';

export function PayCreditCardModal({
  account,
  onClose,
}: {
  account: Account | null;
  onClose: () => void;
}) {
  const rawAccounts = useFinanceStore((s) => s.data.accounts);
  const currency = useFinanceStore((s) => s.data.metadata.currency);
  const payCreditCardBill = useFinanceStore((s) => s.payCreditCardBill);

  const fundingAccounts = useMemo(
    () =>
      rawAccounts.filter(
        (a) => !a.isDeleted && (a.type === 'checking' || a.type === 'savings'),
      ),
    [rawAccounts],
  );

  const [fromAccountId, setFromAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(() => formatLocalDate());
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!account) return;
    const defaultFrom =
      fundingAccounts.find((a) => a.type === 'checking') ?? fundingAccounts[0];
    setFromAccountId(defaultFrom?.id ?? '');
    setAmount(account.balance > 0 ? String(account.balance) : '');
    setDate(formatLocalDate());
    setNotes('');
  }, [account, fundingAccounts]);

  if (!account) return null;

  const parsedAmount = Number(amount);
  const validPositive = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const remainingBalance = roundCurrency(
    account.balance - (validPositive ? parsedAmount : 0),
  );
  const selectedFundingAcc = fundingAccounts.find((a) => a.id === fromAccountId);
  const exceedsFundingBalance =
    Boolean(selectedFundingAcc) &&
    validPositive &&
    parsedAmount > (selectedFundingAcc?.balance ?? 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromAccountId) {
      toast.error('Select a checking or savings account to pay from');
      return;
    }
    if (!validPositive) {
      toast.error('Enter a valid positive payment amount');
      return;
    }
    const ok = payCreditCardBill({
      creditCardAccountId: account.id,
      fromAccountId,
      amount: parsedAmount,
      date,
      notes: notes.trim(),
    });
    if (ok) {
      onClose();
    }
  };

  return (
    <Dialog open={Boolean(account)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Pay Bill — ${account.name}`}
        description="Log a credit card payment from a checking or savings account."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/60">
            <div>
              <div className="text-slate-500 dark:text-slate-400">Current Balance Owed</div>
              <div className="mt-1 text-base font-semibold text-rose-600 dark:text-rose-400">
                <Money amount={account.balance} />
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">Balance After Payment</div>
              <div className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100">
                <Money amount={remainingBalance} />
              </div>
            </div>
          </div>

          {fundingAccounts.length === 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300">
              No Checking or Savings accounts available. Add one first to pay this credit
              card bill.
            </div>
          ) : (
            <div>
              <label
                htmlFor="pay-bill-from-account"
                className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Pay From (Checking / Savings)
              </label>
              <Select
                id="pay-bill-from-account"
                value={fromAccountId}
                onChange={(e) => setFromAccountId(e.target.value)}
                required
              >
                {fundingAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({acc.type === 'checking' ? 'Checking' : 'Savings'} —{' '}
                    {formatCurrency(acc.balance, currency)})
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label
                htmlFor="pay-bill-amount"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Payment Amount
              </label>
              {account.balance > 0 && parsedAmount !== account.balance && (
                <button
                  type="button"
                  onClick={() => setAmount(String(account.balance))}
                  className="text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400 cursor-pointer"
                >
                  Pay Full Balance
                </button>
              )}
            </div>
            <Input
              id="pay-bill-amount"
              type="number"
              step="0.01"
              min="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              required
              autoFocus
            />
            {exceedsFundingBalance && selectedFundingAcc && (
              <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                Note: Payment exceeds {selectedFundingAcc.name}&apos;s current balance (
                {formatCurrency(selectedFundingAcc.balance, currency)}).
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Payment Date
            </label>
            <DatePicker
              value={date}
              onChange={setDate}
              ariaLabel="Payment date"
            />
          </div>

          <div>
            <label
              htmlFor="pay-bill-notes"
              className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
            >
              Notes (optional)
            </label>
            <Input
              id="pay-bill-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Monthly statement payment"
            />
          </div>

          <p className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
            Submitting logs paired <strong>Transfer (Out)</strong> and{' '}
            <strong>Transfer (In)</strong> transactions under{' '}
            <strong>Credit Card Payment</strong> and updates both account balances.
          </p>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={fundingAccounts.length === 0}>
              Pay Bill
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
