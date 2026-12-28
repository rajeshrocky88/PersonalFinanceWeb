export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const MAX_AI_BATCH_ITEMS = 50;
const MAX_CATEGORIES = 200;

export function getAiRuntimeConfig(env = process.env) {
  const apiKey = typeof env.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '';
  const rawModel = typeof env.GEMINI_MODEL === 'string' ? env.GEMINI_MODEL.trim() : '';
  const model = rawModel || DEFAULT_GEMINI_MODEL;
  return {
    enabled: Boolean(apiKey),
    model,
    apiKey,
  };
}

function clampString(val, maxLen) {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

export function sanitizeCategorizeRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Request body must be a JSON object.');
  }

  const currency = clampString(body.currency, 12) || 'USD';

  if (!Array.isArray(body.categories) || body.categories.length === 0) {
    throw new Error('At least one category is required.');
  }
  if (body.categories.length > MAX_CATEGORIES) {
    throw new Error(`Too many categories (max ${MAX_CATEGORIES}).`);
  }

  const categories = [];
  const seenCatIds = new Set();
  for (const rawCat of body.categories) {
    if (!rawCat || typeof rawCat !== 'object') continue;
    const id = clampString(rawCat.id, 100);
    const name = clampString(rawCat.name, 100);
    if (!id || !name || seenCatIds.has(id)) continue;
    seenCatIds.add(id);
    const type =
      rawCat.type === 'income' || rawCat.type === 'transfer' || rawCat.type === 'expense'
        ? rawCat.type
        : 'expense';
    const budgetGroup =
      rawCat.budgetGroup === 'fixed' ||
      rawCat.budgetGroup === 'flexible' ||
      rawCat.budgetGroup === 'non_monthly'
        ? rawCat.budgetGroup
        : 'flexible';
    categories.push({ id, name, type, budgetGroup });
  }

  if (categories.length === 0) {
    throw new Error('No valid categories provided.');
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new Error('At least one transaction item is required.');
  }
  if (body.items.length > MAX_AI_BATCH_ITEMS) {
    throw new Error(`Too many items in batch (max ${MAX_AI_BATCH_ITEMS}).`);
  }

  const items = [];
  const seenKeys = new Set();
  for (const rawItem of body.items) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const key = clampString(rawItem.key, 200);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);

    const merchant = clampString(rawItem.merchant, 200);
    const originalStatement = clampString(rawItem.originalStatement, 300);
    if (!merchant && !originalStatement) continue;

    const amountNum = Number(rawItem.amount);
    const amount = Number.isFinite(amountNum) && amountNum >= 0 ? Math.round(amountNum * 100) / 100 : 0;
    const type = rawItem.type === 'credit' ? 'credit' : 'debit';
    const currentCategoryName = clampString(rawItem.currentCategoryName, 100);

    items.push({
      key,
      merchant,
      originalStatement,
      amount,
      type,
      currentCategoryName,
    });
  }

  if (items.length === 0) {
    throw new Error('No valid transaction items provided.');
  }

  return { currency, categories, items };
}

export function buildGeminiCategorizePayload(input) {
  const promptText = [
    'You are a personal finance transaction categorization assistant.',
    'For each transaction item, pick the single best categoryId strictly from the provided categories list.',
    'Rules:',
    '- Match transaction direction: use expense categories for "debit" items and income categories for "credit" items whenever available. Never invent a categoryId.',
    '- Return a clean, human-readable merchant name (cleanMerchant) without store numbers, branch IDs, or card digits.',
    '- Return a short, uppercase/clean reusable substring pattern (pattern) suitable for future merchant matching (strip store numbers, dates, and trailing codes).',
    '- Return confidence between 0 and 1 (use >= 0.85 when clearly certain, 0.5-0.74 when ambiguous, < 0.5 when guessing).',
    '- Return a concise reason (<= 80 chars).',
    '',
    `Currency: ${input.currency}`,
    `Categories: ${JSON.stringify(input.categories)}`,
    `Transactions: ${JSON.stringify(input.items)}`,
  ].join('\n');

  return {
    contents: [
      {
        role: 'user',
        parts: [{ text: promptText }],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          results: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                key: { type: 'STRING' },
                categoryId: { type: 'STRING' },
                cleanMerchant: { type: 'STRING' },
                pattern: { type: 'STRING' },
                confidence: { type: 'NUMBER' },
                reason: { type: 'STRING' },
              },
              required: ['key', 'categoryId', 'confidence', 'reason'],
            },
          },
        },
        required: ['results'],
      },
    },
  };
}

function stripMarkdownJsonFences(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed.startsWith('```')) return trimmed;
  return trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}

export function validateGeminiCategorizeResponse(rawText, validCategoryIds, validItemKeys) {
  if (typeof rawText !== 'string' || !rawText.trim()) return [];
  const catSet = validCategoryIds instanceof Set ? validCategoryIds : new Set(validCategoryIds);
  const keySet = validItemKeys instanceof Set ? validItemKeys : new Set(validItemKeys);

  let parsed;
  try {
    parsed = JSON.parse(stripMarkdownJsonFences(rawText));
  } catch {
    return [];
  }

  const rawResults = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray(parsed.results)
      ? parsed.results
      : [];

  const validated = [];
  const seenKeys = new Set();

  for (const row of rawResults) {
    if (!row || typeof row !== 'object') continue;
    const key = typeof row.key === 'string' ? row.key.trim() : '';
    const categoryId = typeof row.categoryId === 'string' ? row.categoryId.trim() : '';
    if (!key || !keySet.has(key) || seenKeys.has(key)) continue;
    if (!categoryId || !catSet.has(categoryId)) continue;

    const rawConf = Number(row.confidence);
    const confidence = Number.isFinite(rawConf) ? Math.min(1, Math.max(0, rawConf)) : 0;
    const cleanMerchant = clampString(row.cleanMerchant, 80);
    const pattern = clampString(row.pattern, 60);
    const reason = clampString(row.reason, 80);

    seenKeys.add(key);
    validated.push({
      key,
      categoryId,
      ...(cleanMerchant ? { cleanMerchant } : {}),
      ...(pattern ? { pattern } : {}),
      confidence,
      reason,
    });
  }

  return validated;
}

export async function categorizeWithGemini(input, options = {}) {
  const config = getAiRuntimeConfig(options.env ?? process.env);
  if (!config.enabled || !config.apiKey) {
    throw new Error('ai_not_configured');
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const payload = buildGeminiCategorizePayload(input);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`;

  const response = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': config.apiKey,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    const detail = errBody?.error?.message || `Gemini API returned HTTP ${response.status}`;
    throw new Error(detail);
  }

  const data = await response.json().catch(() => null);
  const candidateText = data?.candidates?.[0]?.content?.parts
    ?.map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();

  const validCategoryIds = new Set(input.categories.map((c) => c.id));
  const validItemKeys = new Set(input.items.map((i) => i.key));
  const results = validateGeminiCategorizeResponse(
    candidateText || '',
    validCategoryIds,
    validItemKeys,
  );

  return {
    model: config.model,
    results,
  };
}
