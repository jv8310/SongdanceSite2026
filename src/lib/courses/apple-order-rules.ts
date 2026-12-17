// The pure half of an Apple in-app purchase recorded as a site order
// (apple-order.ts): what the member app may send, which products it may sell,
// and the keys the order and its refund are claimed under. No imports that run,
// so `npm test` (tests/apple-order.test.mjs) reads this file as it stands.

import type { ActivateChoice } from './db';
import type { JourneyLanguageChoice } from './journeys';

// What the iPhone app sells. Each is a slug the site's own checkouts write to
// course_registrations.product_slug, so everything that reads a paid order
// already knows it. Not sold there: the journeys' PRO tiers and bundles, the
// monthly live pass, the private session.
export const APPLE_ORDER_SLUGS = [
  'svh-12week',
  'cc-cert',
  'cc-bundle',
  'grief-course',
  'forgiveness-course',
  'asj',
  'mmj',
  'inner-child',
  'album-empowering-you',
  'live-pass-1m',
  'live-pass-3m',
  'live-pass-6m',
  'live-pass-12m',
] as const;
// And, from the app's store build 1.0.3 (17 Dec 2026), a ticket for one Saturday
// Sangha: `sangha-<the app's session id>`, the slug the /sangha checkout writes
// (src/lib/sangha/rules.ts, which keeps the same shape; a test holds the two
// together). One Apple product serves every date, so the slug is not a fixed
// list: the app names the session the ticket is for.
const APPLE_SANGHA_SLUG_RE = /^sangha-[a-z0-9][a-z0-9-]{5,63}$/;
export type AppleOrderSlug = (typeof APPLE_ORDER_SLUGS)[number] | `sangha-${string}`;

export function isAppleOrderSlug(slug: unknown): slug is AppleOrderSlug {
  if (typeof slug !== 'string') return false;
  return (APPLE_ORDER_SLUGS as readonly string[]).includes(slug) || APPLE_SANGHA_SLUG_RE.test(slug);
}

// The columns a product needs beside its slug, as the web checkout stores them
// for a buyer who chooses nothing:
//   cc-cert   → 'now'  (CCRegister posts 'now' whenever its toggle is not shown)
//   cc-bundle → 'wait' (the toggle's checked radio: the 12 weeks first)
//   asj       → null   (no edition asked: the English one, journeyDrip's default)
export function appleOrderDefaults(slug: AppleOrderSlug): {
  activate_choice: ActivateChoice | null;
  language_choice: JourneyLanguageChoice | null;
} {
  if (slug === 'cc-cert') return { activate_choice: 'now', language_choice: null };
  if (slug === 'cc-bundle') return { activate_choice: 'wait', language_choice: null };
  return { activate_choice: null, language_choice: null };
}

export type AppleEnvironment = 'Production' | 'Sandbox';

// The order's payment intent, which is how a refund finds the order again
// (course_registrations.stripe_payment_intent, like `comp-<id>` and
// `manual-<id>`: a synthetic id no gateway knows).
export const APPLE_INTENT_PREFIX = 'apple-';
export function applePaymentIntent(transactionId: string): string {
  return `${APPLE_INTENT_PREFIX}${transactionId}`;
}
export function isAppleOrderIntent(intent: string | null | undefined): boolean {
  return !!intent && intent.startsWith(APPLE_INTENT_PREFIX);
}

// The `events` claims: one order per transaction, ever, and one refund.
export function appleOrderKey(transactionId: string): string {
  return `apple-order-${transactionId}`;
}
export function appleRefundKey(transactionId: string): string {
  return `apple-refund-${transactionId}`;
}

export function appleSourceVariant(environment: AppleEnvironment): 'app-ios' | 'app-ios-sandbox' {
  return environment === 'Sandbox' ? 'app-ios-sandbox' : 'app-ios';
}

// The SD-ORDER's Notes line.
export function appleOrderNote(transactionId: string, environment: AppleEnvironment): string {
  return `Bought in the iPhone app (Apple in-app purchase, transaction ${transactionId}${environment === 'Sandbox' ? ', Sandbox test purchase' : ''})`;
}

export type Refusal = { ok: false; error: string; message: string };
const refuse = (error: string, message: string): Refusal => ({ ok: false, error, message });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Apple's transaction ids are digits.
const TRANSACTION_RE = /^\d{1,40}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
// A guard against a figure sent in the wrong unit, not a price list.
export const APPLE_AMOUNT_MAX_CENTS = 100_000_000;

function cleanName(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
  return s || null;
}

function cleanTimezone(raw: unknown): string | null {
  const tz = typeof raw === 'string' ? raw.trim() : '';
  if (!tz || tz.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

// An ISO instant → the 'YYYY-MM-DD HH:MM:SS' UTC stamp the database keeps, or
// null when it is not a date or lies ahead of now (a clock that runs fast must
// not put an order in tomorrow's figures).
export function utcStampOf(raw: unknown, nowMs: number): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const ms = Date.parse(raw.trim());
  if (!Number.isFinite(ms) || ms > nowMs + 5 * 60 * 1000) return null;
  return new Date(Math.min(ms, nowMs)).toISOString().slice(0, 19).replace('T', ' ');
}

export type AppleOrderParsed = {
  ok: true;
  email: string;
  firstName: string | null;
  lastName: string | null;
  country: string | null; // two capitals, not yet checked against the country list
  timezone: string | null;
  slug: AppleOrderSlug;
  amountCents: number; // 0 for a Sandbox purchase, whatever was sent
  currency: string;
  transactionId: string;
  originalTransactionId: string;
  environment: AppleEnvironment;
  paidAt: string | null; // UTC stamp of purchasedAt; null = the moment it is recorded
};

// Check and tidy what the app sends. Pure; the answer is a refusal or the
// cleaned order. The app has verified the transaction with Apple before it
// calls: nothing here is a second verification, only a guard on the shape.
export function parseAppleOrderInput(input: unknown, nowMs: number = Date.now()): AppleOrderParsed | Refusal {
  const i = (input ?? {}) as Record<string, unknown>;
  const email = String(i.email ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) return refuse('invalid-email', 'That is not a valid email address.');
  if (!isAppleOrderSlug(i.slug)) {
    return refuse('unknown-product', `"${String(i.slug ?? '').slice(0, 60)}" is not a product the iPhone app sells.`);
  }
  const environment = i.environment;
  if (environment !== 'Production' && environment !== 'Sandbox') {
    return refuse('invalid-environment', 'The environment must be Production or Sandbox.');
  }
  const transactionId = String(i.transactionId ?? '').trim();
  if (!TRANSACTION_RE.test(transactionId)) return refuse('invalid-transaction', 'The Apple transaction id is missing or not a number.');
  const originalTransactionId = String(i.originalTransactionId ?? '').trim();
  if (!TRANSACTION_RE.test(originalTransactionId)) {
    return refuse('invalid-transaction', 'The original Apple transaction id is missing or not a number.');
  }
  const currency = String(i.currency ?? '').trim().toUpperCase();
  if (!CURRENCY_RE.test(currency)) return refuse('invalid-currency', 'The currency must be a three-letter ISO 4217 code.');
  const sent = i.amountCents;
  if (typeof sent !== 'number' || !Number.isInteger(sent) || sent < 0 || sent > APPLE_AMOUNT_MAX_CENTS) {
    return refuse('invalid-amount', 'The amount must be a whole number of minor units, 0 or more.');
  }
  const country = typeof i.country === 'string' && /^[A-Za-z]{2}$/.test(i.country.trim()) ? i.country.trim().toUpperCase() : null;
  return {
    ok: true,
    email,
    firstName: cleanName(i.firstName),
    lastName: cleanName(i.lastName),
    country,
    timezone: cleanTimezone(i.timezone),
    slug: i.slug,
    // A Sandbox purchase moved no money.
    amountCents: environment === 'Sandbox' ? 0 : sent,
    currency,
    transactionId,
    originalTransactionId,
    environment,
    paidAt: utcStampOf(i.purchasedAt, nowMs),
  };
}

export type AppleRefundParsed = {
  ok: true;
  transactionId: string;
  refundedAt: string | null; // UTC stamp; null = the moment it is recorded
  reason: string | null;
};

export function parseAppleRefundInput(input: unknown, nowMs: number = Date.now()): AppleRefundParsed | Refusal {
  const i = (input ?? {}) as Record<string, unknown>;
  const transactionId = String(i.transactionId ?? '').trim();
  if (!TRANSACTION_RE.test(transactionId)) return refuse('invalid-transaction', 'The Apple transaction id is missing or not a number.');
  const reason = typeof i.reason === 'string' ? i.reason.trim().slice(0, 200) || null : null;
  return { ok: true, transactionId, refundedAt: utcStampOf(i.refundedAt, nowMs), reason };
}
