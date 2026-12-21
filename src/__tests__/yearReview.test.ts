import { describe, expect, it } from 'vitest';
import { computeYearReview } from '@/utils/yearReview';
import { createStarterDriveDatabase } from '@/utils/demoData';

describe('computeYearReview', () => {
  it('computes yearly dining, groceries, travel/hotels, top merchants, rhythm, YoY, and budget stats', () => {
    const db = createStarterDriveDatabase('USD');
    const now = '2026-12-21T12:00:00Z';

    db.accounts.push({
      id: 'acc-1',
      name: 'Main Checking',
      type: 'checking',
      balance: 5000,
      institution: 'Chase',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    });

    const catByName = new Map(db.categories.map((c) => [c.name.toLowerCase(), c.id]));
    const diningId = catByName.get('dining out')!;
    const groceryId = catByName.get('groceries')!;
    const travelId = catByName.get('travel')!;
    const paycheckId = catByName.get('paychecks')!;
    const transferId = catByName.get('credit card payment')!;

    db.budgets.push(
      {
        id: 'bud-1',
        categoryId: groceryId,
        month: '2026-03',
        limit: 400,
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      },
      {
        id: 'bud-2',
        categoryId: diningId,
        month: '2026-03',
        limit: 50,
        createdAt: now,
        updatedAt: now,
        isDeleted: false,
      },
    );

    const makeTx = (
      id: string,
      date: string,
      type: 'debit' | 'credit' | 'transfer',
      amount: number,
      merchant: string,
      categoryId: string,
    ) => ({
      id,
      externalId: null,
      accountId: 'acc-1',
      categoryId,
      type,
      amount,
      date,
      merchant,
      originalStatement: merchant.toUpperCase(),
      notes: '',
      tags: [],
      owner: 'Personal',
      pending: false,
      reviewed: true,
      reviewedAt: null,
      reviewedBy: null,
      transferDirection: type === 'transfer' ? ('debit' as const) : null,
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    });

    db.transactions.push(
      // Prior year (2025) for YoY
      makeTx('tx-2025-inc', '2025-06-15', 'credit', 4000, 'Employer', paycheckId),
      makeTx('tx-2025-exp', '2025-06-20', 'debit', 500, 'Old Hotel', travelId),

      // Next year (2027) — must be ignored for 2026
      makeTx('tx-2027-exp', '2027-01-05', 'debit', 999, 'Future Spend', diningId),

      // 2026 Income & Transfer (transfer must be excluded)
      makeTx('tx-2026-inc', '2026-03-01', 'credit', 6000, 'Employer', paycheckId),
      makeTx('tx-2026-xfer', '2026-03-05', 'transfer', 1200, 'Card Payoff', transferId),

      // 2026 Dining (3 visits: Chipotle x2 ($30 total), Steakhouse x1 ($90))
      makeTx('tx-d1', '2026-03-07', 'debit', 15, 'Chipotle', diningId),
      makeTx('tx-d2', '2026-03-08', 'debit', 15, 'Chipotle', diningId),
      makeTx('tx-d3', '2026-04-11', 'debit', 90, 'Prime Steakhouse', diningId),

      // 2026 Groceries (2 trips: Trader Joe's $120 + Whole Foods $80 = $200)
      makeTx('tx-g1', '2026-03-14', 'debit', 120, "Trader Joe's", groceryId),
      makeTx('tx-g2', '2026-05-02', 'debit', 80, 'Whole Foods', groceryId),

      // 2026 Travel & Hotel (Marriott Hotel $450 + Delta Airlines $350)
      makeTx('tx-t1', '2026-07-18', 'debit', 450, 'Marriott Marquis Hotel', travelId),
      makeTx('tx-t2', '2026-07-18', 'debit', 350, 'Delta Air Lines', travelId),
    );

    const review = computeYearReview(db, 2026);

    expect(review.hasData).toBe(true);
    expect(review.totalIncome).toBe(6000);
    // 15 + 15 + 90 + 120 + 80 + 450 + 350 = 1120 (excludes 2025, 2027, and 1200 transfer)
    expect(review.totalSpending).toBe(1120);
    expect(review.netSavings).toBe(4880);

    // Dining
    expect(review.dining.totalSpent).toBe(120);
    expect(review.dining.visitCount).toBe(3);
    expect(review.dining.favoriteByVisits?.merchant).toBe('Chipotle');
    expect(review.dining.topBySpend?.merchant).toBe('Prime Steakhouse');

    // Groceries
    expect(review.groceries.totalSpent).toBe(200);
    expect(review.groceries.tripCount).toBe(2);
    expect(review.groceries.avgBasket).toBe(100);
    expect(review.groceries.topStore?.merchant).toBe("Trader Joe's");

    // Travel & Hotels
    expect(review.travel.totalSpent).toBe(800);
    expect(review.travel.bookingCount).toBe(2);
    expect(review.travel.hotelSpent).toBe(450);
    expect(review.travel.hotelBookingCount).toBe(1);
    expect(review.travel.topHotel?.merchant).toBe('Marriott Marquis Hotel');

    // Peak & Biggest
    expect(review.highestSpendMonth?.shortLabel).toBe('Jul');
    expect(review.highestSpendMonth?.spending).toBe(800);
    expect(review.biggestPurchase?.merchant).toBe('Marriott Marquis Hotel');
    expect(review.biggestPurchase?.amount).toBe(450);

    // Busiest day & no-spend days
    expect(review.busiestDay?.day).toBe('Sat');
    expect(review.noSpendDays).toBe(365 - 6);

    // YoY vs 2025
    expect(review.yoy.hasPriorYearData).toBe(true);
    expect(review.yoy.spendingDiff).toBe(620);
    expect(review.yoy.incomeDiff).toBe(2000);

    // Budgets (Groceries 120 <= 400 under budget; Dining 30 <= 50 under budget in Mar)
    expect(review.budgetStats.totalBudgetedMonths).toBe(2);
    expect(review.budgetStats.underBudgetCount).toBe(2);
    expect(review.budgetStats.adherencePercent).toBe(100);
  });

  it('handles an empty year cleanly with hasData: false and no NaNs', () => {
    const db = createStarterDriveDatabase('USD');
    const review = computeYearReview(db, 2024);

    expect(review.hasData).toBe(false);
    expect(review.daysInYear).toBe(366);
    expect(review.totalIncome).toBe(0);
    expect(review.totalSpending).toBe(0);
    expect(review.savingsRate).toBe(0);
    expect(review.topMerchantsBySpend).toHaveLength(0);
  });
});
