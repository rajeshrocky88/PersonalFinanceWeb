export const COPILOT_MAX_BODY_BYTES: number;

export interface CopilotTurnInput {
  role: 'user' | 'assistant';
  text: string;
}

export interface SanitizedCopilotRequest {
  question: string;
  history: CopilotTurnInput[];
  context: Record<string, unknown>;
}

export interface ValidatedCopilotResponse {
  answer: string;
  highlights: Array<{
    label: string;
    value: string;
    tone: 'neutral' | 'positive' | 'negative' | 'warning';
  }>;
  chart: {
    title: string;
    data: Array<{ label: string; value: number }>;
  } | null;
  drillDown: {
    label: string;
    month?: string;
    startDate?: string;
    endDate?: string;
    categoryId?: string;
    type?: 'debit' | 'credit' | 'transfer';
    q?: string;
  } | null;
  followUps: string[];
}

export function sanitizeCopilotRequest(body: unknown): SanitizedCopilotRequest;
export function buildGeminiCopilotPayload(input: SanitizedCopilotRequest): Record<string, unknown>;
export function validateGeminiCopilotResponse(
  rawText: string,
  validCategoryIds: Set<string> | string[],
): ValidatedCopilotResponse;
export function askFinanceCopilot(
  input: SanitizedCopilotRequest,
  options?: {
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
    retryDelayMs?: number;
    timeoutMs?: number;
  },
): Promise<ValidatedCopilotResponse & { model: string }>;
