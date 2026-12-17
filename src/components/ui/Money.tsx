import { useFinanceStore } from '@/store/useFinanceStore';
import { formatCurrency } from '@/utils/formatters';
import { cn } from '@/utils/cn';

export function Money({
  amount,
  showSign = false,
  compact = false,
  className,
}: {
  amount: number;
  showSign?: boolean;
  compact?: boolean;
  className?: string;
}) {
  const currency = useFinanceStore((s) => s.data.metadata.currency);
  const privacyMode = useFinanceStore((s) => s.privacyMode);

  if (privacyMode) {
    return (
      <span className={cn('tabular-nums tracking-wider select-none', className)}>
        ••••••
      </span>
    );
  }

  const formatted = formatCurrency(Math.abs(amount), currency, compact);
  const prefix =
    amount < 0 ? '-' : showSign && amount > 0 ? '+' : '';

  return (
    <span className={cn('tabular-nums', className)}>
      {prefix}
      {formatted}
    </span>
  );
}
