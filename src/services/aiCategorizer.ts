import {
  AiSuggestionSource,
  Category,
  CategoryRule,
  getEffectiveTransactionType,
  Transaction,
} from '@/types/finance';

export const HIGH_CONFIDENCE_THRESHOLD = 0.75;
export const SUGGESTION_MIN_CONFIDENCE = 0.5;
export const HISTORY_MIN_MATCHES = 2;
export const HISTORY_MIN_AGREEMENT = 0.8;
export const AI_CLIENT_BATCH_SIZE = 40;

export interface AiCategorizationOutcome {
  categoryId: string;
  cleanMerchant?: string;
  pattern?: string;
  confidence: number;
  reason: string;
  source: AiSuggestionSource;
  model?: string;
}

export interface CategorizeAgentStats {
  totalEvaluated: number;
  matchedByRule: number;
  matchedByHistory: number;
  matchedByAi: number;
  aiBatchRequests: number;
  aiUniqueMerchantsSent: number;
  aiError: string | null;
}

export function maskSensitiveDigits(text: string): string {
  if (!text) return '';
  return text.replace(/\b\d{4,}\b/g, '****').replace(/\s+/g, ' ').trim();
}

export function normalizeMerchantKey(
  merchant: string,
  originalStatement?: string,
): string {
  const base = (merchant || originalStatement || '').trim().toLowerCase();
  return base
    .replace(/\b\d{4,}\b/g, '')
    .replace(/[#*]+\d+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function suggestRulePattern(
  merchant: string,
  originalStatement?: string,
): string {
  const candidate = (merchant || originalStatement || '')
    .replace(/\b\d{4,}\b/g, '')
    .replace(/[#*]+\d+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return candidate.slice(0, 60);
}

export async function fetchAiConfig(): Promise<{
  enabled: boolean;
  model: string | null;
}> {
  try {
    if (typeof fetch !== 'function') {
      return { enabled: false, model: null };
    }
    const res = await fetch('/api/ai/config', { method: 'GET' });
    if (!res || !res.ok) {
      return { enabled: false, model: null };
    }
    const data = (await res.json().catch(() => null)) as
      | { enabled?: unknown; model?: unknown }
      | null;
    if (!data || typeof data.enabled !== 'boolean') {
      return { enabled: false, model: null };
    }
    return {
      enabled: data.enabled,
      model: typeof data.model === 'string' ? data.model : null,
    };
  } catch {
    return { enabled: false, model: null };
  }
}

export function matchLocalCategoryRule(
  tx: Pick<Transaction, 'merchant' | 'originalStatement'>,
  rules: CategoryRule[],
  activeCategoryMap: Map<string, Category>,
): AiCategorizationOutcome | null {
  const merchantLower = tx.merchant.toLowerCase();
  const statementLower = tx.originalStatement.toLowerCase();

  for (const rule of rules) {
    if (rule.isDeleted || !rule.isActive) continue;
    if (!activeCategoryMap.has(rule.categoryId)) continue;
    const pat = rule.pattern.trim().toLowerCase();
    if (!pat) continue;

    const mMatch =
      (rule.matchField === 'merchant' || rule.matchField === 'both') &&
      merchantLower.includes(pat);
    const sMatch =
      (rule.matchField === 'originalStatement' || rule.matchField === 'both') &&
      statementLower.includes(pat);

    if (mMatch || sMatch) {
      const cat = activeCategoryMap.get(rule.categoryId);
      return {
        categoryId: rule.categoryId,
        ...(rule.cleanMerchant?.trim()
          ? { cleanMerchant: rule.cleanMerchant.trim() }
          : {}),
        pattern: rule.pattern.trim(),
        confidence: 1,
        reason: `Matched local rule "${rule.pattern.trim()}" → ${cat?.name ?? 'Category'}`,
        source: 'rule',
      };
    }
  }
  return null;
}

export interface ReviewedHistoryEntry {
  categoryId: string;
  confidence: number;
  matchCount: number;
}

export function buildReviewedHistoryIndex(
  transactions: Transaction[],
  activeCategoryMap: Map<string, Category>,
): Map<string, ReviewedHistoryEntry> {
  const countsByKey = new Map<string, Map<string, number>>();

  for (const tx of transactions) {
    if (tx.isDeleted || !tx.reviewed) continue;
    const cat = activeCategoryMap.get(tx.categoryId);
    if (!cat) continue;
    const effType = getEffectiveTransactionType(tx, cat);
    if (effType === 'transfer') continue;

    const merchantKey = normalizeMerchantKey(tx.merchant, tx.originalStatement);
    if (!merchantKey) continue;

    const key = `${effType}::${merchantKey}`;
    let catCounts = countsByKey.get(key);
    if (!catCounts) {
      catCounts = new Map<string, number>();
      countsByKey.set(key, catCounts);
    }
    catCounts.set(tx.categoryId, (catCounts.get(tx.categoryId) ?? 0) + 1);
  }

  const index = new Map<string, ReviewedHistoryEntry>();
  for (const [key, catCounts] of countsByKey.entries()) {
    let total = 0;
    let topCatId = '';
    let topCount = 0;
    for (const [catId, count] of catCounts.entries()) {
      total += count;
      if (count > topCount) {
        topCatId = catId;
        topCount = count;
      }
    }
    if (total >= HISTORY_MIN_MATCHES && topCatId) {
      const agreement = topCount / total;
      if (agreement >= HISTORY_MIN_AGREEMENT) {
        const confidence = Math.min(0.95, 0.85 + agreement * 0.1);
        index.set(key, {
          categoryId: topCatId,
          confidence: Math.round(confidence * 100) / 100,
          matchCount: total,
        });
      }
    }
  }
  return index;
}

export async function categorizeTransactionsWithAgent(params: {
  candidates: Transaction[];
  allTransactions: Transaction[];
  categories: Category[];
  categoryRules: CategoryRule[];
  currency: string;
  aiEnabled: boolean;
  aiModel?: string | null;
}): Promise<{
  suggestionsByTxId: Map<string, AiCategorizationOutcome>;
  stats: CategorizeAgentStats;
}> {
  const {
    candidates,
    allTransactions,
    categories,
    categoryRules,
    currency,
    aiEnabled,
    aiModel,
  } = params;

  const activeCategories = categories.filter((c) => !c.isDeleted);
  const activeCategoryMap = new Map(activeCategories.map((c) => [c.id, c]));
  const suggestionsByTxId = new Map<string, AiCategorizationOutcome>();

  const stats: CategorizeAgentStats = {
    totalEvaluated: 0,
    matchedByRule: 0,
    matchedByHistory: 0,
    matchedByAi: 0,
    aiBatchRequests: 0,
    aiUniqueMerchantsSent: 0,
    aiError: null,
  };

  if (candidates.length === 0 || activeCategories.length === 0) {
    return { suggestionsByTxId, stats };
  }

  const historyIndex = buildReviewedHistoryIndex(allTransactions, activeCategoryMap);
  const remainingForAi: Transaction[] = [];

  for (const tx of candidates) {
    if (tx.isDeleted) continue;
    const currentCat = activeCategoryMap.get(tx.categoryId);
    const effType = getEffectiveTransactionType(tx, currentCat);
    if (effType === 'transfer') continue;

    stats.totalEvaluated += 1;

    // Stage 1: Local category rules ($0)
    const ruleHit = matchLocalCategoryRule(tx, categoryRules, activeCategoryMap);
    if (ruleHit) {
      suggestionsByTxId.set(tx.id, ruleHit);
      stats.matchedByRule += 1;
      continue;
    }

    // Stage 2: Reviewed history memory ($0)
    const merchantKey = normalizeMerchantKey(tx.merchant, tx.originalStatement);
    if (merchantKey) {
      const historyHit = historyIndex.get(`${effType}::${merchantKey}`);
      if (historyHit) {
        const cat = activeCategoryMap.get(historyHit.categoryId);
        suggestionsByTxId.set(tx.id, {
          categoryId: historyHit.categoryId,
          pattern: suggestRulePattern(tx.merchant, tx.originalStatement),
          confidence: historyHit.confidence,
          reason: `Consistent with ${historyHit.matchCount} reviewed transactions → ${cat?.name ?? 'Category'}`,
          source: 'history',
        });
        stats.matchedByHistory += 1;
        continue;
      }
    }

    remainingForAi.push(tx);
  }

  if (!aiEnabled || remainingForAi.length === 0 || typeof fetch !== 'function') {
    return { suggestionsByTxId, stats };
  }

  // Stage 3: Deduplicate remaining merchants and call /api/ai/categorize in batches
  const dedupedGroups = new Map<
    string,
    {
      key: string;
      merchant: string;
      originalStatement: string;
      amount: number;
      type: 'debit' | 'credit';
      currentCategoryName: string;
      txIds: string[];
    }
  >();

  for (const tx of remainingForAi) {
    const type: 'debit' | 'credit' = tx.type === 'credit' ? 'credit' : 'debit';
    const mKey = normalizeMerchantKey(tx.merchant, tx.originalStatement);
    const sKey = normalizeMerchantKey(tx.originalStatement, '');
    const groupKey = `${type}::${mKey}::${sKey}`;

    const existing = dedupedGroups.get(groupKey);
    if (existing) {
      existing.txIds.push(tx.id);
    } else {
      dedupedGroups.set(groupKey, {
        key: groupKey,
        merchant: maskSensitiveDigits(tx.merchant),
        originalStatement: maskSensitiveDigits(tx.originalStatement),
        amount: tx.amount,
        type,
        currentCategoryName: activeCategoryMap.get(tx.categoryId)?.name ?? '',
        txIds: [tx.id],
      });
    }
  }

  const allGroups = Array.from(dedupedGroups.values());
  stats.aiUniqueMerchantsSent = allGroups.length;

  const payloadCategories = activeCategories
    .filter((c) => c.type !== 'transfer')
    .map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      budgetGroup: c.budgetGroup,
    }));

  if (payloadCategories.length === 0) {
    return { suggestionsByTxId, stats };
  }

  for (let i = 0; i < allGroups.length; i += AI_CLIENT_BATCH_SIZE) {
    const chunk = allGroups.slice(i, i + AI_CLIENT_BATCH_SIZE);
    stats.aiBatchRequests += 1;

    try {
      const response = await fetch('/api/ai/categorize', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          currency,
          categories: payloadCategories,
          items: chunk.map((g) => ({
            key: g.key,
            merchant: g.merchant,
            originalStatement: g.originalStatement,
            amount: g.amount,
            type: g.type,
            currentCategoryName: g.currentCategoryName,
          })),
        }),
      });

      if (!response || !response.ok) {
        const errJson = (await response?.json().catch(() => null)) as
          | { message?: string; error?: string }
          | null;
        stats.aiError =
          errJson?.message || errJson?.error || `AI request failed (${response?.status ?? 'network'})`;
        continue;
      }

      const data = (await response.json().catch(() => null)) as {
        model?: string;
        results?: Array<{
          key: string;
          categoryId: string;
          cleanMerchant?: string;
          pattern?: string;
          confidence: number;
          reason: string;
        }>;
      } | null;

      if (!data || !Array.isArray(data.results)) continue;

      const byKey = new Map(chunk.map((g) => [g.key, g]));
      for (const resItem of data.results) {
        if (!activeCategoryMap.has(resItem.categoryId)) continue;
        const group = byKey.get(resItem.key);
        if (!group) continue;
        const outcome: AiCategorizationOutcome = {
          categoryId: resItem.categoryId,
          ...(resItem.cleanMerchant ? { cleanMerchant: resItem.cleanMerchant } : {}),
          ...(resItem.pattern ? { pattern: resItem.pattern } : {}),
          confidence: resItem.confidence,
          reason: resItem.reason || 'Categorized by Gemini AI',
          source: 'ai',
          model: data.model || aiModel || undefined,
        };
        for (const txId of group.txIds) {
          suggestionsByTxId.set(txId, outcome);
          stats.matchedByAi += 1;
        }
      }
    } catch (err) {
      stats.aiError =
        err instanceof Error ? err.message : 'Network error calling AI categorizer';
    }
  }

  return { suggestionsByTxId, stats };
}
