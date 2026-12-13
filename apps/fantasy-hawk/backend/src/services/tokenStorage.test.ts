import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { encryptToken, decryptToken, isEncrypted, getTokenKey } from './tokenCrypto';

const KEY_HEX = 'a1'.repeat(32);
const OTHER_KEY_HEX = 'b2'.repeat(32);
const KEY = Buffer.from(KEY_HEX, 'hex');

// Flip one character of one ':'-separated part of an enc:v1 value.
function tamper(stored: string, part: 2 | 3 | 4): string {
  const parts = stored.split(':');
  const p = parts[part];
  parts[part] = (p[0] === 'A' ? 'B' : 'A') + p.slice(1);
  return parts.join(':');
}

describe('tokenCrypto', () => {
  it('round-trips and never repeats a ciphertext', () => {
    const a = encryptToken('tok~en.value_123', 'access_token', 'u1', KEY);
    const b = encryptToken('tok~en.value_123', 'access_token', 'u1', KEY);
    expect(isEncrypted(a)).toBe(true);
    expect(a).not.toContain('tok~en');
    expect(a).not.toBe(b);
    expect(decryptToken(a, 'access_token', 'u1', KEY)).toBe('tok~en.value_123');
    expect(decryptToken(b, 'access_token', 'u1', KEY)).toBe('tok~en.value_123');
  });

  it('rejects a modified iv, ciphertext or tag', () => {
    const sealed = encryptToken('secret-token', 'refresh_token', 'u1', KEY);
    for (const part of [2, 3, 4] as const) {
      expect(() => decryptToken(tamper(sealed, part), 'refresh_token', 'u1', KEY)).toThrow();
    }
    expect(() => decryptToken(sealed.slice(0, -4), 'refresh_token', 'u1', KEY)).toThrow();
    expect(() => decryptToken('enc:v1:garbage', 'refresh_token', 'u1', KEY)).toThrow();
  });

  it('rejects another key, another user and the other column', () => {
    const sealed = encryptToken('secret-token', 'refresh_token', 'u1', KEY);
    expect(() => decryptToken(sealed, 'refresh_token', 'u1', Buffer.from(OTHER_KEY_HEX, 'hex'))).toThrow();
    expect(() => decryptToken(sealed, 'refresh_token', 'u2', KEY)).toThrow();
    expect(() => decryptToken(sealed, 'access_token', 'u1', KEY)).toThrow();
  });

  it('treats a missing key as absent and a malformed key as an error', () => {
    const saved = process.env.YAHOO_TOKEN_ENC_KEY;
    try {
      delete process.env.YAHOO_TOKEN_ENC_KEY;
      expect(getTokenKey()).toBeNull();
      process.env.YAHOO_TOKEN_ENC_KEY = '';
      expect(getTokenKey()).toBeNull();
      process.env.YAHOO_TOKEN_ENC_KEY = 'not-a-key';
      expect(() => getTokenKey()).toThrow(/64 hex/);
      process.env.YAHOO_TOKEN_ENC_KEY = KEY_HEX.slice(2);
      expect(() => getTokenKey()).toThrow(/64 hex/);
      process.env.YAHOO_TOKEN_ENC_KEY = KEY_HEX;
      expect(getTokenKey()!.length).toBe(32);
    } finally {
      if (saved === undefined) delete process.env.YAHOO_TOKEN_ENC_KEY;
      else process.env.YAHOO_TOKEN_ENC_KEY = saved;
    }
  });
});

describe('yahoo_tokens storage', () => {
  let dir: string;
  let dbFile: string;
  const savedEnv = { ...process.env };

  // database.ts opens its file when it is imported, so each test gets a fresh
  // module instance pointed at a fresh file.
  async function load(env: Record<string, string | undefined>) {
    for (const k of ['YAHOO_TOKEN_ENC_KEY', 'YAHOO_TOKEN_ENC_MODE']) delete process.env[k];
    for (const [k, v] of Object.entries(env)) if (v !== undefined) process.env[k] = v;
    process.env.DATABASE_PATH = dbFile;
    vi.resetModules();
    const mod = await import('./database.js');
    mod.initDatabase();
    return mod;
  }

  function raw(mod: { db: any }, userId: string) {
    return mod.db
      .prepare('SELECT access_token, refresh_token FROM yahoo_tokens WHERE user_id = ?')
      .get(userId) as { access_token: string; refresh_token: string };
  }

  const tokens = (userId: string, suffix = '') => ({
    userId,
    accessToken: `access-${userId}${suffix}`,
    refreshToken: `refresh-${userId}${suffix}`,
    tokenExpires: 1000,
    createdAt: 1,
    updatedAt: 2,
  });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hawk-tokens-'));
    dbFile = path.join(dir, 'test.db');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    process.env = { ...savedEnv };
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('without a key stores and reads plaintext, and warns once at startup', async () => {
    vi.useFakeTimers();
    const mod = await load({});
    expect((console.warn as any).mock.calls.filter((c: any[]) => /plaintext/.test(c[0])).length).toBe(1);
    mod.saveYahooTokens(tokens('u1'));
    expect(raw(mod, 'u1')).toEqual({ access_token: 'access-u1', refresh_token: 'refresh-u1' });
    expect(mod.getYahooTokens('u1')).toEqual(tokens('u1'));
    expect(mod.getYahooTokens('nobody')).toBeNull();
    mod.db.close();
  });

  it('with a key stores ciphertext and reads it back', async () => {
    vi.useFakeTimers();
    const mod = await load({ YAHOO_TOKEN_ENC_KEY: KEY_HEX });
    mod.saveYahooTokens(tokens('u1'));
    const stored = raw(mod, 'u1');
    expect(stored.access_token.startsWith('enc:v1:')).toBe(true);
    expect(stored.refresh_token.startsWith('enc:v1:')).toBe(true);
    expect(mod.getYahooTokens('u1')).toEqual(tokens('u1'));
    // an update (token refresh) is encrypted too
    mod.saveYahooTokens(tokens('u1', '-new'));
    expect(raw(mod, 'u1').access_token.startsWith('enc:v1:')).toBe(true);
    expect(mod.getYahooTokens('u1')!.refreshToken).toBe('refresh-u1-new');
    mod.db.close();
  });

  it('encrypts legacy plaintext rows at startup, once', async () => {
    vi.useFakeTimers();
    let mod = await load({});
    mod.saveYahooTokens(tokens('u1'));
    mod.saveYahooTokens(tokens('u2'));
    mod.db.close();

    mod = await load({ YAHOO_TOKEN_ENC_KEY: KEY_HEX });
    const first = { u1: raw(mod, 'u1'), u2: raw(mod, 'u2') };
    expect(first.u1.access_token.startsWith('enc:v1:')).toBe(true);
    expect(first.u2.refresh_token.startsWith('enc:v1:')).toBe(true);
    expect(mod.getYahooTokens('u1')).toEqual(tokens('u1'));
    expect(mod.getYahooTokens('u2')).toEqual(tokens('u2'));
    expect(mod.migrateTokenEncryption()).toEqual({ encrypted: 0, decrypted: 0, unreadable: 0 });
    mod.db.close();

    mod = await load({ YAHOO_TOKEN_ENC_KEY: KEY_HEX });
    expect({ u1: raw(mod, 'u1'), u2: raw(mod, 'u2') }).toEqual(first);
    mod.db.close();
  });

  it('finishes a half-encrypted row', async () => {
    vi.useFakeTimers();
    let mod = await load({});
    mod.saveYahooTokens(tokens('u1'));
    mod.db
      .prepare('UPDATE yahoo_tokens SET access_token = ? WHERE user_id = ?')
      .run(encryptToken('access-u1', 'access_token', 'u1', KEY), 'u1');
    mod.db.close();

    mod = await load({ YAHOO_TOKEN_ENC_KEY: KEY_HEX });
    expect(raw(mod, 'u1').refresh_token.startsWith('enc:v1:')).toBe(true);
    expect(mod.getYahooTokens('u1')).toEqual(tokens('u1'));
    mod.db.close();
  });

  it('reports a tampered or foreign ciphertext as not connected and leaves it alone', async () => {
    vi.useFakeTimers();
    let mod = await load({ YAHOO_TOKEN_ENC_KEY: KEY_HEX });
    mod.saveYahooTokens(tokens('u1'));
    mod.saveYahooTokens(tokens('u2'));
    mod.saveYahooTokens(tokens('u3'));
    const u2 = raw(mod, 'u2');
    mod.db.prepare('UPDATE yahoo_tokens SET refresh_token = ? WHERE user_id = ?').run(tamper(raw(mod, 'u1').refresh_token, 3), 'u1');
    // u3 gets u2's (valid) ciphertexts
    mod.db.prepare('UPDATE yahoo_tokens SET access_token = ?, refresh_token = ? WHERE user_id = ?').run(u2.access_token, u2.refresh_token, 'u3');
    expect(mod.getYahooTokens('u1')).toBeNull();
    expect(mod.getYahooTokens('u3')).toBeNull();
    expect(mod.getYahooTokens('u2')).toEqual(tokens('u2'));
    const logged = JSON.stringify((console.error as any).mock.calls);
    expect(logged).not.toContain('refresh-u1');
    const before = raw(mod, 'u1');
    mod.db.close();

    mod = await load({ YAHOO_TOKEN_ENC_KEY: KEY_HEX });
    expect(mod.migrateTokenEncryption()).toEqual({ encrypted: 0, decrypted: 0, unreadable: 2 });
    expect(raw(mod, 'u1')).toEqual(before);
    // reconnecting overwrites the bad row
    mod.saveYahooTokens(tokens('u1', '-again'));
    expect(mod.getYahooTokens('u1')!.accessToken).toBe('access-u1-again');
    mod.db.close();
  });

  it('with the wrong key or no key, encrypted rows are not connected and are not destroyed', async () => {
    vi.useFakeTimers();
    let mod = await load({ YAHOO_TOKEN_ENC_KEY: KEY_HEX });
    mod.saveYahooTokens(tokens('u1'));
    const stored = raw(mod, 'u1');
    mod.db.close();

    mod = await load({ YAHOO_TOKEN_ENC_KEY: OTHER_KEY_HEX });
    expect(mod.getYahooTokens('u1')).toBeNull();
    expect(raw(mod, 'u1')).toEqual(stored);
    mod.db.close();

    mod = await load({});
    expect(mod.getYahooTokens('u1')).toBeNull();
    expect(raw(mod, 'u1')).toEqual(stored);
    mod.db.close();

    mod = await load({ YAHOO_TOKEN_ENC_KEY: KEY_HEX });
    expect(mod.getYahooTokens('u1')).toEqual(tokens('u1'));
    mod.db.close();
  });

  it('YAHOO_TOKEN_ENC_MODE=decrypt restores plaintext, and is repeatable', async () => {
    vi.useFakeTimers();
    let mod = await load({ YAHOO_TOKEN_ENC_KEY: KEY_HEX });
    mod.saveYahooTokens(tokens('u1'));
    mod.db.close();

    mod = await load({ YAHOO_TOKEN_ENC_KEY: KEY_HEX, YAHOO_TOKEN_ENC_MODE: 'decrypt' });
    expect(raw(mod, 'u1')).toEqual({ access_token: 'access-u1', refresh_token: 'refresh-u1' });
    mod.saveYahooTokens(tokens('u2'));
    expect(raw(mod, 'u2')).toEqual({ access_token: 'access-u2', refresh_token: 'refresh-u2' });
    expect(mod.migrateTokenEncryption()).toEqual({ encrypted: 0, decrypted: 0, unreadable: 0 });
    mod.db.close();

    // the pre-encryption build reads exactly this
    mod = await load({});
    expect(mod.getYahooTokens('u1')).toEqual(tokens('u1'));
    mod.db.close();
  });

  it('refuses to start with a malformed key', async () => {
    vi.useFakeTimers();
    await expect(load({ YAHOO_TOKEN_ENC_KEY: 'replace-with-64-hex-characters' })).rejects.toThrow(/64 hex/);
  });
});
