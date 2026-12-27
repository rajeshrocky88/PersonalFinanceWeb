export interface RefreshSessionPayload {
  refreshToken: string;
  createdAt: number;
  userSub?: string;
  userEmail?: string;
}

export interface ExchangeRefreshResolution {
  action: 'seal' | 'clear' | 'none';
  session: RefreshSessionPayload | null;
}

export function deriveKey(secret: string): Buffer;
export function sealRefreshSession(payload: RefreshSessionPayload, secret: string): string;
export function unsealRefreshSession(token: string, secret: string): RefreshSessionPayload | null;
export function decodeJwtPayload(jwt: string): Record<string, unknown> | null;
export function resolveExchangeRefreshSession(input: {
  existingSession: RefreshSessionPayload | null;
  newRefreshToken?: string | null;
  userSub?: string | null;
  userEmail?: string | null;
}): ExchangeRefreshResolution;
