/**
 * Test script for the origin / redirect checks (src/services/origins.ts).
 * Pure functions: no server, no database, no environment file.
 *
 * Usage:
 *   npx tsx scripts/test-origins.ts
 *
 * Exits non-zero if any case fails.
 */

import {
  isAllowedOrigin,
  safeRedirect,
  scriptJson,
} from '../src/services/origins';

let failed = 0;
let passed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  if (actual === expected) {
    passed++;
  } else {
    failed++;
    console.log(
      `FAIL ${name}\n     expected ${JSON.stringify(expected)}\n     actual   ${JSON.stringify(actual)}`
    );
  }
}

function inMode(mode: 'production' | 'development', fn: () => void) {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = mode;
  try {
    fn();
  } finally {
    if (before === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = before;
    }
  }
}

// ---------------------------------------------------------------- origins

const ORIGINS_OK_EVERYWHERE = [
  'https://benloe.com',
  'https://auth.benloe.com',
  'https://dada.benloe.com',
  'https://fantasyhawk.benloe.com',
  'https://a.b.benloe.com',
  'http://localhost',
  'http://localhost:5173',
  'https://localhost:3000',
];

const ORIGINS_NEVER = [
  'https://evil.benloe.com.attacker.net',
  'https://x.benloe.com.evil.io',
  'https://benloe.com.evil.io',
  'https://evilbenloe.com',
  'https://notbenloe.com',
  'https://attacker.net/.benloe.com',
  'https://attacker.net?.benloe.com',
  'https://attacker.net#.benloe.com',
  'https://.benloe.com@attacker.net',
  'https://user@benloe.com',
  'https://localhost.attacker.net',
  'https://attacker.net/localhost',
  'http://localhost.evil.io:8080',
  'https://benloe.com.',
  'https://BENLOE.COM',
  'https://benloe.com/',
  'ftp://benloe.com',
  'file://localhost',
  'null',
  '',
  'benloe.com',
  '.benloe.com',
  'javascript:alert(1)//.benloe.com',
];

const ORIGINS_DEV_ONLY = [
  'http://benloe.com',
  'http://auth.benloe.com',
  'https://benloe.com:8443',
];

for (const mode of ['production', 'development'] as const) {
  inMode(mode, () => {
    for (const o of ORIGINS_OK_EVERYWHERE) {
      check(`origin allowed (${mode}): ${o}`, isAllowedOrigin(o), true);
    }
    for (const o of ORIGINS_NEVER) {
      check(`origin refused (${mode}): ${o}`, isAllowedOrigin(o), false);
    }
    for (const o of ORIGINS_DEV_ONLY) {
      check(
        `origin ${mode === 'production' ? 'refused' : 'allowed'} (${mode}): ${o}`,
        isAllowedOrigin(o),
        mode !== 'production'
      );
    }
  });
}

// -------------------------------------------------------------- redirects

const FB = '/fallback';

// [input, expected output] — every pattern an app in this repo sends.
const REDIRECTS_OK: Array<[string, string]> = [
  ['/dashboard', '/dashboard'],
  ['/admin', '/admin'],
  ['/dashboard?tab=keys#x', '/dashboard?tab=keys#x'],
  ['https://benloe.com', 'https://benloe.com/'],
  ['https://dada.benloe.com', 'https://dada.benloe.com/'],
  ['https://weights.benloe.com', 'https://weights.benloe.com/'],
  ['https://cabinet.benloe.com', 'https://cabinet.benloe.com/'],
  ['https://fantasyhawk.benloe.com', 'https://fantasyhawk.benloe.com/'],
  ['https://auth.benloe.com/dashboard', 'https://auth.benloe.com/dashboard'],
  [
    'https://tipoff.benloe.com/upload.html',
    'https://tipoff.benloe.com/upload.html',
  ],
  [
    'https://kickball.benloe.com/games/12?x=1&y=2#top',
    'https://kickball.benloe.com/games/12?x=1&y=2#top',
  ],
  [
    'https://secrets.benloe.com/sets/cabinet',
    'https://secrets.benloe.com/sets/cabinet',
  ],
  ['https://gavel.benloe.com/#/board', 'https://gavel.benloe.com/#/board'],
];

const REDIRECTS_NEVER: unknown[] = [
  'https://attacker.net',
  'https://evil.benloe.com.attacker.net/',
  'https://x.benloe.com.evil.io/path',
  'https://benloe.com.evil.io',
  'https://evilbenloe.com',
  'https://benloe.com@attacker.net/',
  'https://attacker.net\\@benloe.com/',
  'https://user:pw@benloe.com/',
  'https://benloe.com:8443/',
  'https://benloe.com./',
  'http://benloe.com',
  'http://dada.benloe.com/',
  '/.//attacker.net',
  '/..//attacker.net',
  '/x/..//attacker.net',
  '/./\\attacker.net',
  '//attacker.net',
  '//attacker.net/benloe.com',
  '/\\attacker.net',
  '/\\/attacker.net',
  '\\\\attacker.net',
  '/\t/attacker.net',
  'javascript:alert(document.domain)',
  'JaVaScRiPt:alert(1)',
  'java\tscript:alert(1)',
  ' javascript:alert(1)',
  'javascript://benloe.com/%0aalert(1)',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1)',
  'ftp://benloe.com/',
  'benloe.com',
  'dashboard',
  "';alert(1);//",
  "\\';alert(1);//",
  '</script><script>alert(1)</script>',
  '',
  `https://benloe.com/${'a'.repeat(3000)}`,
  undefined,
  null,
  42,
  ['https://benloe.com', 'https://attacker.net'],
  { href: 'https://benloe.com' },
];

const REDIRECTS_DEV_ONLY: Array<[string, string]> = [
  ['http://localhost:3002/dashboard', 'http://localhost:3002/dashboard'],
  ['http://localhost:5173/games', 'http://localhost:5173/games'],
  ['http://127.0.0.1:4150/dashboard', 'http://127.0.0.1:4150/dashboard'],
];

for (const mode of ['production', 'development'] as const) {
  inMode(mode, () => {
    for (const [input, expected] of REDIRECTS_OK) {
      check(`redirect kept (${mode}): ${input}`, safeRedirect(input, FB), expected);
    }
    for (const input of REDIRECTS_NEVER) {
      check(
        `redirect refused (${mode}): ${JSON.stringify(input)?.slice(0, 60)}`,
        safeRedirect(input, FB),
        FB
      );
    }
    for (const [input, expected] of REDIRECTS_DEV_ONLY) {
      check(
        `redirect ${mode === 'production' ? 'refused' : 'kept'} (${mode}): ${input}`,
        safeRedirect(input, FB),
        mode === 'production' ? FB : expected
      );
    }
  });
}

// A relative path that the parser normalises stays on this site.
check('redirect normalised: /a/../b', safeRedirect('/a/../b', FB), '/b');
check(
  'redirect keeps an encoded slash as a path: /%2F/attacker.net',
  safeRedirect('/%2F/attacker.net', FB),
  '/%2F/attacker.net'
);

// ------------------------------------------------------------- scriptJson

check('scriptJson plain', scriptJson('/dashboard'), '"/dashboard"');
check('scriptJson undefined', scriptJson(undefined), 'null');
check(
  'scriptJson closes no script tag',
  scriptJson('</script><script>alert(1)</script>'),
  '"\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e"'
);
check(
  'scriptJson escapes quote and backslash',
  scriptJson('\\\';alert(1)//"'),
  '"\\\\\';alert(1)//\\""'
);
check('scriptJson line separators', scriptJson('a\u2028b\u2029c\nd'), '"a\\u2028b\\u2029c\\nd"');
for (const hostile of [
  '</script>',
  "\\';alert(1);//",
  '\u2028',
  '"+alert(1)+"',
  '<!--<script>',
  '&quot;',
]) {
  const literal = scriptJson(hostile);
  check(`scriptJson round-trips ${JSON.stringify(hostile)}`, JSON.parse(literal), hostile);
  check(
    `scriptJson has no raw < > & in ${JSON.stringify(hostile)}`,
    /[<>&\u2028\u2029]/.test(literal),
    false
  );
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
