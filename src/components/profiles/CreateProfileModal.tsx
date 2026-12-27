import React, { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { useFinanceStore } from '@/store/useFinanceStore';
import {
  ACCOUNT_TYPES,
  AccountType,
  isLiabilityAccount,
  PROFILE_COLORS,
  ProfileTemplate,
  SUPPORTED_CURRENCIES,
} from '@/types/finance';

const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  checking: 'Checking',
  savings: 'Savings',
  credit_card: 'Credit Card',
  cash: 'Cash',
  investment: 'Investment',
  loan: 'Loan',
};
import { formatCurrency } from '@/utils/formatters';
import { cn } from '@/utils/cn';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';

const TEMPLATE_OPTIONS: Array<{
  id: ProfileTemplate;
  label: string;
  description: string;
}> = [
  {
    id: 'standard',
    label: 'Standard',
    description: 'Rent, Utilities, Groceries, Dining, Paychecks',
  },
  {
    id: 'india',
    label: 'India Preset',
    description: 'Home/Loan EMI, UPI Dining, SIP, Remittance, Salary',
  },
  {
    id: 'blank',
    label: 'Blank',
    description: 'Minimal General Expense, Income & Transfer only',
  },
];

export function CreateProfileModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const createProfile = useFinanceStore((s) => s.createProfile);
  const profiles = useFinanceStore((s) => s.profilesRegistry.profiles);

  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [color, setColor] = useState<string>(PROFILE_COLORS[1]);
  const [preset, setPreset] = useState<ProfileTemplate>('india');
  const [presetTouched, setPresetTouched] = useState(false);

  const [showFirstAccount, setShowFirstAccount] = useState(false);
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<AccountType>('checking');
  const [accInstitution, setAccInstitution] = useState('');
  const [accBalance, setAccBalance] = useState('0');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName('');
    setCurrency('INR');
    setColor(PROFILE_COLORS[1]);
    setPreset('india');
    setPresetTouched(false);
    setShowFirstAccount(false);
    setAccName('');
    setAccType('checking');
    setAccInstitution('');
    setAccBalance('0');
    setSubmitting(false);
  }, [open]);

  const handleCurrencyChange = (nextCurrency: string) => {
    setCurrency(nextCurrency);
    if (!presetTouched) {
      setPreset(nextCurrency === 'INR' ? 'india' : 'standard');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error('Please enter a profile name');
      return;
    }
    const duplicate = profiles.some(
      (p) => !p.isDeleted && p.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (duplicate) {
      toast.error(`A profile named "${trimmed}" already exists`);
      return;
    }
    setSubmitting(true);
    try {
      await createProfile({
        name: trimmed,
        currency,
        color,
        preset,
        ...(showFirstAccount && accName.trim()
          ? {
              firstAccount: {
                name: accName.trim(),
                type: accType,
                institution: accInstitution.trim(),
                balance: Number(accBalance) || 0,
              },
            }
          : {}),
      });
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Create New Finance Profile"
        description="Start a fresh, completely separate ledger (with its own accounts, categories, budgets, and currency) inside your Google Drive."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="new-profile-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Profile Name
            </label>
            <Input
              id="new-profile-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., India Finances"
              required
              autoFocus
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="new-profile-currency"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Currency
              </label>
              <Select
                id="new-profile-currency"
                value={currency}
                onChange={(e) => handleCurrencyChange(e.target.value)}
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} ({c.symbol}) — {c.name}
                  </option>
                ))}
              </Select>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Preview:{' '}
                <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                  {formatCurrency(1000000, currency)}
                </span>
              </p>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Badge Color
              </span>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {PROFILE_COLORS.map((swatch) => {
                  const selected = color === swatch;
                  return (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() => setColor(swatch)}
                      aria-label={`Select color ${swatch}`}
                      className={cn(
                        'flex h-7 w-7 items-center justify-center rounded-full transition-transform cursor-pointer',
                        selected
                          ? 'ring-2 ring-slate-900 ring-offset-2 scale-110 dark:ring-slate-100 dark:ring-offset-slate-900'
                          : 'hover:scale-105',
                      )}
                      style={{ backgroundColor: swatch }}
                    >
                      {selected && <Check className="h-3.5 w-3.5 text-white" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <span className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <Sparkles className="h-3.5 w-3.5 text-blue-600" />
              Starter Categories Preset
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {TEMPLATE_OPTIONS.map((opt) => {
                const active = preset === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setPreset(opt.id);
                      setPresetTouched(true);
                    }}
                    className={cn(
                      'rounded-xl border p-2.5 text-left transition cursor-pointer',
                      active
                        ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50',
                    )}
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {opt.label}
                    </div>
                    <div className="mt-0.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                      {opt.description}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowFirstAccount((prev) => !prev)}
              className="flex w-full items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <span>Add First Account (Optional)</span>
              {showFirstAccount ? (
                <ChevronDown className="h-4 w-4 text-slate-400" />
              ) : (
                <ChevronRight className="h-4 w-4 text-slate-400" />
              )}
            </button>

            {showFirstAccount && (
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <Input
                  aria-label="First account name"
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                  placeholder="e.g., HDFC Savings (...1234)"
                />
                <Select
                  aria-label="First account type"
                  value={accType}
                  onChange={(e) => setAccType(e.target.value as AccountType)}
                >
                  {ACCOUNT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {ACCOUNT_TYPE_LABELS[t]}
                    </option>
                  ))}
                </Select>
                <Input
                  aria-label="First account institution"
                  value={accInstitution}
                  onChange={(e) => setAccInstitution(e.target.value)}
                  placeholder="Institution (e.g., HDFC Bank)"
                />
                <div className="space-y-1">
                  <Input
                    aria-label="First account balance"
                    type="number"
                    step="0.01"
                    value={accBalance}
                    onChange={(e) => setAccBalance(e.target.value)}
                    placeholder={
                      isLiabilityAccount(accType) ? 'Amount owed' : 'Opening balance'
                    }
                  />
                  {isLiabilityAccount(accType) && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Enter liability balances as positive amounts owed.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Creating...' : 'Create Profile'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
