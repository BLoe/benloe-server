import path from 'path';
import { YahooTokens } from '../types';
import {
  decryptMode,
  encryptToken,
  getTokenKey,
  isEncrypted,
  openToken,
  sealToken,
  TokenColumn,
} from './tokenCrypto';

// Import better-sqlite3
const Database = require('better-sqlite3');

const dbPath = process.env.DATABASE_PATH || path.join(__dirname, '../../fantasy-hawk.db');
const db = new Database(dbPath);

// Enable WAL mode for better concurrent access
db.pragma('journal_mode = WAL');

// Zero freed cells, so a token that is overwritten (refresh, encryption pass)
// or deleted (disconnect) does not stay readable in the file's free space.
db.pragma('secure_delete = ON');

export function initDatabase(): void {
  // Create yahoo_tokens table (OAuth 2.0)
  db.exec(`
    CREATE TABLE IF NOT EXISTS yahoo_tokens (
      user_id TEXT PRIMARY KEY,
      access_token TEXT NOT NULL,
      refresh_token TEXT NOT NULL,
      token_expires INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_yahoo_tokens_user_id ON yahoo_tokens(user_id);
  `);

  // Create oauth_states table (CSRF protection during OAuth 2.0 flow)
  db.exec(`
    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at);
  `);

  migrateTokenEncryption();

  console.log('Database initialized successfully');
}

const TOKEN_COLUMNS: TokenColumn[] = ['access_token', 'refresh_token'];

/**
 * Bring every stored token into the form the configuration asks for. Runs at
 * every startup, not lazily on the next write: a row is only rewritten when
 * its owner next uses the app, and the rows most worth protecting are the
 * long-lived refresh tokens of accounts nobody has opened in months.
 *
 * - no key:               nothing is touched; one warning.
 * - key:                  plaintext values become enc:v1 ciphertext.
 * - key and MODE=decrypt: enc:v1 values become plaintext again (rollback).
 *
 * One transaction, and a value already in the target form is skipped, so a
 * second run, or a run after a crash, changes nothing. A value that is
 * encrypted but does not open with this key is left exactly as it is and
 * counted; getYahooTokens reports that user as not connected.
 * Throws if YAHOO_TOKEN_ENC_KEY is set but malformed.
 */
export function migrateTokenEncryption(): { encrypted: number; decrypted: number; unreadable: number } {
  const result = { encrypted: 0, decrypted: 0, unreadable: 0 };
  const key = getTokenKey();
  const toPlaintext = decryptMode();

  const rows = db
    .prepare('SELECT user_id, access_token, refresh_token FROM yahoo_tokens')
    .all() as Array<{ user_id: string; access_token: string; refresh_token: string }>;

  if (!key) {
    const stranded = rows.filter((r) => TOKEN_COLUMNS.some((c) => isEncrypted(r[c]))).length;
    console.warn(
      'YAHOO_TOKEN_ENC_KEY is not set: Yahoo OAuth tokens are stored in plaintext.' +
        (stranded > 0
          ? ` ${stranded} stored account(s) are encrypted and cannot be read without it; they show as not connected.`
          : '')
    );
    return result;
  }

  const update = db.prepare('UPDATE yahoo_tokens SET access_token = ?, refresh_token = ? WHERE user_id = ?');

  db.transaction(() => {
    for (const row of rows) {
      const next = { access_token: row.access_token, refresh_token: row.refresh_token };
      let changed = 0;
      let unreadable = false;

      for (const column of TOKEN_COLUMNS) {
        const stored = row[column];
        if (isEncrypted(stored)) {
          try {
            const plain = openToken(stored, column, row.user_id);
            if (toPlaintext) {
              next[column] = plain;
              changed++;
            }
          } catch {
            unreadable = true;
          }
        } else if (!toPlaintext) {
          next[column] = encryptToken(stored, column, row.user_id, key);
          changed++;
        }
      }

      if (unreadable) result.unreadable++;
      if (changed > 0) {
        update.run(next.access_token, next.refresh_token, row.user_id);
        if (toPlaintext) result.decrypted += changed;
        else result.encrypted += changed;
      }
    }
  })();

  if (result.encrypted > 0 || result.decrypted > 0) {
    // The pages just rewritten still exist in their old form in the WAL until
    // it is checkpointed; fold it into the database file and empty it.
    db.pragma('wal_checkpoint(TRUNCATE)');
  }

  if (toPlaintext) {
    console.warn(
      `YAHOO_TOKEN_ENC_MODE=decrypt: Yahoo OAuth tokens are stored in plaintext (${result.decrypted} value(s) decrypted at this start).`
    );
  } else {
    console.log(
      `Yahoo OAuth tokens are encrypted at rest (${result.encrypted} plaintext value(s) encrypted at this start).`
    );
  }
  if (result.unreadable > 0) {
    console.error(
      `${result.unreadable} stored Yahoo account(s) could not be decrypted with YAHOO_TOKEN_ENC_KEY and were left untouched; they show as not connected.`
    );
  }

  return result;
}

// Yahoo Token Management (OAuth 2.0)
export function saveYahooTokens(tokens: YahooTokens): void {
  const stmt = db.prepare(`
    INSERT INTO yahoo_tokens (user_id, access_token, refresh_token, token_expires, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      access_token = excluded.access_token,
      refresh_token = excluded.refresh_token,
      token_expires = excluded.token_expires,
      updated_at = excluded.updated_at
  `);

  stmt.run(
    tokens.userId,
    sealToken(tokens.accessToken, 'access_token', tokens.userId),
    sealToken(tokens.refreshToken, 'refresh_token', tokens.userId),
    tokens.tokenExpires,
    tokens.createdAt,
    tokens.updatedAt
  );
}

export function getYahooTokens(userId: string): YahooTokens | null {
  const stmt = db.prepare(`
    SELECT user_id as userId, access_token as accessToken, refresh_token as refreshToken,
           token_expires as tokenExpires, created_at as createdAt, updated_at as updatedAt
    FROM yahoo_tokens
    WHERE user_id = ?
  `);

  const row = stmt.get(userId) as YahooTokens | undefined;
  if (!row) return null;

  // A stored value that does not open (modified, wrong key, key missing) is
  // the same to every caller as no stored tokens: the account is not
  // connected and the user reconnects, which overwrites the row.
  try {
    return {
      ...row,
      accessToken: openToken(row.accessToken, 'access_token', userId),
      refreshToken: openToken(row.refreshToken, 'refresh_token', userId),
    };
  } catch (error) {
    console.error(
      `Stored Yahoo tokens for user ${userId} could not be decrypted; treating the account as not connected:`,
      error instanceof Error ? error.message : 'unknown error'
    );
    return null;
  }
}

export function deleteYahooTokens(userId: string): void {
  const stmt = db.prepare('DELETE FROM yahoo_tokens WHERE user_id = ?');
  stmt.run(userId);
}

// OAuth State Management (OAuth 2.0 CSRF protection)
export function saveOAuthState(state: string, userId: string): void {
  const now = Date.now();
  const expiresAt = now + 600000; // 10 minutes

  const stmt = db.prepare(`
    INSERT INTO oauth_states (state, user_id, created_at, expires_at)
    VALUES (?, ?, ?, ?)
  `);

  stmt.run(state, userId, now, expiresAt);
}

export function getOAuthState(state: string): { userId: string } | null {
  const stmt = db.prepare(`
    SELECT user_id as userId
    FROM oauth_states
    WHERE state = ? AND expires_at > ?
  `);

  return stmt.get(state, Date.now()) as { userId: string } | null;
}

export function deleteOAuthState(state: string): void {
  const stmt = db.prepare('DELETE FROM oauth_states WHERE state = ?');
  stmt.run(state);
}

// Cleanup expired states periodically
export function cleanupExpiredStates(): void {
  const stmt = db.prepare('DELETE FROM oauth_states WHERE expires_at < ?');
  const result = stmt.run(Date.now());
  if (result.changes > 0) {
    console.log(`Cleaned up ${result.changes} expired OAuth states`);
  }
}

// Run cleanup every hour
setInterval(cleanupExpiredStates, 3600000);

export { db };
