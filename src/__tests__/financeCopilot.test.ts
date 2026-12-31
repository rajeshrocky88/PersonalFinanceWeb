import { describe, expect, it, vi } from 'vitest';
import {
  askFinanceCopilot,
  sanitizeCopilotRequest,
  validateGeminiCopilotResponse,
} from '../../server/aiCopilot.mjs';
import {
  buildCopilotContext,
  computeWhatIfSimulation,
  detectSubscriptionPriceIncreases,
  searchQuestionMatchingTransactions,
} from '@/services/financeCopilot';
import { createEmptyDatabase, FinanceDatabase, Transaction } from '@/types/finance';

function buildCopilotDb(): FinanceDatabase {
  const now = '2026-12-31T10:00:00.000Z';
  const db = createEmptyDatabase('USD');

  db.accounts = [
    {
      id: 'acc-checking',
      name: 'Chase Checking (...6777)',
      type: 'checking',
      balance: 6500,
      openingBalance: 6500,
      institution: 'Chase',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'acc-savings',
      name: 'Ally Savings (...4410)',
      type: 'savings',
      balance: 15000,
      openingBalance: 15000,
      institution: 'Ally',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'acc-card',
      name: 'Sapphire Card (...6922)',
      type: 'credit_card',
      balance: 900,
      openingBalance: 900,
      institution: 'Chase',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
  ];

  db.categories = [
    {
      id: 'cat-dining',
      name: 'Dining Out',
      budgetGroup: 'flexible',
      type: 'expense',
      color: '#F59E0B',
      icon: 'utensils',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'cat-groceries',
      name: 'Groceries',
      budgetGroup: 'flexible',
      type: 'expense',
      color: '#10B981',
      icon: 'shopping-cart',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'cat-subs',
      name: 'Annual Subscriptions',
      budgetGroup: 'non_monthly',
      type: 'expense',
      color: '#8B5CF6',
      icon: 'repeat',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'cat-paychecks',
      name: 'Paychecks',
      budgetGroup: 'fixed',
      type: 'income',
      color: '#10B981',
      icon: 'briefcase',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'cat-transfer',
      name: 'Transfer',
      budgetGroup: 'fixed',
      type: 'transfer',
      color: '#0EA5E9',
      icon: 'arrow-left-right',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
  ];

  db.budgets = [
    {
      id: 'b-dining',
      categoryId: 'cat-dining',
      month: '2026-12',
      limit: 300,
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'b-groceries',
      categoryId: 'cat-groceries',
      month: '2026-12',
      limit: 600,
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
  ];

  const tx = (partial: Partial<Transaction> & { id: string }): Transaction => ({
    externalId: null,
    accountId: 'acc-checking',
    categoryId: 'cat-dining',
    type: 'debit',
    amount: 50,
    date: '2026-12-10',
    merchant: 'Merchant',
    originalStatement: '',
    notes: '',
    tags: [],
    owner: 'Personal',
    pending: false,
    reviewed: true,
    reviewedAt: now,
    reviewedBy: 'Web',
    createdAt: now,
    updatedAt: now,
    isDeleted: false,
    ...partial,
  });

  db.transactions = [
    // Paycheck in Dec 2026
    tx({
      id: 'tx-pay',
      categoryId: 'cat-paychecks',
      type: 'credit',
      amount: 5000,
      date: '2026-12-01',
      merchant: 'Employer Payroll',
    }),
    // Dining last month (Nov 2026) = 180, this month (Dec 2026) = 420
    tx({ id: 'tx-din-nov-1', date: '2026-11-12', amount: 110, merchant: 'Bistro 21' }),
    tx({ id: 'tx-din-nov-2', date: '2026-11-22', amount: 70, merchant: 'Sushi Bar' }),
    tx({ id: 'tx-din-dec-1', date: '2026-12-05', amount: 260, merchant: 'Steakhouse' }),
    tx({ id: 'tx-din-dec-2', date: '2026-12-18', amount: 160, merchant: 'Bistro 21' }),
    // 6 months of Groceries (Jul..Dec 2026)
    tx({ id: 'tx-groc-07', categoryId: 'cat-groceries', date: '2026-07-10', amount: 400, merchant: 'Trader Joes' }),
    tx({ id: 'tx-groc-08', categoryId: 'cat-groceries', date: '2026-08-10', amount: 420, merchant: 'Trader Joes' }),
    tx({ id: 'tx-groc-09', categoryId: 'cat-groceries', date: '2026-09-10', amount: 390, merchant: 'Trader Joes' }),
    tx({ id: 'tx-groc-10', categoryId: 'cat-groceries', date: '2026-10-10', amount: 450, merchant: 'Trader Joes' }),
    tx({ id: 'tx-groc-11', categoryId: 'cat-groceries', date: '2026-11-10', amount: 470, merchant: 'Trader Joes' }),
    tx({ id: 'tx-groc-12', categoryId: 'cat-groceries', date: '2026-12-10', amount: 510, merchant: 'Trader Joes' }),
    // Subscription price increase: Netflix 15.49 -> 15.49 -> 17.99
    tx({ id: 'tx-nf-1', categoryId: 'cat-subs', date: '2026-10-03', amount: 15.49, merchant: 'Netflix' }),
    tx({ id: 'tx-nf-2', categoryId: 'cat-subs', date: '2026-11-03', amount: 15.49, merchant: 'Netflix' }),
    tx({ id: 'tx-nf-3', categoryId: 'cat-subs', date: '2026-12-03', amount: 17.99, merchant: 'Netflix' }),
    // Transfers to India in 2026 (plus one from 2025 that should not be counted in 2026)
    tx({
      id: 'tx-ind-1',
      categoryId: 'cat-transfer',
      type: 'transfer',
      transferDirection: 'debit',
      date: '2026-03-15',
      amount: 1200,
      merchant: 'Remitly India 98765432',
      notes: 'Family transfer to India',
    }),
    tx({
      id: 'tx-ind-2',
      categoryId: 'cat-transfer',
      type: 'transfer',
      transferDirection: 'debit',
      date: '2026-09-20',
      amount: 1800,
      merchant: 'Wise Transfer India',
      notes: 'Transfer to India HDFC',
    }),
    tx({
      id: 'tx-ind-old',
      categoryId: 'cat-transfer',
      type: 'transfer',
      transferDirection: 'debit',
      date: '2025-11-10',
      amount: 999,
      merchant: 'Remitly India',
    }),
  ];

  return db;
}

describe('Personal Finance Copilot (Ask AI)', () => {
  it('validates server request/response, strips hallucinated drillDown categoryId, and sends x-goog-api-key header', async () => {
    const sanitized = sanitizeCopilotRequest({
      question: 'How much did I spend on restaurants last month?',
      history: [{ role: 'user', text: 'Previous question' }],
      context: {
        categories: [{ id: 'cat-dining', name: 'Dining Out' }],
      },
    });
    expect(sanitized.question).toBe('How much did I spend on restaurants last month?');
    expect(sanitized.history).toHaveLength(1);

    const validated = validateGeminiCopilotResponse(
      JSON.stringify({
        answer: 'You spent **$180.00** on Dining Out in November 2026.',
        highlights: [{ label: 'Nov Dining Out', value: '$180.00', tone: 'neutral' }],
        chart: {
          title: 'Dining Comparison',
          data: [
            { label: 'Nov', value: 180 },
            { label: 'Dec', value: 420 },
          ],
        },
        drillDown: {
          label: 'View Nov Dining',
          month: '2026-11',
          categoryId: 'hallucinated-cat',
          type: 'debit',
        },
        followUps: ['Break down by merchant'],
      }),
      new Set(['cat-dining']),
    );

    expect(validated.chart?.data).toHaveLength(2);
    expect(validated.drillDown?.categoryId).toBeUndefined();
    expect(validated.drillDown?.month).toBe('2026-11');

    const fallback = validateGeminiCopilotResponse('Plain text fallback answer', new Set());
    expect(fallback.answer).toBe('Plain text fallback answer');
    expect(fallback.highlights).toEqual([]);

    const fetchStub = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).not.toContain('secret-key');
      const headers = init?.headers as Record<string, string>;
      expect(headers['x-goog-api-key']).toBe('secret-key');
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      answer: 'Verified answer',
                      highlights: [],
                      followUps: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const out = await askFinanceCopilot(sanitized, {
      env: { GEMINI_API_KEY: 'secret-key', GEMINI_MODEL: 'gemini-3.5-flash-lite' },
      fetchImpl: fetchStub as unknown as typeof fetch,
      retryDelayMs: 0,
    });
    expect(out.model).toBe('gemini-3.5-flash-lite');
    expect(out.answer).toBe('Verified answer');

    // Verify automatic failover when primary model returns 503 high demand
    let attempt = 0;
    const failoverStub = vi.fn(async (url: string | URL | Request) => {
      attempt += 1;
      if (attempt === 1) {
        expect(String(url)).toContain('gemini-3.5-flash-lite');
        return new Response(
          JSON.stringify({
            error: {
              code: 503,
              message:
                'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.',
            },
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        );
      }
      expect(String(url)).toContain('gemini-3.1-flash-lite');
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      answer: 'Failover succeeded',
                      highlights: [],
                      followUps: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const failoverOut = await askFinanceCopilot(sanitized, {
      env: { GEMINI_API_KEY: 'secret-key' },
      fetchImpl: failoverStub as unknown as typeof fetch,
      retryDelayMs: 0,
    });
    expect(failoverStub).toHaveBeenCalledTimes(2);
    expect(failoverOut.model).toBe('gemini-3.1-flash-lite');
    expect(failoverOut.answer).toBe('Failover succeeded');
  });

  it('computes exact MoM drivers, 6-month grocery matrix, subscription price hikes, India transfers, and what-if balance', () => {
    const db = buildCopilotDb();
    const ctx = buildCopilotContext(
      db,
      '2026-12',
      'What would my balance be if I purchased a $2,000 laptop?',
    );

    // Account masking & liquidity
    expect(ctx.accountsSummary.checking).toBe(6500);
    expect(ctx.accountsSummary.liquidCash).toBe(21500);
    expect(ctx.accountsSummary.accounts[0]?.name).toBe('Chase Checking (...****)');

    // Last month (2026-11) Dining Out = 180; 6-month Groceries matrix
    const novEntry = ctx.monthlyCategoryMatrix.find((m) => m.month === '2026-11')!;
    expect(
      novEntry.categories.find((c) => c.categoryId === 'cat-dining')?.spent,
    ).toBe(180);
    const last6Groceries = ctx.monthlyCategoryMatrix
      .slice(-6)
      .map((m) => m.categories.find((c) => c.categoryId === 'cat-groceries')?.spent ?? 0);
    expect(last6Groceries).toEqual([400, 420, 390, 450, 470, 510]);

    // MoM drivers: Dining Out increased +240 (180 -> 420)
    expect(ctx.momDrivers.topCategoryIncreases[0]).toMatchObject({
      categoryId: 'cat-dining',
      previous: 180,
      current: 420,
      delta: 240,
    });

    // Subscription price increase: Netflix 15.49 -> 17.99 (+2.50)
    const hikes = detectSubscriptionPriceIncreases(
      db.transactions,
      db.categories,
      db.recurringRules ?? [],
      '2026-12',
    );
    expect(hikes).toHaveLength(1);
    expect(hikes[0]).toMatchObject({
      merchant: 'Netflix',
      previousAmount: 15.49,
      latestAmount: 17.99,
      increaseAmount: 2.5,
    });

    // YTD transfer to India: 1200 + 1800 = 3000 (excludes 2025 row) and masks digits
    const indiaMatches = searchQuestionMatchingTransactions(
      'How much did I transfer to India this year?',
      db,
      '2026-12',
    );
    expect(indiaMatches.matchCount).toBe(2);
    expect(indiaMatches.totalTransfersOut).toBe(3000);
    expect(indiaMatches.sampleTransactions[0]?.merchant).not.toContain('98765432');

    // What-if $2,000 laptop simulation
    expect(ctx.whatIfSimulation).toEqual({
      purchaseAmount: 2000,
      checkingBefore: 6500,
      checkingAfter: 4500,
      liquidCashBefore: 21500,
      liquidCashAfter: 19500,
      remainingBudgetBefore: -47.99,
      remainingBudgetAfter: -2047.99,
      wouldExceedMonthlyBudget: true,
    });

    expect(
      computeWhatIfSimulation(
        'How much did I spend on groceries?',
        ctx.accountsSummary,
        ctx.currentMonth,
      ),
    ).toBeNull();
  });
});
