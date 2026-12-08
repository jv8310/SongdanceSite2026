// Unsubscribe tokens + suppression list for lifecycle marketing emails.
//
// Links are self-authenticating: an HMAC-SHA256 of the (lowercased) email,
// signed with UNSUBSCRIBE_SECRET (falling back to ADMIN_SESSION_SECRET so no
// new secret is required). No DB lookup is needed to validate a link, and a
// token only ever unsubscribes the address it was minted for.
//
// Two URLs are minted per email:
//   - unsubscribePageUrl(): /unsubscribe?e=…&t=…   (human-facing confirm page,
//     linked from the email footer)
//   - oneClickUnsubscribeUrl(): /api/unsubscribe?e=…&t=…  (RFC 8058 one-click
//     POST target, referenced from the List-Unsubscribe header)
//
// Suppression only gates marketing-flavoured sends (abandoned checkout,
// post-workshop promotion, downsell). Transactional email — verification,
// confirmations, session reminders — keeps flowing.

import {
  resubscribe,
  unsubscribeFromAll,
  type DripConfig,
} from '../registrations/drip';

export function unsubscribeSecret(env: {
  UNSUBSCRIBE_SECRET?: string;
  ADMIN_SESSION_SECRET?: string;
}): string | null {
  return env.UNSUBSCRIBE_SECRET || env.ADMIN_SESSION_SECRET || null;
}

export async function unsubscribeToken(secret: string, email: string): Promise<string> {
  return hmacHex(secret, `unsub.${email.trim().toLowerCase()}`);
}

export async function verifyUnsubscribeToken(
  secret: string,
  email: string,
  token: string,
): Promise<boolean> {
  if (!email || !token) return false;
  const expected = await unsubscribeToken(secret, email);
  return timingSafeEqual(token, expected);
}

export async function unsubscribePageUrl(base: string, secret: string, email: string): Promise<string> {
  const t = await unsubscribeToken(secret, email);
  return `${base.replace(/\/$/, '')}/unsubscribe?e=${encodeURIComponent(email.trim().toLowerCase())}&t=${t}`;
}

// The page link for a broadcast that names a topic: the same page, which then
// offers "only emails about <topic>" beside "all emails". `scope: 'topic'`
// makes the topic button the first choice (the footer's topic link); without
// it "all" leads (the footer's general link). The topic is not signed — the
// token authorises the address, and a changed topic can only unsubscribe that
// same address from something else.
export async function topicUnsubscribePageUrl(
  base: string,
  secret: string,
  email: string,
  topic: string,
  scope: 'topic' | 'all',
): Promise<string> {
  const url = await unsubscribePageUrl(base, secret, email);
  return `${url}&topic=${encodeURIComponent(topic)}${scope === 'topic' ? '&scope=topic' : ''}`;
}

export async function oneClickUnsubscribeUrl(base: string, secret: string, email: string): Promise<string> {
  const t = await unsubscribeToken(secret, email);
  return `${base.replace(/\/$/, '')}/api/unsubscribe?e=${encodeURIComponent(email.trim().toLowerCase())}&t=${t}`;
}

// ── Suppression list ──────────────────────────────────────────────────────

export async function isEmailSuppressed(db: D1Database, email: string): Promise<boolean> {
  const r = await db
    .prepare('SELECT 1 AS one FROM email_suppressions WHERE email = ?')
    .bind(email.trim().toLowerCase())
    .first<{ one: number }>();
  return !!r;
}

export async function suppressEmail(db: D1Database, email: string, source: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO email_suppressions (email, reason, source) VALUES (?, 'unsubscribe', ?)
       ON CONFLICT(email) DO NOTHING`,
    )
    .bind(email.trim().toLowerCase(), source)
    .run();
}

// Suppress with an explicit reason/source (hard bounces, spam complaints,
// bounce-checker results) — like suppressEmail but not pinned to 'unsubscribe'.
// Idempotent: an already-suppressed address keeps its original reason.
export async function suppressEmailWithReason(
  db: D1Database,
  email: string,
  reason: string,
  source: string,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO email_suppressions (email, reason, source) VALUES (?, ?, ?)
       ON CONFLICT(email) DO NOTHING`,
    )
    .bind(email.trim().toLowerCase(), reason, source)
    .run();
}

// ── Topic suppressions (migration 0114) ───────────────────────────────────
// "Stop emails about the Forgiveness Course": the address stays on the list for
// everything else. Idempotent; throws when the table is missing (a preview
// before the migration) so the page can say it didn't take.

export async function suppressTopic(db: D1Database, email: string, topic: string, source: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO email_topic_suppressions (email, topic, source) VALUES (?, ?, ?)
       ON CONFLICT(email, topic) DO NOTHING`,
    )
    .bind(email.trim().toLowerCase(), topic, source)
    .run();
}

export async function unsuppressTopic(db: D1Database, email: string, topic: string): Promise<void> {
  await db
    .prepare('DELETE FROM email_topic_suppressions WHERE email = ? AND topic = ?')
    .bind(email.trim().toLowerCase(), topic)
    .run();
}

// The topics an address has stopped, oldest first. [] when none or the table
// isn't there yet.
export async function topicSuppressionsFor(
  db: D1Database,
  email: string,
): Promise<Array<{ topic: string; source: string | null; created_at: string }>> {
  try {
    const r = await db
      .prepare(
        'SELECT topic, source, created_at FROM email_topic_suppressions WHERE email = ? ORDER BY created_at',
      )
      .bind(email.trim().toLowerCase())
      .all<{ topic: string; source: string | null; created_at: string }>();
    return r.results ?? [];
  } catch {
    return [];
  }
}

// Lift a suppression — the address can receive marketing again.
export async function unsuppressEmail(db: D1Database, email: string): Promise<void> {
  await db
    .prepare('DELETE FROM email_suppressions WHERE email = ?')
    .bind(email.trim().toLowerCase())
    .run();
}

// ── Drip-synced (un)subscribe ─────────────────────────────────────────────
// The suppression table is the authoritative gate for our own marketing sends;
// these helpers additionally mirror the change into Drip so the two stay in
// step. The Drip call is best-effort: a failure never blocks the local change
// (an unsubscribe must always take effect locally, even if Drip is down).

type DripEnv = { DB: D1Database; DRIP_API_TOKEN?: string; DRIP_ACCOUNT_ID?: string };

function dripConfig(env: DripEnv): DripConfig | null {
  return env.DRIP_API_TOKEN && env.DRIP_ACCOUNT_ID
    ? { apiToken: env.DRIP_API_TOKEN, accountId: env.DRIP_ACCOUNT_ID }
    : null;
}

// Suppress locally (authoritative) + globally unsubscribe in Drip (best-effort).
export async function unsubscribeEmail(env: DripEnv, email: string, source: string): Promise<void> {
  await suppressEmail(env.DB, email, source);
  const cfg = dripConfig(env);
  if (cfg) {
    try {
      await unsubscribeFromAll(cfg, email);
    } catch {
      // Best-effort: local suppression already stops our sends.
    }
  }
}

// Lift the local suppression + resubscribe in Drip (best-effort). For a
// deliberate, consented opt-in only (admin "resubscribe" action).
export async function resubscribeEmail(env: DripEnv, email: string): Promise<void> {
  await unsuppressEmail(env.DB, email);
  const cfg = dripConfig(env);
  if (cfg) {
    try {
      await resubscribe(cfg, email);
    } catch {
      // Best-effort: the address is already un-suppressed locally.
    }
  }
}

// ── Crypto helpers ────────────────────────────────────────────────────────

async function hmacHex(secret: string, msg: string): Promise<string> {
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
