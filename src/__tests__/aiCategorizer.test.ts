import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  categorizeWithGemini,
  sanitizeCategorizeRequest,
  validateGeminiCategorizeResponse,
} from '../../server/aiCategorizer.mjs';
import {
  categorizeTransactionsWithAgent,
  maskSensitiveDigits,
} from '@/services/aiCategorizer';
import { mergeMobileTransactions } from '@/services/syncEngine';
import { createEmptyDatabase, FinanceDatabase, Transaction } from '@/types/finance';

let memDataset: FinanceDatabase | null = null;
let memSyncMeta: Record<string, unknown> = {
  fileId: null,
  lastKnownModifiedTime: null,
  lastSyncedAt: null,
  userEmail: null,
  userName: null,
  userPicture: null,
  hasUnsyncedChanges: false,
};

vi.mock('@/services/localCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/localCache')>();
  return {
    ...actual,
    loadCachedDataset: vi.fn(async () => (memDataset ? structuredClone(memDataset) : null)),
    saveCachedDataset: vi.fn(async (data: FinanceDatabase) => {
      memDataset = structuredClone(data);
    }),
    loadDriveSyncMeta: vi.fn(async () => ({ ...memSyncMeta })),
    saveDriveSyncMeta: vi.fn(async (meta: Record<string, unknown>) => {
      memSyncMeta = { ...meta };
    }),
    saveProfileStateAtomic: vi.fn(
      async (data: FinanceDatabase, meta: Record<string, unknown>) => {
        memDataset = structuredClone(data);
        memSyncMeta = { ...meta };
      },
    ),
    loadImportUndoRecord: vi.fn(async () => null),
    saveImportUndoRecord: vi.fn(async () => undefined),
    clearImportUndoRecord: vi.fn(async () => undefined),
  };
});

import { useFinanceStore } from '@/store/useFinanceStore';

function buildBaseDb(): FinanceDatabase {
  const now = '2026-12-01T10:00:00.000Z';
  const db = createEmptyDatabase('USD');
  db.accounts = [
    {
      id: 'acc-checking',
      name: 'Main Checking',
      type: 'checking',
      balance: 5000,
      openingBalance: 5000,
      institution: 'Chase',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
  ];
  db.categories = [
    {
      id: 'cat-general',
      name: 'General',
      budgetGroup: 'flexible',
      type: 'expense',
      color: '#64748B',
      icon: 'tag',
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
  return db;
}

function makeTx(overrides: Partial<Transaction>): Transaction {
  const now = '2026-12-10T10:00:00.000Z';
  return {
    id: overrides.id ?? 'tx-1',
    externalId: null,
    accountId: 'acc-checking',
    categoryId: 'cat-general',
    type: 'debit',
    amount: 45.5,
    date: '2026-12-10',
    merchant: 'Trader Joes',
    originalStatement: 'TRADER JOES #104',
    notes: '',
    tags: [],
    owner: 'Personal',
    pending: false,
    reviewed: false,
    reviewedAt: null,
    reviewedBy: null,
    createdAt: now,
    updatedAt: now,
    isDeleted: false,
    ...overrides,
  };
}

describe('Lean v1 Gemini AI Transaction Categorization Agent', () => {
  beforeEach(() => {
    memDataset = buildBaseDb();
    vi.restoreAllMocks();
    if (typeof localStorage !== 'undefined' && typeof localStorage.clear === 'function') {
      localStorage.clear();
    }
    useFinanceStore.setState({
      initialized: true,
      data: structuredClone(memDataset),
      selectedMonth: '2026-12',
      aiEnabled: true,
      aiModel: 'gemini-2.5-flash',
      aiCategorizing: false,
      autoCategorizeNewTransactions: true,
    });
  });

  it('validates server request/response, rejects hallucinated categoryIds, clamps confidence, and uses x-goog-api-key header', async () => {
    const sanitized = sanitizeCategorizeRequest({
      currency: 'USD',
      categories: [
        { id: 'cat-groceries', name: 'Groceries', type: 'expense', budgetGroup: 'flexible' },
      ],
      items: [
        {
          key: 'k1',
          merchant: 'TRADER JOES #1234',
          originalStatement: 'POS TRADER JOES',
          amount: 54.12,
          type: 'debit',
          currentCategoryName: 'General',
        },
      ],
    });
    expect(sanitized.items).toHaveLength(1);

    const validated = validateGeminiCategorizeResponse(
      '```json\n{"results":[{"key":"k1","categoryId":"cat-groceries","cleanMerchant":"Trader Joe\'s","pattern":"TRADER JOES","confidence":1.4,"reason":"Grocery store"},{"key":"k1","categoryId":"cat-groceries","confidence":0.5,"reason":"Duplicate key"},{"key":"k2","categoryId":"cat-groceries","confidence":0.9,"reason":"Unknown item"},{"key":"k1","categoryId":"hallucinated-id","confidence":0.9,"reason":"Bad cat"}]}\n```',
      new Set(['cat-groceries']),
      new Set(['k1']),
    );
    expect(validated).toEqual([
      {
        key: 'k1',
        categoryId: 'cat-groceries',
        cleanMerchant: "Trader Joe's",
        pattern: 'TRADER JOES',
        confidence: 1,
        reason: 'Grocery store',
      },
    ]);

    const fetchStub = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      );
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
                      results: [
                        {
                          key: 'k1',
                          categoryId: 'cat-groceries',
                          cleanMerchant: "Trader Joe's",
                          pattern: 'TRADER JOES',
                          confidence: 0.94,
                          reason: 'Grocery chain',
                        },
                      ],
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

    const out = await categorizeWithGemini(sanitized, {
      env: { GEMINI_API_KEY: 'secret-key', GEMINI_MODEL: 'gemini-2.5-flash' },
      fetchImpl: fetchStub as unknown as typeof fetch,
    });
    expect(out.model).toBe('gemini-2.5-flash');
    expect(out.results[0]?.categoryId).toBe('cat-groceries');
  });

  it('uses Stage 1 local rules and Stage 2 reviewed history with 0 AI calls, and deduplicates/masks Stage 3', async () => {
    const db = buildBaseDb();
    db.categoryRules = [
      {
        id: 'rule-1',
        pattern: 'WHOLE FOODS',
        matchField: 'both',
        cleanMerchant: 'Whole Foods Market',
        categoryId: 'cat-groceries',
        isActive: true,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
        isDeleted: false,
      },
    ];
    db.transactions = [
      makeTx({
        id: 'hist-1',
        merchant: 'Chipotle',
        originalStatement: 'CHIPOTLE #100',
        categoryId: 'cat-dining',
        reviewed: true,
      }),
      makeTx({
        id: 'hist-2',
        merchant: 'Chipotle',
        originalStatement: 'CHIPOTLE #200',
        categoryId: 'cat-dining',
        reviewed: true,
      }),
    ];

    const cRule = makeTx({
      id: 'cand-rule',
      merchant: 'WHOLE FOODS MKT 102',
      originalStatement: 'WHOLE FOODS',
    });
    const cHist = makeTx({
      id: 'cand-hist',
      merchant: 'Chipotle',
      originalStatement: 'CHIPOTLE #300',
    });
    const cAi1 = makeTx({
      id: 'cand-ai-1',
      merchant: 'TRADER JOES 456789',
      originalStatement: 'CARD 4111222233334444 TRADER JOES',
    });
    const cAi2 = makeTx({
      id: 'cand-ai-2',
      merchant: 'TRADER JOES 456789',
      originalStatement: 'CARD 4111222233334444 TRADER JOES',
    });

    const fetchSpy = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        items: Array<{ key: string; merchant: string; originalStatement: string }>;
      };
      expect(body.items).toHaveLength(1);
      expect(body.items[0].merchant).toBe('TRADER JOES ****');
      expect(body.items[0].originalStatement).toBe('CARD **** TRADER JOES');
      return new Response(
        JSON.stringify({
          model: 'gemini-2.5-flash',
          results: [
            {
              key: body.items[0].key,
              categoryId: 'cat-groceries',
              cleanMerchant: "Trader Joe's",
              pattern: 'TRADER JOES',
              confidence: 0.91,
              reason: 'Grocery supermarket',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchSpy);

    const { suggestionsByTxId, stats } = await categorizeTransactionsWithAgent({
      candidates: [cRule, cHist, cAi1, cAi2],
      allTransactions: db.transactions,
      categories: db.categories,
      categoryRules: db.categoryRules,
      currency: 'USD',
      aiEnabled: true,
      aiModel: 'gemini-2.5-flash',
    });

    expect(maskSensitiveDigits('CARD 12345678')).toBe('CARD ****');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(stats.matchedByRule).toBe(1);
    expect(stats.matchedByHistory).toBe(1);
    expect(stats.aiUniqueMerchantsSent).toBe(1);
    expect(stats.matchedByAi).toBe(2);
    expect(suggestionsByTxId.get('cand-rule')?.source).toBe('rule');
    expect(suggestionsByTxId.get('cand-hist')?.source).toBe('history');
    expect(suggestionsByTxId.get('cand-ai-1')?.categoryId).toBe('cat-groceries');
    expect(suggestionsByTxId.get('cand-ai-2')?.categoryId).toBe('cat-groceries');
  });

  it('auto-applies high-confidence updates, keeps medium-confidence as suggestions, and respects month/transfer scope', async () => {
    const db = buildBaseDb();
    db.transactions = [
      makeTx({
        id: 'tx-high',
        date: '2026-12-12',
        merchant: 'TRADER JOES',
        originalStatement: 'TRADER JOES',
        categoryId: 'cat-general',
      }),
      makeTx({
        id: 'tx-med',
        date: '2026-12-13',
        merchant: 'CORNER CAFE',
        originalStatement: 'CORNER CAFE',
        categoryId: 'cat-general',
      }),
      makeTx({
        id: 'tx-same',
        date: '2026-12-14',
        merchant: 'SAFEWAY',
        originalStatement: 'SAFEWAY',
        categoryId: 'cat-groceries',
      }),
      makeTx({
        id: 'tx-old',
        date: '2026-11-15',
        merchant: 'OLD MONTH STORE',
        originalStatement: 'OLD MONTH STORE',
        categoryId: 'cat-general',
      }),
      makeTx({
        id: 'tx-xfer',
        date: '2026-12-15',
        type: 'transfer',
        merchant: 'Transfer to Savings',
        originalStatement: 'TRANSFER',
        categoryId: 'cat-transfer',
      }),
    ];
    useFinanceStore.setState({ data: db });

    const fetchSpy = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        items: Array<{ key: string; merchant: string }>;
      };
      // Neither old-month nor transfer should be sent
      expect(body.items.some((i) => i.merchant.includes('OLD MONTH'))).toBe(false);
      expect(body.items.some((i) => i.merchant.includes('Transfer'))).toBe(false);

      const results = body.items.map((item) => {
        if (item.merchant.includes('TRADER JOES')) {
          return {
            key: item.key,
            categoryId: 'cat-groceries',
            cleanMerchant: "Trader Joe's",
            pattern: 'TRADER JOES',
            confidence: 0.92,
            reason: 'Grocery store',
          };
        }
        if (item.merchant.includes('CORNER CAFE')) {
          return {
            key: item.key,
            categoryId: 'cat-dining',
            confidence: 0.65,
            reason: 'Likely cafe/dining',
          };
        }
        return {
          key: item.key,
          categoryId: 'cat-groceries',
          confidence: 0.95,
          reason: 'Grocery store',
        };
      });
      return new Response(
        JSON.stringify({ model: 'gemini-2.5-flash', results }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchSpy);

    const summary = await useFinanceStore.getState().runAiCategorization({
      month: '2026-12',
    });

    expect(summary.updatedCount).toBe(1);
    expect(summary.flaggedCount).toBe(2);

    const txs = useFinanceStore.getState().data.transactions;
    const txHigh = txs.find((t) => t.id === 'tx-high')!;
    expect(txHigh.categoryId).toBe('cat-groceries');
    expect(txHigh.merchant).toBe("Trader Joe's");
    expect(txHigh.reviewed).toBe(false);
    expect(txHigh.aiSuggestion?.applied).toBe(true);
    expect(txHigh.aiSuggestion?.previousCategoryId).toBe('cat-general');
    expect(txHigh.aiSuggestion?.status).toBe('pending');

    const txMed = txs.find((t) => t.id === 'tx-med')!;
    expect(txMed.categoryId).toBe('cat-general');
    expect(txMed.reviewed).toBe(false);
    expect(txMed.aiSuggestion?.applied).toBe(false);
    expect(txMed.aiSuggestion?.suggestedCategoryId).toBe('cat-dining');

    const txSame = txs.find((t) => t.id === 'tx-same')!;
    expect(txSame.aiSuggestion).toBeUndefined();

    const txOld = txs.find((t) => t.id === 'tx-old')!;
    expect(txOld.aiSuggestion).toBeUndefined();
  });

  it('approving or correcting with saveAsRule promotes a reusable local rule that resolves future transactions at $0', async () => {
    const db = buildBaseDb();
    db.transactions = [
      makeTx({
        id: 'tx-approve',
        date: '2026-12-10',
        merchant: 'SWEETGREEN',
        originalStatement: 'SWEETGREEN #44',
        categoryId: 'cat-dining',
        reviewed: false,
        aiSuggestion: {
          status: 'pending',
          suggestedCategoryId: 'cat-dining',
          previousCategoryId: 'cat-general',
          suggestedPattern: 'SWEETGREEN',
          confidence: 0.9,
          reason: 'Restaurant',
          source: 'ai',
          applied: true,
          suggestedAt: '2026-12-10T10:00:00Z',
        },
      }),
      makeTx({
        id: 'tx-correct',
        date: '2026-12-11',
        merchant: 'TARGET',
        originalStatement: 'TARGET 0091',
        categoryId: 'cat-dining',
        reviewed: false,
        aiSuggestion: {
          status: 'pending',
          suggestedCategoryId: 'cat-dining',
          previousCategoryId: 'cat-general',
          suggestedPattern: 'TARGET',
          confidence: 0.82,
          reason: 'Guessed dining',
          source: 'ai',
          applied: true,
          suggestedAt: '2026-12-11T10:00:00Z',
        },
      }),
    ];
    useFinanceStore.setState({ data: db });

    useFinanceStore.getState().approveAiSuggestion('tx-approve', { saveAsRule: true });
    useFinanceStore
      .getState()
      .correctAiSuggestion('tx-correct', 'cat-groceries', { saveAsRule: true });

    const stateAfter = useFinanceStore.getState();
    expect(stateAfter.data.transactions.find((t) => t.id === 'tx-approve')?.reviewed).toBe(true);
    expect(
      stateAfter.data.transactions.find((t) => t.id === 'tx-approve')?.aiSuggestion?.status,
    ).toBe('approved');
    expect(stateAfter.data.transactions.find((t) => t.id === 'tx-correct')?.categoryId).toBe(
      'cat-groceries',
    );
    expect(
      stateAfter.data.transactions.find((t) => t.id === 'tx-correct')?.aiSuggestion?.status,
    ).toBe('rejected');
    expect(stateAfter.data.categoryRules).toHaveLength(2);

    // Subsequent transaction matching SWEETGREEN resolves locally in Stage 1 with 0 fetch calls
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const nextTx = useFinanceStore.getState().addTransaction({
      externalId: null,
      accountId: 'acc-checking',
      categoryId: 'cat-general',
      type: 'debit',
      amount: 16.5,
      date: '2026-12-18',
      merchant: 'SWEETGREEN #99',
      originalStatement: 'SWEETGREEN',
      notes: '',
      tags: [],
      owner: 'Personal',
      pending: false,
      reviewed: true,
      reviewedAt: null,
      reviewedBy: null,
    });

    await vi.waitFor(() => {
      const updated = useFinanceStore
        .getState()
        .data.transactions.find((t) => t.id === nextTx.id);
      expect(updated?.categoryId).toBe('cat-dining');
      expect(updated?.reviewed).toBe(false);
      expect(updated?.aiSuggestion?.source).toBe('rule');
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reverts auto-applied suggestion back to previousCategoryId and returns importedIds from mobile inbox sync', () => {
    const db = buildBaseDb();
    db.transactions = [
      makeTx({
        id: 'tx-rev',
        categoryId: 'cat-dining',
        reviewed: false,
        aiSuggestion: {
          status: 'pending',
          suggestedCategoryId: 'cat-dining',
          previousCategoryId: 'cat-general',
          confidence: 0.85,
          reason: 'Dining',
          source: 'ai',
          applied: true,
          suggestedAt: '2026-12-10T10:00:00Z',
        },
      }),
    ];
    useFinanceStore.setState({ data: db });

    useFinanceStore.getState().revertAiSuggestion('tx-rev');
    const reverted = useFinanceStore
      .getState()
      .data.transactions.find((t) => t.id === 'tx-rev')!;
    expect(reverted.categoryId).toBe('cat-general');
    expect(reverted.reviewed).toBe(true);
    expect(reverted.aiSuggestion?.status).toBe('rejected');

    const mobileResult = mergeMobileTransactions(db, {
      schemaVersion: '1.0.0',
      source: 'mobile',
      transactions: [
        {
          id: 'mob-1',
          date: '2026-12-20',
          type: 'debit',
          amount: 12.5,
          merchant: 'Coffee Shop',
          accountId: 'acc-checking',
          categoryId: 'cat-general',
          originalStatement: 'COFFEE SHOP',
          notes: '',
          owner: 'Personal',
          pending: false,
          updateBalance: true,
          externalId: null,
        },
      ],
    });
    expect(mobileResult.importedCount).toBe(1);
    expect(mobileResult.importedIds).toEqual(['mob-1']);
  });
});
