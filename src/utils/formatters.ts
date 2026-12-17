import { format, formatDistanceToNow, parseISO } from 'date-fns';

export function formatCurrency(amount: number, currency = 'USD', compact = false): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      notation: compact ? 'compact' : 'standard',
      maximumFractionDigits: compact ? 1 : 2,
      minimumFractionDigits: compact ? 0 : 2,
    }).format(amount);
  } catch {
    return `$${amount.toFixed(2)}`;
  }
}

export function formatPercent(value: number | null, showSign = false): string {
  if (value === null || Number.isNaN(value)) return '—';
  const sign = showSign && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1)}%`;
}

export function formatDateDisplay(isoDate: string): string {
  try {
    return format(parseISO(isoDate), 'MMM d, yyyy');
  } catch {
    return isoDate;
  }
}

export function formatLocalDate(date: Date = new Date()): string {
  return format(date, 'yyyy-MM-dd');
}

export function formatMonthLabel(monthKey: string): string {
  try {
    return format(parseISO(`${monthKey}-01`), 'MMMM yyyy');
  } catch {
    return monthKey;
  }
}

export function formatShortMonthLabel(monthKey: string): string {
  try {
    return format(parseISO(`${monthKey}-01`), 'MMM yyyy');
  } catch {
    return monthKey;
  }
}

export function formatRelativeTime(isoTimestamp: string): string {
  try {
    return formatDistanceToNow(parseISO(isoTimestamp), { addSuffix: true });
  } catch {
    return isoTimestamp;
  }
}
