// A partner's own view of a retreat's revenue share, behind one shared
// password: /vandana shows Vandana Sharma what Sacred Remembrance has brought
// in and what is hers (Jacob, 18 Dec 2026). It is the "Revenue share" report
// of /admin/retreats/<slug>, read by the same loader (revenue-share.ts), so
// the two can never disagree; the partner never touches /admin.
//
// The gate is the /ads dashboard's (src/lib/ads/auth.ts), per partner:
//   • The password is the owner's own choice, kept as the default below, and
//     replaced by setting the Worker secret named in `passwordEnv`.
//   • The session is an HMAC-signed cookie (30 days), signed with a key
//     derived from ADMIN_SESSION_SECRET and the partner's key, so it can
//     never be replayed as an admin or ads session, nor as another partner's.
//   • A signed-in admin sees the page without the password (checked by the
//     page, with the admin's own verifySession).
//   • Wrong passwords are counted (in `events`, nothing about the visitor is
//     kept) and the form closes for a while after too many: the password is
//     a short word, so guessing must be slow.
//
// This file imports nothing, so `npm test` can run it as it is.

export type PartnerDashboard = {
  /** The path's own word: /<key>. */
  key: string;
  /** The retreat (products.slug) whose share the page shows. */
  productSlug: string;
  /** The public page of that retreat. */
  retreatPath: string;
  /** The Worker secret that replaces the default password when set. */
  passwordEnv: string;
  /** Owner-supplied default (Jacob, 18 Dec 2026). */
  defaultPassword: string;
};

export const PARTNER_DASHBOARDS: Record<string, PartnerDashboard> = {
  vandana: {
    key: 'vandana',
    productSlug: 'sacred-remembrance-2027',
    retreatPath: '/retreats/sacred-remembrance',
    passwordEnv: 'VANDANA_DASHBOARD_PASSWORD',
    defaultPassword: 'mantra',
  },
};

export function partnerDashboard(key: string): PartnerDashboard | null {
  return Object.prototype.hasOwnProperty.call(PARTNER_DASHBOARDS, key)
    ? PARTNER_DASHBOARDS[key]
    : null;
}

const SESSION_DAYS = 30;
export const PARTNER_SESSION_MAX_AGE_SECONDS = SESSION_DAYS * 86400;

/** Wrong passwords allowed per window before the form closes. */
export const PARTNER_LOGIN_MAX_FAILURES = 8;
export const PARTNER_LOGIN_WINDOW_MINUTES = 15;
export const PARTNER_LOGIN_FAILED_KIND = 'partner.login.failed';

export function partnerCookieName(d: PartnerDashboard): string {
  return `sd_partner_${d.key}`;
}

export function partnerPassword(d: PartnerDashboard, env: Record<string, unknown>): string {
  const set = env[d.passwordEnv];
  const pw = typeof set === 'string' ? set.trim() : '';
  return pw || d.defaultPassword;
}

/** Timing-safe. Case and surrounding spaces are forgiven: it is typed on a phone. */
export function checkPartnerPassword(
  d: PartnerDashboard,
  env: Record<string, unknown>,
  typed: string,
): boolean {
  return timingSafeEqual(
    (typed ?? '').trim().toLowerCase(),
    partnerPassword(d, env).toLowerCase(),
  );
}

function partnerKey(secret: string, d: PartnerDashboard): string {
  return `${secret}::partner-dashboard-v1::${d.key}`;
}

export async function signPartnerSession(
  secret: string,
  d: PartnerDashboard,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<string> {
  const payload = `partner.${d.key}.${nowSeconds + PARTNER_SESSION_MAX_AGE_SECONDS}`;
  return `${payload}.${await hmac(partnerKey(secret, d), payload)}`;
}

export async function verifyPartnerSession(
  secret: string,
  d: PartnerDashboard,
  cookie: string | null,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!secret || !cookie) return false;
  const parts = cookie.split('.');
  if (parts.length !== 4) return false;
  const [sub, key, expStr, mac] = parts;
  if (sub !== 'partner' || key !== d.key) return false;
  const exp = parseInt(expStr, 10);
  if (!Number.isFinite(exp) || exp < nowSeconds) return false;
  const expected = await hmac(partnerKey(secret, d), `${sub}.${key}.${expStr}`);
  return timingSafeEqual(mac, expected);
}

export function readPartnerCookie(d: PartnerDashboard, req: Request): string | null {
  const name = partnerCookieName(d);
  const header = req.headers.get('Cookie') ?? '';
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return rest.join('=');
  }
  return null;
}

// The cookie only travels to the partner's own page.
export function partnerCookieHeader(d: PartnerDashboard, token: string): string {
  return `${partnerCookieName(d)}=${token}; Path=/${d.key}; HttpOnly; Secure; SameSite=Lax; Max-Age=${PARTNER_SESSION_MAX_AGE_SECONDS}`;
}

export function clearPartnerCookieHeader(d: PartnerDashboard): string {
  return `${partnerCookieName(d)}=; Path=/${d.key}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

/**
 * A guest as the partner's page names them: first name and the initial of the
 * last ("Maria V."). The page is behind a shared password, so it carries no
 * full name, address or phone number; those stay in the admin.
 */
export function guestShortName(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'Guest';
  const first = casedWord(words[0]);
  if (words.length === 1) return first;
  const initial = Array.from(words[words.length - 1])[0] ?? '';
  return initial ? `${first} ${initial.toUpperCase()}.` : first;
}

// A name typed in one case throughout is given a capital; one that carries
// both cases already says how it is written (the rule of email/names.ts).
function casedWord(word: string): string {
  const hasLower = word !== word.toUpperCase();
  const hasUpper = word !== word.toLowerCase();
  if (hasLower && hasUpper) return word;
  const lower = word.toLowerCase();
  return lower.replace(/(^|[-'’])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

// ---- crypto helpers (self-contained, as in ads/auth.ts) ----

async function hmac(secret: string, msg: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(msg));
  const bytes = new Uint8Array(sig);
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
