import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Bot,
  Loader2,
  RotateCcw,
  Send,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useFinanceStore } from '@/store/useFinanceStore';
import {
  askFinanceCopilotApi,
  buildCopilotContext,
  CopilotChart,
  CopilotDrillDown,
  CopilotHighlight,
  CopilotTurn,
} from '@/services/financeCopilot';
import { formatCurrency } from '@/utils/formatters';
import { cn } from '@/utils/cn';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';

interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  highlights?: CopilotHighlight[];
  chart?: CopilotChart | null;
  drillDown?: CopilotDrillDown | null;
  followUps?: string[];
  error?: boolean;
}

function renderInlineBold(line: string): React.ReactNode {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900 dark:text-slate-100">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedCopilotText({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;
        const bulletMatch = /^[-*•]\s+(.*)$/.exec(line);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500" />
              <span>{renderInlineBold(bulletMatch[1])}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineBold(line)}</p>;
      })}
    </div>
  );
}

const TONE_CLASSES: Record<CopilotHighlight['tone'], string> = {
  neutral:
    'border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200',
  positive:
    'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300',
  negative:
    'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300',
  warning:
    'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300',
};

export function FinanceCopilotDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const data = useFinanceStore((s) => s.data);
  const selectedMonth = useFinanceStore((s) => s.selectedMonth);
  const privacyMode = useFinanceStore((s) => s.privacyMode);
  const aiEnabled = useFinanceStore((s) => s.aiEnabled);
  const aiModel = useFinanceStore((s) => s.aiModel);
  const profilesRegistry = useFinanceStore((s) => s.profilesRegistry);
  const activeProfileId = useFinanceStore((s) => s.activeProfileId);

  const activeProfile = useMemo(() => {
    const active = profilesRegistry.profiles.filter((p) => !p.isDeleted);
    return active.find((p) => p.id === activeProfileId) ?? active[0];
  }, [profilesRegistry.profiles, activeProfileId]);

  const currency = data.metadata.currency || 'USD';
  const laptopSampleAmount = currency === 'INR' ? '₹1,50,000' : '$2,000';

  const starterPrompts = useMemo(
    () => [
      'How much did I spend on restaurants last month?',
      'Why did my expenses increase this month?',
      'What are my top five unnecessary expenses?',
      'How much did I transfer to India this year?',
      'Which subscriptions have increased in price?',
      `What would my balance be if I purchased a ${laptopSampleAmount} laptop?`,
      'Compare my grocery expenses for the last six months.',
    ],
    [laptopSampleAmount],
  );

  const [messages, setMessages] = useState<CopilotMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Clear conversation when switching profiles so contexts never leak across profiles
  useEffect(() => {
    setMessages([]);
    setInput('');
  }, [activeProfileId]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    const focusTimer = setTimeout(() => inputRef.current?.focus(), 60);
    return () => {
      window.removeEventListener('keydown', handleKey);
      clearTimeout(focusTimer);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading]);

  if (!open) return null;

  const handleAsk = async (rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question || loading || !aiEnabled) return;

    const userMsg: CopilotMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: question,
    };

    const history: CopilotTurn[] = messages
      .filter((m) => !m.error)
      .slice(-6)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const context = buildCopilotContext(data, selectedMonth, question);
      const res = await askFinanceCopilotApi({ question, history, context });
      const assistantMsg: CopilotMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: res.answer,
        highlights: res.highlights,
        chart: res.chart,
        drillDown: res.drillDown,
        followUps: res.followUps,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const errText =
        err instanceof Error ? err.message : 'Failed to reach Personal Finance Copilot.';
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: errText,
          error: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleDrillDown = (drillDown: CopilotDrillDown) => {
    const params = new URLSearchParams();
    if (drillDown.startDate && drillDown.endDate) {
      params.set('startDate', drillDown.startDate);
      params.set('endDate', drillDown.endDate);
    } else if (drillDown.month) {
      params.set('month', drillDown.month);
    }
    if (drillDown.categoryId) params.set('category', drillDown.categoryId);
    if (drillDown.type) params.set('type', drillDown.type);
    if (drillDown.q) params.set('q', drillDown.q);

    onClose();
    navigate(`/transactions?${params.toString()}`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Personal Finance Copilot"
    >
      <div
        className="flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-sm">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  Personal Finance Copilot
                </h2>
                {activeProfile && (
                  <Badge variant="neutral">
                    {activeProfile.name} · {currency}
                  </Badge>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {aiEnabled
                  ? `Grounded on ${selectedMonth} & ledger history · ${aiModel || 'gemini-3.5-flash-lite'}`
                  : 'Gemini API key required'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {messages.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setMessages([])}
                title="Start a new conversation"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                New Chat
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label="Close Copilot"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Body */}
        <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto p-5">
          {!aiEnabled && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-300">
              <strong>Gemini is not configured yet.</strong> Add{' '}
              <code className="font-mono">GEMINI_API_KEY</code> to your{' '}
              <code className="font-mono">.env</code> file and run{' '}
              <code className="font-mono">./scripts/configure-oauth-secret.sh</code> to
              enable Ask AI.
            </div>
          )}

          {messages.length === 0 ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/40">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
                  Ask anything about your finances
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Answers are calculated directly from your active profile&apos;s accounts,
                  budgets, transfers, and transactions.
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Try asking
                </div>
                <div className="flex flex-wrap gap-2">
                  {starterPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={!aiEnabled || loading}
                      onClick={() => void handleAsk(prompt)}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-xs font-medium text-slate-700 transition hover:border-violet-300 hover:bg-violet-50/60 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-violet-700 dark:hover:bg-violet-950/40 cursor-pointer"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const isLatestAssistant =
                msg.role === 'assistant' && idx === messages.length - 1;

              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex justify-end gap-2">
                    <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-slate-900 px-4 py-2.5 text-sm text-white dark:bg-violet-600">
                      {msg.text}
                    </div>
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-200">
                      <User className="h-3.5 w-3.5" />
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="flex items-start gap-2.5">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                    <Bot className="h-3.5 w-3.5" />
                  </div>

                  <div
                    className={cn(
                      'min-w-0 flex-1 space-y-3 rounded-2xl rounded-tl-sm border p-4',
                      msg.error
                        ? 'border-rose-200 bg-rose-50/70 dark:border-rose-900/60 dark:bg-rose-950/40'
                        : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-800/50',
                    )}
                  >
                    <FormattedCopilotText text={msg.text} />

                    {msg.highlights && msg.highlights.length > 0 && (
                      <div className="grid grid-cols-2 gap-2">
                        {msg.highlights.map((h, hIdx) => (
                          <div
                            key={`${h.label}-${hIdx}`}
                            className={cn(
                              'rounded-xl border px-3 py-2',
                              TONE_CLASSES[h.tone],
                            )}
                          >
                            <div className="text-[10px] font-medium uppercase tracking-wider opacity-75">
                              {h.label}
                            </div>
                            <div
                              className={cn(
                                'mt-0.5 text-sm font-bold tabular-nums',
                                privacyMode && 'blur-sm select-none',
                              )}
                            >
                              {h.value}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {msg.chart && msg.chart.data.length >= 2 && (
                      <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 dark:border-slate-700/70 dark:bg-slate-900/40">
                        <div className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {msg.chart.title}
                        </div>
                        <div className="h-40 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={msg.chart.data}>
                              <CartesianGrid
                                strokeDasharray="3 3"
                                vertical={false}
                                stroke="#E2E8F0"
                              />
                              <XAxis
                                dataKey="label"
                                tick={{ fontSize: 10 }}
                                stroke="#94A3B8"
                              />
                              <YAxis
                                tick={{ fontSize: 10 }}
                                stroke="#94A3B8"
                                width={48}
                                tickFormatter={(v) =>
                                  privacyMode ? '•••' : formatCurrency(Number(v), currency, true)
                                }
                              />
                              <Tooltip
                                formatter={(value: number) =>
                                  privacyMode
                                    ? '••••'
                                    : formatCurrency(value, currency)
                                }
                              />
                              <Bar
                                dataKey="value"
                                fill="#7C3AED"
                                radius={[5, 5, 0, 0]}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    )}

                    {msg.drillDown && (
                      <div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleDrillDown(msg.drillDown!)}
                          className="text-xs"
                        >
                          {msg.drillDown.label}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}

                    {isLatestAssistant &&
                      msg.followUps &&
                      msg.followUps.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5 dark:border-slate-700/60">
                          {msg.followUps.map((f) => (
                            <button
                              key={f}
                              type="button"
                              disabled={loading}
                              onClick={() => void handleAsk(f)}
                              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-violet-300 hover:bg-violet-50 hover:text-violet-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-violet-700 cursor-pointer"
                            >
                              {f}
                            </button>
                          ))}
                        </div>
                      )}
                  </div>
                </div>
              );
            })
          )}

          {loading && (
            <div className="flex items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              </div>
              Analyzing your financial data...
            </div>
          )}
        </div>

        {/* Input Footer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleAsk(input);
          }}
          className="border-t border-slate-200 p-4 dark:border-slate-800"
        >
          <div className="flex items-center gap-2">
            <Input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                aiEnabled
                  ? 'Ask about spending, transfers, subscriptions, or what-ifs...'
                  : 'Configure GEMINI_API_KEY to enable Ask AI'
              }
              disabled={!aiEnabled || loading}
            />
            <Button
              type="submit"
              disabled={!aiEnabled || loading || !input.trim()}
              aria-label="Send question"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
