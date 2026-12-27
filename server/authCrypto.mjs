import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

export function deriveKey(secret) {
  return crypto.createHash('sha256').update(String(secret)).digest();
}

export function sealRefreshSession(payload, secret) {
  if (!secret) {
    throw new Error('COOKIE_SECRET is required to seal refresh session');
  }
  const key = deriveKey(secret);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64url');
}

export function unsealRefreshSession(token, secret) {
  if (!token || !secret || typeof token !== 'string') return null;
  try {
    const raw = Buffer.from(token, 'base64url');
    if (raw.length <= IV_LENGTH + TAG_LENGTH) return null;
    const iv = raw.subarray(0, IV_LENGTH);
    const tag = raw.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
    const ciphertext = raw.subarray(IV_LENGTH + TAG_LENGTH);

    const key = deriveKey(secret);
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const parsed = JSON.parse(decrypted.toString('utf8'));
    if (
      !parsed ||
      typeof parsed.refreshToken !== 'string' ||
      !parsed.refreshToken ||
      typeof parsed.createdAt !== 'number'
    ) {
      return null;
    }
    const result = {
      refreshToken: parsed.refreshToken,
      createdAt: parsed.createdAt,
    };
    if (typeof parsed.userSub === 'string' && parsed.userSub) {
      result.userSub = parsed.userSub;
    }
    if (typeof parsed.userEmail === 'string' && parsed.userEmail) {
      result.userEmail = parsed.userEmail;
    }
    return result;
  } catch {
    return null;
  }
}

export function decodeJwtPayload(jwt) {
  if (!jwt || typeof jwt !== 'string') return null;
  const parts = jwt.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const json = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export function resolveExchangeRefreshSession({
  existingSession,
  newRefreshToken,
  userSub,
  userEmail,
}) {
  const cleanSub = typeof userSub === 'string' ? userSub.trim() : '';
  const cleanEmail = normalizeEmail(userEmail);
  const identityFields = {
    ...(cleanSub ? { userSub: cleanSub } : {}),
    ...(cleanEmail ? { userEmail: cleanEmail } : {}),
  };

  const cleanNewToken = typeof newRefreshToken === 'string' ? newRefreshToken.trim() : '';
  if (cleanNewToken) {
    return {
      action: 'seal',
      session: {
        refreshToken: cleanNewToken,
        createdAt: Date.now(),
        ...identityFields,
      },
    };
  }

  if (existingSession?.refreshToken) {
    const existingSub =
      typeof existingSession.userSub === 'string' ? existingSession.userSub.trim() : '';
    const existingEmail = normalizeEmail(existingSession.userEmail);

    const matchesSub = Boolean(cleanSub && existingSub && cleanSub === existingSub);
    const matchesEmail = Boolean(cleanEmail && existingEmail && cleanEmail === existingEmail);

    if (matchesSub || matchesEmail) {
      return {
        action: 'seal',
        session: {
          refreshToken: existingSession.refreshToken,
          createdAt: existingSession.createdAt || Date.now(),
          ...(cleanSub || existingSub ? { userSub: cleanSub || existingSub } : {}),
          ...(cleanEmail || existingEmail ? { userEmail: cleanEmail || existingEmail } : {}),
        },
      };
    }

    return { action: 'clear', session: null };
  }

  return { action: 'none', session: null };
}
