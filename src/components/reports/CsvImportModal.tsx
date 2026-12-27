import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react';
import { useFinanceStore } from '@/store/useFinanceStore';
import {
  ACCOUNT_TYPES,
  Account,
  BUDGET_GROUPS,
  CATEGORY_TYPES,
  Category,
} from '@/types/finance';
import { analyzeCsvImport, CANONICAL_CSV_COLUMNS, ParsedCsvRow } from '@/utils/csvImporter';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Select, Textarea } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Money } from '@/components/ui/Money';

function inferCategoryType(
  catName: string,
  rows: ParsedCsvRow[],
): Category['type'] {
  const lower = catName.trim().toLowerCase();
  if (/\b(transfer|cc payment|credit card payment|card payment|payment thank you)\b/.test(lower)) {
    return 'transfer';
  }
  if (/\b(paycheck|paychecks|salary|payroll|income|interest|dividend|dividends|bonus)\b/.test(lower)) {
    return 'income';
  }
  const matching = rows.filter(
    (r) => r.categoryName.trim().toLowerCase() === lower,
  );
  if (matching.length > 0) {
    const creditCount = matching.filter((r) => r.type === 'credit').length;
    if (creditCount > matching.length / 2) {
      return 'income';
    }
  }
  return 'expense';
}

export function CsvImportModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const data = useFinanceStore((s) => s.data);
  const commitCsvImport = useFinanceStore((s) => s.commitCsvImport);

  const activeCategories = useMemo(
    () => data.categories.filter((c) => !c.isDeleted),
    [data.categories],
  );
  const activeAccounts = useMemo(
    () => data.accounts.filter((a) => !a.isDeleted),
    [data.accounts],
  );

  const [csvText, setCsvText] = useState<string>('');
  const [fileName, setFileName] = useState<string>('');
  const [invertSigns, setInvertSigns] = useState(false);
  const [applyRules, setApplyRules] = useState(true);
  const [updateBalances, setUpdateBalances] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);

  useEffect(() => {
    if (!open) {
      setCsvText('');
      setFileName('');
      setCategoryResolutions({});
      setAccountResolutions({});
      setShowDuplicates(false);
      setShowErrors(false);
      setPasteMode(false);
      setIsCommitting(false);
    }
  }, [open]);

  const [categoryResolutions, setCategoryResolutions] = useState<
    Record<
      string,
      | { action: 'map'; targetId: string }
      | { action: 'create'; budgetGroup: Category['budgetGroup']; type: Category['type'] }
    >
  >({});

  const [accountResolutions, setAccountResolutions] = useState<
    Record<
      string,
      | { action: 'map'; targetId: string }
      | { action: 'create'; type: Account['type']; institution: string }
    >
  >({});

  // Build account name overrides from mapped accounts so composite deduplication
  // recognizes rows mapped to an existing account on re-import (fixes M5).
  const accountNameOverrides = useMemo(() => {
    const overrides: Record<string, string> = {};
    for (const [rawAccName, res] of Object.entries(accountResolutions)) {
      if (res.action === 'map') {
        const target = activeAccounts.find((a) => a.id === res.targetId);
        if (target) {
          overrides[rawAccName] = target.name;
        }
      }
    }
    return overrides;
  }, [accountResolutions, activeAccounts]);

  // Base analysis discovers all unmatched accounts/categories in the CSV
  const baseAnalysis = useMemo(() => {
    if (!csvText) return null;
    return analyzeCsvImport(csvText, data, { invertSigns, applyRules });
  }, [csvText, data, invertSigns, applyRules]);

  // Effective analysis re-runs deduplication with mapped account names applied
  const analysis = useMemo(() => {
    if (!csvText) return null;
    if (Object.keys(accountNameOverrides).length === 0) return baseAnalysis;
    return analyzeCsvImport(csvText, data, {
      invertSigns,
      applyRules,
      accountNameOverrides,
    });
  }, [csvText, data, invertSigns, applyRules, accountNameOverrides, baseAnalysis]);

  const unmatchedAccounts = baseAnalysis?.unmatchedAccounts ?? [];
  const unmatchedCategories = baseAnalysis?.unmatchedCategories ?? [];

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const text = await file.text();
    e.target.value = '';
    setCsvText(text);
    setCategoryResolutions({});
    setAccountResolutions({});
  };

  const getCategoryResolution = (name: string) =>
    categoryResolutions[name] ?? {
      action: 'create' as const,
      budgetGroup: 'flexible' as const,
      type: inferCategoryType(name, baseAnalysis?.validRows ?? []),
    };

  const getAccountResolution = (name: string) =>
    accountResolutions[name] ?? {
      action: 'create' as const,
      type: name.toLowerCase().includes('credit') ? ('credit_card' as const) : ('checking' as const),
      institution: 'Imported',
    };

  const handleConfirm = async () => {
    if (!analysis || analysis.validRows.length === 0) return;
    setIsCommitting(true);
    try {
      const catRes: typeof categoryResolutions = {};
      for (const name of unmatchedCategories) {
        catRes[name] = getCategoryResolution(name);
      }
      const accRes: typeof accountResolutions = {};
      for (const name of unmatchedAccounts) {
        accRes[name] = getAccountResolution(name);
      }

      await commitCsvImport({
        rows: analysis.validRows,
        categoryResolutions: catRes,
        accountResolutions: accRes,
        updateBalances,
        duplicatesSkipped: analysis.duplicateRows.length,
      });

      setCsvText('');
      setFileName('');
      onOpenChange(false);
    } finally {
      setIsCommitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Import Transactions (14-Column CSV)"
        description="Native support for Date, Merchant, Category, Account, Original Statement, Notes, Amount, Tags, Owner, Reviewed, Reviewed At, Reviewed By, Pending, and Id."
        maxWidthClass="max-w-4xl"
      >
        <div className="space-y-5">
          {/* File Dropzone or Paste CSV */}
          <div className="space-y-2">
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => setPasteMode((p) => !p)}
                className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400 cursor-pointer"
              >
                {pasteMode ? 'Upload CSV file instead' : 'Or paste CSV text directly'}
              </button>
            </div>
            {pasteMode ? (
              <Textarea
                rows={5}
                value={csvText}
                onChange={(e) => {
                  setCsvText(e.target.value);
                  setFileName('Pasted CSV');
                  setCategoryResolutions({});
                  setAccountResolutions({});
                }}
                placeholder="Paste 14-column CSV headers and rows here..."
                className="font-mono text-xs"
              />
            ) : (
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-6 text-center transition hover:border-blue-400 hover:bg-blue-50/40 dark:border-slate-700 dark:bg-slate-800/40">
                <Upload className="mb-2 h-6 w-6 text-blue-500" />
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  {fileName ? fileName : 'Choose a CSV file to preview & import'}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Auto-maps standard 14-column headers and deduplicates by Id or composite key
                </div>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            )}
          </div>

          {/* Options */}
          <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-900">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={invertSigns}
                onChange={(e) => setInvertSigns(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              Invert +/- signs (for credit card exports)
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={applyRules}
                onChange={(e) => setApplyRules(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              Apply Auto-Categorization Rules
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={updateBalances}
                onChange={(e) => setUpdateBalances(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              Adjust account balances (off by default for historical statements)
            </label>
          </div>

          {analysis && (
            <>
              {/* Header Detection Summary */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-medium text-slate-600 dark:text-slate-400 mr-1">
                  Mapped Columns:
                </span>
                {CANONICAL_CSV_COLUMNS.map((col) => (
                  <Badge
                    key={col}
                    variant={analysis.mapping[col] ? 'success' : 'neutral'}
                  >
                    {col}
                  </Badge>
                ))}
              </div>

              {/* Counts */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 dark:border-emerald-900/50 dark:bg-emerald-950/30">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    Ready to Import
                  </div>
                  <div className="mt-1 font-display text-xl font-bold text-emerald-900 dark:text-emerald-200">
                    {analysis.validRows.length}{' '}
                    {analysis.validRows.length === 1 ? 'row' : 'rows'}
                  </div>
                </div>

                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-900/50 dark:bg-amber-950/30">
                  <div className="flex items-center justify-between text-xs font-medium text-amber-700 dark:text-amber-400">
                    <span className="flex items-center gap-1.5">
                      <FileSpreadsheet className="h-4 w-4" />
                      Duplicates Skipped
                    </span>
                    {analysis.duplicateRows.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowDuplicates((s) => !s)}
                        className="underline cursor-pointer"
                      >
                        {showDuplicates ? 'Hide' : 'View'}
                      </button>
                    )}
                  </div>
                  <div className="mt-1 font-display text-xl font-bold text-amber-900 dark:text-amber-200">
                    {analysis.duplicateRows.length}{' '}
                    {analysis.duplicateRows.length === 1 ? 'row' : 'rows'}
                  </div>
                </div>

                <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 dark:border-rose-900/50 dark:bg-rose-950/30">
                  <div className="flex items-center justify-between text-xs font-medium text-rose-700 dark:text-rose-400">
                    <span className="flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4" />
                      Parse Errors
                    </span>
                    {analysis.errors.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowErrors((s) => !s)}
                        className="underline cursor-pointer"
                      >
                        {showErrors ? 'Hide' : 'View'}
                      </button>
                    )}
                  </div>
                  <div className="mt-1 font-display text-xl font-bold text-rose-900 dark:text-rose-200">
                    {analysis.errors.length} {analysis.errors.length === 1 ? 'row' : 'rows'}
                  </div>
                </div>
              </div>

              {showErrors && analysis.errors.length > 0 && (
                <div className="max-h-40 overflow-y-auto rounded-xl border border-rose-200 bg-rose-50/50 p-3 text-xs dark:border-rose-900/50 dark:bg-rose-950/20">
                  <div className="mb-1.5 font-semibold text-rose-800 dark:text-rose-300">
                    Skipped Rows with Errors
                  </div>
                  <ul className="space-y-1 text-rose-700 dark:text-rose-300">
                    {analysis.errors.slice(0, 25).map((err) => (
                      <li key={err.rowIndex}>
                        <strong>Row {err.rowIndex}:</strong> {err.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Unmatched Categories & Accounts Resolution */}
              {(unmatchedCategories.length > 0 || unmatchedAccounts.length > 0) && (
                <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
                  {unmatchedAccounts.length > 0 && (
                    <div>
                      <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        Unmatched Accounts ({unmatchedAccounts.length})
                      </div>
                      <div className="space-y-2">
                        {unmatchedAccounts.map((accName) => {
                          const res = getAccountResolution(accName);
                          return (
                            <div
                              key={accName}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-2.5 text-xs dark:bg-slate-900"
                            >
                              <span className="font-medium">{accName}</span>
                              <div className="flex items-center gap-2">
                                <Select
                                  className="h-8 w-44 text-xs"
                                  value={
                                    res.action === 'map'
                                      ? `map:${res.targetId}`
                                      : 'create'
                                  }
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    if (v === 'create') {
                                      setAccountResolutions((prev) => ({
                                        ...prev,
                                        [accName]: {
                                          action: 'create',
                                          type: accName.toLowerCase().includes('credit')
                                            ? 'credit_card'
                                            : 'checking',
                                          institution: 'Imported',
                                        },
                                      }));
                                    } else {
                                      setAccountResolutions((prev) => ({
                                        ...prev,
                                        [accName]: {
                                          action: 'map',
                                          targetId: v.replace('map:', ''),
                                        },
                                      }));
                                    }
                                  }}
                                >
                                  <option value="create">Auto-create new account</option>
                                  {activeAccounts.map((a) => (
                                    <option key={a.id} value={`map:${a.id}`}>
                                      Map to: {a.name}
                                    </option>
                                  ))}
                                </Select>
                                {res.action === 'create' && (
                                  <Select
                                    className="h-8 w-32 text-xs"
                                    value={res.type}
                                    onChange={(e) =>
                                      setAccountResolutions((prev) => ({
                                        ...prev,
                                        [accName]: {
                                          action: 'create',
                                          type: e.target.value as Account['type'],
                                          institution: 'Imported',
                                        },
                                      }))
                                    }
                                  >
                                    {ACCOUNT_TYPES.map((t) => (
                                      <option key={t} value={t}>
                                        {t}
                                      </option>
                                    ))}
                                  </Select>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {unmatchedCategories.length > 0 && (
                    <div>
                      <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        Unmatched Categories ({unmatchedCategories.length})
                      </div>
                      <div className="space-y-2">
                        {unmatchedCategories.map((catName) => {
                          const res = getCategoryResolution(catName);
                          return (
                            <div
                              key={catName}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-2.5 text-xs dark:bg-slate-900"
                            >
                              <span className="font-medium">{catName}</span>
                              <div className="flex flex-wrap items-center gap-2">
                                <Select
                                  className="h-8 w-44 text-xs"
                                  value={
                                    res.action === 'map'
                                      ? `map:${res.targetId}`
                                      : 'create'
                                  }
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    if (v === 'create') {
                                      setCategoryResolutions((prev) => ({
                                        ...prev,
                                        [catName]: {
                                          action: 'create',
                                          budgetGroup: 'flexible',
                                          type: inferCategoryType(
                                            catName,
                                            baseAnalysis?.validRows ?? [],
                                          ),
                                        },
                                      }));
                                    } else {
                                      setCategoryResolutions((prev) => ({
                                        ...prev,
                                        [catName]: {
                                          action: 'map',
                                          targetId: v.replace('map:', ''),
                                        },
                                      }));
                                    }
                                  }}
                                >
                                  <option value="create">Auto-create category</option>
                                  {activeCategories.map((c) => (
                                    <option key={c.id} value={`map:${c.id}`}>
                                      Map to: {c.name} ({c.type})
                                    </option>
                                  ))}
                                </Select>
                                {res.action === 'create' && (
                                  <>
                                    <Select
                                      className="h-8 w-28 text-xs"
                                      aria-label={`Category type for ${catName}`}
                                      value={res.type}
                                      onChange={(e) =>
                                        setCategoryResolutions((prev) => ({
                                          ...prev,
                                          [catName]: {
                                            action: 'create',
                                            budgetGroup: res.budgetGroup,
                                            type: e.target.value as Category['type'],
                                          },
                                        }))
                                      }
                                    >
                                      {CATEGORY_TYPES.map((ct) => (
                                        <option key={ct} value={ct}>
                                          {ct}
                                        </option>
                                      ))}
                                    </Select>
                                    <Select
                                      className="h-8 w-32 text-xs"
                                      aria-label={`Budget group for ${catName}`}
                                      value={res.budgetGroup}
                                      onChange={(e) =>
                                        setCategoryResolutions((prev) => ({
                                          ...prev,
                                          [catName]: {
                                            action: 'create',
                                            budgetGroup: e.target.value as Category['budgetGroup'],
                                            type: res.type,
                                          },
                                        }))
                                      }
                                    >
                                      {BUDGET_GROUPS.map((g) => (
                                        <option key={g} value={g}>
                                          {g}
                                        </option>
                                      ))}
                                    </Select>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Preview Table */}
              {analysis.validRows.length > 0 && (
                <div className="max-h-56 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                      <tr>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Merchant</th>
                        <th className="px-3 py-2">Account</th>
                        <th className="px-3 py-2">Category</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {analysis.validRows.slice(0, 25).map((r) => (
                        <tr key={r.rowIndex}>
                          <td className="px-3 py-1.5">{r.date}</td>
                          <td className="px-3 py-1.5 font-medium">{r.merchant}</td>
                          <td className="px-3 py-1.5">
                            {accountNameOverrides[r.accountName] ?? r.accountName}
                          </td>
                          <td className="px-3 py-1.5">{r.categoryName}</td>
                          <td
                            className={`px-3 py-1.5 text-right font-semibold ${
                              r.type === 'credit' ? 'text-emerald-600' : ''
                            }`}
                          >
                            <Money
                              amount={r.type === 'credit' ? r.amount : -r.amount}
                              showSign
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {showDuplicates && analysis.duplicateRows.length > 0 && (
                <div className="max-h-40 overflow-auto rounded-xl border border-amber-200 bg-amber-50/40 p-3 text-xs dark:border-amber-900/40">
                  <div className="mb-1.5 font-semibold text-amber-800 dark:text-amber-300">
                    Duplicate Rows Skipped
                  </div>
                  {analysis.duplicateRows.slice(0, 20).map((d) => (
                    <div key={d.rowIndex} className="flex justify-between py-0.5">
                      <span>
                        Row {d.rowIndex}: {d.date} · {d.merchant} ({d.duplicateReason})
                      </span>
                      <Money amount={d.amount} />
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              disabled={!analysis || analysis.validRows.length === 0 || isCommitting}
              onClick={() => void handleConfirm()}
            >
              {isCommitting
                ? 'Importing...'
                : `Import ${analysis?.validRows.length ?? 0} Transactions`}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
