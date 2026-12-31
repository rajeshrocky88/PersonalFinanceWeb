import { getAiRuntimeConfig } from './aiCategorizer.mjs';

export const COPILOT_MAX_BODY_BYTES = 128 * 1024;
const MAX_QUESTION_LEN = 600;
const MAX_HISTORY_TURNS = 6;

function clampString(val, maxLen) {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

export function sanitizeCopilotRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Request body must be a JSON object.');
  }

  const question = clampString(body.question, MAX_QUESTION_LEN);
  if (!question) {
    throw new Error('A question is required.');
  }

  const history = [];
  if (Array.isArray(body.history)) {
    const recent = body.history.slice(-MAX_HISTORY_TURNS);
    for (const turn of recent) {
      if (!turn || typeof turn !== 'object') continue;
      const role = turn.role === 'assistant' ? 'assistant' : 'user';
      const text = clampString(turn.text, MAX_QUESTION_LEN);
      if (!text) continue;
      history.push({ role, text });
    }
  }

  if (!body.context || typeof body.context !== 'object' || Array.isArray(body.context)) {
    throw new Error('Financial context object is required.');
  }

  return {
    question,
    history,
    context: body.context,
  };
}

export function buildGeminiCopilotPayload(input) {
  const systemText = [
    'You are Personal Finance Copilot, a precise financial assistant.',
    'Answer strictly using the verified numbers in the provided JSON financial context.',
    'Rules:',
    '- NEVER invent, estimate, or alter dollar/currency figures not present in the context.',
    '- Format currency values cleanly matching the context currency (e.g., $1,234.56 or ₹1,23,456.00).',
    '- If the context does not contain enough data to answer, say so clearly and explain what is missing.',
    '- Keep answers concise, structured, and easy to scan (short paragraphs or bullet points).',
    '- Populate "highlights" with 2 to 4 key metric chips summarizing the answer.',
    '- Populate "chart" (with >= 2 data points) whenever comparing months, categories, or trends (such as 6-month grocery spending or MoM drivers). Otherwise set chart to null.',
    '- Populate "drillDown" ONLY using valid categoryId values from context.categories when a matching Transactions filter helps the user inspect the underlying rows. Otherwise set drillDown to null.',
    '- Suggest 2 to 3 helpful, concise "followUps" questions the user might ask next.',
  ].join('\n');

  const contents = [];
  for (const turn of input.history || []) {
    contents.push({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: turn.text }],
    });
  }

  contents.push({
    role: 'user',
    parts: [
      {
        text: `Financial Context (JSON):\n${JSON.stringify(input.context)}\n\nUser Question: ${input.question}`,
      },
    ],
  });

  return {
    systemInstruction: {
      parts: [{ text: systemText }],
    },
    contents,
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          answer: { type: 'STRING' },
          highlights: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                label: { type: 'STRING' },
                value: { type: 'STRING' },
                tone: {
                  type: 'STRING',
                  enum: ['neutral', 'positive', 'negative', 'warning'],
                },
              },
              required: ['label', 'value', 'tone'],
            },
          },
          chart: {
            type: 'OBJECT',
            nullable: true,
            properties: {
              title: { type: 'STRING' },
              data: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    label: { type: 'STRING' },
                    value: { type: 'NUMBER' },
                  },
                  required: ['label', 'value'],
                },
              },
            },
            required: ['title', 'data'],
          },
          drillDown: {
            type: 'OBJECT',
            nullable: true,
            properties: {
              label: { type: 'STRING' },
              month: { type: 'STRING' },
              startDate: { type: 'STRING' },
              endDate: { type: 'STRING' },
              categoryId: { type: 'STRING' },
              type: {
                type: 'STRING',
                enum: ['debit', 'credit', 'transfer'],
              },
              q: { type: 'STRING' },
            },
            required: ['label'],
          },
          followUps: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
        },
        required: ['answer', 'highlights', 'followUps'],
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

const VALID_TONES = new Set(['neutral', 'positive', 'negative', 'warning']);
const VALID_TX_TYPES = new Set(['debit', 'credit', 'transfer']);

export function validateGeminiCopilotResponse(rawText, validCategoryIds) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    return {
      answer: 'I could not generate an answer right now. Please try again.',
      highlights: [],
      chart: null,
      drillDown: null,
      followUps: [],
    };
  }

  const catSet =
    validCategoryIds instanceof Set ? validCategoryIds : new Set(validCategoryIds || []);

  let parsed = null;
  try {
    parsed = JSON.parse(stripMarkdownJsonFences(trimmed));
  } catch {
    return {
      answer: trimmed,
      highlights: [],
      chart: null,
      drillDown: null,
      followUps: [],
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      answer: trimmed,
      highlights: [],
      chart: null,
      drillDown: null,
      followUps: [],
    };
  }

  const answer =
    typeof parsed.answer === 'string' && parsed.answer.trim()
      ? parsed.answer.trim()
      : 'No answer returned.';

  const highlights = [];
  if (Array.isArray(parsed.highlights)) {
    for (const h of parsed.highlights.slice(0, 4)) {
      if (!h || typeof h !== 'object') continue;
      const label = clampString(h.label, 48);
      const value = clampString(h.value, 48);
      if (!label || !value) continue;
      const tone = VALID_TONES.has(h.tone) ? h.tone : 'neutral';
      highlights.push({ label, value, tone });
    }
  }

  let chart = null;
  if (parsed.chart && typeof parsed.chart === 'object' && Array.isArray(parsed.chart.data)) {
    const points = [];
    for (const pt of parsed.chart.data.slice(0, 12)) {
      if (!pt || typeof pt !== 'object') continue;
      const label = clampString(pt.label, 32);
      const value = Number(pt.value);
      if (!label || !Number.isFinite(value)) continue;
      points.push({ label, value: Math.round(value * 100) / 100 });
    }
    if (points.length >= 2) {
      chart = {
        title: clampString(parsed.chart.title, 80) || 'Comparison',
        data: points,
      };
    }
  }

  let drillDown = null;
  if (parsed.drillDown && typeof parsed.drillDown === 'object') {
    const label = clampString(parsed.drillDown.label, 64) || 'View matching transactions';
    const candidate = { label };
    if (
      typeof parsed.drillDown.month === 'string' &&
      /^\d{4}-\d{2}$/.test(parsed.drillDown.month.trim())
    ) {
      candidate.month = parsed.drillDown.month.trim();
    }
    if (
      typeof parsed.drillDown.startDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(parsed.drillDown.startDate.trim())
    ) {
      candidate.startDate = parsed.drillDown.startDate.trim();
    }
    if (
      typeof parsed.drillDown.endDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(parsed.drillDown.endDate.trim())
    ) {
      candidate.endDate = parsed.drillDown.endDate.trim();
    }
    if (
      typeof parsed.drillDown.categoryId === 'string' &&
      catSet.has(parsed.drillDown.categoryId.trim())
    ) {
      candidate.categoryId = parsed.drillDown.categoryId.trim();
    }
    if (
      typeof parsed.drillDown.type === 'string' &&
      VALID_TX_TYPES.has(parsed.drillDown.type.trim())
    ) {
      candidate.type = parsed.drillDown.type.trim();
    }
    if (typeof parsed.drillDown.q === 'string' && parsed.drillDown.q.trim()) {
      candidate.q = clampString(parsed.drillDown.q, 60);
    }

    if (
      candidate.month ||
      (candidate.startDate && candidate.endDate) ||
      candidate.categoryId ||
      candidate.type ||
      candidate.q
    ) {
      drillDown = candidate;
    }
  }

  const followUps = [];
  if (Array.isArray(parsed.followUps)) {
    for (const f of parsed.followUps.slice(0, 3)) {
      const clean = clampString(f, 100);
      if (clean) followUps.push(clean);
    }
  }

  return {
    answer,
    highlights,
    chart,
    drillDown,
    followUps,
  };
}

export async function askFinanceCopilot(input, options = {}) {
  const config = getAiRuntimeConfig(options.env ?? process.env);
  if (!config.enabled || !config.apiKey) {
    throw new Error('ai_not_configured');
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const payload = buildGeminiCopilotPayload(input);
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

  const categories = Array.isArray(input.context?.categories) ? input.context.categories : [];
  const validCategoryIds = new Set(
    categories
      .map((c) => (c && typeof c.id === 'string' ? c.id : ''))
      .filter(Boolean),
  );

  const result = validateGeminiCopilotResponse(candidateText || '', validCategoryIds);
  return {
    model: config.model,
    ...result,
  };
}
