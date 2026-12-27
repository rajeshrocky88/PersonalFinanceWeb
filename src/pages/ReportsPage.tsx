import React, { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { addMonths, addQuarters, addYears, format, parseISO, subMonths, subQuarters, subYears } from 'date-fns';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Download,
  FileJson,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { useFinanceStore } from '@/store/useFinanceStore';
import { financeDatabaseSchema, FinanceDatabase } from '@/types/finance';
import { buildReportTransactionsUrl, computeTimeframeReport, ReportTimeframe } from '@/utils/calculations';
import {
  exportDatabaseToJson,
  exportTransactionsToCsv,
  triggerFileDownload,
} from '@/utils/csvExporter';
import { formatCurrency } from '@/utils/formatters';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Input';
import { Money } from '@/components/ui/Money';
import { Dialog, DialogContent } from '@/components/ui/Dialog';
import { CsvImportModal } from '@/components/reports/CsvImportModal';

export function ReportsPage() {
  const navigate = useNavigate();
  const data = useFinanceStore((s) => s.data);
  const selectedMonth = useFinanceStore((s) => s.selectedMonth);
  const privacyMode = useFinanceStore((s) => s.privacyMode);
  const importJsonDatabase = useFinanceStore((s) => s.importJsonDatabase);

  const [timeframe, setTimeframe] = useState<ReportTimeframe>('monthly');
  const [anchorMonth, setAnchorMonth] = useState(selectedMonth);
  const [accountFilter, setAccountFilter] = useState('all');
  const [includeTransfers, setIncludeTransfers] = useState(false);
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [pendingJsonRestore, setPendingJsonRestore] = useState<{
    fileName: string;
    data: FinanceDatabase;
  } | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const currency = data.metadata.currency;
  const accounts = useMemo(
    () => data.accounts.filter((a) => !a.isDeleted),
    [data.accounts],
  );

  const report = useMemo(
    () =>
      computeTimeframeReport(data, timeframe, anchorMonth, {
        accountId: accountFilter,
        includeTransfers,
        includePending: true,
      }),
    [data, timeframe, anchorMonth, accountFilter, includeTransfers],
  );

  const shiftPeriod = (delta: number) => {
    const d = parseISO(`${anchorMonth}-01`);
    let next = d;
    if (timeframe === 'monthly') {
      next = delta > 0 ? addMonths(d, 1) : subMonths(d, 1);
    } else if (timeframe === 'quarterly') {
      next = delta > 0 ? addQuarters(d, 1) : subQuarters(d, 1);
    } else if (timeframe === 'half_yearly') {
      next = delta > 0 ? addMonths(d, 6) : subMonths(d, 6);
    } else {
      next = delta > 0 ? addYears(d, 1) : subYears(d, 1);
    }
    setAnchorMonth(format(next, 'yyyy-MM'));
  };

  const handleExportCsv = (scope: 'all' | 'timeframe') => {
    const txs =
      scope === 'all'
        ? data.transactions
        : data.transactions.filter(
            (t) =>
              !t.isDeleted &&
              t.date >= report.startDate &&
              t.date <= report.endDate &&
              (accountFilter === 'all' || t.accountId === accountFilter),
          );

    const csv = exportTransactionsToCsv(txs, data.accounts, data.categories);
    const fname =
      scope === 'all'
        ? `transactions_all_${format(new Date(), 'yyyy-MM-dd')}.csv`
        : `transactions_${report.startDate}_to_${report.endDate}.csv`;
    triggerFileDownload(csv, fname, 'text/csv;charset=utf-8;');
    toast.success(`Exported ${txs.filter((t) => !t.isDeleted).length} transactions to CSV`);
  };

  const handleExportJson = () => {
    const json = exportDatabaseToJson(data);
    triggerFileDownload(
      json,
      `finance_data_${format(new Date(), 'yyyy-MM-dd')}.json`,
      'application/json',
    );
    toast.success('Exported full JSON database backup');
  };

  const handleJsonUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = financeDatabaseSchema.parse(JSON.parse(text));
      setPendingJsonRestore({ fileName: file.name, data: parsed });
    } catch {
      toast.error('Invalid finance_data.json file');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {/* Timeframe & Filter Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-white p-1 border border-slate-200 dark:border-slate-800 dark:bg-slate-900">
            {(
              [
                { id: 'monthly', label: 'Monthly' },
                { id: 'quarterly', label: 'Quarterly' },
                { id: 'half_yearly', label: 'Half-Yearly' },
                { id: 'yearly', label: 'Yearly' },
              ] as const
            ).map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => setTimeframe(tf.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  timeframe === tf.id
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="icon"
              onClick={() => shiftPeriod(-1)}
              aria-label="Previous period"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="min-w-[140px] text-center font-display text-sm font-bold">
              {report.rangeLabel}
            </span>
            <Button
              variant="outline"
              size="icon"
              onClick={() => shiftPeriod(1)}
              aria-label="Next period"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            className="w-48"
            value={accountFilter}
            onChange={(e) => setAccountFilter(e.target.value)}
          >
            <option value="all">All Accounts</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>

          <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium dark:border-slate-800 dark:bg-slate-900 cursor-pointer">
            <input
              type="checkbox"
              checked={includeTransfers}
              onChange={(e) => setIncludeTransfers(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300"
            />
            Include Transfers
          </label>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <button
          type="button"
          onClick={() =>
            navigate(
              buildReportTransactionsUrl({
                timeframe,
                anchorMonth,
                startDate: report.startDate,
                endDate: report.endDate,
                rangeLabel: report.rangeLabel,
                type: 'credit',
                accountFilter,
                includeTransfers,
              }),
            )
          }
          className="group min-w-0 w-full rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-xs transition hover:border-emerald-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-700 cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Income</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-emerald-600 dark:group-hover:text-emerald-400" />
          </div>
          <div className="mt-1 truncate font-display text-lg sm:text-xl font-bold text-emerald-600 dark:text-emerald-400">
            <Money amount={report.totalIncome} />
          </div>
          <div className="mt-1 text-[11px] text-slate-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-400">
            View credit transactions
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            navigate(
              buildReportTransactionsUrl({
                timeframe,
                anchorMonth,
                startDate: report.startDate,
                endDate: report.endDate,
                rangeLabel: report.rangeLabel,
                type: 'debit',
                accountFilter,
                includeTransfers,
              }),
            )
          }
          className="group min-w-0 w-full rounded-2xl border border-slate-200/80 bg-white p-4 text-left shadow-xs transition hover:border-slate-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-600 cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Spending</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-slate-700 dark:group-hover:text-slate-200" />
          </div>
          <div className="mt-1 truncate font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            <Money amount={report.totalSpending} />
          </div>
          <div className="mt-1 text-[11px] text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-300">
            View debit transactions
          </div>
        </button>
        <Card className="min-w-0 p-4">
          <div className="text-xs text-slate-500">Net Cash Flow</div>
          <div
            className={`mt-1 truncate font-display text-lg sm:text-xl font-bold ${
              report.netSavings >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            <Money amount={report.netSavings} showSign />
          </div>
        </Card>
        <Card className="min-w-0 p-4">
          <div className="text-xs text-slate-500">Savings Rate</div>
          <div className="mt-1 truncate font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            {report.savingsRate.toFixed(1)}%
          </div>
        </Card>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-base">Income vs. Expense Cash Flow</CardTitle>
          </CardHeader>
          <CardContent className="min-w-0">
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={report.series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.18} />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    stroke="#94a3b8"
                    tickFormatter={(v: number) =>
                      privacyMode ? '••' : formatCurrency(v, currency, true)
                    }
                  />
                  <Tooltip
                    formatter={(value: number) =>
                      privacyMode ? '••••••' : formatCurrency(value, currency)
                    }
                  />
                  <Bar dataKey="income" name="Income" fill="#10B981" radius={[4, 4, 0, 0]} />
                  <Bar
                    dataKey="spending"
                    name="Spending"
                    fill="#2563EB"
                    radius={[4, 4, 0, 0]}
                  />
                  <Line
                    type="monotone"
                    dataKey="net"
                    name="Net Savings"
                    stroke="#F59E0B"
                    strokeWidth={2}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Category Breakdown</CardTitle>
          </CardHeader>
          <CardContent className="min-w-0">
            {report.categoryBreakdown.length === 0 ? (
              <div className="flex h-72 items-center justify-center text-xs text-slate-400">
                No spending recorded in this period.
              </div>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={report.categoryBreakdown}
                      dataKey="amount"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={55}
                      outerRadius={95}
                      paddingAngle={2}
                    >
                      {report.categoryBreakdown.map((entry) => (
                        <Cell key={entry.categoryId} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value: number) =>
                        privacyMode ? '••••••' : formatCurrency(value, currency)
                      }
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Category Table + Data Portability */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Spending by Category</CardTitle>
          </CardHeader>
          <CardContent>
            {report.categoryBreakdown.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">No data</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                {report.categoryBreakdown.map((item) => (
                  <div
                    key={item.categoryId}
                    className="flex items-center justify-between py-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className="h-3 w-3 rounded-full"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {item.name}
                      </span>
                      <span className="text-slate-400">({item.count} tx)</span>
                    </div>
                    <div className="flex items-center gap-4">
                      <span className="text-slate-500">{item.percentage.toFixed(1)}%</span>
                      <strong className="w-24 text-right text-slate-900 dark:text-slate-100">
                        <Money amount={item.amount} />
                      </strong>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Data Portability Panel */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Data Portability</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button
              className="w-full justify-start"
              onClick={() => setCsvImportOpen(true)}
            >
              <Upload className="h-4 w-4" />
              Import 14-Column CSV
            </Button>

            <Button
              variant="outline"
              className="w-full justify-start"
              onClick={() => handleExportCsv('timeframe')}
            >
              <FileSpreadsheet className="h-4 w-4" />
              Export Period CSV ({report.rangeLabel})
            </Button>

            <Button
              variant="outline"
              className="w-full justify-start"
              onClick={() => handleExportCsv('all')}
            >
              <Download className="h-4 w-4" />
              Export All Transactions (CSV)
            </Button>

            <div className="border-t border-slate-100 pt-3 dark:border-slate-800 space-y-2">
              <Button
                variant="secondary"
                className="w-full justify-start"
                onClick={handleExportJson}
              >
                <FileJson className="h-4 w-4" />
                Export Full JSON Backup
              </Button>
              <Button
                variant="ghost"
                className="w-full justify-start text-xs"
                onClick={() => jsonInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" />
                Merge / Restore JSON Backup
              </Button>
              <input
                ref={jsonInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleJsonUpload}
                className="hidden"
              />
            </div>
          </CardContent>
        </Card>
      </div>

      <CsvImportModal open={csvImportOpen} onOpenChange={setCsvImportOpen} />

      <Dialog
        open={Boolean(pendingJsonRestore)}
        onOpenChange={(o) => {
          if (!o) setPendingJsonRestore(null);
        }}
      >
        <DialogContent
          title="Restore JSON Backup"
          description={
            pendingJsonRestore
              ? `Choose how to apply "${pendingJsonRestore.fileName}" (${pendingJsonRestore.data.accounts.filter((a) => !a.isDeleted).length} accounts, ${pendingJsonRestore.data.transactions.filter((t) => !t.isDeleted).length} transactions) to this profile.`
              : undefined
          }
          maxWidthClass="max-w-md"
        >
          <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
            <p>
              <strong>Merge</strong> keeps your current records and adds or updates newer items
              from the backup. <strong>Replace</strong> overwrites the current profile with the
              backup snapshot.
            </p>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => setPendingJsonRestore(null)}>
                Cancel
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  if (pendingJsonRestore) {
                    importJsonDatabase(pendingJsonRestore.data, 'merge');
                  }
                  setPendingJsonRestore(null);
                }}
              >
                Merge Backup
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  if (pendingJsonRestore) {
                    importJsonDatabase(pendingJsonRestore.data, 'replace');
                  }
                  setPendingJsonRestore(null);
                }}
              >
                Replace Profile
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
