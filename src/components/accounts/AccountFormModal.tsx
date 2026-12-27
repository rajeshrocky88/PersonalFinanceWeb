import React, { useEffect, useState } from 'react';
import { z } from 'zod';
import { toast } from 'sonner';
import { useFinanceStore } from '@/store/useFinanceStore';
import { ACCOUNT_TYPES, Account, AccountType, isLiabilityAccount } from '@/types/finance';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';

const accountFormSchema = z.object({
  name: z.string().min(1, 'Account name is required'),
  type: z.enum(ACCOUNT_TYPES),
  institution: z.string(),
  balance: z.number(),
});

const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  checking: 'Checking',
  savings: 'Savings',
  credit_card: 'Credit Card',
  cash: 'Cash',
  investment: 'Investment',
  loan: 'Loan',
};

export function AccountFormModal({
  open,
  onOpenChange,
  editingAccount,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingAccount?: Account | null;
}) {
  const rawAccounts = useFinanceStore((s) => s.data.accounts);
  const addAccount = useFinanceStore((s) => s.addAccount);
  const updateAccount = useFinanceStore((s) => s.updateAccount);

  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('checking');
  const [institution, setInstitution] = useState('');
  const [balance, setBalance] = useState('0');

  useEffect(() => {
    if (!open) return;
    if (editingAccount) {
      setName(editingAccount.name);
      setType(editingAccount.type);
      setInstitution(editingAccount.institution);
      setBalance(String(editingAccount.balance));
    } else {
      setName('');
      setType('checking');
      setInstitution('');
      setBalance('0');
    }
  }, [open, editingAccount]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = accountFormSchema.safeParse({
      name: name.trim(),
      type,
      institution: institution.trim(),
      balance: Number(balance),
    });

    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? 'Invalid account data');
      return;
    }

    const duplicate = rawAccounts.some(
      (a) =>
        !a.isDeleted &&
        a.id !== editingAccount?.id &&
        a.name.trim().toLowerCase() === parsed.data.name.toLowerCase(),
    );
    if (duplicate) {
      toast.error(`An account named "${parsed.data.name}" already exists`);
      return;
    }

    if (editingAccount) {
      updateAccount(editingAccount.id, parsed.data);
    } else {
      addAccount(parsed.data);
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={editingAccount ? 'Edit Account' : 'Add Account'}
        description="Configure account details and starting/current balance."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="account-name-input"
              className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
            >
              Account Name
            </label>
            <Input
              id="account-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Free Checking (...6777)"
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="account-type-select"
                className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Account Type
              </label>
              <Select
                id="account-type-select"
                value={type}
                onChange={(e) => setType(e.target.value as AccountType)}
              >
                {ACCOUNT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {ACCOUNT_TYPE_LABELS[t]}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label
                htmlFor="account-institution-input"
                className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Institution
              </label>
              <Input
                id="account-institution-input"
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
                placeholder="e.g. Chase, Ally, Fidelity"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="account-balance-input"
              className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
            >
              {isLiabilityAccount(type) ? 'Current Balance Owed' : 'Current Balance'}
            </label>
            <Input
              id="account-balance-input"
              type="number"
              step="0.01"
              value={balance}
              onChange={(e) => setBalance(e.target.value)}
              required
            />
            {isLiabilityAccount(type) && (
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Enter liability balances as positive amounts owed (e.g., 1250.00).
              </p>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">{editingAccount ? 'Save Changes' : 'Create Account'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
