export interface RefreshSessionPayload {
  refreshToken: string;
  createdAt: number;
}

export function deriveKey(secret: string): Buffer;
export function sealRefreshSession(payload: RefreshSessionPayload, secret: string): string;
export function unsealRefreshSession(token: string, secret: string): RefreshSessionPayload | null;
