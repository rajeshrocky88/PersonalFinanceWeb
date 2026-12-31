import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accountSchema,
  createEmptyDatabase,
  FinanceDatabase,
} from '@/types/finance';
import { computeInvestmentPerformance } from '@/utils/calculations';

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

describe('Investment account original investment & P/L tracking', () => {
  beforeEach(() => {
    memDataset = createEmptyDatabase('USD');
    useFinanceStore.setState({
      initialized: true,
      data: structuredClone(memDataset),
      selectedMonth: '2026-12',
    });
  });

  it('computes profit, loss, breakeven, zero-basis, and null for non-investment accounts', () => {
    expect(
      computeInvestmentPerformance({
        type: 'investment',
        balance: 12500,
        investedAmount: 10000,
      }),
    ).toEqual({
      investedAmount: 10000,
      currentValue: 12500,
      gainLoss: 2500,
      gainLossPercent: 25,
    });

    expect(
      computeInvestmentPerformance({
        type: 'investment',
        balance: 8500,
        investedAmount: 10000,
      }),
    ).toEqual({
      investedAmount: 10000,
      currentValue: 8500,
      gainLoss: -1500,
      gainLossPercent: -15,
    });

    expect(
      computeInvestmentPerformance({
        type: 'investment',
        balance: 500,
        investedAmount: 0,
      }),
    ).toEqual({
      investedAmount: 0,
      currentValue: 500,
      gainLoss: 500,
      gainLossPercent: null,
    });

    expect(
      computeInvestmentPerformance({
        type: 'checking',
        balance: 5000,
        investedAmount: 4000,
      }),
    ).toBeNull();
  });

  it('creates, updates existing investment accounts, reconciles both values, and validates legacy schema', () => {
    const legacyParsed = accountSchema.parse({
      id: 'acc-legacy',
      name: 'Legacy Brokerage',
      type: 'investment',
      balance: 25000,
      institution: 'Fidelity',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      isDeleted: false,
    });
    expect(legacyParsed.investedAmount).toBeUndefined();

    // Add investment account with original investment amount
    const created = useFinanceStore.getState().addAccount({
      name: 'Vanguard Roth IRA',
      type: 'investment',
      balance: 14000,
      investedAmount: 10000,
      institution: 'Vanguard',
    });
    expect(created.investedAmount).toBe(10000);

    // Simulate existing investment account without investedAmount, then update it
    useFinanceStore.setState((s) => ({
      data: {
        ...s.data,
        accounts: [...s.data.accounts, legacyParsed],
      },
    }));
    useFinanceStore.getState().updateAccount('acc-legacy', {
      investedAmount: 20000,
      balance: 26000,
    });
    const updatedLegacy = useFinanceStore
      .getState()
      .data.accounts.find((a) => a.id === 'acc-legacy')!;
    expect(updatedLegacy.investedAmount).toBe(20000);
    expect(updatedLegacy.balance).toBe(26000);

    // Reconcile both current value and original investment amount atomically
    useFinanceStore
      .getState()
      .reconcileAccountBalance(created.id, 15500, false, 'Q4 update', 11000);
    const reconciled = useFinanceStore
      .getState()
      .data.accounts.find((a) => a.id === created.id)!;
    expect(reconciled.balance).toBe(15500);
    expect(reconciled.investedAmount).toBe(11000);

    // Changing type away from investment clears investedAmount
    useFinanceStore.getState().updateAccount(created.id, { type: 'savings' });
    const converted = useFinanceStore
      .getState()
      .data.accounts.find((a) => a.id === created.id)!;
    expect(converted.investedAmount).toBeNull();
  });
});
