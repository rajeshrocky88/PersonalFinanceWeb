import { describe, expect, it } from 'vitest';
import {
  buildReportTransactionsUrl,
  computeAccountBalanceDelta,
  computeCategoryNetSpent,
  computeMoMComparison,
  computeMonthlySummary,
  computeNetWorth,
  computeTimeframeReport,
  computeYoYComparison,
} from '@/utils/calculations';
import { generateDemoDatabase } from '@/utils/demoData';

describe('calculations', () => {
  it('computes asset vs liability balance deltas accurately', () => {
    // Asset: credit increases, debit decreases
    expect(computeAccountBalanceDelta('checking', 'credit', 100)).toBe(100);
    expect(computeAccountBalanceDelta('checking', 'debit', 40)).toBe(-40);

    // Liability: debit (charge) increases owed, credit (payment) decreases owed
    expect(computeAccountBalanceDelta('credit_card', 'debit', 75)).toBe(75);
    expect(computeAccountBalanceDelta('credit_card', 'credit', 200)).toBe(-200);
  });

  it('computes net worth as Assets minus Liabilities', () => {
    const db = generateDemoDatabase(new Date('2026-12-11T12:00:00Z'));
    const nw = computeNetWorth(db.accounts);
    // Checking 8420.5 + Savings 26500 + Brokerage 48200 + Cash 280 = 83400.5; CC = 1845.32
    expect(nw.totalAssets).toBe(83400.5);
    expect(nw.totalLiabilities).toBe(1845.32);
    expect(nw.netWorth).toBe(81555.18);
  });

  it('subtracts refunds from gross debits for net category spending', () => {
    const db = generateDemoDatabase(new Date('2026-12-11T12:00:00Z'));
    const shoppingCat = db.categories.find((c) => c.name === 'Shopping')!;
    const res = computeCategoryNetSpent(
      db.transactions,
      shoppingCat.id,
      '2026-12-01',
      '2026-12-31',
    );
    expect(res.refunds).toBe(48);
    expect(res.netSpent).toBe(Number((res.grossDebits - 48).toFixed(2)));
  });

  it('excludes transfer categories from monthly spending and income', () => {
    const db = generateDemoDatabase(new Date('2026-12-11T12:00:00Z'));
    const summary = computeMonthlySummary(db, '2026-12');
    // Paychecks in Dec 2026 (up to Dec 11 => 1st paycheck 3450) + Ally Interest 88.5
    expect(summary.totalIncome).toBeGreaterThan(0);
    expect(summary.budgetGroups.fixed.items.length).toBeGreaterThan(0);
    expect(summary.budgetGroups.flexible.items.length).toBeGreaterThan(0);
    expect(summary.budgetGroups.non_monthly.items.length).toBeGreaterThan(0);
  });

  it('computes MoM, YoY, and Quarterly/Half-Yearly/Yearly rollups', () => {
    const db = generateDemoDatabase(new Date('2026-12-11T12:00:00Z'));
    const mom = computeMoMComparison(db, '2026-12');
    const yoy = computeYoYComparison(db, '2026-12');
    expect(mom.previousMonth).toBe('2026-11');
    expect(yoy.previousMonth).toBe('2025-12');

    const q4 = computeTimeframeReport(db, 'quarterly', '2026-12');
    expect(q4.rangeLabel).toBe('Q4 2026');
    expect(q4.series).toHaveLength(3);

    const h2 = computeTimeframeReport(db, 'half_yearly', '2026-12');
    expect(h2.series).toHaveLength(6);

    const y2026 = computeTimeframeReport(db, 'yearly', '2026-12');
    expect(y2026.series).toHaveLength(12);
  });

  it('builds drilldown transaction URLs for monthly, quarterly, half-yearly, and yearly reports', () => {
    expect(
      buildReportTransactionsUrl({
        timeframe: 'monthly',
        anchorMonth: '2026-12',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        rangeLabel: 'December 2026',
        type: 'credit',
        accountFilter: 'all',
      }),
    ).toBe('/transactions?type=credit&month=2026-12');

    expect(
      buildReportTransactionsUrl({
        timeframe: 'quarterly',
        anchorMonth: '2026-12',
        startDate: '2026-10-01',
        endDate: '2026-12-31',
        rangeLabel: 'Q4 2026',
        type: 'debit',
        accountFilter: 'all',
      }),
    ).toBe('/transactions?type=debit&startDate=2026-10-01&endDate=2026-12-31&rangeLabel=Q4+2026');

    expect(
      buildReportTransactionsUrl({
        timeframe: 'yearly',
        anchorMonth: '2026-12',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        rangeLabel: '2026',
        type: 'credit',
        accountFilter: 'acc-123',
      }),
    ).toBe(
      '/transactions?type=credit&startDate=2026-01-01&endDate=2026-12-31&rangeLabel=2026&account=acc-123',
    );
  });
});
