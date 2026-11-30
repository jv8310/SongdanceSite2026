// A course or a live pass bought in the iPhone member app through Apple
// In-App Purchase, recorded here as an ordinary paid order. One door:
// AppBridge.appleOrder / appleRefund (src/worker-entrypoint.ts, through
// src/lib/app-bridge/apple.ts). The member app's API verifies the transaction
// with Apple before it calls; the site trusts the binding, as it does for every
// AppBridge method, and never talks to Apple itself.
//
// It rides the course machinery exactly as a free live pass does
// (live-pass-grant.ts), so everything that follows a paid order follows this
// one by itself: a `course_registrations` row (provider 'apple', source variant
// 'app-ios', full payment, no bumps), marked paid with the synthetic payment
// intent `apple-<transaction id>`, then the paid side effects "Mark paid" runs:
//   • pushPaidCourseRegistrationToDrip: a live pass's dates settled once, the
//     Drip tags, event and order, the certification window's Drip push, and
//     Meta's Purchase when the order is worth more than 0;
//   • notifyCourseOrder: the internal SD-ORDER (Gateway "Apple (in-app
//     purchase)", the transaction in its Notes) and the buyer's own mail for
//     that product (album delivery, "Your live pass is confirmed", the course
//     confirmation once its switch is on).
// The amount is what the buyer paid Apple, tax included, in their storefront's
// currency: the money reports read it like any other order's amount. A Sandbox
// purchase is an order at 0 (source variant 'app-ios-sandbox').
//
// One order per Apple transaction, ever: the `events` row `apple-order-<id>` is
// claimed before anything is written, and a repeat answers the first order
// (repeated: true). A failure releases the claim; a claim left behind by a
// call that died half way is taken over after two minutes, or finished when
// its order row already exists.
//
// An Apple order is never refunded from the site (isRefundable in
// admin/orders.ts): Apple refunds its own sales and tells the app, which calls
// appleRefund. That marks the order refunded in full through the same writer
// the Stripe and PayPal refunds use, so the reports and the member app's sync
// (which takes a refunded order's course away) follow.

import { findCountry } from '../countries';
import { logEventSafe } from '../registrations/db';
import { notifyCourseOrder, type OrderEnv } from '../orders/notification';
import { APPLE } from '../payments/provider';
import {
  createPendingCourseRegistration,
  getCourseRegistrationById,
  getCourseRegistrationByPaymentIntent,
  markCourseRegistrationPaid,
  markCourseRegistrationRefunded,
  setCoursePaidAt,
} from './db';
import { loadBuyerDetails } from './live-pass-plan';
import { pushPaidCourseRegistrationToDrip, type CoursePaidHandlerEnv } from './paid-handler';
import {
  appleOrderDefaults,
  appleOrderKey,
  appleOrderNote,
  applePaymentIntent,
  appleRefundKey,
  appleSourceVariant,
  parseAppleOrderInput,
  parseAppleRefundInput,
  type AppleEnvironment,
  type Refusal,
} from './apple-order-rules';

export type AppleEnv = CoursePaidHandlerEnv & OrderEnv;

export type AppleOrderInput = {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  country?: string | null;
  timezone?: string | null;
  slug: string;
  amountCents: number;
  currency: string;
  transactionId: string;
  originalTransactionId: string;
  environment: AppleEnvironment;
  purchasedAt: string;
};

export type AppleOrderAnswer = { ok: true; orderNo: string; repeated?: boolean } | Refusal;

export type AppleRefundInput = { transactionId: string; refundedAt: string; reason?: string | null };

export type AppleRefundAnswer =
  | { ok: true; orderNo: string; fullyRefunded: boolean; repeated?: boolean }
  | Refusal;

export const APPLE_ORDER_EVENT_KIND = 'course.apple.order';
export const APPLE_REFUND_EVENT_KIND = 'course.apple.refunded';
// A claim with no order behind it this long after it was made belongs to a
// call that died: the next one takes it over.
const STALE_CLAIM_SECONDS = 120;

const refuse = (error: string, message: string): Refusal => ({ ok: false, error, message });
const errorText = (err: unknown) => String(err).replace(/^Error:\s*/, '');

type Claim = { claimed: true } | { claimed: false; payload: Record<string, unknown>; stale: boolean };

// Take the `events` row for this key, or say what the earlier call left there.
async function claimOnce(db: D1Database, kind: string, key: string, payload: Record<string, unknown>): Promise<Claim> {
  const insert = () =>
    db
      .prepare(
        `INSERT OR IGNORE INTO events (registration_id, kind, source, external_id, payload_json)
         VALUES (NULL, ?, 'app', ?, ?)`,
      )
      .bind(kind, key, JSON.stringify({ ...payload, state: 'claimed' }))
      .run()
      .then((r) => (r.meta?.changes ?? 0) > 0);
  if (await insert()) return { claimed: true };
  const row = await db
    .prepare(
      `SELECT payload_json,
              CASE WHEN created_at < datetime('now', '-${STALE_CLAIM_SECONDS} seconds') THEN 1 ELSE 0 END AS stale
         FROM events WHERE external_id = ?`,
    )
    .bind(key)
    .first<{ payload_json: string | null; stale: number }>();
  // Released between the two statements: take it.
  if (!row) return (await insert()) ? { claimed: true } : { claimed: false, payload: {}, stale: false };
  let earlier: Record<string, unknown> = {};
  try {
    earlier = JSON.parse(row.payload_json ?? '{}') ?? {};
  } catch {
    /* an unreadable payload is an unfinished claim */
  }
  return { claimed: false, payload: earlier, stale: row.stale === 1 };
}

const writeClaim = (db: D1Database, key: string, payload: Record<string, unknown>) =>
  db.prepare(`UPDATE events SET payload_json = ? WHERE external_id = ?`).bind(JSON.stringify(payload), key).run().catch(() => {});
const releaseClaim = (db: D1Database, key: string) =>
  db.prepare(`DELETE FROM events WHERE external_id = ?`).bind(key).run().catch(() => {});

export async function appleOrder(env: AppleEnv, input: AppleOrderInput | Record<string, unknown>): Promise<AppleOrderAnswer> {
  const parsed = parseAppleOrderInput(input);
  if (!parsed.ok) return parsed;
  const db = env.DB;
  const { email, slug, amountCents, currency, transactionId, originalTransactionId, environment } = parsed;
  const key = appleOrderKey(transactionId);
  const intent = applePaymentIntent(transactionId);
  const facts = { email, slug, amount_cents: amountCents, currency, transaction_id: transactionId, original_transaction_id: originalTransactionId, environment };

  let regId: number | null = null;
  // Only a claim this call holds is this call's to release.
  let mine = false;
  try {
    const claim = await claimOnce(db, APPLE_ORDER_EVENT_KIND, key, facts);
    mine = claim.claimed;
    if (!claim.claimed) {
      const answer = claim.payload.answer as Extract<AppleOrderAnswer, { ok: true }> | undefined;
      if (answer?.ok) return { ...answer, repeated: true };
      // The order is written but the earlier call has not answered. Still
      // within two minutes it is taken to be running: the order is named and
      // nothing is done twice. After that it died half way, so finish it.
      const existing = await getCourseRegistrationByPaymentIntent(db, intent);
      if (existing) {
        const done = { ok: true as const, orderNo: `C-${existing.id}` };
        if (!claim.stale) return { ...done, repeated: true };
        await runPaidEffects(env, existing.id, transactionId, environment);
        await writeClaim(db, key, { ...facts, course_registration_id: existing.id, answer: done, recovered: true });
        return { ...done, repeated: true };
      }
      if (!claim.stale) {
        return refuse('in-progress', 'This Apple transaction is being recorded right now. Ask again in a minute.');
      }
      // A claim with nothing behind it: take it over.
      await releaseClaim(db, key);
      const again = await claimOnce(db, APPLE_ORDER_EVENT_KIND, key, facts);
      if (!again.claimed) return refuse('in-progress', 'This Apple transaction is being recorded right now. Ask again in a minute.');
      mine = true;
    }

    const known = !parsed.firstName || !parsed.lastName || !parsed.country ? await loadBuyerDetails(db, email) : null;
    const country = findCountry(parsed.country)?.code ?? known?.country ?? null;
    const defaults = appleOrderDefaults(slug);
    regId = await createPendingCourseRegistration(db, {
      email,
      first_name: parsed.firstName ?? known?.firstName ?? null,
      last_name: parsed.lastName ?? known?.lastName ?? null,
      country,
      phone: null,
      phone_country: null,
      timezone: parsed.timezone,
      company_name: null,
      vat_number: null,
      product_slug: slug,
      activate_choice: defaults.activate_choice,
      language_choice: defaults.language_choice,
      source_variant: appleSourceVariant(environment),
      bumps: [],
      amount_cents: amountCents,
      currency,
      consent_terms: false,
      payment_plan: 'full',
      installments_total: 1,
      provider: APPLE,
    });
    await markCourseRegistrationPaid(db, regId, intent);
    // The day the buyer paid Apple, when the app recorded it later.
    if (parsed.paidAt) await setCoursePaidAt(db, regId, parsed.paidAt);
    await writeClaim(db, key, { ...facts, course_registration_id: regId, state: 'paid' });
  } catch (err) {
    // Nothing half made stays behind: an unpaid row goes, the claim is released.
    if (regId != null) {
      await db.prepare(`DELETE FROM course_registrations WHERE id = ? AND status = 'pending'`).bind(regId).run().catch(() => {});
    }
    if (mine) await releaseClaim(db, key);
    await logEventSafe(db, {
      registration_id: null,
      kind: 'course.apple.order_error',
      source: 'system',
      payload: { ...facts, course_registration_id: regId, error: String(err) },
    });
    return refuse('failed', `The order could not be recorded: ${errorText(err)}`);
  }

  // The paid side effects, as "Mark paid" runs them. Neither throws.
  await runPaidEffects(env, regId, transactionId, environment);
  const answer = { ok: true as const, orderNo: `C-${regId}` };
  await writeClaim(db, key, { ...facts, course_registration_id: regId, answer });
  return answer;
}

async function runPaidEffects(env: AppleEnv, regId: number, transactionId: string, environment: AppleEnvironment): Promise<void> {
  try {
    await pushPaidCourseRegistrationToDrip(env, regId);
    const reg = await getCourseRegistrationById(env.DB, regId);
    if (reg) {
      await notifyCourseOrder(env, reg, {
        stripePaymentIntent: reg.stripe_payment_intent,
        stripeSubscriptionId: null,
        notes: appleOrderNote(transactionId, environment),
      });
    }
  } catch (err) {
    // The order stands; the hourly reconciles re-send what is missing.
    await logEventSafe(env.DB, {
      registration_id: null,
      kind: 'course.apple.effects_error',
      source: 'system',
      payload: { course_registration_id: regId, transaction_id: transactionId, error: String(err) },
    });
  }
}

export async function appleRefund(env: AppleEnv, input: AppleRefundInput | Record<string, unknown>): Promise<AppleRefundAnswer> {
  const parsed = parseAppleRefundInput(input);
  if (!parsed.ok) return parsed;
  const db = env.DB;
  const { transactionId, refundedAt, reason } = parsed;
  const key = appleRefundKey(transactionId);

  try {
    const reg = await getCourseRegistrationByPaymentIntent(db, applePaymentIntent(transactionId));
    if (!reg) {
      await logEventSafe(db, {
        registration_id: null,
        kind: 'course.apple.refund_unmatched',
        source: 'app',
        payload: { transaction_id: transactionId, refunded_at: refundedAt, reason },
      });
      return refuse('not-found', `No order on the site was bought with Apple transaction ${transactionId}.`);
    }
    const orderNo = `C-${reg.id}`;
    const facts = { transaction_id: transactionId, course_registration_id: reg.id, refunded_at: refundedAt, reason };

    const claim = await claimOnce(db, APPLE_REFUND_EVENT_KIND, key, facts);
    if (!claim.claimed) {
      const answer = claim.payload.answer as Extract<AppleRefundAnswer, { ok: true }> | undefined;
      if (answer?.ok) return { ...answer, repeated: true };
      if (reg.status === 'refunded') {
        const done = { ok: true as const, orderNo, fullyRefunded: true };
        await writeClaim(db, key, { ...facts, answer: done, recovered: true });
        return { ...done, repeated: true };
      }
      if (!claim.stale) return refuse('in-progress', 'This refund is being recorded right now. Ask again in a minute.');
      await releaseClaim(db, key);
      const again = await claimOnce(db, APPLE_REFUND_EVENT_KIND, key, facts);
      if (!again.claimed) return refuse('in-progress', 'This refund is being recorded right now. Ask again in a minute.');
    }

    try {
      const fresh = (await getCourseRegistrationById(db, reg.id)) ?? reg;
      if (fresh.status !== 'refunded') {
        // The day Apple gave the money back, when the app tells us later.
        if (refundedAt) {
          await db
            .prepare(`UPDATE course_registrations SET refunded_at = ? WHERE id = ? AND refunded_at IS NULL`)
            .bind(refundedAt, reg.id)
            .run();
        }
        // In full: everything the order took and has not given back yet.
        const remaining = Math.max(0, fresh.amount_cents - (fresh.refunded_amount_cents ?? 0));
        await markCourseRegistrationRefunded(db, reg.id, remaining);
      }
      const after = await getCourseRegistrationById(db, reg.id);
      const answer = { ok: true as const, orderNo, fullyRefunded: after?.status === 'refunded' };
      await writeClaim(db, key, {
        ...facts,
        amount_cents: fresh.amount_cents,
        currency: fresh.currency,
        status_before: fresh.status,
        answer,
      });
      return fresh.status === 'refunded' ? { ...answer, repeated: true } : answer;
    } catch (err) {
      await releaseClaim(db, key);
      throw err;
    }
  } catch (err) {
    await logEventSafe(db, {
      registration_id: null,
      kind: 'course.apple.refund_error',
      source: 'system',
      payload: { transaction_id: transactionId, error: String(err) },
    });
    return refuse('failed', `The refund could not be recorded: ${errorText(err)}`);
  }
}
