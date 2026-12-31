export const DEFAULT_GEMINI_MODEL: string;
export const DEFAULT_GEMINI_FALLBACK_MODELS: string[];
export const MAX_AI_BATCH_ITEMS: number;

export interface AiRuntimeConfig {
  enabled: boolean;
  model: string;
  models: string[];
  apiKey: string;
}

export interface SanitizedCategorizeCategory {
  id: string;
  name: string;
  type: 'expense' | 'income' | 'transfer';
  budgetGroup: 'fixed' | 'flexible' | 'non_monthly';
}

export interface SanitizedCategorizeItem {
  key: string;
  merchant: string;
  originalStatement: string;
  amount: number;
  type: 'debit' | 'credit';
  currentCategoryName: string;
}

export interface SanitizedCategorizeRequest {
  currency: string;
  categories: SanitizedCategorizeCategory[];
  items: SanitizedCategorizeItem[];
}

export interface ValidatedAiCategorizeResult {
  key: string;
  categoryId: string;
  cleanMerchant?: string;
  pattern?: string;
  confidence: number;
  reason: string;
}

export function getAiRuntimeConfig(env?: Record<string, string | undefined>): AiRuntimeConfig;
export function sanitizeCategorizeRequest(body: unknown): SanitizedCategorizeRequest;
export function buildGeminiCategorizePayload(input: SanitizedCategorizeRequest): Record<string, unknown>;
export function validateGeminiCategorizeResponse(
  rawText: string,
  validCategoryIds: Set<string> | string[],
  validItemKeys: Set<string> | string[],
): ValidatedAiCategorizeResult[];
export function callGeminiGenerateContent(params: {
  payload: Record<string, unknown>;
  config: AiRuntimeConfig;
  fetchImpl?: typeof fetch;
  retryDelayMs?: number;
  timeoutMs?: number;
}): Promise<{ model: string; data: unknown }>;
export function categorizeWithGemini(
  input: SanitizedCategorizeRequest,
  options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
    retryDelayMs?: number;
    timeoutMs?: number;
  },
): Promise<{
  model: string;
  results: ValidatedAiCategorizeResult[];
}>;
