import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyDatabase, FinanceDatabase } from '@/types/finance';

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

function buildTestDb(includeCcPaymentCategory = true): FinanceDatabase {
  const now = '2026-12-01T10:00:00.000Z';
  const db = createEmptyDatabase('USD');
  db.accounts = [
    {
      id: 'acc-checking',
      name: 'Main Checking',
      type: 'checking',
      balance: 3000,
      openingBalance: 3000,
      institution: 'Chase',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'acc-savings',
      name: 'High-Yield Savings',
      type: 'savings',
      balance: 8000,
      openingBalance: 8000,
      institution: 'Ally',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'acc-card',
      name: 'Sapphire Reserve',
      type: 'credit_card',
      balance: 1250,
      openingBalance: 1250,
      institution: 'Chase',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'acc-cash',
      name: 'Cash Wallet',
      type: 'cash',
      balance: 500,
      openingBalance: 500,
      institution: 'Wallet',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'acc-invest',
      name: 'Brokerage',
      type: 'investment',
      balance: 15000,
      openingBalance: 15000,
      institution: 'Fidelity',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
    {
      id: 'acc-loan',
      name: 'Auto Loan',
      type: 'loan',
      balance: 10000,
      openingBalance: 10000,
      institution: 'Bank',
      createdAt: now,
      updatedAt: now,
      isDeleted: false,
    },
  ];

  db.categories = includeCcPaymentCategory
    ? [
        {
          id: 'cat-cc-payment',
          name: 'Credit Card Payment',
          budgetGroup: 'fixed',
          type: 'transfer',
          color: '#64748B',
          icon: 'credit-card',
          createdAt: now,
          updatedAt: now,
          isDeleted: false,
        },
      ]
    : [];

  return db;
}

describe('Credit Card Pay Bill workflow', () => {
  beforeEach(() => {
    memDataset = buildTestDb(true);
    useFinanceStore.setState({
      initialized: true,
      data: structuredClone(memDataset),
      selectedMonth: '2026-12',
    });
  });

  it('pays credit card bill from Checking, creating linked Transfer Out & Transfer In under Credit Card Payment and updating both balances', () => {
    const ok = useFinanceStore.getState().payCreditCardBill({
      creditCardAccountId: 'acc-card',
      fromAccountId: 'acc-checking',
      amount: 450,
      date: '2026-12-30',
      notes: 'December statement',
    });

    expect(ok).toBe(true);
    const state = useFinanceStore.getState().data;
    const checking = state.accounts.find((a) => a.id === 'acc-checking')!;
    const card = state.accounts.find((a) => a.id === 'acc-card')!;
    expect(checking.balance).toBe(2550);
    expect(card.balance).toBe(800);

    const txs = state.transactions.filter((t) => !t.isDeleted);
    expect(txs).toHaveLength(2);

    const outTx = txs.find((t) => t.accountId === 'acc-checking')!;
    const inTx = txs.find((t) => t.accountId === 'acc-card')!;

    expect(outTx.type).toBe('transfer');
    expect(outTx.transferDirection).toBe('debit');
    expect(outTx.categoryId).toBe('cat-cc-payment');
    expect(outTx.amount).toBe(450);
    expect(outTx.date).toBe('2026-12-30');
    expect(outTx.notes).toBe('December statement');

    expect(inTx.type).toBe('transfer');
    expect(inTx.transferDirection).toBe('credit');
    expect(inTx.categoryId).toBe('cat-cc-payment');
    expect(inTx.amount).toBe(450);
    expect(inTx.transferGroupId).toBeTruthy();
    expect(inTx.transferGroupId).toBe(outTx.transferGroupId);
  });

  it('pays credit card bill from Savings and auto-creates Credit Card Payment category when missing', () => {
    const blankDb = buildTestDb(false);
    useFinanceStore.setState({ data: blankDb });

    const ok = useFinanceStore.getState().payCreditCardBill({
      creditCardAccountId: 'acc-card',
      fromAccountId: 'acc-savings',
      amount: 1250,
      date: '2026-12-30',
    });

    expect(ok).toBe(true);
    const state = useFinanceStore.getState().data;
    expect(state.accounts.find((a) => a.id === 'acc-savings')?.balance).toBe(6750);
    expect(state.accounts.find((a) => a.id === 'acc-card')?.balance).toBe(0);

    const createdCat = state.categories.find(
      (c) => !c.isDeleted && c.name === 'Credit Card Payment',
    );
    expect(createdCat).toBeDefined();
    expect(createdCat?.type).toBe('transfer');

    const txs = state.transactions.filter((t) => !t.isDeleted);
    expect(txs).toHaveLength(2);
    expect(txs.every((t) => t.categoryId === createdCat?.id)).toBe(true);
  });

  it('rejects non-checking/non-savings funding accounts, non-credit-card targets, and non-positive amounts', () => {
    const store = useFinanceStore.getState();

    expect(
      store.payCreditCardBill({
        creditCardAccountId: 'acc-card',
        fromAccountId: 'acc-cash',
        amount: 100,
        date: '2026-12-30',
      }),
    ).toBe(false);

    expect(
      store.payCreditCardBill({
        creditCardAccountId: 'acc-card',
        fromAccountId: 'acc-invest',
        amount: 100,
        date: '2026-12-30',
      }),
    ).toBe(false);

    expect(
      store.payCreditCardBill({
        creditCardAccountId: 'acc-card',
        fromAccountId: 'acc-loan',
        amount: 100,
        date: '2026-12-30',
      }),
    ).toBe(false);

    expect(
      store.payCreditCardBill({
        creditCardAccountId: 'acc-loan',
        fromAccountId: 'acc-checking',
        amount: 100,
        date: '2026-12-30',
      }),
    ).toBe(false);

    expect(
      store.payCreditCardBill({
        creditCardAccountId: 'acc-card',
        fromAccountId: 'acc-checking',
        amount: 0,
        date: '2026-12-30',
      }),
    ).toBe(false);

    const state = useFinanceStore.getState().data;
    expect(state.transactions).toHaveLength(0);
    expect(state.accounts.find((a) => a.id === 'acc-checking')?.balance).toBe(3000);
    expect(state.accounts.find((a) => a.id === 'acc-card')?.balance).toBe(1250);
  });

  it('soft-deletes both paired transfer legs and restores both account balances when one leg is deleted', () => {
    useFinanceStore.getState().payCreditCardBill({
      creditCardAccountId: 'acc-card',
      fromAccountId: 'acc-checking',
      amount: 300,
      date: '2026-12-30',
    });

    const outTx = useFinanceStore
      .getState()
      .data.transactions.find((t) => !t.isDeleted && t.accountId === 'acc-checking')!;

    useFinanceStore.getState().deleteTransaction(outTx.id, true);

    const stateAfter = useFinanceStore.getState().data;
    expect(stateAfter.transactions.filter((t) => !t.isDeleted)).toHaveLength(0);
    expect(stateAfter.accounts.find((a) => a.id === 'acc-checking')?.balance).toBe(3000);
    expect(stateAfter.accounts.find((a) => a.id === 'acc-card')?.balance).toBe(1250);
  });
});
