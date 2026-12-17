import crypto from 'crypto';
import firebaseConfig from '../firebase-applet-config.json';

const CURRENT_ENVELOPE_VERSION = 'v2';
const LEGACY_ENVELOPE_VERSION = 'v1';
const PLACEHOLDER_SECRET = 'CHANGE_ME_SERVER_ENCRYPTION_SECRET';

declare global {
  // Process-private ephemeral dev fallback key (never derived from public Firebase config)
  var __math4EphemeralDevEncKey: Buffer | undefined;
}

export interface DecryptedApiKeyResult {
  plainKey: string;
  version: 'v2' | 'v1';
  needsReencrypt: boolean;
}

function getConfiguredServerSecret(): string {
  const configured = (process.env.API_KEY_ENCRYPTION_SECRET || '').trim();
  if (!configured || configured === PLACEHOLDER_SECRET) {
    return '';
  }
  return configured;
}

/**
 * Resolves the primary 32-byte AES-256-GCM key for `v2` envelopes.
 * - Production: strictly requires `API_KEY_ENCRYPTION_SECRET` (never derives from public Firebase config).
 * - Development/Test: uses `API_KEY_ENCRYPTION_SECRET`, server-only `GEMINI_API_KEY`, or ephemeral 32-byte CSPRNG key.
 */
function resolvePrimaryEncryptionKey(): Buffer {
  const configuredSecret = getConfiguredServerSecret();
  if (configuredSecret) {
    return crypto
      .createHash('sha256')
      .update(`v2:env:${configuredSecret}`, 'utf8')
      .digest();
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Thiếu biến môi trường API_KEY_ENCRYPTION_SECRET trên máy chủ để mã hóa an toàn khóa API cá nhân.'
    );
  }

  const serverEnvFallback = (process.env.GEMINI_API_KEY || '').trim();
  if (serverEnvFallback && serverEnvFallback !== 'MY_GEMINI_API_KEY') {
    return crypto
      .createHash('sha256')
      .update(`v2:dev-server:${serverEnvFallback}`, 'utf8')
      .digest();
  }

  if (!globalThis.__math4EphemeralDevEncKey) {
    globalThis.__math4EphemeralDevEncKey = crypto.randomBytes(32);
  }
  return globalThis.__math4EphemeralDevEncKey;
}

/**
 * Read-only legacy key derivation ONLY used to migrate pre-existing `v1` records
 * safely into `v2` without losing teachers' previously saved keys.
 */
function resolveLegacyV1KeysForMigrationOnly(): Buffer[] {
  const keys: Buffer[] = [];
  const configuredSecret = getConfiguredServerSecret();
  if (configuredSecret) {
    keys.push(
      crypto.createHash('sha256').update(`env:${configuredSecret}`, 'utf8').digest()
    );
  }
  const legacySeed = `dev:${firebaseConfig.projectId || 'default'}:${firebaseConfig.firestoreDatabaseId || 'default'}:teacher-gemini-vault-v1`;
  keys.push(crypto.createHash('sha256').update(legacySeed, 'utf8').digest());
  return keys;
}

function decryptWithKey(
  key: Buffer,
  iv: Buffer,
  authTag: Buffer,
  encrypted: Buffer
): string {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8').trim();
}

/**
 * Encrypts a personal Gemini API key using AES-256-GCM with random 12-byte IV.
 * Returns an opaque versioned envelope: `v2:<iv_b64>:<tag_b64>:<cipher_b64>`.
 */
export function encryptPersonalApiKey(plainApiKey: string): string {
  const trimmed = String(plainApiKey || '').trim();
  if (!trimmed) {
    throw new Error('API key cannot be empty');
  }

  const key = resolvePrimaryEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    CURRENT_ENVELOPE_VERSION,
    iv.toString('base64'),
    authTag.toString('base64'),
    encrypted.toString('base64')
  ].join(':');
}

/**
 * Decrypts a stored `v2` or legacy `v1` envelope back into the plaintext API key on the server.
 * Flags `needsReencrypt: true` for legacy `v1` envelopes so callers can silently upgrade them to `v2`.
 */
export function decryptPersonalApiKeyWithMigration(
  envelope: string
): DecryptedApiKeyResult {
  const raw = String(envelope || '').trim();
  const parts = raw.split(':');
  if (
    parts.length !== 4 ||
    (parts[0] !== CURRENT_ENVELOPE_VERSION && parts[0] !== LEGACY_ENVELOPE_VERSION)
  ) {
    throw new Error('Invalid encrypted API key envelope');
  }

  const [version, ivB64, tagB64, cipherB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const encrypted = Buffer.from(cipherB64, 'base64');

  if (iv.length !== 12 || authTag.length !== 16 || encrypted.length === 0) {
    throw new Error('Malformed encrypted API key payload');
  }

  if (version === CURRENT_ENVELOPE_VERSION) {
    const key = resolvePrimaryEncryptionKey();
    const plainKey = decryptWithKey(key, iv, authTag, encrypted);
    return { plainKey, version: 'v2', needsReencrypt: false };
  }

  // Backward-compatible read-only migration path for legacy v1 envelopes
  const legacyKeys = resolveLegacyV1KeysForMigrationOnly();
  for (const legacyKey of legacyKeys) {
    try {
      const plainKey = decryptWithKey(legacyKey, iv, authTag, encrypted);
      if (plainKey) {
        return { plainKey, version: 'v1', needsReencrypt: true };
      }
    } catch {
      // Try next legacy key candidate
    }
  }

  throw new Error('Unable to decrypt legacy API key envelope');
}

export function decryptPersonalApiKey(envelope: string): string {
  return decryptPersonalApiKeyWithMigration(envelope).plainKey;
}

export function maskApiKey(apiKeyOrLast4?: string | null): string {
  const raw = String(apiKeyOrLast4 || '').trim();
  if (!raw) return '';
  const tail = raw.length <= 4 ? raw : raw.slice(-4);
  return `AIza••••••••${tail}`;
}

export function getApiKeyLast4(plainApiKey: string): string {
  const trimmed = String(plainApiKey || '').trim();
  return trimmed.length >= 4 ? trimmed.slice(-4) : trimmed;
}
