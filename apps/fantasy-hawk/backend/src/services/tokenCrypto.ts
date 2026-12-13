import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Encryption at rest for the Yahoo OAuth tokens in yahoo_tokens.
//
// Stored form:  enc:v1:<iv>:<ciphertext>:<tag>   (each part base64url)
//   AES-256-GCM, a fresh random 96-bit IV per value, 128-bit tag. The column
//   name and the row's user_id are bound in as additional authenticated data,
//   so a ciphertext copied into another row or the other column fails to open.
// Anything without the enc:v1: prefix is a legacy plaintext token. Yahoo's
// tokens never contain ':', so the two cannot be confused.
//
// Key: YAHOO_TOKEN_ENC_KEY, 64 hex characters (32 bytes; `openssl rand -hex 32`).
// It reaches this process through PM2's ecosystem config, like the Yahoo client
// secret, not through dotenv: the process runs as benloe-apps and cannot read
// /run/benloe-secrets itself.
//   - absent:    tokens are read and written as plaintext, exactly as before.
//   - present:   tokens are written encrypted; both forms are read.
//   - malformed: startup fails. Falling back to plaintext on a typo would look
//                like working encryption and not be.
// YAHOO_TOKEN_ENC_MODE=decrypt is the way back out: with the key still present,
// tokens are written as plaintext and the startup pass turns every stored
// ciphertext back into plaintext. After one start in that mode the key can go.

const PREFIX = 'enc:v1:';
const KEY_ENV = 'YAHOO_TOKEN_ENC_KEY';
const MODE_ENV = 'YAHOO_TOKEN_ENC_MODE';

export type TokenColumn = 'access_token' | 'refresh_token';

export function getTokenKey(): Buffer | null {
  const raw = (process.env[KEY_ENV] || '').trim();
  if (!raw) return null;
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) {
    throw new Error(`${KEY_ENV} must be exactly 64 hex characters (32 bytes)`);
  }
  return Buffer.from(raw, 'hex');
}

export function decryptMode(): boolean {
  return (process.env[MODE_ENV] || '').trim() === 'decrypt';
}

export function isEncrypted(stored: string): boolean {
  return typeof stored === 'string' && stored.startsWith(PREFIX);
}

function aad(column: TokenColumn, userId: string): Buffer {
  return Buffer.from(`yahoo_tokens.${column}:${userId}`, 'utf8');
}

export function encryptToken(plain: string, column: TokenColumn, userId: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(column, userId));
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64url')}:${ciphertext.toString('base64url')}:${tag.toString('base64url')}`;
}

/** Throws on anything that is not an intact enc:v1 value made with this key for this row and column. */
export function decryptToken(stored: string, column: TokenColumn, userId: string, key: Buffer): string {
  if (!isEncrypted(stored)) throw new Error('not an enc:v1 value');
  const parts = stored.slice(PREFIX.length).split(':');
  if (parts.length !== 3) throw new Error('malformed enc:v1 value');
  const [iv, ciphertext, tag] = parts.map((p) => Buffer.from(p, 'base64url'));
  if (iv.length !== 12 || tag.length !== 16) throw new Error('malformed enc:v1 value');
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAAD(aad(column, userId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

/** What to put in the column for a token about to be saved. */
export function sealToken(plain: string, column: TokenColumn, userId: string): string {
  const key = getTokenKey();
  if (!key || decryptMode()) return plain;
  return encryptToken(plain, column, userId, key);
}

/** The usable token for a stored column value. Throws if it is encrypted and cannot be opened. */
export function openToken(stored: string, column: TokenColumn, userId: string): string {
  if (!isEncrypted(stored)) return stored;
  const key = getTokenKey();
  if (!key) throw new Error(`value is encrypted and ${KEY_ENV} is not set`);
  return decryptToken(stored, column, userId, key);
}
