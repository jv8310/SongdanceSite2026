// Where a Stripe installment plan's stop must sit, and whether a paid invoice
// is one of its installments. Pure: no Stripe, no database, so `npm test`
// covers it (tests/installment-schedule.test.mjs). The callers are the hourly
// reconcile (stripe-reconcile.ts) and the invoice recorder (stripe-fulfill.ts).
//
// WHY THE SCHEDULE CHECK HAD TO REACH EVERY PLAN (December 2026). The July 2026
// fix (#398) pinned new plans' cancel_at to the billing boundary and gave the
// hourly reconcile a repair for plans made under the old math. But the repair
// only ran on rows the reconcile was already looking at for another reason: a
// plan stuck at 0/N, or one whose next installment was two days overdue. A
// healthy plan (every cycle recorded on time by the webhook) never entered
// either set, so the repair never saw it, and every plan bought before 28 July
// 2026 kept its old cancel_at: `checkout + ((N-1)×30 + 15) days`, a fortnight
// inside the final billing period. Stripe then billed that final period only up
// to the stop (C-316: CAD 72.58 of 167.50, 13 days of 30), and when the
// recorder flipped `cancel_at_period_end` on the last installment, the stop
// moved out to the period end and Stripe billed the rest of it a month later
// (CAD 94.92, the other 17 days) as a fourth charge, which the recorder counted
// as installment 4 of 3. So the reconcile now checks every live plan with
// charges still to come, once, whether or not anything else is wrong with it.

import { addMonthsUnix } from '../registrations/stripe';

// cancel_at within this many seconds of the correct boundary is left alone
// (clock/rounding noise, not drift).
export const SCHEDULE_TOLERANCE_S = 120;

// Does this cancel_at look like one of the two timestamps the old (buggy)
// scheduling math produced?
//
// This test is what makes the repair safe to run unattended. A cancel_at we
// don't recognise may be a deliberate stop the owner set by hand in the Stripe
// dashboard, and pushing that one out to the plan's full length would re-enable
// charges they cancelled. So we only ever correct a timestamp that is
// recognisably the bug:
//
//   • checkout   — `subscription created + ((N-1)×30 + 15) days`, set by the
//     webhook from its own clock a beat after the subscription was created
//     (hence the generous upper tolerance);
//   • admin stop — `paid_at + (total-1) months + 15 days`, the same "a fortnight
//     after the last charge" idea in installment-cancel.ts.
//
// Both sit ~10-16 days inside the final billing period, nowhere near the correct
// boundary, so the tolerance windows can't collide with a healthy schedule.
export function looksLikeLegacyCancelAt(
  cancelAt: number,
  anchorUnix: number,
  paidAtUnix: number | null,
  fullTotal: number,
  effTotal: number,
): boolean {
  const near = (base: number) => cancelAt >= base - 60 && cancelAt <= base + 1800;
  if (near(anchorUnix + ((fullTotal - 1) * 30 + 15) * 86400)) return true;
  if (
    paidAtUnix != null &&
    near(addMonthsUnix(paidAtUnix, effTotal - 1) + 15 * 86400)
  ) {
    return true;
  }
  return false;
}

export type ScheduleInput = {
  // The subscription, as Stripe reports it.
  subStatus: string;
  cancelAt: number | null;
  cancelAtPeriodEnd: boolean;
  anchorUnix: number | null; // billing_cycle_anchor
  // The row.
  installmentsPaid: number;
  installmentsTotal: number; // the plan as sold
  effectiveTotal: number; // honouring an admin early stop
  paidAtUnix: number | null;
  nowUnix: number;
};

export type ScheduleDecision =
  // Stripe's stop is right (or the plan is past needing one): nothing to do.
  | { action: 'ok'; reason: string }
  // Move cancel_at to `at`, the boundary after the last installment.
  | { action: 'set'; at: number }
  // Everything is charged and Stripe has no stop at all: end at period end.
  | { action: 'period_end' }
  // A stop we did not make and cannot recognise: a human's, leave it.
  | { action: 'leave'; reason: string };

export function decideScheduleRepair(s: ScheduleInput): ScheduleDecision {
  if (s.installmentsTotal <= 1) return { action: 'ok', reason: 'not a plan' };
  if (s.subStatus === 'canceled' || s.subStatus === 'incomplete_expired') {
    return { action: 'ok', reason: 'subscription ended' };
  }
  // The owner (or the recorder, after the last installment) told Stripe to end
  // at the period end: exact by construction, never moved.
  if (s.cancelAtPeriodEnd) return { action: 'ok', reason: 'ends at period end' };
  if (!s.anchorUnix) return { action: 'leave', reason: 'no billing anchor' };

  // The plan has taken everything it owes. A stop already scheduled is left
  // exactly as it is; only a plan with none needs one.
  if (s.installmentsPaid >= s.effectiveTotal) {
    return s.cancelAt != null
      ? { action: 'ok', reason: 'fully charged, stop scheduled' }
      : { action: 'period_end' };
  }

  const correct = addMonthsUnix(s.anchorUnix, s.effectiveTotal);
  if (correct <= s.nowUnix + 60) return { action: 'ok', reason: 'boundary already passed' };
  if (s.cancelAt == null) return { action: 'set', at: correct };
  if (Math.abs(s.cancelAt - correct) <= SCHEDULE_TOLERANCE_S) {
    return { action: 'ok', reason: 'on the boundary' };
  }
  if (
    looksLikeLegacyCancelAt(
      s.cancelAt,
      s.anchorUnix,
      s.paidAtUnix,
      s.installmentsTotal,
      s.effectiveTotal,
    )
  ) {
    return { action: 'set', at: correct };
  }
  return { action: 'leave', reason: 'unrecognised stop' };
}

// Is a newly paid invoice on this plan one of its installments?
//
// A fixed plan (3×/6×/12×) has exactly `installments_total` of them. A paid
// invoice that arrives once they are all recorded is not a further installment:
// it is the remainder of a final period that Stripe billed short (the old
// cancel_at above prorated it; moving the stop to the period end then billed
// the rest), or something charged by hand in Stripe. Its money is real and the
// refund panel still lists it (that reads Stripe), but counting it would read
// "4 of 3" on the orders and future-revenue pages. An open-ended monthly
// (installments_total 0) counts every charge.
export function countsAsInstallment(row: {
  installments_paid: number;
  installments_total: number;
}): boolean {
  if (row.installments_total === 0) return true;
  return row.installments_paid < Math.max(1, row.installments_total);
}

// ── A plan counted more often than Stripe charged it (December 2026) ──
//
// C-662 (3 × €156) read 3 of 3 after two charges: the first was counted twice,
// by checkout.session.completed and invoice.paid racing on the same invoice
// (stripe-fulfill.ts, installment-claim.ts). The recorder can no longer do
// that, but rows it already did it to need their count put back, and, because
// reaching the total made the recorder tell Stripe to end the subscription at
// the period's end, their stop moved back onto the boundary after the last
// installment, or the charges still owed are never taken.

export type CountRepairInput = {
  installmentsPaid: number;
  installmentsTotal: number; // the plan as sold
  subStatus: string;
  // amount_paid of every invoice Stripe reports paid on the subscription.
  paidInvoiceAmounts: number[];
  // The plan was settled in one payment outside the subscription
  // (payoff.ts): its count is the full plan whatever the subscription took.
  paidOff: boolean;
};

export type CountRepairDecision =
  | { action: 'ok'; reason: string }
  // Put installments_paid back to what Stripe charged.
  | { action: 'lower'; to: number }
  // Counted more than charged, but not something to change unattended.
  | { action: 'leave'; reason: string; charged: number };

export function decideCountRepair(s: CountRepairInput): CountRepairDecision {
  if (s.installmentsTotal <= 1) return { action: 'ok', reason: 'not a plan' };
  // What Stripe took, one per paid invoice with money on it, never more than
  // the plan's length (a short final period and its remainder are two invoices
  // for one installment; see countsAsInstallment).
  const charged = Math.min(
    s.paidInvoiceAmounts.filter((a) => a > 0).length,
    s.installmentsTotal,
  );
  if (s.installmentsPaid <= charged) return { action: 'ok', reason: 'matches Stripe' };
  if (s.paidOff) return { action: 'ok', reason: 'paid off in one payment' };
  // A subscription that has ended can take nothing more; correcting the count
  // would only change what the pages say is owed. A person decides that.
  if (s.subStatus === 'canceled' || s.subStatus === 'incomplete_expired') {
    return { action: 'leave', reason: 'subscription ended', charged };
  }
  // Never down to 0: a row with no paid invoice at all is not this bug.
  if (charged === 0) return { action: 'leave', reason: 'no paid invoice', charged };
  return { action: 'lower', to: charged };
}

export type ReopenInput = {
  subStatus: string;
  cancelAtPeriodEnd: boolean;
  anchorUnix: number | null;
  installmentsPaid: number; // after the count repair
  effectiveTotal: number;
  // Our recorder set cancel_at_period_end on this subscription because the
  // plan read complete (the `course-plan-complete-<sub>` event). A flag set by
  // hand in the Stripe dashboard is never taken off.
  stoppedByRecorder: boolean;
  nowUnix: number;
};

export type ReopenDecision =
  | { action: 'none'; reason: string }
  // Take cancel_at_period_end off and set cancel_at to `at`.
  | { action: 'reopen'; at: number }
  | { action: 'leave'; reason: string };

export function decideReopenStop(s: ReopenInput): ReopenDecision {
  if (s.subStatus === 'canceled' || s.subStatus === 'incomplete_expired') {
    return { action: 'none', reason: 'subscription ended' };
  }
  if (!s.cancelAtPeriodEnd) return { action: 'none', reason: 'no period-end stop' };
  if (s.installmentsPaid >= s.effectiveTotal) return { action: 'none', reason: 'fully charged' };
  if (!s.stoppedByRecorder) return { action: 'leave', reason: 'stop not set by the recorder' };
  if (!s.anchorUnix) return { action: 'leave', reason: 'no billing anchor' };
  const at = addMonthsUnix(s.anchorUnix, s.effectiveTotal);
  if (at <= s.nowUnix + 60) return { action: 'none', reason: 'boundary already passed' };
  return { action: 'reopen', at };
}
