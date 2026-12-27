import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight } from 'lucide-react';
import { z } from 'zod';
import { toast } from 'sonner';
import { useFinanceStore } from '@/store/useFinanceStore';
import {
  FlowDirection,
  getEffectiveTransactionType,
  getTransactionFlowDirection,
  Transaction,
  TransactionType,
} from '@/types/finance';
import { formatLocalDate } from '@/utils/formatters';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { DatePicker } from '@/components/ui/DatePicker';
import { Input, Select, Textarea } from '@/components/ui/Input';

const txFormSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid date required'),
  merchant: z.string().min(1, 'Merchant is required'),
  accountId: z.string().min(1, 'Account is required'),
  categoryId: z.string().min(1, 'Category is required'),
  type: z.enum(['debit', 'credit', 'transfer']),
  amount: z.number().nonnegative('Amount cannot be negative'),
});

export function TransactionFormModal({
  open,
  onOpenChange,
  editingTx,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingTx?: Transaction | null;
}) {
  const rawAccounts = useFinanceStore((s) => s.data.accounts);
  const rawCategories = useFinanceStore((s) => s.data.categories);
  const accounts = useMemo(() => rawAccounts.filter((a) => !a.isDeleted), [rawAccounts]);
  const categories = useMemo(() => rawCategories.filter((c) => !c.isDeleted), [rawCategories]);
  const addTransaction = useFinanceStore((s) => s.addTransaction);
  const updateTransaction = useFinanceStore((s) => s.updateTransaction);
  const addTransfer = useFinanceStore((s) => s.addTransfer);
  const profilesRegistry = useFinanceStore((s) => s.profilesRegistry);
  const activeProfileId = useFinanceStore((s) => s.activeProfileId);
  const currency = useFinanceStore((s) => s.data.metadata.currency);

  const activeProfileName = useMemo(() => {
    const active = profilesRegistry.profiles.filter((p) => !p.isDeleted);
    return (active.find((p) => p.id === activeProfileId) ?? active[0])?.name || 'Primary';
  }, [profilesRegistry.profiles, activeProfileId]);

  const [type, setType] = useState<TransactionType>('debit');
  const [transferMode, setTransferMode] = useState<'paired' | 'single'>('paired');
  const [transferDirection, setTransferDirection] = useState<FlowDirection>('debit');

  const [date, setDate] = useState(() => formatLocalDate());
  const [merchant, setMerchant] = useState('');
  const [originalStatement, setOriginalStatement] = useState('');
  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [owner, setOwner] = useState('Personal');
  const [pending, setPending] = useState(false);
  const [reviewed, setReviewed] = useState(true);
  const [autoUpdateBalance, setAutoUpdateBalance] = useState(true);

  // Paired transfer fields
  const [fromAccountId, setFromAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');

  const defaultCategoryForType = (targetType: TransactionType) => {
    if (targetType === 'credit') {
      return categories.find((c) => c.type === 'income')?.id ?? categories[0]?.id ?? '';
    }
    if (targetType === 'transfer') {
      return (
        categories.find(
          (c) =>
            c.type === 'transfer' &&
            c.name.trim().toLowerCase() !== 'balance adjustment',
        )?.id ??
        categories.find((c) => c.type === 'transfer')?.id ??
        categories[0]?.id ??
        ''
      );
    }
    return categories.find((c) => c.type === 'expense')?.id ?? categories[0]?.id ?? '';
  };

  useEffect(() => {
    if (!open) return;
    if (editingTx) {
      const cat = categories.find((c) => c.id === editingTx.categoryId);
      const effType = getEffectiveTransactionType(editingTx, cat);
      setType(effType);
      setTransferMode('single');
      setTransferDirection(getTransactionFlowDirection(editingTx));
      setDate(editingTx.date);
      setMerchant(editingTx.merchant);
      setOriginalStatement(editingTx.originalStatement);
      setAccountId(editingTx.accountId);
      setCategoryId(editingTx.categoryId);
      setAmount(String(editingTx.amount));
      setNotes(editingTx.notes);
      setTagsInput(editingTx.tags.join(', '));
      setOwner(editingTx.owner || 'Personal');
      setPending(editingTx.pending);
      setReviewed(editingTx.reviewed);
      setAutoUpdateBalance(editingTx.affectsBalance !== false);
    } else {
      setType('debit');
      setTransferMode(accounts.length >= 2 ? 'paired' : 'single');
      setTransferDirection('debit');
      setDate(formatLocalDate());
      setMerchant('');
      setOriginalStatement('');
      setAccountId(accounts[0]?.id ?? '');
      setCategoryId(defaultCategoryForType('debit'));
      setAmount('');
      setNotes('');
      setTagsInput('');
      setOwner('Personal');
      setPending(false);
      setReviewed(true);
      setAutoUpdateBalance(true);
      setFromAccountId(accounts[0]?.id ?? '');
      setToAccountId(accounts[1]?.id ?? accounts[0]?.id ?? '');
    }
  }, [open, editingTx]);

  const handleTypeChange = (nextType: TransactionType) => {
    // Preserve prior flow direction when switching an entry into 'transfer'
    if (nextType === 'transfer' && type !== 'transfer') {
      setTransferDirection(type === 'credit' ? 'credit' : 'debit');
    }
    setType(nextType);

    // Auto-select an appropriate category if current category doesn't match the chosen type
    const currentCat = categories.find((c) => c.id === categoryId);
    const expectedCatType =
      nextType === 'credit' ? 'income' : nextType === 'transfer' ? 'transfer' : 'expense';
    if (!currentCat || currentCat.type !== expectedCatType) {
      const nextCatId = defaultCategoryForType(nextType);
      if (nextCatId) setCategoryId(nextCatId);
    }
  };

  const isPairedTransferEntry =
    type === 'transfer' && !editingTx && transferMode === 'paired';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (isPairedTransferEntry) {
      const amt = Number(amount);
      if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) {
        toast.error('Select two different accounts for a paired transfer');
        return;
      }
      if (!Number.isFinite(amt) || amt <= 0) {
        toast.error('Enter a valid positive transfer amount');
        return;
      }
      addTransfer({
        fromAccountId,
        toAccountId,
        amount: amt,
        date,
        notes,
        pending,
      });
      onOpenChange(false);
      return;
    }

    const parsed = txFormSchema.safeParse({
      date,
      merchant: merchant.trim(),
      accountId,
      categoryId,
      type,
      amount: Number(amount),
    });

    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? 'Invalid transaction fields');
      return;
    }
    if (!editingTx && parsed.data.amount <= 0) {
      toast.error('Amount must be greater than 0');
      return;
    }

    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const now = new Date().toISOString();
    const resolvedTransferDirection =
      parsed.data.type === 'transfer' ? transferDirection : null;

    if (editingTx) {
      updateTransaction(
        editingTx.id,
        {
          date: parsed.data.date,
          merchant: parsed.data.merchant,
          originalStatement: originalStatement.trim(),
          accountId: parsed.data.accountId,
          categoryId: parsed.data.categoryId,
          type: parsed.data.type,
          transferDirection: resolvedTransferDirection,
          transferGroupId:
            parsed.data.type === 'transfer' ? editingTx.transferGroupId : null,
          amount: parsed.data.amount,
          notes: notes.trim(),
          tags,
          owner: owner.trim() || 'Personal',
          pending,
          reviewed,
          reviewedAt: reviewed ? editingTx.reviewedAt ?? now : null,
          reviewedBy: reviewed ? editingTx.reviewedBy ?? 'Web' : null,
        },
        autoUpdateBalance,
      );
    } else {
      addTransaction(
        {
          externalId: null,
          date: parsed.data.date,
          merchant: parsed.data.merchant,
          originalStatement: originalStatement.trim(),
          accountId: parsed.data.accountId,
          categoryId: parsed.data.categoryId,
          type: parsed.data.type,
          transferDirection: resolvedTransferDirection,
          amount: parsed.data.amount,
          notes: notes.trim(),
          tags,
          owner: owner.trim() || 'Personal',
          pending,
          reviewed,
          reviewedAt: reviewed ? now : null,
          reviewedBy: reviewed ? 'Web' : null,
        },
        autoUpdateBalance,
      );
    }

    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={editingTx ? 'Edit Transaction' : 'Add Transaction'}
        description={
          editingTx
            ? `Update transaction details in ${activeProfileName} (${currency}).`
            : `Log a Debit, Credit, or Transfer transaction in ${activeProfileName} (${currency}).`
        }
        maxWidthClass="max-w-xl"
      >
        {/* 3-Way Transaction Type Pill Selector */}
        <div className="mb-4 grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
          {(
            [
              { id: 'debit', label: 'Debit', icon: ArrowUpRight },
              { id: 'credit', label: 'Credit', icon: ArrowDownLeft },
              { id: 'transfer', label: 'Transfer', icon: ArrowLeftRight },
            ] as const
          ).map((opt) => {
            const Icon = opt.icon;
            const active = type === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleTypeChange(opt.id)}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {opt.label}
              </button>
            );
          })}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {editingTx?.transferGroupId && type === 'transfer' && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-800 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-300">
              Linked transfer: updating amount, date, notes, or pending status will automatically update both accounts.
            </div>
          )}

          {type === 'transfer' && !editingTx && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/40">
              <span className="font-medium text-slate-600 dark:text-slate-300">
                Transfer Mode:
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setTransferMode('paired')}
                  disabled={accounts.length < 2}
                  className={`rounded-md px-2.5 py-1 font-medium transition cursor-pointer disabled:opacity-40 ${
                    transferMode === 'paired'
                      ? 'bg-blue-600 text-white'
                      : 'bg-white text-slate-600 border border-slate-200 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  Between My Accounts
                </button>
                <button
                  type="button"
                  onClick={() => setTransferMode('single')}
                  className={`rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${
                    transferMode === 'single'
                      ? 'bg-blue-600 text-white'
                      : 'bg-white text-slate-600 border border-slate-200 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  Single Account
                </button>
              </div>
            </div>
          )}

          {isPairedTransferEntry ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    From Account (Outgoing)
                  </label>
                  <Select
                    value={fromAccountId}
                    onChange={(e) => setFromAccountId(e.target.value)}
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    To Account (Incoming / CC Payment)
                  </label>
                  <Select
                    value={toAccountId}
                    onChange={(e) => setToAccountId(e.target.value)}
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Date
                  </label>
                  <DatePicker value={date} onChange={setDate} ariaLabel="Transfer date" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Amount
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    min={editingTx ? '0' : '0.01'}
                    placeholder="0.00"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Notes
                </label>
                <Input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional transfer note..."
                />
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Amount
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    min={editingTx ? '0' : '0.01'}
                    placeholder="0.00"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Date
                  </label>
                  <DatePicker value={date} onChange={setDate} ariaLabel="Transaction date" />
                </div>
              </div>

              {type === 'transfer' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Transfer Direction (Account Balance Impact)
                  </label>
                  <Select
                    value={transferDirection}
                    onChange={(e) => setTransferDirection(e.target.value as FlowDirection)}
                  >
                    <option value="debit">
                      Outgoing / Debit (- from asset, + on credit card)
                    </option>
                    <option value="credit">
                      Incoming / Credit (+ into asset, - payment to credit card)
                    </option>
                  </Select>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Merchant / Description
                  </label>
                  <Input
                    value={merchant}
                    onChange={(e) => setMerchant(e.target.value)}
                    placeholder={
                      type === 'transfer'
                        ? 'e.g. Chase Card Payment / External Transfer'
                        : "e.g. Trader Joe's"
                    }
                    required
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Account
                  </label>
                  <Select
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Category
                  </label>
                  <Select
                    value={categoryId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setCategoryId(nextId);
                      const picked = categories.find((c) => c.id === nextId);
                      if (picked?.type === 'income') {
                        setType('credit');
                      } else if (picked?.type === 'transfer') {
                        if (type !== 'transfer') {
                          setTransferDirection(type === 'credit' ? 'credit' : 'debit');
                        }
                        setType('transfer');
                      } else if (picked?.type === 'expense') {
                        setType('debit');
                      }
                    }}
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.type})
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Owner
                  </label>
                  <Input
                    value={owner}
                    onChange={(e) => setOwner(e.target.value)}
                    placeholder="Personal or Shared"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Tags (comma-separated)
                </label>
                <Input
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="groceries, tax-deductible, work"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Original Statement (optional)
                </label>
                <Input
                  value={originalStatement}
                  onChange={(e) => setOriginalStatement(e.target.value)}
                  placeholder="Raw bank statement description..."
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Notes
                </label>
                <Textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Add notes..."
                />
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-600 dark:text-slate-300">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pending}
                    onChange={(e) => setPending(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  Pending
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reviewed}
                    onChange={(e) => setReviewed(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  Reviewed
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoUpdateBalance}
                    onChange={(e) => setAutoUpdateBalance(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  Auto-update account balance
                </label>
              </div>
            </>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">
              {editingTx
                ? 'Save Changes'
                : isPairedTransferEntry
                  ? 'Record Transfer'
                  : 'Add Transaction'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
