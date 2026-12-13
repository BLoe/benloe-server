// Which sites artanis trusts: the one place that decides whether an Origin may
// read credentialed responses, and whether a post-login redirect target is
// somewhere we are willing to send a freshly signed-in browser.
//
// Both decisions are made on the PARSED URL's hostname. Substring tests on the
// raw string (`origin.includes('.benloe.com')`) accept look-alikes such as
// https://evil.benloe.com.attacker.net, and the WHATWG parser used here reads a
// URL the way a browser does (`\` as `/`, tabs and newlines dropped), so what
// is judged is what the browser would actually navigate to.

const SITE = 'benloe.com';

// Only used as a base to resolve relative paths against; never emitted.
const SELF_BASE = 'https://auth.benloe.com';

const MAX_REDIRECT_LENGTH = 2048;

function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

/** benloe.com itself or a true subdomain of it. */
export function isSiteHost(hostname: string): boolean {
  return hostname === SITE || hostname.endsWith(`.${SITE}`);
}

function isLocalDevHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname.endsWith('.localhost');
}

function isWeb(protocol: string): boolean {
  return protocol === 'https:' || protocol === 'http:';
}

/**
 * May this Origin header value make credentialed cross-origin requests?
 *
 * - https://benloe.com and https://<sub>.benloe.com (default port). Outside
 *   production, http and other ports are accepted for those hosts too.
 * - http(s)://localhost[:port], as before, for a frontend dev server.
 */
export function isAllowedOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  // A real Origin header is exactly scheme://host[:port]. Anything that does
  // not round-trip (a path, userinfo, upper case, a trailing dot) is refused.
  if (url.origin !== origin || !isWeb(url.protocol)) {
    return false;
  }
  if (isLocalDevHost(url.hostname)) {
    return true;
  }
  if (!isSiteHost(url.hostname)) {
    return false;
  }
  if (isProduction()) {
    return url.protocol === 'https:' && url.port === '';
  }
  return true;
}

/**
 * Reduce a requested post-login redirect to something safe to navigate to, or
 * return `fallback`.
 *
 * Accepted:
 * - a same-site relative path ("/dashboard?x=1"), returned normalised;
 * - an absolute https URL on benloe.com or a true subdomain, default port, no
 *   userinfo, returned normalised;
 * - outside production only: http(s) on localhost or 127.0.0.1, any port.
 *
 * Everything else — other hosts, other schemes (javascript:, data:),
 * protocol-relative "//host", "/\host", non-strings — gives the fallback.
 */
export function safeRedirect(value: unknown, fallback: string): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_REDIRECT_LENGTH
  ) {
    return fallback;
  }
  // No legitimate target contains control characters; browsers silently drop
  // some of them, which is how "java\tscript:" tricks work.
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    return fallback;
  }

  if (value.startsWith('/')) {
    let url: URL;
    try {
      url = new URL(value, SELF_BASE);
    } catch {
      return fallback;
    }
    // "//evil.com" and "/\evil.com" resolve to another origin.
    if (url.origin !== SELF_BASE) {
      return fallback;
    }
    // Normalisation can itself produce a protocol-relative path:
    // "/.//evil.com" has our origin but the pathname "//evil.com".
    const path = `${url.pathname}${url.search}${url.hash}`;
    if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) {
      return fallback;
    }
    return path;
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fallback;
  }
  if (url.username !== '' || url.password !== '') {
    return fallback;
  }
  if (
    url.protocol === 'https:' &&
    url.port === '' &&
    isSiteHost(url.hostname)
  ) {
    return url.href;
  }
  if (
    !isProduction() &&
    isWeb(url.protocol) &&
    (isLocalDevHost(url.hostname) || url.hostname === '127.0.0.1')
  ) {
    return url.href;
  }
  return fallback;
}

/**
 * Encode a value as a JavaScript literal that is safe inside an inline
 * <script> block. EJS's `<%= %>` HTML-escapes, which is the wrong escaping for
 * a script string: it leaves `\` and newlines alone. Use as
 * `const x = <%- scriptJson(value) %>;` (no surrounding quotes).
 */
export function scriptJson(value: unknown): string {
  return (JSON.stringify(value ?? null) ?? 'null').replace(
    /[<>&\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}
