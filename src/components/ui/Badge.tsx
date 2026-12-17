import React from 'react';
import { cn } from '@/utils/cn';

type BadgeVariant = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  neutral: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  success: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400',
  warning: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400',
  danger: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-400',
  info: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400',
};

export function Badge({
  children,
  variant = 'neutral',
  className,
}: {
  children: React.ReactNode;
  variant?: BadgeVariant;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
        BADGE_CLASSES[variant],
        className,
      )}
    >
      {children}
    </span>
  );
}
