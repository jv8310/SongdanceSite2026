// One Stripe invoice, one installment: the claim and the bump behind
// recordCourseInvoiceIfNew (stripe-fulfill.ts). Database only, so `npm test`
// runs it against SQLite (tests/installment-claim.test.mjs).
//
// WHY A CLAIM, NOT A CHECK (December 2026, C-662). The recorder used to ask
// "is there a `course.installment.recorded` event for this invoice?", then
// bump `installments_paid`, then write that event. Stripe sends
// `checkout.session.completed` and `invoice.paid` for a plan's first charge
// within the same second, and the checkout handler backstops that same first
// invoice. Both deliveries passed the check before either had written the
// event, both bumped, and the second event insert then failed on the unique
// index (after its bump). So C-662 (3 × €156) read 2 of 3 after its first
// charge, and 3 of 3 after its second, at which point the recorder told Stripe
// to end the subscription at the period's end: the third charge would never
// have been taken. Now the event IS the claim: `INSERT OR IGNORE` on the
// invoice id first, and only the call whose insert landed goes on to bump.
// The bump itself also refuses to pass the plan's length, in the same
// statement, so two different invoices racing at the end of a plan cannot
// read "4 of 3" either.

import { stampPaidThrough } from './db';

export const INSTALLMENT_RECORDED_KIND = 'course.installment.recorded';

// Take the invoice. True for exactly one caller per invoice id, ever (the
// events table's unique index on external_id).
export async function claimInstallmentInvoice(
  db: D1Database,
  invoiceId: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const r = await db
    .prepare(
      `INSERT OR IGNORE INTO events (registration_id, kind, source, external_id, payload_json)
       VALUES (NULL, ?, 'system', ?, ?)`,
    )
    .bind(INSTALLMENT_RECORDED_KIND, invoiceId, JSON.stringify(payload))
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

// Give the claim back when the bump itself failed, so the next delivery (or
// the hourly reconcile) records the invoice.
export async function releaseInstallmentInvoice(
  db: D1Database,
  invoiceId: string,
): Promise<void> {
  await db
    .prepare(`DELETE FROM events WHERE external_id = ? AND kind = ?`)
    .bind(invoiceId, INSTALLMENT_RECORDED_KIND)
    .run();
}

// The claim stays (no later caller may count the invoice), but its payload
// says it was not counted: the plan already had every installment.
export async function markInvoiceNotCounted(
  db: D1Database,
  invoiceId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await db
    .prepare(`UPDATE events SET payload_json = ? WHERE external_id = ? AND kind = ?`)
    .bind(JSON.stringify({ ...payload, counted: false }), invoiceId, INSTALLMENT_RECORDED_KIND)
    .run();
}

// recordInstallmentPaid, bounded by the plan: a fixed plan (installments_total
// > 0) never goes past its total. An open-ended monthly (0) counts every
// charge. True when the row was bumped.
export async function bumpInstallmentWithinPlan(
  db: D1Database,
  id: number,
  paymentIntent: string | null,
): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE course_registrations
         SET installments_paid = installments_paid + 1,
             status = CASE WHEN status = 'cancelled' THEN status ELSE 'paid' END,
             stripe_payment_intent = COALESCE(stripe_payment_intent, ?),
             paid_at = COALESCE(paid_at, datetime('now'))
       WHERE id = ?
         AND (installments_total = 0 OR installments_paid < MAX(1, installments_total))`,
    )
    .bind(paymentIntent, id)
    .run();
  const bumped = (r.meta?.changes ?? 0) > 0;
  if (bumped) await stampPaidThrough(db, id);
  return bumped;
}

// How many invoices the recorder has counted for a row (claims marked
// `counted: false` left out). The hourly reconcile compares this with
// installments_paid to find a row counted more often than it was recorded.
export const COUNTED_INVOICES_SQL = `(SELECT COUNT(*) FROM events e
   WHERE e.kind = '${INSTALLMENT_RECORDED_KIND}'
     AND json_extract(e.payload_json, '$.course_registration_id') = cr.id
     AND COALESCE(json_extract(e.payload_json, '$.counted'), 1) <> 0)`;
