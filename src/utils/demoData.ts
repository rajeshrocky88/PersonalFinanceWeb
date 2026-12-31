import { format, subMonths } from 'date-fns';
import {
  Account,
  Budget,
  Category,
  CategoryRule,
  createUuid,
  FinanceDatabase,
  ProfileTemplate,
  RecurringRule,
  Transaction,
} from '@/types/finance';
import { roundCurrency } from '@/utils/calculations';

// Deterministic UUIDs for demo data so tests and resets are predictable
const ACC_IDS = {
  checking: '11111111-1111-4111-8111-111111111101',
  savings: '11111111-1111-4111-8111-111111111102',
  creditCard: '11111111-1111-4111-8111-111111111103',
  brokerage: '11111111-1111-4111-8111-111111111104',
  cash: '11111111-1111-4111-8111-111111111105',
};

const CAT_IDS = {
  rent: '22222222-2222-4222-8222-222222222201',
  internet: '22222222-2222-4222-8222-222222222202',
  insurance: '22222222-2222-4222-8222-222222222203',
  utilities: '22222222-2222-4222-8222-222222222204',
  groceries: '22222222-2222-4222-8222-222222222205',
  dining: '22222222-2222-4222-8222-222222222206',
  entertainment: '22222222-2222-4222-8222-222222222207',
  shopping: '22222222-2222-4222-8222-222222222208',
  transport: '22222222-2222-4222-8222-222222222209',
  health: '22222222-2222-4222-8222-222222222210',
  subscriptions: '22222222-2222-4222-8222-222222222211',
  carMaint: '22222222-2222-4222-8222-222222222212',
  gifts: '22222222-2222-4222-8222-222222222213',
  travel: '22222222-2222-4222-8222-222222222214',
  paychecks: '22222222-2222-4222-8222-222222222215',
  interest: '22222222-2222-4222-8222-222222222216',
  ccPayment: '22222222-2222-4222-8222-222222222217',
  balanceAdj: '22222222-2222-4222-8222-222222222218',
};

export function generateDemoDatabase(anchorDate = new Date()): FinanceDatabase {
  const nowIso = anchorDate.toISOString();

  const accounts: Account[] = [
    {
      id: ACC_IDS.checking,
      name: 'Free Checking (...6777)',
      type: 'checking',
      balance: 8420.5,
      institution: 'Chase Bank',
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    },
    {
      id: ACC_IDS.savings,
      name: 'High-Yield Savings (...4410)',
      type: 'savings',
      balance: 26500.0,
      institution: 'Ally Bank',
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    },
    {
      id: ACC_IDS.creditCard,
      name: 'CREDIT CARD (...6922)',
      type: 'credit_card',
      balance: 1845.32,
      institution: 'Chase Sapphire',
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    },
    {
      id: ACC_IDS.brokerage,
      name: 'Brokerage (...8821)',
      type: 'investment',
      balance: 48200.0,
      institution: 'Fidelity',
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    },
    {
      id: ACC_IDS.cash,
      name: 'Cash Wallet',
      type: 'cash',
      balance: 280.0,
      institution: 'Wallet',
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    },
  ];

  const categories: Category[] = [
    // Fixed
    { id: CAT_IDS.rent, name: 'Rent & Housing', budgetGroup: 'fixed', type: 'expense', color: '#2563EB', icon: 'home', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.internet, name: 'Internet & Phone', budgetGroup: 'fixed', type: 'expense', color: '#0EA5E9', icon: 'wifi', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.insurance, name: 'Insurance', budgetGroup: 'fixed', type: 'expense', color: '#6366F1', icon: 'shield', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.utilities, name: 'Utilities', budgetGroup: 'fixed', type: 'expense', color: '#14B8A6', icon: 'zap', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    // Flexible
    { id: CAT_IDS.groceries, name: 'Groceries', budgetGroup: 'flexible', type: 'expense', color: '#10B981', icon: 'shopping-cart', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.dining, name: 'Dining Out', budgetGroup: 'flexible', type: 'expense', color: '#F59E0B', icon: 'utensils', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.entertainment, name: 'Entertainment', budgetGroup: 'flexible', type: 'expense', color: '#EC4899', icon: 'film', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.shopping, name: 'Shopping', budgetGroup: 'flexible', type: 'expense', color: '#8B5CF6', icon: 'shopping-bag', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.transport, name: 'Transportation', budgetGroup: 'flexible', type: 'expense', color: '#06B6D4', icon: 'car', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.health, name: 'Health & Fitness', budgetGroup: 'flexible', type: 'expense', color: '#EF4444', icon: 'heart', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    // Non-Monthly
    { id: CAT_IDS.subscriptions, name: 'Annual Subscriptions', budgetGroup: 'non_monthly', type: 'expense', color: '#A855F7', icon: 'repeat', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.carMaint, name: 'Car Maintenance', budgetGroup: 'non_monthly', type: 'expense', color: '#64748B', icon: 'wrench', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.gifts, name: 'Holiday & Gifts', budgetGroup: 'non_monthly', type: 'expense', color: '#F43F5E', icon: 'gift', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.travel, name: 'Travel', budgetGroup: 'non_monthly', type: 'expense', color: '#0284C7', icon: 'plane', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    // Income & Transfers
    { id: CAT_IDS.paychecks, name: 'Paychecks', budgetGroup: 'fixed', type: 'income', color: '#10B981', icon: 'briefcase', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.interest, name: 'Interest & Dividends', budgetGroup: 'non_monthly', type: 'income', color: '#22C55E', icon: 'trending-up', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.ccPayment, name: 'Credit Card Payment', budgetGroup: 'fixed', type: 'transfer', color: '#64748B', icon: 'arrow-left-right', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
    { id: CAT_IDS.balanceAdj, name: 'Balance Adjustment', budgetGroup: 'fixed', type: 'transfer', color: '#94A3B8', icon: 'arrow-left-right', createdAt: nowIso, updatedAt: nowIso, isDeleted: false },
  ];

  const defaultBudgetLimits: Record<string, number> = {
    [CAT_IDS.rent]: 2150,
    [CAT_IDS.internet]: 115,
    [CAT_IDS.insurance]: 185,
    [CAT_IDS.utilities]: 160,
    [CAT_IDS.groceries]: 650,
    [CAT_IDS.dining]: 320,
    [CAT_IDS.entertainment]: 140,
    [CAT_IDS.shopping]: 280,
    [CAT_IDS.transport]: 180,
    [CAT_IDS.health]: 120,
    [CAT_IDS.subscriptions]: 100,
    [CAT_IDS.carMaint]: 150,
    [CAT_IDS.gifts]: 125,
    [CAT_IDS.travel]: 300,
  };

  const budgets: Budget[] = [];
  const transactions: Transaction[] = [];
  let txCounter = 1;
  let budgetCounter = 1;
  const anchorDayStr = format(anchorDate, 'yyyy-MM-dd');

  const pushTx = (partial: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt' | 'isDeleted'>) => {
    // Never emit future-dated demo transactions beyond anchorDate
    if (partial.date > anchorDayStr) return;
    const idx = txCounter++;
    const id = `33333333-3333-4333-8333-${String(idx).padStart(12, '0')}`;
    transactions.push({
      id,
      ...partial,
      createdAt: `${partial.date}T12:00:00Z`,
      updatedAt: `${partial.date}T12:00:00Z`,
      isDeleted: false,
    });
  };

  // Generate 15 months of data (i = 14 down to 0)
  for (let i = 14; i >= 0; i--) {
    const mDate = subMonths(anchorDate, i);
    const mKey = format(mDate, 'yyyy-MM');
    const monthNum = mDate.getMonth() + 1;
    const isCurrentMonth = i === 0;
    const variance = ((i * 37) % 19) - 9; // deterministic -9..+9

    // Budgets for month
    for (const [categoryId, limit] of Object.entries(defaultBudgetLimits)) {
      const bIdx = budgetCounter++;
      budgets.push({
        id: `44444444-4444-4444-8444-${String(bIdx).padStart(12, '0')}`,
        categoryId,
        month: mKey,
        limit,
        createdAt: `${mKey}-01T00:00:00Z`,
        updatedAt: `${mKey}-01T00:00:00Z`,
        isDeleted: false,
      });
    }

    // Paychecks (1st & 15th)
    pushTx({
      externalId: `262908${mKey.replace('-', '')}01`,
      accountId: ACC_IDS.checking,
      categoryId: CAT_IDS.paychecks,
      type: 'credit',
      amount: 3450.0,
      date: `${mKey}-01`,
      merchant: 'Cognizant',
      originalStatement: `ELECTRONIC DEPOSIT - COGNIZANT TECHNOPAYROLL ${mKey}01`,
      notes: 'Bi-monthly salary deposit',
      tags: ['payroll'],
      owner: 'Shared',
      pending: false,
      reviewed: !isCurrentMonth,
      reviewedAt: !isCurrentMonth ? `${mKey}-02T10:00:00Z` : null,
      reviewedBy: !isCurrentMonth ? 'Rajesh' : null,
    });

    if (!isCurrentMonth || anchorDate.getDate() >= 15) {
      pushTx({
        externalId: `262908${mKey.replace('-', '')}15`,
        accountId: ACC_IDS.checking,
        categoryId: CAT_IDS.paychecks,
        type: 'credit',
        amount: 3450.0,
        date: `${mKey}-15`,
        merchant: 'Cognizant',
        originalStatement: `ELECTRONIC DEPOSIT - COGNIZANT TECHNOPAYROLL ${mKey}15`,
        notes: '',
        tags: ['payroll'],
        owner: 'Shared',
        pending: false,
        reviewed: !isCurrentMonth,
        reviewedAt: !isCurrentMonth ? `${mKey}-16T10:00:00Z` : null,
        reviewedBy: !isCurrentMonth ? 'Rajesh' : null,
      });
    }

    // Interest
    pushTx({
      externalId: null,
      accountId: ACC_IDS.savings,
      categoryId: CAT_IDS.interest,
      type: 'credit',
      amount: 88.5 + (i % 5) * 1.4,
      date: `${mKey}-25`,
      merchant: 'Ally Bank Interest',
      originalStatement: 'ALLY BANK INTEREST CREDIT',
      notes: '',
      tags: ['passive'],
      owner: 'Personal',
      pending: false,
      reviewed: true,
      reviewedAt: `${mKey}-26T09:00:00Z`,
      reviewedBy: 'Rajesh',
    });

    // Fixed expenses
    pushTx({
      externalId: null,
      accountId: ACC_IDS.checking,
      categoryId: CAT_IDS.rent,
      type: 'debit',
      amount: 2150.0,
      date: `${mKey}-02`,
      merchant: 'Avalon Apartments',
      originalStatement: 'ACH DEBIT AVALON COMMUNITIES RENT',
      notes: 'Monthly rent',
      tags: ['housing'],
      owner: 'Shared',
      pending: false,
      reviewed: !isCurrentMonth,
      reviewedAt: !isCurrentMonth ? `${mKey}-03T09:00:00Z` : null,
      reviewedBy: !isCurrentMonth ? 'Rajesh' : null,
    });

    pushTx({
      externalId: null,
      accountId: ACC_IDS.creditCard,
      categoryId: CAT_IDS.internet,
      type: 'debit',
      amount: 112.45,
      date: `${mKey}-05`,
      merchant: 'AT&T Fiber & Wireless',
      originalStatement: 'ATT*BILL PAYMENT AUTOPAY',
      notes: '',
      tags: ['autopay'],
      owner: 'Shared',
      pending: false,
      reviewed: true,
      reviewedAt: `${mKey}-06T09:00:00Z`,
      reviewedBy: 'Rajesh',
    });

    pushTx({
      externalId: null,
      accountId: ACC_IDS.checking,
      categoryId: CAT_IDS.insurance,
      type: 'debit',
      amount: 182.0,
      date: `${mKey}-07`,
      merchant: 'Geico Auto Insurance',
      originalStatement: 'GEICO *AUTO INS PREM',
      notes: '',
      tags: ['autopay'],
      owner: 'Shared',
      pending: false,
      reviewed: true,
      reviewedAt: `${mKey}-08T09:00:00Z`,
      reviewedBy: 'Rajesh',
    });

    pushTx({
      externalId: null,
      accountId: ACC_IDS.checking,
      categoryId: CAT_IDS.utilities,
      type: 'debit',
      amount: Math.round((138 + variance * 3.2) * 100) / 100,
      date: `${mKey}-10`,
      merchant: 'City Power & Water',
      originalStatement: 'MUNICIPAL UTILITIES AUTOPAY',
      notes: '',
      tags: ['utilities'],
      owner: 'Shared',
      pending: false,
      reviewed: !isCurrentMonth,
      reviewedAt: null,
      reviewedBy: null,
    });

    // Flexible expenses
    const groceryRuns = [
      { day: '04', merchant: "Trader Joe's", stmt: 'TRADER JOES #104', amt: 142.3 + variance },
      { day: '11', merchant: 'Whole Foods Market', stmt: 'WHOLEFDS MKT #1029', amt: 168.55 - variance * 0.5 },
      { day: '18', merchant: 'Costco Wholesale', stmt: 'COSTCO WHSE #0412', amt: 194.2 + variance * 1.1 },
      { day: '24', merchant: "Trader Joe's", stmt: 'TRADER JOES #104', amt: 118.9 },
    ];
    for (const run of groceryRuns) {
      if (isCurrentMonth && Number(run.day) > anchorDate.getDate()) continue;
      pushTx({
        externalId: null,
        accountId: ACC_IDS.creditCard,
        categoryId: CAT_IDS.groceries,
        type: 'debit',
        amount: Math.round(run.amt * 100) / 100,
        date: `${mKey}-${run.day}`,
        merchant: run.merchant,
        originalStatement: run.stmt,
        notes: '',
        tags: ['groceries'],
        owner: 'Shared',
        pending: isCurrentMonth && Number(run.day) === anchorDate.getDate(),
        reviewed: !isCurrentMonth,
        reviewedAt: null,
        reviewedBy: null,
      });
    }

    pushTx({
      externalId: null,
      accountId: ACC_IDS.creditCard,
      categoryId: CAT_IDS.dining,
      type: 'debit',
      amount: Math.round((96.4 + Math.abs(variance) * 2.5) * 100) / 100,
      date: `${mKey}-06`,
      merchant: 'Sweetgreen & Local Bistro',
      originalStatement: 'SQ *LOCAL BISTRO KITCHEN',
      notes: 'Weekend dinner',
      tags: ['dining'],
      owner: 'Shared',
      pending: false,
      reviewed: !isCurrentMonth,
      reviewedAt: null,
      reviewedBy: null,
    });

    if (!isCurrentMonth || anchorDate.getDate() >= 11) {
      pushTx({
        externalId: null,
        accountId: ACC_IDS.creditCard,
        categoryId: CAT_IDS.dining,
        type: 'debit',
        amount: Math.round((134.8 + (isCurrentMonth ? 115 : 0)) * 100) / 100,
        date: `${mKey}-09`,
        merchant: 'Sushi Nakazawa',
        originalStatement: 'SUSHI NAKAZAWA DINING',
        notes: isCurrentMonth ? 'Team celebration dinner' : '',
        tags: ['dining'],
        owner: 'Personal',
        pending: false,
        reviewed: !isCurrentMonth,
        reviewedAt: null,
        reviewedBy: null,
      });
    }

    pushTx({
      externalId: null,
      accountId: ACC_IDS.creditCard,
      categoryId: CAT_IDS.entertainment,
      type: 'debit',
      amount: 42.98,
      date: `${mKey}-08`,
      merchant: 'Spotify & Netflix',
      originalStatement: 'SPOTIFY USA / NETFLIX.COM',
      notes: '',
      tags: ['streaming'],
      owner: 'Shared',
      pending: false,
      reviewed: true,
      reviewedAt: `${mKey}-09T09:00:00Z`,
      reviewedBy: 'Rajesh',
    });

    pushTx({
      externalId: null,
      accountId: ACC_IDS.creditCard,
      categoryId: CAT_IDS.shopping,
      type: 'debit',
      amount: Math.round((185 + variance * 4) * 100) / 100,
      date: `${mKey}-11`,
      merchant: 'Amazon',
      originalStatement: 'AMZN MKTP US*2K9L10',
      notes: 'Household & electronics',
      tags: ['online'],
      owner: 'Personal',
      pending: false,
      reviewed: !isCurrentMonth,
      reviewedAt: null,
      reviewedBy: null,
    });

    // Refund example in current month so net-spending refund logic is visible
    if (isCurrentMonth) {
      pushTx({
        externalId: null,
        accountId: ACC_IDS.creditCard,
        categoryId: CAT_IDS.shopping,
        type: 'credit',
        amount: 48.0,
        date: `${mKey}-11`,
        merchant: 'Amazon Refund',
        originalStatement: 'AMZN MKTP US REFUND',
        notes: 'Returned cable adapter',
        tags: ['refund'],
        owner: 'Personal',
        pending: false,
        reviewed: false,
        reviewedAt: null,
        reviewedBy: null,
      });
    }

    pushTx({
      externalId: null,
      accountId: ACC_IDS.creditCard,
      categoryId: CAT_IDS.transport,
      type: 'debit',
      amount: Math.round((124 + variance * 2) * 100) / 100,
      date: `${mKey}-07`,
      merchant: 'Shell & Uber',
      originalStatement: 'SHELL OIL 574421 / UBER TRIP',
      notes: '',
      tags: ['commute'],
      owner: 'Personal',
      pending: false,
      reviewed: !isCurrentMonth,
      reviewedAt: null,
      reviewedBy: null,
    });

    pushTx({
      externalId: null,
      accountId: ACC_IDS.creditCard,
      categoryId: CAT_IDS.health,
      type: 'debit',
      amount: 89.0,
      date: `${mKey}-03`,
      merchant: 'Equinox / CVS Pharmacy',
      originalStatement: 'FITNESS MEMBERSHIP AUTOPAY',
      notes: '',
      tags: ['wellness'],
      owner: 'Personal',
      pending: false,
      reviewed: true,
      reviewedAt: `${mKey}-04T09:00:00Z`,
      reviewedBy: 'Rajesh',
    });

    // Non-monthly seasonal expenses
    if (monthNum === 3 || monthNum === 9) {
      pushTx({
        externalId: null,
        accountId: ACC_IDS.creditCard,
        categoryId: CAT_IDS.carMaint,
        type: 'debit',
        amount: 345.0,
        date: `${mKey}-19`,
        merchant: 'Honda Service Center',
        originalStatement: 'HONDA DEALERSHIP SERVICE',
        notes: '6-month tire rotation & oil change',
        tags: ['auto'],
        owner: 'Shared',
        pending: false,
        reviewed: true,
        reviewedAt: `${mKey}-20T10:00:00Z`,
        reviewedBy: 'Rajesh',
      });
    }

    if (monthNum === 6 || monthNum === 11 || monthNum === 12) {
      pushTx({
        externalId: null,
        accountId: ACC_IDS.creditCard,
        categoryId: CAT_IDS.travel,
        type: 'debit',
        amount: monthNum === 6 ? 780.0 : 420.0,
        date: `${mKey}-10`,
        merchant: 'Delta Air Lines',
        originalStatement: 'DELTA AIR 0062348912',
        notes: 'Flight booking',
        tags: ['travel'],
        owner: 'Shared',
        pending: false,
        reviewed: !isCurrentMonth,
        reviewedAt: null,
        reviewedBy: null,
      });
    }

    if (monthNum === 12) {
      pushTx({
        externalId: null,
        accountId: ACC_IDS.creditCard,
        categoryId: CAT_IDS.gifts,
        type: 'debit',
        amount: 215.0,
        date: `${mKey}-08`,
        merchant: 'Apple Store & Nordstrom',
        originalStatement: 'APPLE.COM/BILL / NORDSTROM',
        notes: 'Holiday gifts',
        tags: ['holiday'],
        owner: 'Shared',
        pending: false,
        reviewed: !isCurrentMonth,
        reviewedAt: null,
        reviewedBy: null,
      });
    }

    // Credit Card Payment transfer pair (checking debit + credit card credit)
    const transferGroupId = `55555555-5555-4555-8555-${mKey.replace('-', '')}000001`;
    pushTx({
      externalId: null,
      accountId: ACC_IDS.checking,
      categoryId: CAT_IDS.ccPayment,
      type: 'transfer',
      transferDirection: 'debit',
      amount: 1450.0,
      date: `${mKey}-12`,
      merchant: 'Chase Card Payment',
      originalStatement: 'CHASE CREDIT CRD AUTOPAY',
      notes: 'Monthly credit card bill payment',
      tags: ['transfer'],
      owner: 'Shared',
      pending: false,
      reviewed: true,
      reviewedAt: `${mKey}-12T15:00:00Z`,
      reviewedBy: 'Rajesh',
      transferGroupId,
    });
    pushTx({
      externalId: null,
      accountId: ACC_IDS.creditCard,
      categoryId: CAT_IDS.ccPayment,
      type: 'transfer',
      transferDirection: 'credit',
      amount: 1450.0,
      date: `${mKey}-12`,
      merchant: 'Payment Thank You - Chase',
      originalStatement: 'PAYMENT THANK YOU - WEB',
      notes: 'Monthly credit card bill payment',
      tags: ['transfer'],
      owner: 'Shared',
      pending: false,
      reviewed: true,
      reviewedAt: `${mKey}-12T15:00:00Z`,
      reviewedBy: 'Rajesh',
      transferGroupId,
    });
  }

  const currentMonthKey = format(anchorDate, 'yyyy-MM');
  const nextMonthKey = format(subMonths(anchorDate, -1), 'yyyy-MM');

  const recurringRules: RecurringRule[] = [
    {
      id: '66666666-6666-4666-8666-000000000001',
      merchant: 'Avalon Apartments',
      amount: 2150.0,
      type: 'debit',
      accountId: ACC_IDS.checking,
      categoryId: CAT_IDS.rent,
      frequency: 'monthly',
      nextDueDate: `${nextMonthKey}-02`,
      notes: 'Monthly rent',
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    },
    {
      id: '66666666-6666-4666-8666-000000000002',
      merchant: 'Cognizant',
      amount: 3450.0,
      type: 'credit',
      accountId: ACC_IDS.checking,
      categoryId: CAT_IDS.paychecks,
      frequency: 'biweekly',
      nextDueDate: `${currentMonthKey}-15`,
      notes: 'Payroll deposit',
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    },
    {
      id: '66666666-6666-4666-8666-000000000003',
      merchant: 'AT&T Fiber & Wireless',
      amount: 112.45,
      type: 'debit',
      accountId: ACC_IDS.creditCard,
      categoryId: CAT_IDS.internet,
      frequency: 'monthly',
      nextDueDate: `${nextMonthKey}-05`,
      notes: 'Autopay',
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    },
    {
      id: '66666666-6666-4666-8666-000000000004',
      merchant: 'Geico Auto Insurance',
      amount: 182.0,
      type: 'debit',
      accountId: ACC_IDS.checking,
      categoryId: CAT_IDS.insurance,
      frequency: 'monthly',
      nextDueDate: `${nextMonthKey}-07`,
      notes: '',
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    },
  ];

  const categoryRules: CategoryRule[] = [
    {
      id: '77777777-7777-4777-8777-000000000001',
      pattern: 'TRADER JOE',
      matchField: 'both',
      cleanMerchant: "Trader Joe's",
      categoryId: CAT_IDS.groceries,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    },
    {
      id: '77777777-7777-4777-8777-000000000002',
      pattern: 'WHOLEFDS',
      matchField: 'originalStatement',
      cleanMerchant: 'Whole Foods Market',
      categoryId: CAT_IDS.groceries,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    },
    {
      id: '77777777-7777-4777-8777-000000000003',
      pattern: 'COGNIZANT',
      matchField: 'both',
      cleanMerchant: 'Cognizant',
      categoryId: CAT_IDS.paychecks,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    },
    {
      id: '77777777-7777-4777-8777-000000000004',
      pattern: 'AMZN MKTP',
      matchField: 'originalStatement',
      cleanMerchant: 'Amazon',
      categoryId: CAT_IDS.shopping,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    },
  ];

  return {
    metadata: {
      schemaVersion: '1.0.0',
      lastUpdatedAt: nowIso,
      lastModifiedBy: 'web',
      currency: 'USD',
    },
    accounts,
    categories,
    budgets,
    transactions,
    recurringRules,
    categoryRules,
    goals: [],
  };
}

/**
 * Clean starter database for new Google Drive users: zero fake accounts/transactions,
 * pre-populated with standard Fixed, Flexible, Non-Monthly, Income, and Transfer categories.
 */
export function createStarterDriveDatabase(currency = 'USD'): FinanceDatabase {
  const epochIso = '1970-01-01T00:00:00.000Z';
  const starterCategories: Category[] = [
    { id: '22222222-2222-4222-8222-222222222201', name: 'Rent & Housing', budgetGroup: 'fixed', type: 'expense', color: '#2563EB', icon: 'home', createdAt: epochIso, updatedAt: epochIso, isDeleted: false },
    { id: '22222222-2222-4222-8222-222222222202', name: 'Internet & Phone', budgetGroup: 'fixed', type: 'expense', color: '#0EA5E9', icon: 'wifi', createdAt: epochIso, updatedAt: epochIso, isDeleted: false },
    { id: '22222222-2222-4222-8222-222222222203', name: 'Insurance', budgetGroup: 'fixed', type: 'expense', color: '#6366F1', icon: 'shield', createdAt: epochIso, updatedAt: epochIso, isDeleted: false },
    { id: '22222222-2222-4222-8222-222222222204', name: 'Utilities', budgetGroup: 'fixed', type: 'expense', color: '#14B8A6', icon: 'zap', createdAt: epochIso, updatedAt: epochIso, isDeleted: false },
    { id: '22222222-2222-4222-8222-222222222205', name: 'Groceries', budgetGroup: 'flexible', type: 'expense', color: '#10B981', icon: 'shopping-cart', createdAt: epochIso, updatedAt: epochIso, isDeleted: false },
    { id: '22222222-2222-4222-8222-222222222206', name: 'Dining Out', budgetGroup: 'flexible', type: 'expense', color: '#F59E0B', icon: 'utensils', createdAt: epochIso, updatedAt: epochIso, isDeleted: false },
    { id: '22222222-2222-4222-8222-222222222208', name: 'Shopping', budgetGroup: 'flexible', type: 'expense', color: '#8B5CF6', icon: 'shopping-bag', createdAt: epochIso, updatedAt: epochIso, isDeleted: false },
    { id: '22222222-2222-4222-8222-222222222209', name: 'Transportation', budgetGroup: 'flexible', type: 'expense', color: '#06B6D4', icon: 'car', createdAt: epochIso, updatedAt: epochIso, isDeleted: false },
    { id: '22222222-2222-4222-8222-222222222211', name: 'Annual Subscriptions', budgetGroup: 'non_monthly', type: 'expense', color: '#A855F7', icon: 'repeat', createdAt: epochIso, updatedAt: epochIso, isDeleted: false },
    { id: '22222222-2222-4222-8222-222222222214', name: 'Travel', budgetGroup: 'non_monthly', type: 'expense', color: '#0284C7', icon: 'plane', createdAt: epochIso, updatedAt: epochIso, isDeleted: false },
    { id: '22222222-2222-4222-8222-222222222215', name: 'Paychecks', budgetGroup: 'fixed', type: 'income', color: '#10B981', icon: 'briefcase', createdAt: epochIso, updatedAt: epochIso, isDeleted: false },
    { id: '22222222-2222-4222-8222-222222222217', name: 'Credit Card Payment', budgetGroup: 'fixed', type: 'transfer', color: '#64748B', icon: 'arrow-left-right', createdAt: epochIso, updatedAt: epochIso, isDeleted: false },
    { id: '22222222-2222-4222-8222-222222222218', name: 'Balance Adjustment', budgetGroup: 'fixed', type: 'transfer', color: '#94A3B8', icon: 'arrow-left-right', createdAt: epochIso, updatedAt: epochIso, isDeleted: false },
  ];

  return {
    metadata: {
      schemaVersion: '1.0.0',
      lastUpdatedAt: epochIso,
      lastModifiedBy: 'web',
      currency,
    },
    accounts: [],
    categories: starterCategories,
    budgets: [],
    transactions: [],
    recurringRules: [],
    categoryRules: [],
    goals: [],
  };
}

/**
 * Creates a fresh, isolated FinanceDatabase for a newly created profile
 * with region-appropriate starter categories and an optional first account.
 */
export function createFreshProfileDatabase(options: {
  currency?: string;
  preset?: ProfileTemplate;
  firstAccount?: {
    name: string;
    type: Account['type'];
    institution?: string;
    balance?: number;
  };
}): FinanceDatabase {
  const currency = options.currency || 'USD';
  const preset = options.preset ?? 'standard';
  const nowIso = new Date().toISOString();

  const makeCat = (
    name: string,
    budgetGroup: Category['budgetGroup'],
    type: Category['type'],
    color: string,
    icon: string,
  ): Category => ({
    id: createUuid(),
    name,
    budgetGroup,
    type,
    color,
    icon,
    createdAt: nowIso,
    updatedAt: nowIso,
    isDeleted: false,
  });

  let categories: Category[];
  if (preset === 'india') {
    categories = [
      makeCat('Rent & Housing', 'fixed', 'expense', '#2563EB', 'home'),
      makeCat('Home / Loan EMI', 'fixed', 'expense', '#4F46E5', 'landmark'),
      makeCat('Internet & Mobile', 'fixed', 'expense', '#0EA5E9', 'wifi'),
      makeCat('Insurance', 'fixed', 'expense', '#6366F1', 'shield'),
      makeCat('Utilities & Electricity', 'fixed', 'expense', '#14B8A6', 'zap'),
      makeCat('Groceries', 'flexible', 'expense', '#10B981', 'shopping-cart'),
      makeCat('Dining & UPI', 'flexible', 'expense', '#F59E0B', 'utensils'),
      makeCat('Shopping', 'flexible', 'expense', '#8B5CF6', 'shopping-bag'),
      makeCat('Fuel & Commute', 'flexible', 'expense', '#06B6D4', 'car'),
      makeCat('Health & Medical', 'flexible', 'expense', '#EF4444', 'heart'),
      makeCat('Investments / SIP', 'fixed', 'expense', '#059669', 'trending-up'),
      makeCat('Annual Subscriptions', 'non_monthly', 'expense', '#A855F7', 'repeat'),
      makeCat('Travel', 'non_monthly', 'expense', '#0284C7', 'plane'),
      makeCat('Salary / Income', 'fixed', 'income', '#10B981', 'briefcase'),
      makeCat('Interest & Dividends', 'non_monthly', 'income', '#22C55E', 'trending-up'),
      makeCat('Remittance Received', 'non_monthly', 'income', '#0EA5E9', 'globe'),
      makeCat('Credit Card Payment', 'fixed', 'transfer', '#64748B', 'arrow-left-right'),
      makeCat('Balance Adjustment', 'fixed', 'transfer', '#94A3B8', 'arrow-left-right'),
    ];
  } else if (preset === 'blank') {
    categories = [
      makeCat('General Expense', 'flexible', 'expense', '#64748B', 'tag'),
      makeCat('Income', 'fixed', 'income', '#10B981', 'briefcase'),
      makeCat('Transfer', 'fixed', 'transfer', '#0EA5E9', 'arrow-left-right'),
      makeCat('Balance Adjustment', 'fixed', 'transfer', '#94A3B8', 'arrow-left-right'),
    ];
  } else {
    categories = [
      makeCat('Rent & Housing', 'fixed', 'expense', '#2563EB', 'home'),
      makeCat('Internet & Phone', 'fixed', 'expense', '#0EA5E9', 'wifi'),
      makeCat('Insurance', 'fixed', 'expense', '#6366F1', 'shield'),
      makeCat('Utilities', 'fixed', 'expense', '#14B8A6', 'zap'),
      makeCat('Groceries', 'flexible', 'expense', '#10B981', 'shopping-cart'),
      makeCat('Dining Out', 'flexible', 'expense', '#F59E0B', 'utensils'),
      makeCat('Shopping', 'flexible', 'expense', '#8B5CF6', 'shopping-bag'),
      makeCat('Transportation', 'flexible', 'expense', '#06B6D4', 'car'),
      makeCat('Annual Subscriptions', 'non_monthly', 'expense', '#A855F7', 'repeat'),
      makeCat('Travel', 'non_monthly', 'expense', '#0284C7', 'plane'),
      makeCat('Paychecks', 'fixed', 'income', '#10B981', 'briefcase'),
      makeCat('Credit Card Payment', 'fixed', 'transfer', '#64748B', 'arrow-left-right'),
      makeCat('Balance Adjustment', 'fixed', 'transfer', '#94A3B8', 'arrow-left-right'),
    ];
  }

  const accounts: Account[] = [];
  const firstAccName = options.firstAccount?.name?.trim();
  if (firstAccName) {
    const initialBal = roundCurrency(Number(options.firstAccount?.balance) || 0);
    accounts.push({
      id: createUuid(),
      name: firstAccName,
      type: options.firstAccount?.type ?? 'checking',
      institution: options.firstAccount?.institution?.trim() || '',
      balance: initialBal,
      openingBalance: initialBal,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDeleted: false,
    });
  }

  return {
    metadata: {
      schemaVersion: '1.0.0',
      lastUpdatedAt: nowIso,
      lastModifiedBy: 'web',
      currency,
    },
    accounts,
    categories,
    budgets: [],
    transactions: [],
    recurringRules: [],
    categoryRules: [],
    goals: [],
  };
}
