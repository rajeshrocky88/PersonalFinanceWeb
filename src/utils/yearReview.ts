import { format, parseISO } from 'date-fns';
import {
  Category,
  FinanceDatabase,
  getTransactionFlowDirection,
} from '@/types/finance';
import { roundCurrency } from '@/utils/calculations';

export interface MerchantStat {
  merchant: string;
  totalSpent: number;
  visitCount: number;
  avgSpent: number;
  categoryName: string;
}

export interface CategoryReviewStat {
  categoryId: string;
  name: string;
  color: string;
  icon: string;
  amount: number;
  percentage: number;
  count: number;
}

export interface MonthlyReviewPoint {
  monthKey: string;
  shortLabel: string;
  spending: number;
  income: number;
}

export interface DayOfWeekStat {
  day: string;
  amount: number;
  count: number;
  percentage: number;
}

export interface YearReviewData {
  year: number;
  hasData: boolean;
  daysInYear: number;
  totalTransactions: number;
  expenseCount: number;
  incomeCount: number;
  totalIncome: number;
  totalSpending: number;
  netSavings: number;
  savingsRate: number;
  averageDailySpending: number;
  personalityTag: string;
  personalitySubtitle: string;

  topMerchantsBySpend: MerchantStat[];
  topMerchantsByVisits: MerchantStat[];
  mostVisitedMerchant: MerchantStat | null;
  topSpendMerchant: MerchantStat | null;

  dining: {
    totalSpent: number;
    visitCount: number;
    avgPerVisit: number;
    favoriteByVisits: MerchantStat | null;
    topBySpend: MerchantStat | null;
    topMerchants: MerchantStat[];
  };

  groceries: {
    totalSpent: number;
    monthlyAvg: number;
    tripCount: number;
    avgBasket: number;
    topStore: MerchantStat | null;
    topMerchants: MerchantStat[];
  };

  travel: {
    totalSpent: number;
    bookingCount: number;
    hotelSpent: number;
    hotelBookingCount: number;
    topHotel: MerchantStat | null;
    topMerchants: MerchantStat[];
  };

  topCategories: CategoryReviewStat[];
  monthlySpending: MonthlyReviewPoint[];
  highestSpendMonth: MonthlyReviewPoint | null;
  lowestSpendMonth: MonthlyReviewPoint | null;
  biggestPurchase: {
    merchant: string;
    amount: number;
    date: string;
    categoryName: string;
  } | null;

  dayOfWeekBreakdown: DayOfWeekStat[];
  busiestDay: DayOfWeekStat | null;
  weekendSpent: number;
  weekdaySpent: number;
  weekendPercent: number;
  noSpendDays: number;

  yoy: {
    hasPriorYearData: boolean;
    prevYear: number;
    prevSpending: number;
    prevIncome: number;
    spendingDiff: number;
    spendingPercentChange: number | null;
    incomeDiff: number;
    incomePercentChange: number | null;
  };

  budgetStats: {
    totalBudgetedMonths: number;
    underBudgetCount: number;
    adherencePercent: number;
    bestCategory: { name: string; monthsUnder: number } | null;
  };
}

const DINING_CATEGORY_RE =
  /\b(dining|restaurant|restaurants|food\s*&\s*drink|coffee|cafe|fast\s*food|takeout|bars?|eating\s*out|drinks?)\b/i;

const GROCERY_CATEGORY_RE =
  /\b(grocer|groceries|supermarket|supermarkets|grocery\s*store|farmers?\s*market|produce)\b/i;

const TRAVEL_CATEGORY_RE =
  /\b(travel|hotel|hotels|lodging|vacation|flight|flights|airline|airbnb|resort|trip)\b/i;

const TRAVEL_MERCHANT_RE =
  /\b(hotel|marriott|hilton|hyatt|ihg|westin|sheraton|holiday\s*inn|airbnb|vrbo|expedia|booking\.com|hotels\.com|priceline|kayak|agoda|resort|hampton\s*inn|courtyard|doubletree|ritz|wyndham|delta\s*air|united\s*air|american\s*air|southwest\s*air|jetblue)\b/i;

const HOTEL_RE =
  /\b(hotel|marriott|hilton|hyatt|ihg|westin|sheraton|holiday\s*inn|airbnb|vrbo|booking\.com|hotels\.com|resort|lodging|motel|hampton|courtyard|doubletree|ritz|four\s*seasons|wyndham|radisson|best\s*western)\b/i;

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function addMerchantEntry(
  map: Map<string, { display: string; totalSpent: number; visitCount: number; categoryName: string }>,
  merchantRaw: string,
  delta: number,
  isVisit: boolean,
  categoryName: string,
) {
  const display = merchantRaw.trim() || 'Unknown Merchant';
  const key = display.toLowerCase();
  const existing = map.get(key) ?? {
    display,
    totalSpent: 0,
    visitCount: 0,
    categoryName,
  };
  existing.totalSpent = roundCurrency(existing.totalSpent + delta);
  if (isVisit) existing.visitCount += 1;
  map.set(key, existing);
}

function toSortedMerchants(
  map: Map<string, { display: string; totalSpent: number; visitCount: number; categoryName: string }>,
  sortBy: 'spend' | 'visits',
): MerchantStat[] {
  const list: MerchantStat[] = Array.from(map.values())
    .filter((m) => m.totalSpent > 0 || m.visitCount > 0)
    .map((m) => ({
      merchant: m.display,
      totalSpent: roundCurrency(m.totalSpent),
      visitCount: m.visitCount,
      avgSpent: m.visitCount > 0 ? roundCurrency(m.totalSpent / m.visitCount) : 0,
      categoryName: m.categoryName,
    }));

  if (sortBy === 'visits') {
    list.sort((a, b) => b.visitCount - a.visitCount || b.totalSpent - a.totalSpent);
  } else {
    list.sort((a, b) => b.totalSpent - a.totalSpent || b.visitCount - a.visitCount);
  }
  return list;
}

function computeYearIncomeAndSpending(
  data: FinanceDatabase,
  year: number,
  categoryMap: Map<string, Category>,
): { totalIncome: number; totalSpending: number } {
  const startDate = `${year}-01-01`;
  const endDate = `${year}-12-31`;
  let totalIncome = 0;
  let totalSpending = 0;

  for (const tx of data.transactions) {
    if (tx.isDeleted) continue;
    if (tx.date < startDate || tx.date > endDate) continue;
    if (tx.type === 'transfer') continue;
    const cat = categoryMap.get(tx.categoryId);
    if (cat?.type === 'transfer') continue;

    const flow = getTransactionFlowDirection(tx);
    const effType = cat ? cat.type : flow === 'credit' ? 'income' : 'expense';
    if (effType === 'income') {
      totalIncome += flow === 'credit' ? tx.amount : -tx.amount;
    } else if (effType === 'expense') {
      totalSpending += flow === 'debit' ? tx.amount : -tx.amount;
    }
  }

  return {
    totalIncome: roundCurrency(totalIncome),
    totalSpending: roundCurrency(totalSpending),
  };
}

export function computeYearReview(data: FinanceDatabase, year: number): YearReviewData {
  const startDate = `${year}-01-01`;
  const endDate = `${year}-12-31`;
  const daysInYear = isLeapYear(year) ? 366 : 365;

  const categoryMap = new Map<string, Category>();
  for (const cat of data.categories) {
    if (!cat.isDeleted) categoryMap.set(cat.id, cat);
  }

  let totalTransactions = 0;
  let expenseCount = 0;
  let incomeCount = 0;
  let totalIncome = 0;
  let totalSpending = 0;

  const allMerchantMap = new Map<
    string,
    { display: string; totalSpent: number; visitCount: number; categoryName: string }
  >();
  const diningMerchantMap = new Map<
    string,
    { display: string; totalSpent: number; visitCount: number; categoryName: string }
  >();
  const groceryMerchantMap = new Map<
    string,
    { display: string; totalSpent: number; visitCount: number; categoryName: string }
  >();
  const travelMerchantMap = new Map<
    string,
    { display: string; totalSpent: number; visitCount: number; categoryName: string }
  >();
  const hotelMerchantMap = new Map<
    string,
    { display: string; totalSpent: number; visitCount: number; categoryName: string }
  >();

  let diningSpent = 0;
  let diningVisits = 0;
  let grocerySpent = 0;
  let groceryTrips = 0;
  let travelSpent = 0;
  let travelBookings = 0;
  let hotelSpent = 0;
  let hotelBookings = 0;

  const catTotals = new Map<string, { amount: number; count: number }>();
  const monthBuckets = Array.from({ length: 12 }, (_, idx) => ({
    monthKey: `${year}-${String(idx + 1).padStart(2, '0')}`,
    shortLabel: SHORT_MONTHS[idx],
    spending: 0,
    income: 0,
  }));

  const dowTotals = WEEKDAYS.map((day) => ({ day, amount: 0, count: 0 }));
  const uniqueSpendDates = new Set<string>();
  const monthCatSpent = new Map<string, number>();

  let biggestPurchase: YearReviewData['biggestPurchase'] = null;

  for (const tx of data.transactions) {
    if (tx.isDeleted) continue;
    if (tx.date < startDate || tx.date > endDate) continue;
    if (tx.type === 'transfer') continue;

    const cat = categoryMap.get(tx.categoryId);
    if (cat?.type === 'transfer') continue;

    totalTransactions++;
    const flow = getTransactionFlowDirection(tx);
    const monthIdx = Math.max(0, Math.min(11, Number(tx.date.slice(5, 7)) - 1));
    const effectiveCatType = cat ? cat.type : flow === 'credit' ? 'income' : 'expense';

    if (effectiveCatType === 'income') {
      incomeCount++;
      const incDelta = flow === 'credit' ? tx.amount : -tx.amount;
      totalIncome += incDelta;
      monthBuckets[monthIdx].income += incDelta;
      continue;
    }

    if (effectiveCatType !== 'expense') continue;

    const catId = cat ? cat.id : '__uncategorized__';
    const catName = cat ? cat.name : 'Uncategorized';

    expenseCount++;
    const isDebit = flow === 'debit';
    const spendDelta = isDebit ? tx.amount : -tx.amount;
    totalSpending += spendDelta;
    monthBuckets[monthIdx].spending += spendDelta;

    if (cat) {
      const mcKey = `${monthBuckets[monthIdx].monthKey}::${cat.id}`;
      monthCatSpent.set(mcKey, roundCurrency((monthCatSpent.get(mcKey) ?? 0) + spendDelta));
    }

    const prevCat = catTotals.get(catId) ?? { amount: 0, count: 0 };
    prevCat.amount += spendDelta;
    if (isDebit) prevCat.count += 1;
    catTotals.set(catId, prevCat);

    addMerchantEntry(allMerchantMap, tx.merchant, spendDelta, isDebit, catName);

    if (isDebit) {
      uniqueSpendDates.add(tx.date);

      if (!biggestPurchase || tx.amount > biggestPurchase.amount) {
        biggestPurchase = {
          merchant: tx.merchant,
          amount: roundCurrency(tx.amount),
          date: tx.date,
          categoryName: catName,
        };
      }

      const dayIdx = parseISO(tx.date).getDay();
      if (dayIdx >= 0 && dayIdx <= 6) {
        dowTotals[dayIdx].amount += tx.amount;
        dowTotals[dayIdx].count += 1;
      }
    }

    // Category spotlights
    const hay = `${catName} ${tx.merchant} ${tx.originalStatement}`;

    if (DINING_CATEGORY_RE.test(catName)) {
      diningSpent += spendDelta;
      if (isDebit) diningVisits++;
      addMerchantEntry(diningMerchantMap, tx.merchant, spendDelta, isDebit, catName);
    }

    if (GROCERY_CATEGORY_RE.test(catName)) {
      grocerySpent += spendDelta;
      if (isDebit) groceryTrips++;
      addMerchantEntry(groceryMerchantMap, tx.merchant, spendDelta, isDebit, catName);
    }

    const isTravel = TRAVEL_CATEGORY_RE.test(catName) || TRAVEL_MERCHANT_RE.test(hay);
    if (isTravel) {
      travelSpent += spendDelta;
      if (isDebit) travelBookings++;
      addMerchantEntry(travelMerchantMap, tx.merchant, spendDelta, isDebit, catName);

      if (HOTEL_RE.test(hay)) {
        hotelSpent += spendDelta;
        if (isDebit) hotelBookings++;
        addMerchantEntry(hotelMerchantMap, tx.merchant, spendDelta, isDebit, catName);
      }
    }
  }

  totalIncome = roundCurrency(totalIncome);
  totalSpending = roundCurrency(totalSpending);
  const netSavings = roundCurrency(totalIncome - totalSpending);
  const savingsRate = totalIncome > 0 ? roundCurrency((netSavings / totalIncome) * 100) : 0;
  const averageDailySpending = totalSpending > 0 ? roundCurrency(totalSpending / daysInYear) : 0;

  let personalityTag = 'Balanced Spender';
  let personalitySubtitle = 'You kept your spending steady and intentional all year.';
  if (totalTransactions === 0) {
    personalityTag = 'Fresh Canvas';
    personalitySubtitle = `No transactions recorded in ${year} yet.`;
  } else if (savingsRate >= 30) {
    personalityTag = 'Super Saver';
    personalitySubtitle = `You saved ${savingsRate.toFixed(0)}% of your income in ${year}!`;
  } else if (savingsRate >= 15) {
    personalityTag = 'Steady Builder';
    personalitySubtitle = `Consistent savings discipline with ${savingsRate.toFixed(0)}% saved.`;
  } else if (savingsRate < 0) {
    personalityTag = 'Big Investment Year';
    personalitySubtitle = 'Spending outpaced income—lots of major outlays this year.';
  }

  const topMerchantsBySpend = toSortedMerchants(allMerchantMap, 'spend').slice(0, 5);
  const topMerchantsByVisits = toSortedMerchants(allMerchantMap, 'visits').slice(0, 5);

  const diningByVisits = toSortedMerchants(diningMerchantMap, 'visits');
  const diningBySpend = toSortedMerchants(diningMerchantMap, 'spend');

  const groceryBySpend = toSortedMerchants(groceryMerchantMap, 'spend');
  const travelBySpend = toSortedMerchants(travelMerchantMap, 'spend');
  const hotelBySpend = toSortedMerchants(hotelMerchantMap, 'spend');

  const topCategories: CategoryReviewStat[] = Array.from(catTotals.entries())
    .map(([categoryId, stats]) => {
      const cat = categoryMap.get(categoryId);
      const amount = roundCurrency(stats.amount);
      return {
        categoryId,
        name: cat?.name ?? 'Uncategorized',
        color: cat?.color ?? '#64748B',
        icon: cat?.icon ?? 'tag',
        amount,
        percentage: totalSpending > 0 ? roundCurrency((amount / totalSpending) * 100) : 0,
        count: stats.count,
      };
    })
    .filter((c) => c.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5);

  const monthlySpending: MonthlyReviewPoint[] = monthBuckets.map((b) => ({
    monthKey: b.monthKey,
    shortLabel: b.shortLabel,
    spending: roundCurrency(b.spending),
    income: roundCurrency(b.income),
  }));

  const activeSpendMonths = monthlySpending.filter((m) => m.spending > 0);
  const highestSpendMonth =
    activeSpendMonths.length > 0
      ? activeSpendMonths.reduce((max, cur) => (cur.spending > max.spending ? cur : max))
      : null;
  const lowestSpendMonth =
    activeSpendMonths.length > 0
      ? activeSpendMonths.reduce((min, cur) => (cur.spending < min.spending ? cur : min))
      : null;

  const totalDowSpend = dowTotals.reduce((acc, d) => acc + d.amount, 0);
  const dayOfWeekBreakdown: DayOfWeekStat[] = dowTotals.map((d) => {
    const amount = roundCurrency(d.amount);
    return {
      day: d.day,
      amount,
      count: d.count,
      percentage: totalDowSpend > 0 ? roundCurrency((amount / totalDowSpend) * 100) : 0,
    };
  });

  const busiestDay =
    totalDowSpend > 0
      ? dayOfWeekBreakdown.reduce((max, cur) => (cur.amount > max.amount ? cur : max))
      : null;

  const weekendSpent = roundCurrency(dowTotals[0].amount + dowTotals[6].amount);
  const weekdaySpent = roundCurrency(
    dowTotals[1].amount +
      dowTotals[2].amount +
      dowTotals[3].amount +
      dowTotals[4].amount +
      dowTotals[5].amount,
  );
  const weekendPercent =
    totalDowSpend > 0 ? roundCurrency((weekendSpent / totalDowSpend) * 100) : 0;
  const noSpendDays = Math.max(0, daysInYear - uniqueSpendDates.size);

  // Year-over-Year comparison
  const prevYear = year - 1;
  const prevTotals = computeYearIncomeAndSpending(data, prevYear, categoryMap);
  const hasPriorYearData = prevTotals.totalSpending > 0 || prevTotals.totalIncome > 0;
  const spendingDiff = roundCurrency(totalSpending - prevTotals.totalSpending);
  const spendingPercentChange =
    prevTotals.totalSpending > 0
      ? roundCurrency((spendingDiff / prevTotals.totalSpending) * 100)
      : null;
  const incomeDiff = roundCurrency(totalIncome - prevTotals.totalIncome);
  const incomePercentChange =
    prevTotals.totalIncome > 0
      ? roundCurrency((incomeDiff / prevTotals.totalIncome) * 100)
      : null;

  // Budget adherence across the year
  let totalBudgetedMonths = 0;
  let underBudgetCount = 0;
  const underCountsByCat = new Map<string, number>();

  for (const b of data.budgets) {
    if (b.isDeleted || b.limit <= 0) continue;
    if (!b.month.startsWith(`${year}-`)) continue;
    const cat = categoryMap.get(b.categoryId);
    if (!cat || cat.type !== 'expense') continue;

    totalBudgetedMonths++;
    const spent = monthCatSpent.get(`${b.month}::${b.categoryId}`) ?? 0;
    if (spent <= b.limit) {
      underBudgetCount++;
      underCountsByCat.set(cat.name, (underCountsByCat.get(cat.name) ?? 0) + 1);
    }
  }

  let bestCategory: { name: string; monthsUnder: number } | null = null;
  for (const [name, monthsUnder] of underCountsByCat.entries()) {
    if (!bestCategory || monthsUnder > bestCategory.monthsUnder) {
      bestCategory = { name, monthsUnder };
    }
  }

  return {
    year,
    hasData: totalTransactions > 0,
    daysInYear,
    totalTransactions,
    expenseCount,
    incomeCount,
    totalIncome,
    totalSpending,
    netSavings,
    savingsRate,
    averageDailySpending,
    personalityTag,
    personalitySubtitle,

    topMerchantsBySpend,
    topMerchantsByVisits,
    mostVisitedMerchant: topMerchantsByVisits[0] ?? null,
    topSpendMerchant: topMerchantsBySpend[0] ?? null,

    dining: {
      totalSpent: roundCurrency(diningSpent),
      visitCount: diningVisits,
      avgPerVisit: diningVisits > 0 ? roundCurrency(diningSpent / diningVisits) : 0,
      favoriteByVisits: diningByVisits[0] ?? null,
      topBySpend: diningBySpend[0] ?? null,
      topMerchants: diningBySpend.slice(0, 4),
    },

    groceries: {
      totalSpent: roundCurrency(grocerySpent),
      monthlyAvg: roundCurrency(grocerySpent / 12),
      tripCount: groceryTrips,
      avgBasket: groceryTrips > 0 ? roundCurrency(grocerySpent / groceryTrips) : 0,
      topStore: groceryBySpend[0] ?? null,
      topMerchants: groceryBySpend.slice(0, 4),
    },

    travel: {
      totalSpent: roundCurrency(travelSpent),
      bookingCount: travelBookings,
      hotelSpent: roundCurrency(hotelSpent),
      hotelBookingCount: hotelBookings,
      topHotel: hotelBySpend[0] ?? null,
      topMerchants: travelBySpend.slice(0, 4),
    },

    topCategories,
    monthlySpending,
    highestSpendMonth,
    lowestSpendMonth,
    biggestPurchase,
    dayOfWeekBreakdown,
    busiestDay,
    weekendSpent,
    weekdaySpent,
    weekendPercent,
    noSpendDays,

    yoy: {
      hasPriorYearData,
      prevYear,
      prevSpending: prevTotals.totalSpending,
      prevIncome: prevTotals.totalIncome,
      spendingDiff,
      spendingPercentChange,
      incomeDiff,
      incomePercentChange,
    },

    budgetStats: {
      totalBudgetedMonths,
      underBudgetCount,
      adherencePercent:
        totalBudgetedMonths > 0
          ? roundCurrency((underBudgetCount / totalBudgetedMonths) * 100)
          : 0,
      bestCategory,
    },
  };
}

export function formatReviewDate(dateStr: string): string {
  try {
    return format(parseISO(dateStr), 'MMM d, yyyy');
  } catch {
    return dateStr;
  }
}
