import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as RadixDialog from '@radix-ui/react-dialog';
import {
  Award,
  BedDouble,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Flame,
  PieChart,
  Plane,
  RotateCcw,
  ShoppingCart,
  Sparkles,
  Store,
  TrendingDown,
  TrendingUp,
  Utensils,
  X,
} from 'lucide-react';
import { useFinanceStore } from '@/store/useFinanceStore';
import { computeYearReview, formatReviewDate, YearReviewData } from '@/utils/yearReview';
import { Money } from '@/components/ui/Money';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { cn } from '@/utils/cn';

interface StorySlide {
  id: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  gradient: string;
  icon: React.ReactNode;
  render: (review: YearReviewData) => React.ReactNode;
}

function buildStorySlides(review: YearReviewData): StorySlide[] {
  if (!review.hasData) {
    return [
      {
        id: 'empty',
        eyebrow: `${review.year} Year in Review`,
        title: `No activity in ${review.year} yet`,
        subtitle:
          'Add transactions or import a bank CSV for this year to unlock your personalized financial story.',
        gradient: 'from-slate-800 via-slate-900 to-indigo-950',
        icon: <Sparkles className="h-5 w-5 text-indigo-300" />,
        render: () => (
          <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-white/15 bg-white/10 p-8 text-center backdrop-blur-md">
            <Sparkles className="mb-3 h-10 w-10 text-indigo-300" />
            <p className="text-sm text-white/85">
              Once you log expenses, dining, groceries, or travel in {review.year}, your story
              slides will appear here automatically.
            </p>
          </div>
        ),
      },
    ];
  }

  const slides: StorySlide[] = [
    {
      id: 'overview',
      eyebrow: `${review.year} Overview`,
      title: review.personalityTag,
      subtitle: review.personalitySubtitle,
      gradient: 'from-indigo-600 via-blue-700 to-slate-900',
      icon: <Sparkles className="h-5 w-5 text-amber-300" />,
      render: (r) => (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
              <div className="text-[11px] uppercase tracking-wider text-white/70">Total Income</div>
              <div className="mt-1 font-display text-2xl font-bold text-emerald-300">
                <Money amount={r.totalIncome} />
              </div>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
              <div className="text-[11px] uppercase tracking-wider text-white/70">Total Spent</div>
              <div className="mt-1 font-display text-2xl font-bold text-white">
                <Money amount={r.totalSpending} />
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
            <div className="flex items-center justify-between">
              <span className="text-xs text-white/75">Net Saved in {r.year}</span>
              <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold text-white">
                {r.savingsRate.toFixed(1)}% savings rate
              </span>
            </div>
            <div
              className={cn(
                'mt-1 font-display text-3xl font-bold',
                r.netSavings >= 0 ? 'text-emerald-300' : 'text-rose-300',
              )}
            >
              <Money amount={r.netSavings} showSign />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
              <div className="text-[11px] text-white/70">Transactions Logged</div>
              <div className="mt-0.5 font-display text-xl font-bold text-white">
                {r.totalTransactions.toLocaleString()}
              </div>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
              <div className="text-[11px] text-white/70">Avg Daily Spend</div>
              <div className="mt-0.5 font-display text-xl font-bold text-white">
                <Money amount={r.averageDailySpending} />
              </div>
            </div>
          </div>
        </div>
      ),
    },
  ];

  if (review.topMerchantsByVisits.length > 0) {
    slides.push({
      id: 'merchants',
      eyebrow: 'Merchant Spotlight',
      title: review.mostVisitedMerchant
        ? `${review.mostVisitedMerchant.merchant} was your #1 spot`
        : 'Your Top Merchants',
      subtitle: review.mostVisitedMerchant
        ? `You had ${review.mostVisitedMerchant.visitCount} transactions there totaling `
        : 'Where your money and visits went most often.',
      gradient: 'from-violet-600 via-purple-700 to-fuchsia-900',
      icon: <Store className="h-5 w-5 text-fuchsia-200" />,
      render: (r) => (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            {r.mostVisitedMerchant && (
              <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
                <div className="text-[11px] uppercase tracking-wider text-white/70">
                  Most Frequent
                </div>
                <div className="mt-1 truncate font-display text-base font-bold text-white">
                  {r.mostVisitedMerchant.merchant}
                </div>
                <div className="mt-0.5 text-xs text-fuchsia-200">
                  {r.mostVisitedMerchant.visitCount} visits ·{' '}
                  <Money amount={r.mostVisitedMerchant.totalSpent} />
                </div>
              </div>
            )}
            {r.topSpendMerchant && (
              <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
                <div className="text-[11px] uppercase tracking-wider text-white/70">
                  Highest Spend
                </div>
                <div className="mt-1 truncate font-display text-base font-bold text-white">
                  {r.topSpendMerchant.merchant}
                </div>
                <div className="mt-0.5 text-xs text-amber-200">
                  <Money amount={r.topSpendMerchant.totalSpent} /> ({r.topSpendMerchant.visitCount}x)
                </div>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
            <div className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-white/70">
              Top Merchants by Transactions
            </div>
            <div className="space-y-2">
              {r.topMerchantsByVisits.map((m, idx) => (
                <div
                  key={m.merchant}
                  className="flex items-center justify-between gap-2 text-xs text-white"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/15 text-[10px] font-bold">
                      {idx + 1}
                    </span>
                    <span className="truncate font-medium">{m.merchant}</span>
                  </div>
                  <div className="shrink-0 text-right text-white/85">
                    <span className="font-semibold">{m.visitCount}x</span>
                    <span className="mx-1.5 text-white/40">·</span>
                    <Money amount={m.totalSpent} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ),
    });
  }

  if (review.dining.visitCount > 0 || review.dining.totalSpent > 0) {
    slides.push({
      id: 'dining',
      eyebrow: 'Restaurants & Dining',
      title: review.dining.favoriteByVisits
        ? `${review.dining.favoriteByVisits.merchant} won your appetite`
        : 'Your Dining Story',
      subtitle: `${review.dining.visitCount} restaurant & cafe visits across ${review.year}.`,
      gradient: 'from-amber-600 via-orange-600 to-rose-800',
      icon: <Utensils className="h-5 w-5 text-amber-200" />,
      render: (r) => (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3 backdrop-blur-md">
              <div className="text-[10px] uppercase tracking-wider text-white/70">Total Dining</div>
              <div className="mt-1 font-display text-lg font-bold text-white">
                <Money amount={r.dining.totalSpent} />
              </div>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3 backdrop-blur-md">
              <div className="text-[10px] uppercase tracking-wider text-white/70">Visits</div>
              <div className="mt-1 font-display text-lg font-bold text-white">
                {r.dining.visitCount}
              </div>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3 backdrop-blur-md">
              <div className="text-[10px] uppercase tracking-wider text-white/70">Avg Check</div>
              <div className="mt-1 font-display text-lg font-bold text-white">
                <Money amount={r.dining.avgPerVisit} />
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
            <div className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-white/70">
              Top Restaurants & Cafes
            </div>
            <div className="space-y-2">
              {r.dining.topMerchants.map((m, idx) => (
                <div
                  key={m.merchant}
                  className="flex items-center justify-between gap-2 text-xs text-white"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/15 text-[10px] font-bold">
                      {idx + 1}
                    </span>
                    <span className="truncate font-medium">{m.merchant}</span>
                  </div>
                  <div className="shrink-0 text-white/90">
                    {m.visitCount}x · <Money amount={m.totalSpent} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ),
    });
  }

  if (review.groceries.tripCount > 0 || review.groceries.totalSpent > 0) {
    slides.push({
      id: 'groceries',
      eyebrow: 'Groceries & Kitchen',
      title: review.groceries.topStore
        ? `${review.groceries.topStore.merchant} was your go-to market`
        : 'Grocery Runs',
      subtitle:
        review.groceries.tripCount > 0
          ? `${review.groceries.tripCount} grocery trips averaging `
          : 'Grocery spending summary for the year.',
      gradient: 'from-emerald-600 via-teal-700 to-cyan-900',
      icon: <ShoppingCart className="h-5 w-5 text-emerald-200" />,
      render: (r) => (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
              <div className="text-[11px] uppercase tracking-wider text-white/70">
                Total Groceries
              </div>
              <div className="mt-1 font-display text-2xl font-bold text-white">
                <Money amount={r.groceries.totalSpent} />
              </div>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
              <div className="text-[11px] uppercase tracking-wider text-white/70">
                Monthly Average
              </div>
              <div className="mt-1 font-display text-2xl font-bold text-emerald-200">
                <Money amount={r.groceries.monthlyAvg} />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3 backdrop-blur-md">
              <div className="text-[11px] text-white/70">Total Trips</div>
              <div className="mt-0.5 font-display text-lg font-bold text-white">
                {r.groceries.tripCount}
              </div>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3 backdrop-blur-md">
              <div className="text-[11px] text-white/70">Avg Basket</div>
              <div className="mt-0.5 font-display text-lg font-bold text-white">
                <Money amount={r.groceries.avgBasket} />
              </div>
            </div>
          </div>

          {r.groceries.topMerchants.length > 0 && (
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-white/70">
                Top Grocery Stores
              </div>
              <div className="space-y-1.5">
                {r.groceries.topMerchants.map((m) => (
                  <div
                    key={m.merchant}
                    className="flex items-center justify-between text-xs text-white"
                  >
                    <span className="truncate font-medium">{m.merchant}</span>
                    <span className="shrink-0 text-white/90">
                      {m.visitCount}x · <Money amount={m.totalSpent} />
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ),
    });
  }

  if (review.travel.bookingCount > 0 || review.travel.totalSpent > 0) {
    slides.push({
      id: 'travel',
      eyebrow: 'Travel & Hotel Bookings',
      title: review.travel.topHotel
        ? `Checked in most at ${review.travel.topHotel.merchant}`
        : 'Miles & Stays',
      subtitle: `${review.travel.bookingCount} travel & lodging bookings in ${review.year}.`,
      gradient: 'from-sky-600 via-cyan-700 to-blue-900',
      icon: <Plane className="h-5 w-5 text-sky-200" />,
      render: (r) => (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
              <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-white/70">
                <Plane className="h-3.5 w-3.5" />
                Total Travel
              </div>
              <div className="mt-1 font-display text-2xl font-bold text-white">
                <Money amount={r.travel.totalSpent} />
              </div>
              <div className="mt-0.5 text-[11px] text-white/75">
                {r.travel.bookingCount} bookings
              </div>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
              <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-white/70">
                <BedDouble className="h-3.5 w-3.5" />
                Hotels & Stays
              </div>
              <div className="mt-1 font-display text-2xl font-bold text-sky-200">
                <Money amount={r.travel.hotelSpent} />
              </div>
              <div className="mt-0.5 text-[11px] text-white/75">
                {r.travel.hotelBookingCount} hotel bookings
              </div>
            </div>
          </div>

          {r.travel.topMerchants.length > 0 && (
            <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-white/70">
                Top Travel & Hotel Bookings
              </div>
              <div className="space-y-2">
                {r.travel.topMerchants.map((m) => (
                  <div
                    key={m.merchant}
                    className="flex items-center justify-between text-xs text-white"
                  >
                    <span className="truncate font-medium">{m.merchant}</span>
                    <span className="shrink-0 text-white/90">
                      {m.visitCount}x · <Money amount={m.totalSpent} />
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ),
    });
  }

  if (review.topCategories.length > 0) {
    slides.push({
      id: 'categories',
      eyebrow: 'Category Breakdown',
      title: `${review.topCategories[0].name} led your budget`,
      subtitle: `Accounting for ${review.topCategories[0].percentage.toFixed(0)}% of your ${review.year} spending.`,
      gradient: 'from-purple-700 via-indigo-800 to-slate-900',
      icon: <PieChart className="h-5 w-5 text-indigo-200" />,
      render: (r) => (
        <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md space-y-3">
          {r.topCategories.map((cat) => (
            <div key={cat.categoryId} className="space-y-1">
              <div className="flex items-center justify-between text-xs text-white">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-white"
                    style={{ backgroundColor: cat.color }}
                  >
                    <CategoryIcon name={cat.icon} className="h-3.5 w-3.5" />
                  </span>
                  <span className="truncate font-medium">{cat.name}</span>
                </div>
                <div className="shrink-0">
                  <Money amount={cat.amount} />{' '}
                  <span className="text-white/65">({cat.percentage.toFixed(0)}%)</span>
                </div>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-white/85"
                  style={{ width: `${Math.min(100, Math.max(4, cat.percentage))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      ),
    });
  }

  if (review.highestSpendMonth || review.biggestPurchase) {
    const maxMonthSpend = Math.max(
      1,
      ...review.monthlySpending.map((m) => m.spending),
    );
    slides.push({
      id: 'peaks',
      eyebrow: 'Peak Moments',
      title: review.highestSpendMonth
        ? `${review.highestSpendMonth.shortLabel} was your biggest month`
        : 'Monthly Peaks',
      subtitle: 'Your highest & lowest spending months plus largest single purchase.',
      gradient: 'from-rose-600 via-pink-700 to-indigo-950',
      icon: <Flame className="h-5 w-5 text-amber-200" />,
      render: (r) => (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            {r.highestSpendMonth && (
              <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
                <div className="text-[10px] uppercase tracking-wider text-white/70">
                  Highest Month
                </div>
                <div className="mt-1 font-display text-lg font-bold text-white">
                  {r.highestSpendMonth.shortLabel} ·{' '}
                  <Money amount={r.highestSpendMonth.spending} />
                </div>
              </div>
            )}
            {r.lowestSpendMonth && (
              <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
                <div className="text-[10px] uppercase tracking-wider text-white/70">
                  Leanest Month
                </div>
                <div className="mt-1 font-display text-lg font-bold text-emerald-200">
                  {r.lowestSpendMonth.shortLabel} ·{' '}
                  <Money amount={r.lowestSpendMonth.spending} />
                </div>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
            <div className="mb-2 text-[10px] uppercase tracking-wider text-white/70">
              12-Month Spending Pulse
            </div>
            <div className="flex h-20 items-end gap-1.5">
              {r.monthlySpending.map((m) => {
                const pct = Math.round((m.spending / maxMonthSpend) * 100);
                const isPeak = r.highestSpendMonth?.monthKey === m.monthKey;
                return (
                  <div key={m.monthKey} className="flex flex-1 flex-col items-center gap-1">
                    <div className="flex w-full flex-1 items-end">
                      <div
                        className={cn(
                          'w-full rounded-t-sm transition-all',
                          isPeak ? 'bg-amber-300' : 'bg-white/60',
                        )}
                        style={{ height: `${m.spending > 0 ? Math.max(8, pct) : 4}%` }}
                      />
                    </div>
                    <span className="text-[9px] text-white/70">{m.shortLabel[0]}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {r.biggestPurchase && (
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
              <div className="text-[10px] uppercase tracking-wider text-white/70">
                Biggest Single Purchase
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="truncate font-display text-base font-bold text-white">
                  {r.biggestPurchase.merchant}
                </span>
                <span className="shrink-0 font-display text-lg font-bold text-amber-200">
                  <Money amount={r.biggestPurchase.amount} />
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-white/70">
                {formatReviewDate(r.biggestPurchase.date)} · {r.biggestPurchase.categoryName}
              </div>
            </div>
          )}
        </div>
      ),
    });
  }

  if (review.busiestDay) {
    const maxDow = Math.max(1, ...review.dayOfWeekBreakdown.map((d) => d.amount));
    slides.push({
      id: 'rhythm',
      eyebrow: 'Spending Rhythm',
      title: `${review.busiestDay.day}s were your busiest day`,
      subtitle: `${review.noSpendDays} no-spend days achieved in ${review.year}.`,
      gradient: 'from-slate-700 via-indigo-800 to-violet-950',
      icon: <Calendar className="h-5 w-5 text-indigo-200" />,
      render: (r) => (
        <div className="space-y-3">
          <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
            <div className="mb-3 text-[11px] uppercase tracking-wider text-white/70">
              Spend by Day of Week
            </div>
            <div className="flex h-24 items-end gap-2">
              {r.dayOfWeekBreakdown.map((d) => {
                const pct = Math.round((d.amount / maxDow) * 100);
                const isBest = r.busiestDay?.day === d.day;
                return (
                  <div key={d.day} className="flex flex-1 flex-col items-center gap-1">
                    <div className="flex w-full flex-1 items-end">
                      <div
                        className={cn(
                          'w-full rounded-t-md',
                          isBest ? 'bg-emerald-300' : 'bg-white/55',
                        )}
                        style={{ height: `${d.amount > 0 ? Math.max(8, pct) : 4}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-medium text-white/80">{d.day}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
              <div className="text-[11px] text-white/70">Weekend Share</div>
              <div className="mt-0.5 font-display text-xl font-bold text-white">
                {r.weekendPercent.toFixed(0)}%
              </div>
              <div className="text-[11px] text-white/65">
                <Money amount={r.weekendSpent} /> on Sat–Sun
              </div>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
              <div className="text-[11px] text-white/70">No-Spend Days</div>
              <div className="mt-0.5 font-display text-xl font-bold text-emerald-300">
                {r.noSpendDays}
              </div>
              <div className="text-[11px] text-white/65">
                of {r.daysInYear} days
              </div>
            </div>
          </div>
        </div>
      ),
    });
  }

  if (review.yoy.hasPriorYearData || review.budgetStats.totalBudgetedMonths > 0) {
    slides.push({
      id: 'yoy-budget',
      eyebrow: 'Progress & Discipline',
      title: review.yoy.hasPriorYearData
        ? `${review.year} vs. ${review.yoy.prevYear}`
        : `${review.budgetStats.adherencePercent.toFixed(0)}% On-Budget Rate`,
      subtitle: 'Year-over-year shifts and budget milestones.',
      gradient: 'from-teal-700 via-emerald-800 to-slate-900',
      icon: <Award className="h-5 w-5 text-emerald-200" />,
      render: (r) => (
        <div className="space-y-3">
          {r.yoy.hasPriorYearData && (
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
                <div className="text-[11px] text-white/70">Spending vs {r.yoy.prevYear}</div>
                <div className="mt-1 flex items-center gap-1.5 font-display text-lg font-bold text-white">
                  {r.yoy.spendingDiff <= 0 ? (
                    <TrendingDown className="h-4 w-4 text-emerald-300" />
                  ) : (
                    <TrendingUp className="h-4 w-4 text-rose-300" />
                  )}
                  <Money amount={r.yoy.spendingDiff} showSign />
                </div>
                {r.yoy.spendingPercentChange !== null && (
                  <div className="text-[11px] text-white/75">
                    {r.yoy.spendingPercentChange > 0 ? '+' : ''}
                    {r.yoy.spendingPercentChange.toFixed(1)}%
                  </div>
                )}
              </div>
              <div className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-md">
                <div className="text-[11px] text-white/70">Income vs {r.yoy.prevYear}</div>
                <div className="mt-1 flex items-center gap-1.5 font-display text-lg font-bold text-white">
                  {r.yoy.incomeDiff >= 0 ? (
                    <TrendingUp className="h-4 w-4 text-emerald-300" />
                  ) : (
                    <TrendingDown className="h-4 w-4 text-rose-300" />
                  )}
                  <Money amount={r.yoy.incomeDiff} showSign />
                </div>
                {r.yoy.incomePercentChange !== null && (
                  <div className="text-[11px] text-white/75">
                    {r.yoy.incomePercentChange > 0 ? '+' : ''}
                    {r.yoy.incomePercentChange.toFixed(1)}%
                  </div>
                )}
              </div>
            </div>
          )}

          {r.budgetStats.totalBudgetedMonths > 0 && (
            <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-md">
              <div className="flex items-center justify-between">
                <span className="text-xs text-white/75">Budget Adherence</span>
                <span className="font-display text-xl font-bold text-emerald-300">
                  {r.budgetStats.adherencePercent.toFixed(0)}%
                </span>
              </div>
              <div className="mt-1 text-xs text-white/80">
                Stayed under target in {r.budgetStats.underBudgetCount} of{' '}
                {r.budgetStats.totalBudgetedMonths} budgeted category-months.
              </div>
              {r.budgetStats.bestCategory && (
                <div className="mt-2 rounded-xl bg-white/10 px-3 py-2 text-xs text-emerald-200">
                  Best discipline: <strong>{r.budgetStats.bestCategory.name}</strong> (on budget{' '}
                  {r.budgetStats.bestCategory.monthsUnder} months)
                </div>
              )}
            </div>
          )}
        </div>
      ),
    });
  }

  slides.push({
    id: 'finale',
    eyebrow: `That's a Wrap`,
    title: `Cheers to ${review.year + 1}!`,
    subtitle: `Your ${review.year} financial highlights in one snapshot.`,
    gradient: 'from-indigo-900 via-slate-900 to-violet-950',
    icon: <Sparkles className="h-5 w-5 text-amber-300" />,
    render: (r) => (
      <div className="rounded-2xl border border-white/15 bg-white/10 p-5 backdrop-blur-md space-y-2.5 text-xs text-white">
        <div className="flex justify-between">
          <span className="text-white/70">Money Style</span>
          <span className="font-semibold text-amber-200">{r.personalityTag}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-white/70">Net Saved</span>
          <span className="font-semibold text-emerald-300">
            <Money amount={r.netSavings} showSign />
          </span>
        </div>
        {r.mostVisitedMerchant && (
          <div className="flex justify-between">
            <span className="text-white/70">Most Visited Spot</span>
            <span className="font-semibold">
              {r.mostVisitedMerchant.merchant} ({r.mostVisitedMerchant.visitCount}x)
            </span>
          </div>
        )}
        {r.dining.totalSpent > 0 && (
          <div className="flex justify-between">
            <span className="text-white/70">Dining & Restaurants</span>
            <span className="font-semibold">
              <Money amount={r.dining.totalSpent} />
            </span>
          </div>
        )}
        {r.groceries.totalSpent > 0 && (
          <div className="flex justify-between">
            <span className="text-white/70">Groceries</span>
            <span className="font-semibold">
              <Money amount={r.groceries.totalSpent} />
            </span>
          </div>
        )}
        {r.travel.totalSpent > 0 && (
          <div className="flex justify-between">
            <span className="text-white/70">Travel & Hotels</span>
            <span className="font-semibold">
              <Money amount={r.travel.totalSpent} />
            </span>
          </div>
        )}
      </div>
    ),
  });

  return slides;
}

export function YearReviewModal({
  open,
  onOpenChange,
  year,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  year: number;
}) {
  const data = useFinanceStore((s) => s.data);
  const [currentIndex, setCurrentIndex] = useState(0);
  const dragStartXRef = useRef<number | null>(null);

  const review = useMemo(() => computeYearReview(data, year), [data, year]);
  const slides = useMemo(() => buildStorySlides(review), [review]);
  const safeIndex = Math.min(currentIndex, Math.max(0, slides.length - 1));
  const activeSlide = slides[safeIndex];

  useEffect(() => {
    if (open) {
      setCurrentIndex(0);
    }
  }, [open, year]);

  const goPrev = () => setCurrentIndex((i) => Math.max(0, i - 1));
  const goNext = () => setCurrentIndex((i) => Math.min(slides.length - 1, i + 1));

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setCurrentIndex((i) => Math.min(slides.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setCurrentIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setCurrentIndex(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setCurrentIndex(slides.length - 1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, slides.length]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    dragStartXRef.current = e.clientX;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartXRef.current === null) return;
    const delta = e.clientX - dragStartXRef.current;
    dragStartXRef.current = null;
    if (delta <= -45) {
      goNext();
    } else if (delta >= 45) {
      goPrev();
    }
  };

  const isFirst = safeIndex === 0;
  const isLast = safeIndex === slides.length - 1;

  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md" />
        <RadixDialog.Content className="fixed top-1/2 left-1/2 z-50 w-[calc(100%-1.5rem)] max-w-[460px] -translate-x-1/2 -translate-y-1/2 focus:outline-none">
          <RadixDialog.Title className="sr-only">
            Your {year} Year in Review
          </RadixDialog.Title>
          <RadixDialog.Description className="sr-only">
            Swipe or use arrow keys to explore your {year} financial highlights.
          </RadixDialog.Description>

          <div
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            className={cn(
              'relative flex min-h-[540px] max-h-[88vh] flex-col justify-between overflow-hidden rounded-3xl bg-gradient-to-br p-5 text-white shadow-2xl select-none transition-colors duration-300',
              activeSlide.gradient,
            )}
          >
            {/* Top Segmented Progress Bars (Instagram Story style) */}
            <div className="space-y-3">
              <div className="flex items-center gap-1.5" role="tablist" aria-label="Story slides">
                {slides.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setCurrentIndex(idx)}
                    aria-label={`Go to slide ${idx + 1}: ${s.eyebrow}`}
                    className="group flex-1 py-1 cursor-pointer"
                  >
                    <div
                      className={cn(
                        'h-1 w-full rounded-full transition-all',
                        idx <= safeIndex ? 'bg-white' : 'bg-white/30 group-hover:bg-white/50',
                      )}
                    />
                  </button>
                ))}
              </div>

              {/* Header */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/15 backdrop-blur-xs">
                    {activeSlide.icon}
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-white">
                      {activeSlide.eyebrow}
                    </div>
                    <div className="text-[11px] text-white/70">
                      {safeIndex + 1} of {slides.length}
                    </div>
                  </div>
                </div>

                <RadixDialog.Close asChild>
                  <button
                    type="button"
                    aria-label="Close Year in Review"
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/85 hover:bg-white/20 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </RadixDialog.Close>
              </div>
            </div>

            {/* Slide Headline & Body */}
            <div className="my-4 flex-1 overflow-y-auto pr-0.5 space-y-4">
              <div>
                <h2 className="font-display text-2xl font-bold tracking-tight text-white">
                  {activeSlide.title}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-white/80">
                  {activeSlide.id === 'merchants' && review.mostVisitedMerchant ? (
                    <>
                      {activeSlide.subtitle}
                      <Money amount={review.mostVisitedMerchant.totalSpent} />.
                    </>
                  ) : activeSlide.id === 'groceries' && review.groceries.tripCount > 0 ? (
                    <>
                      {activeSlide.subtitle}
                      <Money amount={review.groceries.avgBasket} /> per trip.
                    </>
                  ) : (
                    activeSlide.subtitle
                  )}
                </p>
              </div>

              {activeSlide.render(review)}
            </div>

            {/* Bottom Controls */}
            <div className="flex items-center justify-between gap-3 border-t border-white/15 pt-3">
              <button
                type="button"
                onClick={goPrev}
                disabled={isFirst}
                aria-label="Previous slide"
                className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/25 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>

              <div className="flex items-center gap-1.5">
                {slides.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setCurrentIndex(idx)}
                    aria-label={`Slide ${idx + 1}`}
                    className={cn(
                      'h-1.5 rounded-full transition-all cursor-pointer',
                      idx === safeIndex ? 'w-4 bg-white' : 'w-1.5 bg-white/35',
                    )}
                  />
                ))}
              </div>

              {isLast ? (
                <div className="flex items-center gap-1.5">
                  {slides.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setCurrentIndex(0)}
                      aria-label="Replay story"
                      className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/25 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenChange(false)}
                    className="inline-flex items-center gap-1 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-900 hover:bg-white/90 cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={goNext}
                  aria-label="Next slide"
                  className="inline-flex items-center gap-1 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-900 transition hover:bg-white/90 cursor-pointer"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
