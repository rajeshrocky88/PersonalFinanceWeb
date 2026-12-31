import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BookmarkPlus,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Filter,
  FolderCog,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useFinanceStore } from '@/store/useFinanceStore';
import {
  getEffectiveTransactionType,
  getTransactionFlowDirection,
  Transaction,
  TransactionType,
} from '@/types/finance';
import { formatDateDisplay } from '@/utils/formatters';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Money } from '@/components/ui/Money';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { TransactionFormModal } from '@/components/transactions/TransactionFormModal';
import { CategoryManagerModal } from '@/components/transactions/CategoryManagerModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

const PAGE_SIZE_OPTIONS = [50, 100, 200, 300] as const;
type PageSizeOption = (typeof PAGE_SIZE_OPTIONS)[number];
const PAGE_SIZE_STORAGE_KEY = 'gf_tx_page_size';

function getInitialPageSize(): PageSizeOption {
  try {
    const saved = Number(localStorage.getItem(PAGE_SIZE_STORAGE_KEY));
    if (PAGE_SIZE_OPTIONS.includes(saved as PageSizeOption)) {
      return saved as PageSizeOption;
    }
  } catch {
    // ignore
  }
  return 50;
}

export function TransactionsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTransactions = useFinanceStore((s) => s.data.transactions);
  const rawAccounts = useFinanceStore((s) => s.data.accounts);
  const rawCategories = useFinanceStore((s) => s.data.categories);
  const transactions = useMemo(
    () => rawTransactions.filter((t) => !t.isDeleted),
    [rawTransactions],
  );
  const accounts = useMemo(() => rawAccounts.filter((a) => !a.isDeleted), [rawAccounts]);
  const categories = useMemo(() => rawCategories.filter((c) => !c.isDeleted), [rawCategories]);

  const deleteTransaction = useFinanceStore((s) => s.deleteTransaction);
  const toggleReviewed = useFinanceStore((s) => s.toggleReviewed);
  const bulkUpdateTransactions = useFinanceStore((s) => s.bulkUpdateTransactions);
  const bulkDeleteTransactions = useFinanceStore((s) => s.bulkDeleteTransactions);
  const lastImportUndoMeta = useFinanceStore((s) => s.lastImportUndoMeta);
  const undoLastImport = useFinanceStore((s) => s.undoLastImport);
  const selectedMonth = useFinanceStore((s) => s.selectedMonth);
  const aiEnabled = useFinanceStore((s) => s.aiEnabled);
  const aiModel = useFinanceStore((s) => s.aiModel);
  const aiCategorizing = useFinanceStore((s) => s.aiCategorizing);
  const runAiCategorization = useFinanceStore((s) => s.runAiCategorization);
  const approveAiSuggestion = useFinanceStore((s) => s.approveAiSuggestion);
  const correctAiSuggestion = useFinanceStore((s) => s.correctAiSuggestion);
  const revertAiSuggestion = useFinanceStore((s) => s.revertAiSuggestion);

  const [search, setSearch] = useState(searchParams.get('q') ?? '');
  const [monthFilter, setMonthFilter] = useState(
    searchParams.get('startDate') && searchParams.get('endDate')
      ? 'all'
      : (searchParams.get('month') ?? 'all'),
  );
  const [dateRange, setDateRange] = useState<{
    startDate: string;
    endDate: string;
    label: string;
  } | null>(() => {
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    if (startDate && endDate) {
      return {
        startDate,
        endDate,
        label: searchParams.get('rangeLabel') ?? `${startDate} to ${endDate}`,
      };
    }
    return null;
  });
  const [accountFilter, setAccountFilter] = useState(searchParams.get('account') ?? 'all');
  const [categoryFilter, setCategoryFilter] = useState(searchParams.get('category') ?? 'all');
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>(() => {
    const t = searchParams.get('type');
    return t === 'debit' || t === 'credit' || t === 'transfer' ? t : 'all';
  });
  const [reviewFilter, setReviewFilter] = useState<
    'all' | 'needs_review' | 'ai_flagged' | 'pending'
  >(
    (searchParams.get('status') as
      | 'all'
      | 'needs_review'
      | 'ai_flagged'
      | 'pending') ?? 'all',
  );
  const [includeTransfersInTypeFilter, setIncludeTransfersInTypeFilter] = useState(
    () => searchParams.get('includeTransfers') === '1',
  );
  const [sortBy, setSortBy] = useState<'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc'>(
    'date_desc',
  );
  const [pageSize, setPageSize] = useState<PageSizeOption>(() => getInitialPageSize());
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  const [txModalOpen, setTxModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [pendingDeleteTx, setPendingDeleteTx] = useState<Transaction | null>(null);
  const [confirmBulkDeleteOpen, setConfirmBulkDeleteOpen] = useState(false);
  const [correctingTxId, setCorrectingTxId] = useState<string | null>(null);
  const [correctionCatId, setCorrectionCatId] = useState('');
  const [correctionSaveRule, setCorrectionSaveRule] = useState(true);

  const prevSearchParamsRef = useRef(searchParams.toString());

  useEffect(() => {
    const rawParams = searchParams.toString();
    if (rawParams === prevSearchParamsRef.current) return;
    prevSearchParamsRef.current = rawParams;

    const m = searchParams.get('month');
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const rangeLabel = searchParams.get('rangeLabel');
    const a = searchParams.get('account');
    const c = searchParams.get('category');
    const t = searchParams.get('type');
    const st = searchParams.get('status');
    const q = searchParams.get('q');
    const incTransfers = searchParams.get('includeTransfers') === '1';

    setSearch(q ?? '');

    if (startDate && endDate) {
      setDateRange({
        startDate,
        endDate,
        label: rangeLabel ?? `${startDate} to ${endDate}`,
      });
      setMonthFilter('all');
    } else if (m) {
      setMonthFilter(m);
      setDateRange(null);
    } else {
      setMonthFilter('all');
      setDateRange(null);
    }
    setAccountFilter(a ?? 'all');
    setCategoryFilter(c ?? 'all');
    setTypeFilter(t === 'debit' || t === 'credit' || t === 'transfer' ? t : 'all');
    setReviewFilter(
      st === 'needs_review' || st === 'ai_flagged' || st === 'pending' ? st : 'all',
    );
    setIncludeTransfersInTypeFilter(incTransfers);
    setPage(1);
  }, [searchParams]);

  const accountMap = useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts],
  );
  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );

  const availableMonths = useMemo(() => {
    const set = new Set(transactions.map((t) => t.date.slice(0, 7)));
    if (monthFilter !== 'all') set.add(monthFilter);
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions, monthFilter]);

  const needsReviewCount = useMemo(
    () => transactions.filter((t) => !t.reviewed).length,
    [transactions],
  );

  const aiFlaggedCount = useMemo(
    () => transactions.filter((t) => t.aiSuggestion?.status === 'pending').length,
    [transactions],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions
      .filter((t) => {
        if (dateRange) {
          if (t.date < dateRange.startDate || t.date > dateRange.endDate) return false;
        } else if (monthFilter !== 'all' && !t.date.startsWith(monthFilter)) {
          return false;
        }
        if (accountFilter !== 'all' && t.accountId !== accountFilter) return false;
        if (categoryFilter !== 'all' && t.categoryId !== categoryFilter) return false;
        if (typeFilter !== 'all') {
          const effType = getEffectiveTransactionType(t, categoryMap.get(t.categoryId));
          if (effType !== typeFilter) {
            const allowTransferMatch =
              includeTransfersInTypeFilter &&
              effType === 'transfer' &&
              (typeFilter === 'credit' || typeFilter === 'debit') &&
              getTransactionFlowDirection(t) === typeFilter;
            if (!allowTransferMatch) return false;
          }
        }
        if (reviewFilter === 'needs_review' && t.reviewed) return false;
        if (reviewFilter === 'ai_flagged' && t.aiSuggestion?.status !== 'pending') {
          return false;
        }
        if (reviewFilter === 'pending' && !t.pending) return false;
        if (q) {
          const hay = [
            t.merchant,
            t.originalStatement,
            t.notes,
            t.owner,
            t.externalId ?? '',
            ...t.tags,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'date_desc') return b.date.localeCompare(a.date);
        if (sortBy === 'date_asc') return a.date.localeCompare(b.date);
        if (sortBy === 'amount_desc') return b.amount - a.amount;
        return a.amount - b.amount;
      });
  }, [
    transactions,
    categoryMap,
    dateRange,
    monthFilter,
    accountFilter,
    categoryFilter,
    typeFilter,
    includeTransfersInTypeFilter,
    reviewFilter,
    search,
    sortBy,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startRowIdx = filtered.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endRowIdx = Math.min(safePage * pageSize, filtered.length);
  const paginated = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  // Clamp current page when deletions or filter changes reduce totalPages (fixes M9)
  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  // Prune bulk selection so rows hidden by active filters never stay selected (fixes H6)
  useEffect(() => {
    const visibleSet = new Set(filtered.map((t) => t.id));
    setSelectedIds((prev) => {
      if (prev.length === 0) return prev;
      const next = prev.filter((id) => visibleSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [filtered]);

  const toggleSelectAllPage = () => {
    const pageIds = paginated.map((t) => t.id);
    const allSelected = pageIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const clearFilters = () => {
    setSearch('');
    setMonthFilter('all');
    setDateRange(null);
    setAccountFilter('all');
    setCategoryFilter('all');
    setTypeFilter('all');
    setIncludeTransfersInTypeFilter(false);
    setReviewFilter('all');
    setPage(1);
    setSearchParams({});
  };

  const clearDateRange = () => {
    setDateRange(null);
    setPage(1);
    const next = new URLSearchParams(searchParams);
    next.delete('startDate');
    next.delete('endDate');
    next.delete('rangeLabel');
    setSearchParams(next);
  };

  return (
    <div className="space-y-4">
      {/* Header Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setReviewFilter(reviewFilter === 'needs_review' ? 'all' : 'needs_review');
              setPage(1);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              reviewFilter === 'needs_review'
                ? 'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            Needs Review
            <span className="rounded-full bg-amber-200/80 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 dark:bg-amber-900 dark:text-amber-200">
              {needsReviewCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setReviewFilter(reviewFilter === 'ai_flagged' ? 'all' : 'ai_flagged');
              setPage(1);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              reviewFilter === 'ai_flagged'
                ? 'border-violet-400 bg-violet-50 text-violet-800 dark:border-violet-700 dark:bg-violet-950/60 dark:text-violet-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-violet-500" />
            AI Flagged
            <span className="rounded-full bg-violet-200/80 px-1.5 py-0.5 text-[10px] font-bold text-violet-900 dark:bg-violet-900 dark:text-violet-200">
              {aiFlaggedCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setReviewFilter(reviewFilter === 'pending' ? 'all' : 'pending');
              setPage(1);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
              reviewFilter === 'pending'
                ? 'border-blue-400 bg-blue-50 text-blue-800 dark:border-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            Pending Only
          </button>

          {lastImportUndoMeta && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void undoLastImport()}
              className="border-amber-300 text-amber-700 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-300"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Undo Last Import ({lastImportUndoMeta.addedCount})
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={aiCategorizing}
            onClick={() =>
              void runAiCategorization({
                month: monthFilter !== 'all' ? monthFilter : selectedMonth,
              })
            }
            title={
              aiEnabled
                ? `Categorize ${monthFilter !== 'all' ? monthFilter : selectedMonth} using local rules, history & Gemini (${aiModel || 'gemini-3.5-flash-lite'})`
                : `Categorize ${monthFilter !== 'all' ? monthFilter : selectedMonth} using local rules & reviewed history`
            }
          >
            {aiCategorizing ? (
              <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
            ) : (
              <Sparkles className="h-4 w-4 text-violet-600" />
            )}
            AI Categorize ({monthFilter !== 'all' ? monthFilter : selectedMonth})
          </Button>
          <Button variant="outline" size="sm" onClick={() => setCatModalOpen(true)}>
            <FolderCog className="h-4 w-4" />
            Manage Categories
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setEditingTx(null);
              setTxModalOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Add Transaction
          </Button>
        </div>
      </div>

      {/* Filter Bar */}
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search merchant, statement, notes, tags..."
              className="pl-9"
            />
          </div>

          <Select
            value={monthFilter}
            onChange={(e) => {
              setMonthFilter(e.target.value);
              setDateRange(null);
              setPage(1);
            }}
          >
            <option value="all">All Months</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </Select>

          <Select
            value={accountFilter}
            onChange={(e) => {
              setAccountFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">All Accounts</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>

          <Select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>

          <div className="flex gap-2">
            <Select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value as 'all' | TransactionType);
                setPage(1);
              }}
              aria-label="Filter by transaction type"
            >
              <option value="all">All Types</option>
              <option value="debit">Debit</option>
              <option value="credit">Credit</option>
              <option value="transfer">Transfer</option>
            </Select>
            <Select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              aria-label="Sort transactions"
            >
              <option value="date_desc">Newest</option>
              <option value="date_asc">Oldest</option>
              <option value="amount_desc">Largest Amount</option>
              <option value="amount_asc">Smallest Amount</option>
            </Select>
          </div>
        </div>

        {(search ||
          Boolean(dateRange) ||
          monthFilter !== 'all' ||
          accountFilter !== 'all' ||
          categoryFilter !== 'all' ||
          typeFilter !== 'all' ||
          reviewFilter !== 'all') && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-500 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1.5">
                <Filter className="h-3.5 w-3.5" />
                Showing {filtered.length} of {transactions.length} transactions
              </span>
              {dateRange && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-medium text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-300">
                  <CalendarRange className="h-3 w-3" />
                  {dateRange.label} ({dateRange.startDate} – {dateRange.endDate})
                  <button
                    type="button"
                    onClick={clearDateRange}
                    aria-label="Clear date range filter"
                    className="rounded-full p-0.5 hover:bg-blue-100 dark:hover:bg-blue-900 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={clearFilters}
              className="font-medium text-blue-600 hover:underline dark:text-blue-400 cursor-pointer"
            >
              Reset filters
            </button>
          </div>
        )}
      </Card>

      {/* Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs dark:border-blue-900/60 dark:bg-blue-950/40">
          <span className="font-medium text-blue-900 dark:text-blue-200">
            {selectedIds.length} selected
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                bulkUpdateTransactions(selectedIds, {
                  reviewed: true,
                  reviewedAt: new Date().toISOString(),
                  reviewedBy: 'Web',
                });
                setSelectedIds([]);
              }}
            >
              Mark Reviewed
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => setConfirmBulkDeleteOpen(true)}
            >
              Delete Selected
            </Button>
          </div>
        </div>
      )}

      {/* Ledger Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
              <tr>
                <th className="w-10 px-4 py-3">
                  <input
                    type="checkbox"
                    checked={
                      paginated.length > 0 &&
                      paginated.every((t) => selectedIds.includes(t.id))
                    }
                    onChange={toggleSelectAllPage}
                    className="h-4 w-4 rounded border-slate-300"
                    aria-label="Select all on page"
                  />
                </th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Merchant</th>
                <th className="px-4 py-3">Account</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-6 py-12 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    No transactions match your filters.
                  </td>
                </tr>
              ) : (
                paginated.map((tx) => {
                  const acc = accountMap.get(tx.accountId);
                  const cat = categoryMap.get(tx.categoryId);
                  const effType = getEffectiveTransactionType(tx, cat);
                  const flow = getTransactionFlowDirection(tx);
                  const isExpanded = expandedRowId === tx.id;

                  return (
                    <React.Fragment key={tx.id}>
                      <tr
                        className="group transition hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(tx.id)}
                            onChange={() => toggleSelectRow(tx.id)}
                            className="h-4 w-4 rounded border-slate-300"
                            aria-label={`Select ${tx.merchant}`}
                          />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {formatDateDisplay(tx.date)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-slate-900 dark:text-slate-100">
                              {tx.merchant}
                            </span>
                            {(tx.originalStatement || tx.notes) && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedRowId(isExpanded ? null : tx.id)
                                }
                                className="rounded p-0.5 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 dark:hover:bg-slate-700 cursor-pointer"
                                title="View original statement & notes"
                              >
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                          {tx.tags.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {tx.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                                >
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {acc?.name ?? 'Unknown'}
                        </td>
                        <td className="px-4 py-3">
                          {cat ? (
                            <span
                              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium"
                              style={{
                                backgroundColor: `${cat.color}18`,
                                color: cat.color,
                              }}
                            >
                              <CategoryIcon name={cat.icon} className="h-3 w-3" />
                              {cat.name}
                            </span>
                          ) : (
                            <Badge variant="neutral">Uncategorized</Badge>
                          )}

                          {tx.aiSuggestion?.status === 'pending' && (() => {
                            const ai = tx.aiSuggestion;
                            const prevCat = ai.previousCategoryId
                              ? categoryMap.get(ai.previousCategoryId)
                              : undefined;
                            const sugCat = categoryMap.get(ai.suggestedCategoryId);
                            const pct = Math.round(ai.confidence * 100);
                            const sourceLabel =
                              ai.source === 'rule'
                                ? 'Rule'
                                : ai.source === 'history'
                                  ? 'History'
                                  : `AI ${pct}%`;
                            const isCorrecting = correctingTxId === tx.id;

                            return (
                              <div className="mt-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-1">
                                  <span
                                    title={ai.reason || 'AI categorization suggestion'}
                                    className="inline-flex items-center gap-1 rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-800 dark:bg-violet-950/70 dark:text-violet-300"
                                  >
                                    <Sparkles className="h-2.5 w-2.5" />
                                    {sourceLabel}
                                  </span>
                                  {ai.applied && prevCat ? (
                                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                      Was: {prevCat.name}
                                    </span>
                                  ) : !ai.applied && sugCat ? (
                                    <span className="text-[10px] text-violet-700 dark:text-violet-300">
                                      Suggests: {sugCat.name}
                                    </span>
                                  ) : null}
                                  <button
                                    type="button"
                                    onClick={() => approveAiSuggestion(tx.id)}
                                    title="Approve suggestion"
                                    aria-label="Approve AI suggestion"
                                    className="rounded p-0.5 text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/50 cursor-pointer"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      approveAiSuggestion(tx.id, { saveAsRule: true })
                                    }
                                    title="Approve & save as local rule ($0 future matches)"
                                    aria-label="Approve and save local rule"
                                    className="rounded p-0.5 text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/50 cursor-pointer"
                                  >
                                    <BookmarkPlus className="h-3.5 w-3.5" />
                                  </button>
                                  {ai.applied && prevCat && (
                                    <button
                                      type="button"
                                      onClick={() => revertAiSuggestion(tx.id)}
                                      title={`Revert to ${prevCat.name}`}
                                      aria-label="Revert AI category change"
                                      className="rounded p-0.5 text-amber-600 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/50 cursor-pointer"
                                    >
                                      <Undo2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isCorrecting) {
                                        setCorrectingTxId(null);
                                      } else {
                                        setCorrectingTxId(tx.id);
                                        setCorrectionCatId(
                                          ai.previousCategoryId || tx.categoryId,
                                        );
                                        setCorrectionSaveRule(true);
                                      }
                                    }}
                                    title="Pick different category"
                                    aria-label="Correct category"
                                    className="rounded p-0.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    <SlidersHorizontal className="h-3.5 w-3.5" />
                                  </button>
                                </div>

                                {isCorrecting && (
                                  <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/80">
                                    <Select
                                      value={correctionCatId}
                                      onChange={(e) => setCorrectionCatId(e.target.value)}
                                      aria-label="Corrected category"
                                      className="h-7 w-36 px-1.5 text-[11px]"
                                    >
                                      {categories
                                        .filter((c) => c.type !== 'transfer')
                                        .map((c) => (
                                          <option key={c.id} value={c.id}>
                                            {c.name}
                                          </option>
                                        ))}
                                    </Select>
                                    <label className="flex items-center gap-1 text-[10px] text-slate-600 dark:text-slate-300">
                                      <input
                                        type="checkbox"
                                        checked={correctionSaveRule}
                                        onChange={(e) =>
                                          setCorrectionSaveRule(e.target.checked)
                                        }
                                        className="h-3 w-3 rounded"
                                      />
                                      Save rule
                                    </label>
                                    <Button
                                      size="sm"
                                      className="h-6 px-2 text-[10px]"
                                      onClick={() => {
                                        if (correctionCatId) {
                                          correctAiSuggestion(tx.id, correctionCatId, {
                                            saveAsRule: correctionSaveRule,
                                          });
                                        }
                                        setCorrectingTxId(null);
                                      }}
                                    >
                                      Apply
                                    </Button>
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          {effType === 'credit' ? (
                            <Badge variant="success">Credit</Badge>
                          ) : effType === 'transfer' ? (
                            <Badge variant="info">
                              Transfer {flow === 'credit' ? '(In)' : '(Out)'}
                            </Badge>
                          ) : (
                            <Badge variant="neutral">Debit</Badge>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleReviewed(tx.id)}
                              className="inline-flex items-center gap-1 text-xs cursor-pointer"
                              title={
                                tx.reviewed
                                  ? 'Reviewed — click to mark unreviewed'
                                  : 'Click to mark reviewed'
                              }
                            >
                              {tx.reviewed ? (
                                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                              ) : (
                                <Circle className="h-4 w-4 text-amber-500" />
                              )}
                            </button>
                            {tx.pending && <Badge variant="warning">Pending</Badge>}
                            {tx.owner && tx.owner !== 'Personal' && (
                              <Badge variant="info">{tx.owner}</Badge>
                            )}
                          </div>
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-3 text-right font-semibold ${
                            effType === 'transfer'
                              ? 'text-blue-600 dark:text-blue-400'
                              : flow === 'credit'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          <Money
                            amount={flow === 'credit' ? tx.amount : -tx.amount}
                            showSign
                          />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => {
                                setEditingTx(tx);
                                setTxModalOpen(true);
                              }}
                              aria-label="Edit transaction"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setPendingDeleteTx(tx)}
                              aria-label="Delete transaction"
                              className="text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr
                          key={`${tx.id}-detail`}
                          className="bg-slate-50/80 dark:bg-slate-800/30"
                        >
                          <td colSpan={9} className="px-6 py-3 text-xs text-slate-600 dark:text-slate-400">
                            <div className="flex flex-wrap gap-x-6 gap-y-1">
                              {tx.originalStatement && (
                                <div>
                                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                                    Original Statement:{' '}
                                  </span>
                                  <span className="font-mono">{tx.originalStatement}</span>
                                </div>
                              )}
                              {tx.notes && (
                                <div>
                                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                                    Notes:{' '}
                                  </span>
                                  {tx.notes}
                                </div>
                              )}
                              {tx.externalId && (
                                <div>
                                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                                    External ID:{' '}
                                  </span>
                                  <span className="font-mono">{tx.externalId}</span>
                                </div>
                              )}
                              {tx.aiSuggestion?.reason && (
                                <div>
                                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                                    AI Note:{' '}
                                  </span>
                                  {tx.aiSuggestion.reason}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination & Page Size Selector */}
        {filtered.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                Showing {startRowIdx}–{endRowIdx} of {filtered.length}
              </span>
              <label className="flex items-center gap-2">
                <span>Rows per page:</span>
                <Select
                  value={String(pageSize)}
                  aria-label="Rows per page"
                  onChange={(e) => {
                    const next = Number(e.target.value) as PageSizeOption;
                    setPageSize(next);
                    setPage(1);
                    try {
                      localStorage.setItem(PAGE_SIZE_STORAGE_KEY, String(next));
                    } catch {
                      // ignore
                    }
                  }}
                  className="h-8 w-20 px-2 text-xs"
                >
                  {PAGE_SIZE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </Select>
              </label>
            </div>
            <div className="flex items-center gap-3">
              <span>
                Page {safePage} of {totalPages}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>

      <TransactionFormModal
        open={txModalOpen}
        onOpenChange={setTxModalOpen}
        editingTx={editingTx}
      />

      <CategoryManagerModal open={catModalOpen} onOpenChange={setCatModalOpen} />

      <ConfirmDialog
        open={Boolean(pendingDeleteTx)}
        onOpenChange={(o) => !o && setPendingDeleteTx(null)}
        title={`Delete "${pendingDeleteTx?.merchant ?? ''}"?`}
        description={
          pendingDeleteTx?.transferGroupId
            ? 'This is a linked transfer. Deleting it will remove both transfer entries and reverse the balance impact on both accounts.'
            : 'This will remove the transaction and reverse its balance impact on the linked account.'
        }
        confirmLabel="Delete Transaction"
        onConfirm={() => {
          if (pendingDeleteTx) {
            deleteTransaction(pendingDeleteTx.id, true);
          }
        }}
      />

      <ConfirmDialog
        open={confirmBulkDeleteOpen}
        onOpenChange={setConfirmBulkDeleteOpen}
        title={`Delete ${selectedIds.length} Selected Transaction${selectedIds.length === 1 ? '' : 's'}?`}
        description="This will soft-delete the selected transactions (including any paired transfer legs) and reverse their account balance adjustments."
        confirmLabel={`Delete ${selectedIds.length}`}
        onConfirm={() => {
          bulkDeleteTransactions(selectedIds, true);
          setSelectedIds([]);
        }}
      />
    </div>
  );
}
