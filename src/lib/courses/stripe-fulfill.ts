// Shared, idempotent fulfilment for a Stripe course installment invoice.
//
// This is the single place that turns "a Stripe invoice for a course
// subscription has settled" into our side effects: bump installments_paid,
// grant access on the first cycle, hand off to Drip, and send the internal
// SD-ORDER notification. Both the Stripe webhook (invoice.paid +
// checkout.session.completed backstop) AND the hourly safety-net reconcile
// (src/lib/payments/stripe-reconcile.ts) call it, so recognition converges
// no matter which path sees the money first.
//
// Idempotency is keyed on the Stripe invoice id: a
// `course.installment.recorded` event with the invoice id as `external_id` is
// inserted FIRST, as a claim (INSERT OR IGNORE on its unique index), and only
// the caller whose insert landed bumps the count. That guard is what makes the
// webhook's two paths and the reconcile safe to run against the same charge,
// also at the same moment (installment-claim.ts).

import { getCourseRegistrationById, type CourseRegistration } from './db';
import {
  bumpInstallmentWithinPlan,
  claimInstallmentInvoice,
  markInvoiceNotCounted,
  releaseInstallmentInvoice,
} from './installment-claim';
import { effectiveTotal } from './installment-forecast';
import { closePlanAtGateway } from './installment-cancel';
import { logEvent } from '../registrations/db';
import {
  pushPaidCourseRegistrationToDrip,
  type CoursePaidHandlerEnv,
} from './paid-handler';
import { setSubscriptionCancelAtPeriodEnd } from '../registrations/stripe';
import { notifyCourseOrder, type OrderEnv } from '../orders/notification';
import { countsAsInstallment } from '../payments/installment-schedule';

// The union of everything the fulfilment side effects need: the Drip handoff
// (CoursePaidHandlerEnv) and the SD-ORDER notification (OrderEnv). The worker's
// full `Env` satisfies both, so callers just pass `env`.
export type StripeCourseFulfillEnv = CoursePaidHandlerEnv &
  OrderEnv & { STRIPE_SECRET_KEY?: string };

// The plan just took its last installment — tell Stripe to stop at the end of
// the period it's now in. This is the proration-free stop (a cancel_at
// timestamp can only be exact if it lands precisely on the billing boundary;
// `cancel_at_period_end` is that boundary by definition), and it makes the
// plan's end correct even for a subscription whose scheduled cancel_at was
// never set or was set wrong. Best-effort: the money is already recorded, and
// the scheduled cancel_at plus the hourly reconcile's schedule repair both
// still bound the plan if this call fails.
async function stopSubscriptionAtPeriodEnd(
  env: StripeCourseFulfillEnv,
  courseRegId: number,
): Promise<void> {
  const reg = await getCourseRegistrationById(env.DB, courseRegId);
  if (!reg || reg.provider === 'paypal') return;
  if (!reg.stripe_subscription_id || !env.STRIPE_SECRET_KEY) return;
  if (reg.installments_total <= 1) return;
  if (reg.installments_paid < effectiveTotal(reg)) return;
  if (
    reg.subscription_status === 'canceled' ||
    reg.subscription_status === 'incomplete_expired'
  ) {
    return;
  }
  try {
    await setSubscriptionCancelAtPeriodEnd(
      env.STRIPE_SECRET_KEY,
      reg.stripe_subscription_id,
    );
    await logEvent(env.DB, {
      registration_id: null,
      kind: 'course.subscription.completed',
      source: 'system',
      external_id: `course-plan-complete-${reg.stripe_subscription_id}`,
      payload: {
        course_registration_id: reg.id,
        subscription_id: reg.stripe_subscription_id,
        installments_paid: reg.installments_paid,
        installments_total: reg.installments_total,
      },
    });
  } catch (err) {
    await logEvent(env.DB, {
      registration_id: null,
      kind: 'course.subscription.completed.failed',
      source: 'system',
      payload: {
        course_registration_id: reg.id,
        subscription_id: reg.stripe_subscription_id,
        error: String(err),
      },
    });
  }
}

// Record one Stripe invoice as one installment, once. Both `invoice.paid` and
// the `checkout.session.completed` subscription backstop (and the hourly
// reconcile) can land on the same first invoice, often in the same second; the
// claim on the invoice id makes every caller but the first a no-op. Returns
// true if this call actually bumped the count.
export async function recordCourseInvoiceIfNew(
  env: StripeCourseFulfillEnv,
  courseReg: CourseRegistration,
  invoiceId: string,
  paymentIntent: string | null,
  // What the invoice took, when the caller has it. A €0 invoice on a monthly is
  // the opening of a deferred start (its trial), not a month: the first real
  // charge comes on the day it starts (live-pass-scheduled.ts).
  amountPaid?: number | null,
): Promise<boolean> {
  if (amountPaid === 0 && courseReg.installments_total === 0) return false;

  // Take the invoice first; only the call whose claim lands goes on. A check
  // followed by a write let checkout.session.completed and invoice.paid, which
  // Stripe sends within the same second, both count the first charge (C-662,
  // installment-claim.ts).
  const claimPayload = {
    course_registration_id: courseReg.id,
    invoice_id: invoiceId,
    payment_intent: paymentIntent,
    amount_paid: amountPaid ?? null,
  };
  if (!(await claimInstallmentInvoice(env.DB, invoiceId, claimPayload))) return false;

  // Every installment of a fixed plan is already recorded: this invoice is the
  // remainder of a final period Stripe billed short, or a charge made by hand
  // in Stripe (installment-schedule.ts, countsAsInstallment). The claim stays,
  // so no later caller records it either, but it is never counted as
  // installment N+1. The bump below makes the same test in its own statement.
  let bumped = false;
  if (countsAsInstallment(courseReg)) {
    try {
      bumped = await bumpInstallmentWithinPlan(env.DB, courseReg.id, paymentIntent);
    } catch (err) {
      await releaseInstallmentInvoice(env.DB, invoiceId);
      throw err;
    }
  }
  if (!bumped) {
    await markInvoiceNotCounted(env.DB, invoiceId, {
      ...claimPayload,
      reason: 'beyond_plan',
      installments_paid: courseReg.installments_paid,
      installments_total: courseReg.installments_total,
    });
    await logEvent(env.DB, {
      registration_id: null,
      kind: 'course.installment.beyond_plan',
      source: 'stripe',
      payload: {
        course_registration_id: courseReg.id,
        invoice_id: invoiceId,
        amount_paid: amountPaid ?? null,
      },
    });
    if (courseReg.status === 'refunded' || courseReg.status === 'cancelled') {
      await closePlanAtGateway(env as any, courseReg.id, 'charged_after_close');
    } else {
      await stopSubscriptionAtPeriodEnd(env, courseReg.id);
    }
    return false;
  }

  const wasFirstPayment = courseReg.installments_paid === 0;
  // Same guard as the PayPal recorder: a charge on a plan already closed here.
  const closedBefore =
    !wasFirstPayment &&
    (courseReg.status === 'refunded' || courseReg.status === 'cancelled');
  if (wasFirstPayment) {
    await pushPaidCourseRegistrationToDrip(env, courseReg.id);
    // Internal SD-ORDER notification (idempotent; never blocks fulfilment).
    await notifyCourseOrder(env, courseReg, {
      stripePaymentIntent: paymentIntent,
      stripeSubscriptionId: courseReg.stripe_subscription_id,
    });
  }
  // If that was the plan's final installment, close the subscription at the
  // period boundary (no proration, no further charge). Re-reads the row so the
  // just-incremented count is the one we test.
  await stopSubscriptionAtPeriodEnd(env, courseReg.id);
  if (closedBefore) {
    await logEvent(env.DB, {
      registration_id: null,
      kind: 'course.installment.charged_after_close',
      source: 'stripe',
      payload: {
        course_registration_id: courseReg.id,
        invoice_id: invoiceId,
        status_before: courseReg.status,
      },
    });
    await closePlanAtGateway(env as any, courseReg.id, 'charged_after_close');
  }
  return true;
}
