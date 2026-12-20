// Safety-net reconcile for Stripe course installment plans — the Stripe sibling
// of src/lib/payments/paypal-reconcile.ts.
//
// WHY THIS EXISTS. A Stripe course installment subscription's cycles are
// recorded by the `invoice.paid` webhook, with a single backstop at
// `checkout.session.completed` (the webhook reads the subscription's
// latest_invoice and records it if it's already paid). Both can miss the first
// charge: the checkout backstop only fires once, at completion — if the opening
// invoice hadn't settled *at that instant* (an async method like SEPA debit, or
// a few seconds' delay) it records nothing; and if the endpoint isn't subscribed
// to `invoice.paid` (or a delivery is dropped, or the endpoint's pinned API
// version renders an invoice shape the handler can't route), no later event ever
// bumps the count. Meanwhile `customer.subscription.updated` DOES flip the row's
// subscription_status to 'active', so the plan sits at 0/N, paid_at NULL, coarse
// status still pending/expired — "ACTIVE" in Stripe, "Not started" for us —
// while Stripe keeps charging the customer every month.
//
// THE SAME HOLE OPENS MID-PLAN, and that one was live until July 2026: the
// sweep only ever looked at rows stuck at 0/N. A plan whose FIRST cycle was
// recorded (by the checkout backstop) and whose later cycles were not sits at
// status 'paid', so nothing re-checked it — a €349×3 certification plan showed
// "1/3 paid · 2 left" on the future-revenue page, and counted a third of its
// revenue in the sales digests, while Stripe had charged all three. This sweep
// therefore covers BOTH: stranded rows (0/N, pending/expired) and open plans
// whose next installment is overdue.
//
// IT ALSO REPAIRS THE SCHEDULE. An installment plan is bounded by a `cancel_at`
// on the subscription, and that timestamp has to sit exactly on the billing
// boundary after the last installment: inside the final period, Stripe prorates
// that invoice (the plans created before the fix were charging ~30-50% of the
// final installment); past the boundary, it bills one more time. Every open plan
// we touch gets its cancel_at re-pinned to `billing_cycle_anchor + N months`
// (N = the effective plan length, honouring an admin-scheduled early stop), and
// since December 2026 a third pass checks EVERY live plan's stop once, healthy
// ones included — until then a plan the webhook kept up to date was never
// touched, so plans bought before the July fix still prorated their final
// installment (C-316; see installment-schedule.ts).
//
// SAFETY. Read-only against Stripe except for that cancel_at repair (which can
// only ever move the stop TO the correct boundary — it never extends a plan
// beyond its agreed number of charges, and never touches a subscription Stripe
// reports as canceled). It records only invoices Stripe reports as paid, and
// funnels everything through recordCourseInvoiceIfNew (guarded on the invoice id
// in the events log) — so a later-arriving webhook can never double-count and a
// genuinely abandoned checkout is a no-op. It respects an admin cancel/refund
// (never resurrects such a row: a refunded row is skipped outright, and a
// cancelled one is only counted up, never granted access), never performs the
// terminal cancelled flip itself (that's the webhook's job), and tolerates
// per-row Stripe errors so one bad row can't sink the sweep. No-ops entirely
// until STRIPE_SECRET_KEY is set. Steady state (webhook healthy) finds nothing.

import {
  addMonthsUnix,
  listSubscriptionInvoices,
  retrieveSubscriptionWithLatestInvoice,
  setSubscriptionCancelAt,
  setSubscriptionCancelAtPeriodEnd,
} from '../registrations/stripe';
import {
  getCourseRegistrationById,
  updateCourseSubscriptionStatus,
  type CourseRegistration,
  type SubscriptionStatus,
} from '../courses/db';
import { effectiveTotal, isOpenEndedPlan } from '../courses/installment-forecast';
import {
  recordCourseInvoiceIfNew,
  type StripeCourseFulfillEnv,
} from '../courses/stripe-fulfill';
import { logEvent, logEventSafe } from '../registrations/db';
import {
  decideCountRepair,
  decideReopenStop,
  decideScheduleRepair,
} from './installment-schedule';
import { COUNTED_INVOICES_SQL } from '../courses/installment-claim';

export type StripeReconcileEnv = StripeCourseFulfillEnv & {
  STRIPE_SECRET_KEY?: string;
};

export type StripeReconcileResult = {
  subscriptions: number; // plans that gained ≥1 installment this run
  installments: number; // total installment cycles recorded this run
  schedulesRepaired: number; // plans whose cancel_at was re-pinned
  countsRepaired: number; // plans counted more often than Stripe charged, put back
};

// A subscription row leaves the stranded set (pending/expired) the moment its
// first cycle is recorded, so this window governs how far back we still look for
// one — wide (120 days) so a stall that went unnoticed for weeks is still
// recovered; the first cycle it needs always settled within days of checkout,
// regardless of plan length (3×/6×/12×). Mirrors the PayPal reconcile.
const SUB_DAYS = 120;
// Open plans are chased for as long as one can run plus slack: a 12× plan
// started 13 months ago may still owe its last charge.
const OPEN_DAYS = 500;
const DEFAULT_CAP = 25;
// How late an installment must be before we spend a Stripe call on it. Stripe
// bills within an hour or so of the anchor and the webhook records it
// immediately; a couple of days' grace keeps a healthy plan out of the sweep
// while still catching a stall on the next tick.
const OVERDUE_GRACE_DAYS = 2;

// Stripe's live Subscription.status enum — the values we're willing to mirror
// onto the row. (We deliberately never let the sweep apply 'canceled' /
// 'incomplete_expired' terminal flips; that's the webhook's job.)
const MIRRORABLE_STATUSES = new Set<SubscriptionStatus>([
  'incomplete',
  'trialing',
  'active',
  'past_due',
  'unpaid',
  'paused',
]);

async function strandedStripeCourseSubRows(
  db: D1Database,
  dayModifier: string,
  cap: number,
): Promise<CourseRegistration[]> {
  // provider = 'stripe' is essential: unpaid PayPal rows also land in these
  // statuses and must never be polled against Stripe. Recording is safe on
  // either status (recordInstallmentPaid flips it to 'paid'), and a genuinely
  // abandoned row simply has no paid Stripe invoice to find.
  const res = await db
    .prepare(
      `SELECT * FROM course_registrations
        WHERE provider = 'stripe'
          AND status IN ('pending', 'expired')
          AND payment_plan <> 'full'
          AND stripe_subscription_id IS NOT NULL
          -- …or a monthly live pass whose first charge was scheduled for a later
          -- day (live-pass-scheduled.ts): it can be agreed long before it bills.
          AND (created_at >= datetime('now', ?)
               OR (installments_total = 0 AND access_starts_at >= datetime('now', '-30 days')))
          -- (and not before that day: there is nothing to find yet)
          AND NOT (installments_total = 0 AND installments_paid = 0
                   AND access_starts_at IS NOT NULL AND access_starts_at > datetime('now'))
        ORDER BY created_at ASC
        LIMIT ?`,
    )
    .bind(dayModifier, cap)
    .all<CourseRegistration>();
  return res.results ?? [];
}

// Open plans: at least one installment recorded, at least one still owed. Cheap
// (one indexed query, no Stripe calls) — the overdue test that decides whether
// a row is worth polling happens in JS, against the same calendar-month
// schedule the forecast projects.
async function openStripeCoursePlanRows(
  db: D1Database,
  dayModifier: string,
): Promise<CourseRegistration[]> {
  const res = await db
    .prepare(
      `SELECT * FROM course_registrations
        WHERE provider = 'stripe'
          AND installments_paid > 0
          AND stripe_subscription_id IS NOT NULL
          AND paid_at IS NOT NULL
          AND (
            (status IN ('paid', 'cancelled')
              AND installments_total > 1
              AND installments_paid < installments_total
              AND created_at >= datetime('now', ?))
            -- An open-ended monthly (the monthly live pass) while it runs: it
            -- bills for as long as it lives, so no age window.
            OR (status = 'paid'
              AND installments_total = 0
              AND COALESCE(subscription_status, 'active') NOT IN ('canceled', 'incomplete_expired'))
          )
        ORDER BY paid_at ASC`,
    )
    .bind(dayModifier)
    .all<CourseRegistration>();
  return res.results ?? [];
}

// Is the next installment on this plan late enough to be worth a Stripe call?
// Installment k (0-indexed) falls due `paid_at + k months`, so the next one is
// at index installments_paid.
function nextInstallmentOverdue(row: CourseRegistration, nowMs: number): boolean {
  // An open-ended subscription always has a next month (effectiveTotal is what
  // it has charged, so the test below would never let it through).
  if (!isOpenEndedPlan(row) && row.installments_paid >= effectiveTotal(row)) return false;
  const anchor = row.paid_at ? Date.parse(row.paid_at) : NaN;
  if (!Number.isFinite(anchor)) return false;
  const dueUnix = addMonthsUnix(
    Math.floor(anchor / 1000),
    row.installments_paid,
  );
  return dueUnix * 1000 + OVERDUE_GRACE_DAYS * 86400_000 <= nowMs;
}

// Record every settled cycle Stripe knows about that we haven't. Returns how
// many this call added.
async function recordSettledInvoices(
  env: StripeReconcileEnv,
  row: CourseRegistration,
  subscriptionId: string,
): Promise<number> {
  const invoices = await listSubscriptionInvoices(
    env.STRIPE_SECRET_KEY as string,
    subscriptionId,
    { status: 'paid' },
  );
  // Money actually in the bank. Oldest first so the first-cycle side effects
  // (access + Drip + SD-ORDER) fire on the genuine first invoice exactly once.
  const settled = invoices
    .filter((inv) => inv.paid || inv.status === 'paid')
    .sort((a, b) => a.created - b.created);
  if (settled.length === 0) return 0;

  let recorded = 0;
  for (const inv of settled) {
    // Re-fetch each iteration so installments_paid (and thus the "was this the
    // first cycle?" test inside the recorder) is fresh across a multi-cycle
    // backlog — otherwise every cycle looks like #1.
    const fresh = await getCourseRegistrationById(env.DB, row.id);
    if (!fresh) break;
    // Respect a genuine admin refund — never resurrect it. A 'cancelled' row is
    // allowed to count up (that's how a plan that ended mid-flight records the
    // charges it did take, and how a naturally-completed plan misfiled as
    // cancelled gets its true count) but recordInstallmentPaid preserves the
    // cancelled status, and the caller only ever hands us rows that already
    // have ≥1 installment, so no access is ever granted from here.
    if (fresh.status === 'refunded') break;
    if (fresh.status === 'cancelled' && fresh.installments_paid === 0) break;
    const did = await recordCourseInvoiceIfNew(
      env,
      fresh,
      inv.id,
      inv.payment_intent,
      inv.amount_paid,
    );
    if (did) recorded += 1;
  }
  return recorded;
}

// What one schedule check did: 'repaired' (Stripe changed), 'ok' (the stop was
// right, or the plan no longer needs one), 'left' (a stop we did not make and
// cannot recognise: a human's, never moved). The rules are pure, in
// installment-schedule.ts (decideScheduleRepair).
type ScheduleOutcome = 'repaired' | 'ok' | 'left';

// Re-pin the subscription's cancel_at to the billing boundary after the plan's
// last installment.
async function repairSchedule(
  env: StripeReconcileEnv,
  row: CourseRegistration,
  subscriptionId: string,
): Promise<ScheduleOutcome> {
  const fresh = (await getCourseRegistrationById(env.DB, row.id)) ?? row;
  if (fresh.installments_total <= 1) return 'ok';
  if (fresh.status === 'refunded') return 'ok';
  const total = effectiveTotal(fresh);

  const sub = await retrieveSubscriptionWithLatestInvoice(
    env.STRIPE_SECRET_KEY as string,
    subscriptionId,
  );
  const paidAtUnix = fresh.paid_at ? Math.floor(Date.parse(fresh.paid_at) / 1000) : NaN;
  const decision = decideScheduleRepair({
    subStatus: sub.status,
    cancelAt: sub.cancel_at ?? null,
    cancelAtPeriodEnd: !!sub.cancel_at_period_end,
    anchorUnix: sub.billing_cycle_anchor ?? null,
    installmentsPaid: fresh.installments_paid,
    installmentsTotal: fresh.installments_total,
    effectiveTotal: total,
    paidAtUnix: Number.isFinite(paidAtUnix) ? paidAtUnix : null,
    nowUnix: Math.floor(Date.now() / 1000),
  });

  if (decision.action === 'ok') return 'ok';
  if (decision.action === 'leave') return 'left';
  if (decision.action === 'period_end') {
    await setSubscriptionCancelAtPeriodEnd(
      env.STRIPE_SECRET_KEY as string,
      subscriptionId,
    );
    return 'repaired';
  }
  await setSubscriptionCancelAt(
    env.STRIPE_SECRET_KEY as string,
    subscriptionId,
    decision.at,
  );
  await logEvent(env.DB, {
    registration_id: null,
    kind: 'course.subscription.cancel_at.repaired',
    source: 'system',
    payload: {
      course_registration_id: fresh.id,
      subscription_id: subscriptionId,
      was: sub.cancel_at,
      now: decision.at,
      installments_total: total,
    },
  });
  return 'repaired';
}

// Every live Stripe plan with charges still to come whose stop has not been
// checked yet. The July 2026 repair only reached plans the sweep was already
// polling (stranded or overdue), so a healthy plan bought under the old math
// kept its prorating stop (see installment-schedule.ts). Each plan is checked
// once per plan length (an admin early stop changes the length, and with it the
// boundary): the check is remembered in `events`, so steady state costs one
// query and no Stripe call.
async function uncheckedScheduleRows(
  db: D1Database,
  dayModifier: string,
  cap: number,
): Promise<CourseRegistration[]> {
  const res = await db
    .prepare(
      `SELECT * FROM course_registrations cr
        WHERE provider = 'stripe'
          AND status = 'paid'
          AND installments_total > 1
          AND installments_paid >= 1
          AND installments_paid < COALESCE(MIN(cancel_after_installment, installments_total), installments_total)
          AND stripe_subscription_id IS NOT NULL
          AND COALESCE(subscription_status, 'active') NOT IN ('canceled', 'incomplete_expired')
          AND created_at >= datetime('now', ?)
          AND NOT EXISTS (
            SELECT 1 FROM events e
             WHERE e.kind = 'course.subscription.schedule_checked'
               AND e.external_id = 'schedule-checked-' || cr.id || '-' ||
                   COALESCE(MIN(cr.cancel_after_installment, cr.installments_total), cr.installments_total))
        ORDER BY paid_at ASC
        LIMIT ?`,
    )
    .bind(dayModifier, cap)
    .all<CourseRegistration>();
  return res.results ?? [];
}

async function markScheduleChecked(
  db: D1Database,
  row: CourseRegistration,
  outcome: ScheduleOutcome,
): Promise<void> {
  const total = effectiveTotal(row);
  await logEventSafe(db, {
    registration_id: null,
    kind: 'course.subscription.schedule_checked',
    source: 'system',
    external_id: `schedule-checked-${row.id}-${total}`,
    payload: { course_registration_id: row.id, outcome, installments_total: total },
  });
}

// Plans whose count runs ahead of what the recorder recorded: more
// installments_paid than counted `course.installment.recorded` claims. That is
// the trace of the race installment-claim.ts closes (two deliveries of one
// invoice, both bumping, one claim written), and of nothing healthy. Rows from
// before the recorder logged every invoice can match too; Stripe settles it,
// and each row is checked once per count (`count-checked-<id>-<n>`), so steady
// state is one query and no Stripe call.
async function overCountedRows(
  db: D1Database,
  dayModifier: string,
  cap: number,
): Promise<CourseRegistration[]> {
  const res = await db
    .prepare(
      `SELECT * FROM course_registrations cr
        WHERE provider = 'stripe'
          AND installments_total > 1
          AND installments_paid > 0
          AND stripe_subscription_id IS NOT NULL
          AND created_at >= datetime('now', ?)
          AND installments_paid > ${COUNTED_INVOICES_SQL}
          AND NOT EXISTS (
            SELECT 1 FROM events e
             WHERE e.external_id = 'count-checked-' || cr.id || '-' || cr.installments_paid)
        ORDER BY paid_at ASC
        LIMIT ?`,
    )
    .bind(dayModifier, cap)
    .all<CourseRegistration>();
  return res.results ?? [];
}

type CountOutcome = 'repaired' | 'ok' | 'left';

// Put a plan's count back to what Stripe charged and, when the recorder ended
// the subscription at the period's end because the plan read complete, move
// the stop back onto the boundary after the last installment (the rules are
// pure, in installment-schedule.ts).
async function repairCount(
  env: StripeReconcileEnv,
  row: CourseRegistration,
  subscriptionId: string,
): Promise<CountOutcome> {
  const key = env.STRIPE_SECRET_KEY as string;
  const fresh = (await getCourseRegistrationById(env.DB, row.id)) ?? row;
  const [invoices, sub] = await Promise.all([
    listSubscriptionInvoices(key, subscriptionId, { status: 'paid' }),
    retrieveSubscriptionWithLatestInvoice(key, subscriptionId),
  ]);
  const paidOff = await env.DB
    .prepare(
      `SELECT 1 AS one FROM events
        WHERE kind = 'course.plan.paid_off'
          AND json_extract(payload_json, '$.course_registration_id') = ?
        LIMIT 1`,
    )
    .bind(fresh.id)
    .first<{ one: number }>();
  const decision = decideCountRepair({
    installmentsPaid: fresh.installments_paid,
    installmentsTotal: fresh.installments_total,
    subStatus: sub.status,
    paidInvoiceAmounts: invoices
      .filter((inv) => inv.paid || inv.status === 'paid')
      .map((inv) => inv.amount_paid),
    paidOff: !!paidOff,
  });
  if (decision.action === 'ok') return 'ok';
  if (decision.action === 'leave') {
    await logEventSafe(env.DB, {
      registration_id: null,
      kind: 'course.installment.count_mismatch',
      source: 'system',
      payload: {
        course_registration_id: fresh.id,
        subscription_id: subscriptionId,
        installments_paid: fresh.installments_paid,
        charged_by_stripe: decision.charged,
        reason: decision.reason,
      },
    });
    return 'left';
  }

  // Only from the count we read: a charge recorded in between wins.
  const upd = await env.DB
    .prepare(
      `UPDATE course_registrations SET installments_paid = ?
        WHERE id = ? AND installments_paid = ?`,
    )
    .bind(decision.to, fresh.id, fresh.installments_paid)
    .run();
  if ((upd.meta?.changes ?? 0) === 0) return 'ok';
  await logEvent(env.DB, {
    registration_id: null,
    kind: 'course.installment.count_repaired',
    source: 'system',
    payload: {
      course_registration_id: fresh.id,
      subscription_id: subscriptionId,
      installments_paid_was: fresh.installments_paid,
      installments_paid_now: decision.to,
      paid_invoices: invoices.map((inv) => ({
        id: inv.id,
        number: inv.number,
        amount_paid: inv.amount_paid,
        created: inv.created,
      })),
    },
  });

  const completeKey = `course-plan-complete-${subscriptionId}`;
  const stoppedByRecorder = await env.DB
    .prepare(`SELECT 1 AS one FROM events WHERE external_id = ?`)
    .bind(completeKey)
    .first<{ one: number }>();
  const reopen = decideReopenStop({
    subStatus: sub.status,
    cancelAtPeriodEnd: !!sub.cancel_at_period_end,
    anchorUnix: sub.billing_cycle_anchor ?? null,
    installmentsPaid: decision.to,
    effectiveTotal: effectiveTotal({ ...fresh, installments_paid: decision.to }),
    stoppedByRecorder: !!stoppedByRecorder,
    nowUnix: Math.floor(Date.now() / 1000),
  });
  if (reopen.action === 'reopen') {
    // Two calls: Stripe's period-end flag and a cancel_at are one setting.
    await setSubscriptionCancelAtPeriodEnd(key, subscriptionId, false);
    await setSubscriptionCancelAt(key, subscriptionId, reopen.at);
    // The plan is not complete: let the recorder close it again at its real
    // last installment.
    await env.DB
      .prepare(`DELETE FROM events WHERE external_id = ? AND kind = 'course.subscription.completed'`)
      .bind(completeKey)
      .run();
    await logEvent(env.DB, {
      registration_id: null,
      kind: 'course.subscription.stop_reopened',
      source: 'system',
      payload: {
        course_registration_id: fresh.id,
        subscription_id: subscriptionId,
        cancel_at: reopen.at,
        installments_paid: decision.to,
      },
    });
  } else if (reopen.action === 'leave') {
    await logEventSafe(env.DB, {
      registration_id: null,
      kind: 'course.subscription.stop_left',
      source: 'system',
      payload: {
        course_registration_id: fresh.id,
        subscription_id: subscriptionId,
        reason: reopen.reason,
      },
    });
  }
  return 'repaired';
}

async function markCountChecked(
  db: D1Database,
  row: CourseRegistration,
  outcome: CountOutcome,
): Promise<void> {
  const now = await db
    .prepare(`SELECT installments_paid AS n FROM course_registrations WHERE id = ?`)
    .bind(row.id)
    .first<{ n: number }>();
  const n = now?.n ?? row.installments_paid;
  await logEventSafe(db, {
    registration_id: null,
    kind: 'course.installment.count_checked',
    source: 'system',
    external_id: `count-checked-${row.id}-${n}`,
    payload: { course_registration_id: row.id, outcome, installments_paid: n },
  });
}

export async function reconcileStripeCourseOrders(
  env: StripeReconcileEnv,
  opts: { subDays?: number; cap?: number } = {},
): Promise<StripeReconcileResult> {
  const result: StripeReconcileResult = {
    subscriptions: 0,
    installments: 0,
    schedulesRepaired: 0,
    countsRepaired: 0,
  };
  // No-op until the Stripe key exists (mirrors the PayPal reconcile's gate).
  if (!env.STRIPE_SECRET_KEY) return result;

  const cap = Math.max(1, Math.floor(opts.cap ?? DEFAULT_CAP));
  const subMod = `-${Math.max(1, Math.floor(opts.subDays ?? SUB_DAYS))} days`;
  const nowMs = Date.now();

  // ── Pass 1: plans stuck at 0/N (never recognised at all) ──
  for (const row of await strandedStripeCourseSubRows(env.DB, subMod, cap)) {
    const subscriptionId = row.stripe_subscription_id;
    if (!subscriptionId) continue;
    try {
      const recorded = await recordSettledInvoices(env, row, subscriptionId);
      if (recorded > 0) {
        result.subscriptions += 1;
        result.installments += recorded;
        // Mirror the live subscription status onto the row (cosmetic — the
        // money is already recorded). Only the non-terminal states; leave the
        // cancelled/expired flip to the webhook so we never cancel a plan.
        try {
          const sub = await retrieveSubscriptionWithLatestInvoice(
            env.STRIPE_SECRET_KEY,
            subscriptionId,
          );
          const status = sub.status as SubscriptionStatus;
          if (MIRRORABLE_STATUSES.has(status)) {
            await updateCourseSubscriptionStatus(env.DB, subscriptionId, status);
          }
        } catch {
          // Status mirror is cosmetic; the money is already recorded.
        }
      }
      if ((await repairSchedule(env, row, subscriptionId)) === 'repaired') {
        result.schedulesRepaired += 1;
      }
    } catch {
      // Transient Stripe error / rate limit — leave the row for the next tick.
      // The whole sweep must never throw on one bad row.
      continue;
    }
  }

  // ── Pass 2: open plans whose next installment is overdue ──
  // These are the mid-plan stalls: money charged by Stripe, never recorded
  // here. A healthy plan is filtered out before any Stripe call.
  const openMod = `-${OPEN_DAYS} days`;
  const openRows = (await openStripeCoursePlanRows(env.DB, openMod))
    .filter((row) => nextInstallmentOverdue(row, nowMs))
    .slice(0, cap);
  for (const row of openRows) {
    const subscriptionId = row.stripe_subscription_id;
    if (!subscriptionId) continue;
    try {
      const recorded = await recordSettledInvoices(env, row, subscriptionId);
      if (recorded > 0) {
        result.subscriptions += 1;
        result.installments += recorded;
      }
      if ((await repairSchedule(env, row, subscriptionId)) === 'repaired') {
        result.schedulesRepaired += 1;
      }
    } catch {
      continue;
    }
  }

  // ── Pass 3: every live plan's stop, checked once ──
  // A healthy plan never enters passes 1 or 2, so this is the only place a
  // plan bought under the old cancel_at math gets its stop moved before its
  // final invoice prorates (installment-schedule.ts). Remembered per plan, so
  // it costs nothing once every plan has been seen.
  for (const row of await uncheckedScheduleRows(env.DB, openMod, cap)) {
    const subscriptionId = row.stripe_subscription_id;
    if (!subscriptionId) continue;
    try {
      const outcome = await repairSchedule(env, row, subscriptionId);
      if (outcome === 'repaired') result.schedulesRepaired += 1;
      await markScheduleChecked(env.DB, row, outcome);
    } catch {
      // Stripe unreadable this tick: not marked, so the next tick tries again.
      continue;
    }
  }

  // ── Pass 4: plans counted more often than Stripe charged ──
  // After pass 2, so a charge that is merely late has been recorded first.
  for (const row of await overCountedRows(env.DB, openMod, cap)) {
    const subscriptionId = row.stripe_subscription_id;
    if (!subscriptionId) continue;
    try {
      const outcome = await repairCount(env, row, subscriptionId);
      if (outcome === 'repaired') result.countsRepaired += 1;
      await markCountChecked(env.DB, row, outcome);
    } catch {
      // Stripe unreadable this tick: not marked, so the next tick tries again.
      continue;
    }
  }

  return result;
}
