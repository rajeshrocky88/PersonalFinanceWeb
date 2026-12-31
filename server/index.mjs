import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  decodeJwtPayload,
  resolveExchangeRefreshSession,
  sealRefreshSession,
  unsealRefreshSession,
} from './authCrypto.mjs';
import {
  categorizeWithGemini,
  getAiRuntimeConfig,
  sanitizeCategorizeRequest,
} from './aiCategorizer.mjs';
import {
  askFinanceCopilot,
  COPILOT_MAX_BODY_BYTES,
  sanitizeCopilotRequest,
} from './aiCopilot.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT) || 8080;

const CLIENT_ID = (
  process.env.GOOGLE_CLIENT_ID ||
  process.env.VITE_GOOGLE_CLIENT_ID ||
  ''
).trim();
const CLIENT_SECRET = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
const COOKIE_SECRET = (process.env.COOKIE_SECRET || CLIENT_SECRET || '').trim();

const COOKIE_NAME = 'pf_rt';
const COOKIE_MAX_AGE_SECONDS = 31536000;
const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const MAX_BODY_BYTES = 16 * 1024;
const AI_MAX_BODY_BYTES = 64 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt']);

function parseCookies(header) {
  const out = {};
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isHttpsRequest(req) {
  const protoHeader = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return protoHeader === 'https' || Boolean(req.socket?.encrypted);
}

function buildCookieHeader(value, req, maxAge = COOKIE_MAX_AGE_SECONDS) {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${COOKIE_NAME}=${encodeURIComponent(value)}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function buildClearCookieHeader(req) {
  return buildCookieHeader('', req, 0);
}

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  applySecurityHeaders(res);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('payload_too_large');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function getValidSessionFromRequest(req) {
  if (!COOKIE_SECRET) return null;
  const cookies = parseCookies(req.headers.cookie);
  const rawCookie = cookies[COOKIE_NAME];
  if (!rawCookie) return null;
  return unsealRefreshSession(rawCookie, COOKIE_SECRET);
}

async function handleAuthExchange(req, res) {
  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    const status = err instanceof Error && err.message === 'payload_too_large' ? 413 : 400;
    sendJson(res, status, { error: 'invalid_request' });
    return;
  }

  const code = typeof body.code === 'string' ? body.code.trim() : '';
  const bodyClientId = typeof body.clientId === 'string' ? body.clientId.trim() : '';
  const effectiveClientId = CLIENT_ID || bodyClientId;

  if (!effectiveClientId || !CLIENT_SECRET) {
    sendJson(res, 503, { error: 'offline_auth_not_configured' });
    return;
  }
  if (!code) {
    sendJson(res, 400, { error: 'missing_code' });
    return;
  }

  const params = new URLSearchParams({
    code,
    client_id: effectiveClientId,
    client_secret: CLIENT_SECRET,
    redirect_uri: 'postmessage',
    grant_type: 'authorization_code',
  });

  let tokenRes;
  try {
    tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
  } catch {
    sendJson(res, 502, { error: 'upstream_unreachable' });
    return;
  }

  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson.access_token) {
    sendJson(res, tokenRes.status >= 500 ? 502 : 401, {
      error: tokenJson.error || 'exchange_failed',
      message: tokenJson.error_description || 'Failed to exchange authorization code.',
    });
    return;
  }

  if (
    typeof tokenJson.scope === 'string' &&
    !tokenJson.scope.split(/\s+/).includes(DRIVE_FILE_SCOPE)
  ) {
    sendJson(res, 403, {
      error: 'insufficient_scope',
      message: 'Google Drive permission is required.',
    });
    return;
  }

  const idPayload = decodeJwtPayload(tokenJson.id_token);
  let userSub = typeof idPayload?.sub === 'string' ? idPayload.sub : '';
  let userEmail = typeof idPayload?.email === 'string' ? idPayload.email : '';

  if (!userSub && !userEmail) {
    try {
      const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      if (userRes.ok) {
        const userJson = await userRes.json().catch(() => null);
        if (userJson && typeof userJson === 'object') {
          if (typeof userJson.sub === 'string') userSub = userJson.sub;
          if (typeof userJson.email === 'string') userEmail = userJson.email;
        }
      }
    } catch {
      // best-effort identity lookup
    }
  }

  const existingSession = getValidSessionFromRequest(req);
  const resolution = resolveExchangeRefreshSession({
    existingSession,
    newRefreshToken: tokenJson.refresh_token,
    userSub,
    userEmail,
  });

  const extraHeaders = {};
  let hasRefreshSession = false;
  if (resolution.action === 'seal' && resolution.session && COOKIE_SECRET) {
    const sealed = sealRefreshSession(resolution.session, COOKIE_SECRET);
    extraHeaders['Set-Cookie'] = buildCookieHeader(sealed, req);
    hasRefreshSession = true;
  } else if (resolution.action === 'clear') {
    extraHeaders['Set-Cookie'] = buildClearCookieHeader(req);
  }

  const expiresInMs = (Number(tokenJson.expires_in) || 3600) * 1000;
  sendJson(
    res,
    200,
    {
      accessToken: tokenJson.access_token,
      expiresAt: Date.now() + expiresInMs - 30_000,
      scope: tokenJson.scope,
      hasRefreshSession,
    },
    extraHeaders,
  );
}

async function handleAuthRefresh(req, res) {
  const session = getValidSessionFromRequest(req);
  if (!session || !CLIENT_ID || !CLIENT_SECRET) {
    sendJson(
      res,
      401,
      { error: 'no_refresh_session' },
      { 'Set-Cookie': buildClearCookieHeader(req) },
    );
    return;
  }

  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    refresh_token: session.refreshToken,
    grant_type: 'refresh_token',
  });

  let tokenRes;
  try {
    tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
  } catch {
    sendJson(res, 502, { error: 'upstream_unreachable' });
    return;
  }

  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson.access_token) {
    if (tokenRes.status === 400 || tokenRes.status === 401) {
      sendJson(
        res,
        401,
        { error: 'refresh_failed' },
        { 'Set-Cookie': buildClearCookieHeader(req) },
      );
      return;
    }
    sendJson(res, 502, { error: 'refresh_transient_error' });
    return;
  }

  const extraHeaders = {};
  if (typeof tokenJson.refresh_token === 'string' && tokenJson.refresh_token && COOKIE_SECRET) {
    const sealed = sealRefreshSession(
      {
        refreshToken: tokenJson.refresh_token,
        createdAt: Date.now(),
        ...(session.userSub ? { userSub: session.userSub } : {}),
        ...(session.userEmail ? { userEmail: session.userEmail } : {}),
      },
      COOKIE_SECRET,
    );
    extraHeaders['Set-Cookie'] = buildCookieHeader(sealed, req);
  }

  const expiresInMs = (Number(tokenJson.expires_in) || 3600) * 1000;
  sendJson(
    res,
    200,
    {
      accessToken: tokenJson.access_token,
      expiresAt: Date.now() + expiresInMs - 30_000,
      scope: tokenJson.scope,
      userEmail: session.userEmail ?? null,
    },
    extraHeaders,
  );
}

async function handleAuthLogout(req, res) {
  const session = getValidSessionFromRequest(req);
  if (session?.refreshToken) {
    try {
      await fetch(
        `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(session.refreshToken)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        },
      );
    } catch {
      // ignore best-effort revocation errors
    }
  }
  sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildClearCookieHeader(req) });
}

async function handleAiCategorize(req, res) {
  const aiConfig = getAiRuntimeConfig();
  if (!aiConfig.enabled) {
    sendJson(res, 503, {
      error: 'ai_not_configured',
      message: 'GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req, AI_MAX_BODY_BYTES);
  } catch (err) {
    const status = err instanceof Error && err.message === 'payload_too_large' ? 413 : 400;
    sendJson(res, status, { error: 'invalid_request' });
    return;
  }

  let sanitized;
  try {
    sanitized = sanitizeCategorizeRequest(body);
  } catch (err) {
    sendJson(res, 400, {
      error: 'invalid_payload',
      message: err instanceof Error ? err.message : 'Invalid categorization payload.',
    });
    return;
  }

  try {
    const output = await categorizeWithGemini(sanitized);
    sendJson(res, 200, output);
  } catch (err) {
    sendJson(res, 502, {
      error: 'ai_upstream_error',
      message: err instanceof Error ? err.message : 'Gemini categorization request failed.',
    });
  }
}

async function handleAiCopilot(req, res) {
  const aiConfig = getAiRuntimeConfig();
  if (!aiConfig.enabled) {
    sendJson(res, 503, {
      error: 'ai_not_configured',
      message: 'GEMINI_API_KEY is not configured on the server.',
    });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req, COPILOT_MAX_BODY_BYTES);
  } catch (err) {
    const status = err instanceof Error && err.message === 'payload_too_large' ? 413 : 400;
    sendJson(res, status, { error: 'invalid_request' });
    return;
  }

  let sanitized;
  try {
    sanitized = sanitizeCopilotRequest(body);
  } catch (err) {
    sendJson(res, 400, {
      error: 'invalid_payload',
      message: err instanceof Error ? err.message : 'Invalid copilot request.',
    });
    return;
  }

  try {
    const output = await askFinanceCopilot(sanitized);
    sendJson(res, 200, output);
  } catch (err) {
    sendJson(res, 502, {
      error: 'ai_upstream_error',
      message: err instanceof Error ? err.message : 'Gemini copilot request failed.',
    });
  }
}

async function serveStaticFile(req, res, filePath, isAsset) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const raw = await fs.readFile(filePath);

  applySecurityHeaders(res);
  res.setHeader('Content-Type', contentType);
  res.setHeader(
    'Cache-Control',
    isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
  );

  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (COMPRESSIBLE_EXTS.has(ext) && /\bgzip\b/i.test(acceptEncoding)) {
    const gz = zlib.gzipSync(raw);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.writeHead(200);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(gz);
    return;
  }

  res.writeHead(200, { 'Content-Length': raw.length });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(raw);
}

async function handleStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    applySecurityHeaders(res);
    res.writeHead(405);
    res.end();
    return;
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    applySecurityHeaders(res);
    res.writeHead(400);
    res.end();
    return;
  }

  const relativePath = decodedPath.replace(/^\/+/, '');
  const resolved = path.resolve(DIST_DIR, relativePath);
  if (resolved !== DIST_DIR && !resolved.startsWith(`${DIST_DIR}${path.sep}`)) {
    applySecurityHeaders(res);
    res.writeHead(403);
    res.end();
    return;
  }

  const isAssetPath = decodedPath.startsWith('/assets/');

  try {
    const stat = await fs.stat(resolved);
    if (stat.isFile()) {
      await serveStaticFile(req, res, resolved, isAssetPath);
      return;
    }
  } catch {
    // fall through
  }

  if (isAssetPath) {
    applySecurityHeaders(res);
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  try {
    await serveStaticFile(req, res, path.join(DIST_DIR, 'index.html'), false);
  } catch {
    applySecurityHeaders(res);
    res.writeHead(404);
    res.end('dist/index.html not found');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    if (pathname === '/healthz') {
      applySecurityHeaders(res);
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('ok\n');
      return;
    }

    if (pathname === '/api/auth/config' && (req.method === 'GET' || req.method === 'HEAD')) {
      const session = getValidSessionFromRequest(req);
      sendJson(res, 200, {
        offlineRefreshEnabled: Boolean(CLIENT_ID && CLIENT_SECRET),
        hasRefreshSession: Boolean(session),
      });
      return;
    }

    if (pathname === '/api/ai/config' && (req.method === 'GET' || req.method === 'HEAD')) {
      const aiConfig = getAiRuntimeConfig();
      sendJson(res, 200, {
        enabled: aiConfig.enabled,
        model: aiConfig.model,
      });
      return;
    }

    if (pathname === '/api/ai/categorize' && req.method === 'POST') {
      if (req.headers['x-requested-with'] !== 'XMLHttpRequest') {
        sendJson(res, 403, { error: 'csrf_header_required' });
        return;
      }
      await handleAiCategorize(req, res);
      return;
    }

    if (pathname === '/api/ai/copilot' && req.method === 'POST') {
      if (req.headers['x-requested-with'] !== 'XMLHttpRequest') {
        sendJson(res, 403, { error: 'csrf_header_required' });
        return;
      }
      await handleAiCopilot(req, res);
      return;
    }

    if (pathname.startsWith('/api/auth/') && req.method === 'POST') {
      if (req.headers['x-requested-with'] !== 'XMLHttpRequest') {
        sendJson(res, 403, { error: 'csrf_header_required' });
        return;
      }
      if (pathname === '/api/auth/exchange') {
        await handleAuthExchange(req, res);
        return;
      }
      if (pathname === '/api/auth/refresh') {
        await handleAuthRefresh(req, res);
        return;
      }
      if (pathname === '/api/auth/logout') {
        await handleAuthLogout(req, res);
        return;
      }
    }

    if (pathname.startsWith('/api/')) {
      const knownApiPaths = new Set([
        '/api/auth/config',
        '/api/auth/exchange',
        '/api/auth/refresh',
        '/api/auth/logout',
        '/api/ai/config',
        '/api/ai/categorize',
        '/api/ai/copilot',
      ]);
      if (knownApiPaths.has(pathname)) {
        sendJson(res, 405, { error: 'method_not_allowed' });
        return;
      }
      sendJson(res, 404, { error: 'not_found' });
      return;
    }

    await handleStatic(req, res, pathname);
  } catch (err) {
    console.error('Server error:', err);
    if (!res.headersSent) {
      applySecurityHeaders(res);
      res.writeHead(500);
      res.end('Internal Server Error');
    }
  }
});

server.listen(PORT, () => {
  console.log(`Personal Finance server listening on port ${PORT}`);
});
