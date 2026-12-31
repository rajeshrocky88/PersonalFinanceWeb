import {
  createEmptyDatabase,
  FinanceDatabase,
  financeDatabaseSchema,
  MobileCatalog,
  MobileTransactionsInbox,
  mobileTransactionsInboxSchema,
  ProfilesRegistry,
  profilesRegistrySchema,
} from '@/types/finance';

export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_SCOPE = `${DRIVE_FILE_SCOPE} openid email profile`;
const FOLDER_NAME = 'PersonalFinanceApp';
const DATA_FILE_NAME = 'finance_data.json';
export const PROFILES_FILE_NAME = 'profiles.json';
const BACKUPS_FOLDER_NAME = 'backups';
export const MOBILE_INBOX_FILE_NAME = 'mobile_transactions.json';
const MOBILE_INBOX_ALT_NAME = 'mobile_transaction.json';
export const MOBILE_CATALOG_FILE_NAME = 'mobile_catalog.json';
const CLIENT_ID_STORAGE_KEY = 'gf_google_client_id';
const TOKEN_SESSION_STORAGE_KEY = 'gf_google_token_session';

export interface StoredTokenSession {
  accessToken: string;
  expiresAt: number;
  userEmail?: string | null;
}

export function isTokenValid(
  accessToken: string | null | undefined,
  expiresAt: number | null | undefined,
): boolean {
  if (!accessToken) return false;
  if (expiresAt && Date.now() >= expiresAt) return false;
  return true;
}

let inMemoryTokenSession: StoredTokenSession | null = null;

function scrubLegacyTokenStorage(): void {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.removeItem === 'function') {
      localStorage.removeItem(TOKEN_SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
  try {
    if (typeof sessionStorage !== 'undefined' && typeof sessionStorage.removeItem === 'function') {
      sessionStorage.removeItem(TOKEN_SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function saveTokenSession(session: StoredTokenSession): void {
  inMemoryTokenSession = {
    accessToken: session.accessToken,
    expiresAt: session.expiresAt,
    userEmail: session.userEmail ?? null,
  };
  // Never persist bearer access tokens in Web Storage (PF-08); remove any legacy entries.
  scrubLegacyTokenStorage();
}

export function loadTokenSession(): StoredTokenSession | null {
  scrubLegacyTokenStorage();
  if (!inMemoryTokenSession) return null;
  if (!isTokenValid(inMemoryTokenSession.accessToken, inMemoryTokenSession.expiresAt)) {
    inMemoryTokenSession = null;
    return null;
  }
  return { ...inMemoryTokenSession };
}

export function clearTokenSession(): void {
  inMemoryTokenSession = null;
  scrubLegacyTokenStorage();
}

const PLACEHOLDER_CLIENT_IDS = new Set([
  'your-client-id.apps.googleusercontent.com',
  '1234567890-abc.apps.googleusercontent.com',
  '1234567890-abcdef.apps.googleusercontent.com',
]);

const CLIENT_ID_PATTERN = /^\d+-[a-z0-9_.-]+\.apps\.googleusercontent\.com$/i;

/**
 * Cleans common copy-paste artifacts from Google Cloud Console, `.env` lines,
 * or downloaded `client_secret_*.json` files.
 */
export function normalizeClientIdInput(raw: string): {
  clientId: string;
  warning?: string;
} {
  let cleaned = raw.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!cleaned) return { clientId: '' };

  // Handle full JSON credential file paste
  if (cleaned.startsWith('{')) {
    try {
      const parsed = JSON.parse(cleaned) as {
        web?: { client_id?: string };
        installed?: { client_id?: string };
        client_id?: string;
      };
      if (parsed.installed?.client_id) {
        return {
          clientId: parsed.installed.client_id.trim(),
          warning:
            'This JSON is for a Desktop ("installed") OAuth client. Browser sign-in requires a "Web application" OAuth Client ID.',
        };
      }
      const extracted = parsed.web?.client_id ?? parsed.client_id;
      if (extracted) {
        cleaned = extracted.trim();
      }
    } catch {
      // Fall through to normal string cleanup
    }
  }

  // Strip accidental `VITE_GOOGLE_CLIENT_ID=` prefix
  cleaned = cleaned.replace(/^(export\s+)?VITE_GOOGLE_CLIENT_ID\s*=\s*/i, '').trim();

  // Strip wrapping single or double quotes and internal whitespace
  cleaned = cleaned.replace(/^['"]+|['"]+$/g, '').replace(/\s+/g, '');

  return { clientId: cleaned };
}

export function validateGoogleClientId(rawClientId: string): {
  valid: boolean;
  clientId: string;
  error?: string;
} {
  const { clientId, warning } = normalizeClientIdInput(rawClientId);
  if (!clientId) {
    return {
      valid: false,
      clientId: '',
      error: 'Google OAuth Client ID is empty.',
    };
  }
  if (warning) {
    return { valid: false, clientId, error: warning };
  }
  if (PLACEHOLDER_CLIENT_IDS.has(clientId.toLowerCase())) {
    return {
      valid: false,
      clientId,
      error:
        'Placeholder Client ID detected. Replace it with your real Web OAuth Client ID from Google Cloud Console.',
    };
  }
  if (/^GOCSPX-/i.test(clientId)) {
    return {
      valid: false,
      clientId,
      error:
        'That is a Client Secret (GOCSPX-...). Paste the OAuth Client ID ending in .apps.googleusercontent.com instead.',
    };
  }
  if (!clientId.toLowerCase().endsWith('.apps.googleusercontent.com')) {
    return {
      valid: false,
      clientId,
      error:
        'Client ID must end with ".apps.googleusercontent.com" (e.g. 123456789-abc.apps.googleusercontent.com).',
    };
  }
  if (!CLIENT_ID_PATTERN.test(clientId)) {
    return {
      valid: false,
      clientId,
      error:
        'Invalid Client ID format. Expected "<project-number>-<id>.apps.googleusercontent.com" with no spaces or quotes.',
    };
  }
  return { valid: true, clientId };
}

export interface GoogleUserProfile {
  email: string;
  name: string;
  picture?: string;
}

export class DriveAuthError extends Error {
  constructor(message = 'Google Drive session expired. Please reconnect.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export class DriveNotFoundError extends Error {
  constructor(message = 'Google Drive data file was not found or was deleted.') {
    super(message);
    this.name = 'DriveNotFoundError';
  }
}

export class DriveConflictError extends Error {
  constructor(message = 'Google Drive file was updated by another device.') {
    super(message);
    this.name = 'DriveConflictError';
  }
}

export class DriveScopeError extends Error {
  constructor(
    message = 'Google Drive access was not granted. Click "Sign in with Google" again and check the box to allow Personal Finance to access its Google Drive file.',
  ) {
    super(message);
    this.name = 'DriveScopeError';
  }
}

export type OAuthPrompt = '' | 'consent' | 'select_account' | 'select_account consent';

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: OAuthPrompt }) => void;
}

interface GoogleCodeResponse {
  code?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GoogleCodeClient {
  requestCode: () => void;
}

declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            hint?: string;
            include_granted_scopes?: boolean;
            callback: (resp: GoogleTokenResponse) => void;
            error_callback?: (err: { type: string; message?: string }) => void;
          }) => GoogleTokenClient;
          initCodeClient?: (config: {
            client_id: string;
            scope: string;
            ux_mode?: 'popup';
            select_account?: boolean;
            hint?: string;
            include_granted_scopes?: boolean;
            callback: (resp: GoogleCodeResponse) => void;
            error_callback?: (err: { type: string; message?: string }) => void;
          }) => GoogleCodeClient;
          hasGrantedAllScopes?: (
            tokenResponse: { scope?: string },
            firstScope: string,
            ...restScopes: string[]
          ) => boolean;
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

export function hasGrantedDriveScope(resp: { scope?: string }): boolean {
  if (typeof window !== 'undefined' && window.google?.accounts?.oauth2?.hasGrantedAllScopes) {
    try {
      return window.google.accounts.oauth2.hasGrantedAllScopes(resp, DRIVE_FILE_SCOPE);
    } catch {
      // fall through to manual scope string check
    }
  }
  if (typeof resp.scope === 'string') {
    return resp.scope.split(/\s+/).includes(DRIVE_FILE_SCOPE);
  }
  return true;
}

export function getClientIdSource(): {
  clientId: string;
  source: 'localStorage' | 'env' | 'none';
  envClientId: string;
} {
  const rawEnv = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? '';
  const normEnv = normalizeClientIdInput(rawEnv).clientId;
  const envClientId = PLACEHOLDER_CLIENT_IDS.has(normEnv.toLowerCase()) ? '' : normEnv;

  try {
    const rawOverride = localStorage.getItem(CLIENT_ID_STORAGE_KEY) ?? '';
    const normOverride = normalizeClientIdInput(rawOverride).clientId;
    if (normOverride && !PLACEHOLDER_CLIENT_IDS.has(normOverride.toLowerCase())) {
      return { clientId: normOverride, source: 'localStorage', envClientId };
    }
  } catch {
    // ignore
  }

  if (envClientId) {
    return { clientId: envClientId, source: 'env', envClientId };
  }
  return { clientId: '', source: 'none', envClientId: '' };
}

export function getConfiguredClientId(): string {
  return getClientIdSource().clientId;
}

export function setConfiguredClientId(clientId: string): string {
  const normalized = normalizeClientIdInput(clientId).clientId;
  try {
    if (normalized && !PLACEHOLDER_CLIENT_IDS.has(normalized.toLowerCase())) {
      localStorage.setItem(CLIENT_ID_STORAGE_KEY, normalized);
    } else {
      localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
  return normalized;
}

let gisLoadPromise: Promise<void> | null = null;
let cachedAuthConfig: { offlineRefreshEnabled: boolean; hasRefreshSession: boolean } = {
  offlineRefreshEnabled: false,
  hasRefreshSession: false,
};
let activeRefreshPromise: Promise<{
  accessToken: string;
  expiresAt: number;
  userEmail?: string | null;
} | null> | null = null;

export async function fetchAuthServerConfig(): Promise<{
  offlineRefreshEnabled: boolean;
  hasRefreshSession: boolean;
}> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return cachedAuthConfig;
  }
  try {
    const res = await fetch('/api/auth/config', {
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return cachedAuthConfig;
    const json = (await res.json()) as Partial<{
      offlineRefreshEnabled: boolean;
      hasRefreshSession: boolean;
    }>;
    cachedAuthConfig = {
      offlineRefreshEnabled: Boolean(json.offlineRefreshEnabled),
      hasRefreshSession: Boolean(json.hasRefreshSession),
    };
  } catch {
    // Standalone static / offline mode — keep default false
  }
  return cachedAuthConfig;
}

export async function refreshAccessTokenSilently(): Promise<{
  accessToken: string;
  expiresAt: number;
  userEmail?: string | null;
} | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
  if (activeRefreshPromise) return activeRefreshPromise;

  activeRefreshPromise = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
      if (!res.ok) {
        if (res.status === 401) {
          cachedAuthConfig.hasRefreshSession = false;
        }
        return null;
      }
      const json = (await res.json()) as {
        accessToken?: string;
        expiresAt?: number;
        userEmail?: string | null;
      };
      if (typeof json.accessToken !== 'string' || typeof json.expiresAt !== 'number') {
        return null;
      }
      cachedAuthConfig.offlineRefreshEnabled = true;
      cachedAuthConfig.hasRefreshSession = true;
      return {
        accessToken: json.accessToken,
        expiresAt: json.expiresAt,
        userEmail: typeof json.userEmail === 'string' ? json.userEmail : null,
      };
    } catch {
      return null;
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

export async function logoutServerSession(): Promise<void> {
  cachedAuthConfig.hasRefreshSession = false;
  if (typeof window === 'undefined' || typeof fetch !== 'function') return;
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
  } catch {
    // ignore
  }
}

function ensureGisLoaded(): Promise<void> {
  if (typeof window !== 'undefined' && window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (!gisLoadPromise) {
    gisLoadPromise = new Promise<void>((resolve, reject) => {
      if (typeof document === 'undefined') {
        gisLoadPromise = null;
        reject(new Error('DOM unavailable for Google Identity Services.'));
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => {
        gisLoadPromise = null;
        reject(new Error('Failed to load Google Identity Services script.'));
      };
      document.head.appendChild(script);
    });
  }
  return gisLoadPromise;
}

/**
 * Eagerly preloads the Google Identity Services script so `authenticate()` can
 * invoke `requestAccessToken()` synchronously inside the user's click gesture
 * without triggering browser popup blockers.
 */
export function preloadGis(): void {
  if (typeof window === 'undefined') return;
  void fetchAuthServerConfig();
  void ensureGisLoaded().catch(() => {
    // Ignore preload failures (e.g. offline mode); authenticate() will surface errors on click
  });
}

function requestCodeWithLoadedGis(
  clientId: string,
  prompt: OAuthPrompt,
  hint?: string,
): Promise<{ accessToken: string; expiresAt: number; hasRefreshSession?: boolean }> {
  return new Promise((resolve, reject) => {
    const initCodeClient = window.google?.accounts?.oauth2?.initCodeClient;
    if (!initCodeClient) {
      reject(new Error('Google Authorization Code client unavailable.'));
      return;
    }

    const codeClient = initCodeClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      ux_mode: 'popup',
      include_granted_scopes: true,
      select_account: prompt.includes('select_account'),
      ...(hint ? { hint } : {}),
      callback: (resp) => {
        if (resp.error || !resp.code) {
          reject(new Error(resp.error_description || resp.error || 'Authentication cancelled.'));
          return;
        }
        if (!hasGrantedDriveScope(resp)) {
          reject(new DriveScopeError());
          return;
        }
        void (async () => {
          try {
            const exchangeRes = await fetch('/api/auth/exchange', {
              method: 'POST',
              credentials: 'include',
              headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
              },
              body: JSON.stringify({ code: resp.code, clientId }),
            });
            const json = (await exchangeRes.json().catch(() => ({}))) as {
              accessToken?: string;
              expiresAt?: number;
              hasRefreshSession?: boolean;
              error?: string;
              message?: string;
            };
            if (!exchangeRes.ok || !json.accessToken || typeof json.expiresAt !== 'number') {
              if (exchangeRes.status === 403 && json.error === 'insufficient_scope') {
                reject(new DriveScopeError(json.message));
                return;
              }
              reject(new Error(json.message || json.error || 'Failed to complete Google sign-in.'));
              return;
            }
            cachedAuthConfig.hasRefreshSession = Boolean(json.hasRefreshSession);
            resolve({
              accessToken: json.accessToken,
              expiresAt: json.expiresAt,
              hasRefreshSession: Boolean(json.hasRefreshSession),
            });
          } catch (err) {
            reject(err instanceof Error ? err : new Error('Failed to complete Google sign-in.'));
          }
        })();
      },
      error_callback: (err) => {
        reject(new Error(err.message || `OAuth error: ${err.type}`));
      },
    });

    codeClient.requestCode();
  });
}

function requestTokenWithLoadedGis(
  clientId: string,
  prompt: OAuthPrompt,
  hint?: string,
): Promise<{ accessToken: string; expiresAt: number }> {
  return new Promise((resolve, reject) => {
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      reject(new Error('Google Identity Services unavailable.'));
      return;
    }

    const tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      include_granted_scopes: true,
      ...(hint ? { hint } : {}),
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Authentication cancelled.'));
          return;
        }
        if (!hasGrantedDriveScope(resp)) {
          reject(new DriveScopeError());
          return;
        }
        const expiresInMs = (resp.expires_in ?? 3600) * 1000;
        resolve({
          accessToken: resp.access_token,
          expiresAt: Date.now() + expiresInMs - 30_000,
        });
      },
      error_callback: (err) => {
        reject(new Error(err.message || `OAuth error: ${err.type}`));
      },
    });

    tokenClient.requestAccessToken({ prompt });
  });
}

/**
 * Authenticates the user via Google Identity Services (GIS) OAuth 2.0
 * using the minimal `drive.file` scope. Calls `requestAccessToken` synchronously
 * when GIS is preloaded so browsers never block the OAuth popup.
 */
export function authenticate(
  clientId = getConfiguredClientId(),
  prompt: OAuthPrompt = 'select_account',
  hint?: string,
): Promise<{ accessToken: string; expiresAt: number; hasRefreshSession?: boolean }> {
  const check = validateGoogleClientId(clientId);
  if (!check.valid) {
    return Promise.reject(
      new Error(
        check.error ??
          'Google OAuth Client ID is not configured. Add it in Settings or VITE_GOOGLE_CLIENT_ID.',
      ),
    );
  }
  if (typeof window !== 'undefined' && window.google?.accounts?.oauth2) {
    if (
      cachedAuthConfig.offlineRefreshEnabled &&
      typeof window.google.accounts.oauth2.initCodeClient === 'function'
    ) {
      return requestCodeWithLoadedGis(check.clientId, prompt, hint);
    }
    return requestTokenWithLoadedGis(check.clientId, prompt, hint);
  }
  return ensureGisLoaded()
    .then(() => fetchAuthServerConfig())
    .then((cfg) => {
      if (
        cfg.offlineRefreshEnabled &&
        typeof window.google?.accounts?.oauth2?.initCodeClient === 'function'
      ) {
        return requestCodeWithLoadedGis(check.clientId, prompt, hint);
      }
      return requestTokenWithLoadedGis(check.clientId, prompt, hint);
    });
}

export function signOut(accessToken?: string | null): void {
  clearTokenSession();
  void logoutServerSession();
  if (accessToken && window.google?.accounts?.oauth2) {
    try {
      window.google.accounts.oauth2.revoke(accessToken);
    } catch {
      // ignore
    }
  }
}

export async function fetchGoogleUserProfile(
  accessToken: string,
): Promise<GoogleUserProfile | null> {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      email?: string;
      name?: string;
      picture?: string;
    };
    if (!json.email) return null;
    return {
      email: json.email,
      name: json.name ?? json.email,
      picture: json.picture,
    };
  } catch {
    return null;
  }
}

async function driveFetch(
  url: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.headers ?? {}),
    },
  });
  if (res.status === 401) {
    throw new DriveAuthError();
  }
  if (res.status === 404) {
    throw new DriveNotFoundError();
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    if (
      res.status === 403 &&
      (body.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
        body.includes('insufficientPermissions') ||
        body.includes('insufficient authentication scopes'))
    ) {
      throw new DriveScopeError();
    }
    throw new Error(`Google Drive API error (${res.status}): ${body || res.statusText}`);
  }
  return res;
}

async function findFolder(
  accessToken: string,
  name: string,
  parentId?: string,
): Promise<string | null> {
  const parentFilter = parentId ? ` and '${parentId}' in parents` : ` and 'root' in parents`;
  const q = encodeURIComponent(
    `name='${name}' and mimeType='application/vnd.google-apps.folder' and trashed=false${parentFilter}`,
  );
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&spaces=drive`,
    accessToken,
  );
  const json = (await res.json()) as { files?: Array<{ id: string; name: string }> };
  return json.files?.[0]?.id ?? null;
}

async function createFolder(
  accessToken: string,
  name: string,
  parentId?: string,
): Promise<string> {
  const metadata: Record<string, unknown> = {
    name,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) metadata.parents = [parentId];

  const res = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id', accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(metadata),
  });
  const json = (await res.json()) as { id: string };
  return json.id;
}

async function ensureFolder(
  accessToken: string,
  name: string,
  parentId?: string,
): Promise<string> {
  const existing = await findFolder(accessToken, name, parentId);
  if (existing) return existing;
  return createFolder(accessToken, name, parentId);
}

async function uploadMultipartJson(
  accessToken: string,
  name: string,
  parentId: string,
  payload: unknown,
): Promise<{ id: string; modifiedTime: string }> {
  const boundary = `-------gf_boundary_${Date.now()}`;
  const metadata = JSON.stringify({
    name,
    mimeType: 'application/json',
    parents: [parentId],
  });
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json\r\n\r\n` +
    `${JSON.stringify(payload, null, 2)}\r\n` +
    `--${boundary}--`;

  const res = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime',
    accessToken,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );
  return (await res.json()) as { id: string; modifiedTime: string };
}

/**
 * Finds `/PersonalFinanceApp/<fileName>` (default `finance_data.json`) or creates it with `initialData`.
 */
export async function findOrCreateDataFile(
  accessToken: string,
  initialData: FinanceDatabase = createEmptyDatabase(),
  fileName = DATA_FILE_NAME,
): Promise<{ fileId: string; modifiedTime: string; isNew: boolean }> {
  const folderId = await ensureFolder(accessToken, FOLDER_NAME);
  const q = encodeURIComponent(
    `name='${fileName}' and '${folderId}' in parents and trashed=false`,
  );
  const searchRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,modifiedTime)&spaces=drive`,
    accessToken,
  );
  const searchJson = (await searchRes.json()) as {
    files?: Array<{ id: string; modifiedTime: string }>;
  };

  const existing = searchJson.files?.[0];
  if (existing) {
    return {
      fileId: existing.id,
      modifiedTime: existing.modifiedTime,
      isNew: false,
    };
  }

  const created = await uploadMultipartJson(accessToken, fileName, folderId, initialData);
  return {
    fileId: created.id,
    modifiedTime: created.modifiedTime,
    isNew: true,
  };
}

export async function getFileMetadata(
  accessToken: string,
  fileId: string,
): Promise<{ id: string; modifiedTime: string; trashed?: boolean }> {
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,modifiedTime,trashed`,
    accessToken,
  );
  return (await res.json()) as { id: string; modifiedTime: string; trashed?: boolean };
}

/**
 * Downloads and Zod-validates the remote `finance_data.json`.
 */
export async function loadData(accessToken: string, fileId: string): Promise<FinanceDatabase> {
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    accessToken,
  );
  const raw = await res.json();
  return financeDatabaseSchema.parse(raw);
}

/**
 * Saves the full `FinanceDatabase` JSON to the existing Drive file.
 * When `expectedModifiedTime` is provided, verifies the remote revision has not
 * drifted right before uploading and throws `DriveConflictError` on mismatch.
 */
export async function saveData(
  accessToken: string,
  fileId: string,
  data: FinanceDatabase,
  options?: { expectedModifiedTime?: string | null },
): Promise<{ id: string; modifiedTime: string }> {
  if (options?.expectedModifiedTime) {
    const latest = await getFileMetadata(accessToken, fileId);
    if (latest.trashed) {
      throw new DriveNotFoundError();
    }
    if (latest.modifiedTime !== options.expectedModifiedTime) {
      throw new DriveConflictError();
    }
  }
  const res = await driveFetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,modifiedTime`,
    accessToken,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data, null, 2),
    },
  );
  return (await res.json()) as { id: string; modifiedTime: string };
}

/**
 * Creates a timestamped backup snapshot inside `/PersonalFinanceApp/backups/`.
 */
export async function createBackupSnapshot(
  accessToken: string,
  data: FinanceDatabase,
  prefix = 'finance_data',
): Promise<{ id: string; name: string }> {
  const rootFolderId = await ensureFolder(accessToken, FOLDER_NAME);
  const backupsFolderId = await ensureFolder(accessToken, BACKUPS_FOLDER_NAME, rootFolderId);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const name = `${prefix}_${stamp}.json`;
  const created = await uploadMultipartJson(accessToken, name, backupsFolderId, data);
  return { id: created.id, name };
}

/**
 * Finds `/PersonalFinanceApp/mobile_transactions.json` (or `mobile_transaction.json`,
 * or a profile-specific inbox file) if present.
 */
export async function findMobileInboxFiles(
  accessToken: string,
  inboxFileName?: string,
): Promise<Array<{ fileId: string; name: string; modifiedTime: string }>> {
  const folderId = await findFolder(accessToken, FOLDER_NAME);
  if (!folderId) return [];

  const nameFilter =
    !inboxFileName || inboxFileName === MOBILE_INBOX_FILE_NAME
      ? `(name='${MOBILE_INBOX_FILE_NAME}' or name='${MOBILE_INBOX_ALT_NAME}')`
      : `name='${inboxFileName}'`;

  const q = encodeURIComponent(
    `${nameFilter} and '${folderId}' in parents and trashed=false`,
  );
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&spaces=drive`,
    accessToken,
  );
  const json = (await res.json()) as {
    files?: Array<{ id: string; name: string; modifiedTime: string }>;
  };
  return (json.files ?? []).map((f) => ({
    fileId: f.id,
    name: f.name,
    modifiedTime: f.modifiedTime,
  }));
}

/**
 * Downloads and Zod-validates a mobile transaction inbox JSON file from Google Drive.
 */
export async function loadMobileInbox(
  accessToken: string,
  fileId: string,
): Promise<MobileTransactionsInbox> {
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    accessToken,
  );
  const raw = await res.json();
  return mobileTransactionsInboxSchema.parse(raw);
}

/**
 * Deletes a file from Google Drive (idempotent if already deleted).
 */
export async function deleteDriveFile(accessToken: string, fileId: string): Promise<void> {
  try {
    await driveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
      accessToken,
      { method: 'DELETE' },
    );
  } catch (err) {
    if (err instanceof DriveNotFoundError) return;
    throw err;
  }
}

/**
 * Builds the deterministic MobileCatalog payload from active accounts & categories.
 */
export function buildMobileCatalogPayload(
  data: FinanceDatabase,
  options?: {
    profileId?: string;
    profileName?: string;
  },
): MobileCatalog {
  return {
    schemaVersion: '1.0.0',
    updatedAt: new Date().toISOString(),
    currency: data.metadata.currency || 'USD',
    ...(options?.profileId ? { profileId: options.profileId } : {}),
    ...(options?.profileName ? { profileName: options.profileName } : {}),
    accounts: data.accounts
      .filter((a) => !a.isDeleted)
      .map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        institution: a.institution,
      })),
    categories: data.categories
      .filter((c) => !c.isDeleted)
      .map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        budgetGroup: c.budgetGroup,
        color: c.color,
        icon: c.icon,
      })),
  };
}

/**
 * Computes a deterministic fingerprint of the mobile catalog fields (excluding `updatedAt`)
 * so any change to accounts, category icons/colors/names, currency, or profile name triggers a catalog refresh.
 */
export function computeMobileCatalogFingerprint(
  data: FinanceDatabase,
  options?: {
    profileId?: string;
    profileName?: string;
  },
): string {
  const payload = buildMobileCatalogPayload(data, options);
  return JSON.stringify({
    currency: payload.currency,
    profileId: payload.profileId ?? null,
    profileName: payload.profileName ?? null,
    accounts: [...payload.accounts].sort((a, b) => a.id.localeCompare(b.id)),
    categories: [...payload.categories].sort((a, b) => a.id.localeCompare(b.id)),
  });
}

/**
 * Publishes a lightweight `/PersonalFinanceApp/mobile_catalog.json` (or profile-specific catalog)
 * containing active accounts and categories so a companion mobile app can populate dropdowns.
 */
export async function saveMobileCatalog(
  accessToken: string,
  data: FinanceDatabase,
  options?: {
    catalogFileName?: string;
    profileId?: string;
    profileName?: string;
  },
): Promise<{ accountCount: number; categoryCount: number; fingerprint: string }> {
  const folderId = await ensureFolder(accessToken, FOLDER_NAME);
  const catalogFileName = options?.catalogFileName || MOBILE_CATALOG_FILE_NAME;
  const catalog = buildMobileCatalogPayload(data, options);
  const fingerprint = computeMobileCatalogFingerprint(data, options);

  const q = encodeURIComponent(
    `name='${catalogFileName}' and '${folderId}' in parents and trashed=false`,
  );
  const searchRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime%20desc&fields=files(id)&spaces=drive`,
    accessToken,
  );
  const searchJson = (await searchRes.json()) as {
    files?: Array<{ id: string }>;
  };
  const existingId = searchJson.files?.[0]?.id;

  if (existingId) {
    await driveFetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingId)}?uploadType=media&fields=id`,
      accessToken,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(catalog, null, 2),
      },
    );
  } else {
    await uploadMultipartJson(accessToken, catalogFileName, folderId, catalog);
  }

  return {
    accountCount: catalog.accounts.length,
    categoryCount: catalog.categories.length,
    fingerprint,
  };
}

/**
 * Loads `/PersonalFinanceApp/profiles.json` if present.
 */
export async function loadProfilesRegistryFromDrive(accessToken: string): Promise<{
  fileId: string;
  modifiedTime: string;
  registry: ProfilesRegistry;
} | null> {
  const folderId = await findFolder(accessToken, FOLDER_NAME);
  if (!folderId) return null;

  const q = encodeURIComponent(
    `name='${PROFILES_FILE_NAME}' and '${folderId}' in parents and trashed=false`,
  );
  const searchRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,modifiedTime)&spaces=drive`,
    accessToken,
  );
  const searchJson = (await searchRes.json()) as {
    files?: Array<{ id: string; modifiedTime: string }>;
  };
  const existing = searchJson.files?.[0];
  if (!existing) return null;

  const mediaRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existing.id)}?alt=media`,
    accessToken,
  );
  const raw = await mediaRes.json();
  return {
    fileId: existing.id,
    modifiedTime: existing.modifiedTime,
    registry: profilesRegistrySchema.parse(raw),
  };
}

/**
 * Saves `/PersonalFinanceApp/profiles.json` (creating or updating).
 */
export async function saveProfilesRegistryToDrive(
  accessToken: string,
  registry: ProfilesRegistry,
  existingFileId?: string | null,
): Promise<{ id: string; modifiedTime: string }> {
  if (existingFileId) {
    try {
      const res = await driveFetch(
        `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=media&fields=id,modifiedTime`,
        accessToken,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(registry, null, 2),
        },
      );
      return (await res.json()) as { id: string; modifiedTime: string };
    } catch (err) {
      if (!(err instanceof DriveNotFoundError)) throw err;
    }
  }

  const folderId = await ensureFolder(accessToken, FOLDER_NAME);
  const q = encodeURIComponent(
    `name='${PROFILES_FILE_NAME}' and '${folderId}' in parents and trashed=false`,
  );
  const searchRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&spaces=drive`,
    accessToken,
  );
  const searchJson = (await searchRes.json()) as {
    files?: Array<{ id: string }>;
  };
  const foundId = searchJson.files?.[0]?.id;

  if (foundId) {
    const res = await driveFetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(foundId)}?uploadType=media&fields=id,modifiedTime`,
      accessToken,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(registry, null, 2),
      },
    );
    return (await res.json()) as { id: string; modifiedTime: string };
  }

  return uploadMultipartJson(accessToken, PROFILES_FILE_NAME, folderId, registry);
}
