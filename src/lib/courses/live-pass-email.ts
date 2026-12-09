// "Your live pass is confirmed" — the buyer's own email when a live pass is
// paid. Called from notifyCourseOrder, so every fulfilment path sends it
// (Stripe webhook, PayPal, admin mark-paid, and the hourly reconcile).
//
// It names the pass's months, their first and last day, why they begin on that
// day when it is not today (their course's live sessions still run, or an
// earlier pass comes first), and, with the add-on, how long the window to apply
// for certification now stays open. The days are the ones the payment wrote
// onto the order (settleLivePassPeriod). The member app writes "ends soon" in
// the pass's last week and "has ended" itself (songdance-app,
// apps/api/src/lib/live-pass-notices.ts); where it knows more than this site
// (extra time an admin gave), its day is the one that counts.
//
// Transactional (it is the receipt of access), so never suppression-gated.
// Idempotent on its own `events` claim (`live-pass-confirmed-<id>`), released on
// failure so a webhook redelivery or the reconcile retries. Never throws into
// the caller — a mail hiccup must not roll back a paid order.

import { getCourseRegistrationById, type CourseRegistration } from './db';
import { logEvent } from '../registrations/db';
import { livePassConfirmedEmail, livePassManageLinkEmail, livePassMonthlyConfirmedEmail } from '../workshops/emails';
import { formatMoney, type SupportedCurrency } from '../workshops/currency';
import { buildLivePassManageUrl } from './live-pass-manage-link';
import { monthlyPaidThroughDay } from './live-pass-monthly';
import { sendEmail } from '../workshops/resend';
import { businessDayOf } from '../workshops/periods';
import { certWindowForEmail } from './cert-window';
import {
  hasCertExtension,
  isLivePassMonthlySlug,
  isLivePassSlug,
  livePassContents,
  livePassMonthsLabel,
  livePassMonthsOf,
  monthlyFirstMonthExtraCents,
 monthlySaleForOrder } from './live-pass';
import { planLivePass, settleLivePassPeriod } from './live-pass-plan';

// Where the sessions are: the member app's Events tab (circle.songdance.co
// moves from Mighty to the app at cutover; the path is the same in both).
export const LIVE_PASS_EVENTS_URL = 'https://circle.songdance.co/events';

type MailEnv = {
  DB: D1Database;
  RESEND_API_KEY?: string;
  RESEND_REPLY_TO?: string;
  // For the monthly's manage link; without them its email says "reply to cancel".
  ADMIN_SESSION_SECRET?: string;
  PUBLIC_BASE_URL?: string;
};

const baseUrlOf = (env: MailEnv) => (env.PUBLIC_BASE_URL ?? 'https://songdance.co').replace(/\/+$/, '');

export async function livePassManageUrlFor(env: MailEnv, regId: number): Promise<string | null> {
  if (!env.ADMIN_SESSION_SECRET) return null;
  return buildLivePassManageUrl(env.ADMIN_SESSION_SECRET, baseUrlOf(env), regId);
}

const fmtDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export async function sendLivePassConfirmation(env: MailEnv, passed: CourseRegistration): Promise<void> {
  if (!env.RESEND_API_KEY) return;
  if (isLivePassMonthlySlug(passed.product_slug)) return sendMonthlyConfirmation(env, passed);
  if (!isLivePassSlug(passed.product_slug)) return;
  // The Stripe webhook hands over the row as it was before it was marked paid:
  // read it again, and write only for a pass that really is paid.
  const reg = await getCourseRegistrationById(env.DB, passed.id).catch(() => null);
  if (!reg || reg.status !== 'paid') return;
  const months = livePassMonthsOf(reg.product_slug);
  if (!months) return;

  const externalId = `live-pass-confirmed-${reg.id}`;
  let claimed = false;
  try {
    const r = await env.DB
      .prepare(
        `INSERT OR IGNORE INTO events (registration_id, kind, source, external_id)
         VALUES (NULL, 'live_pass.confirmation.sent', 'system', ?)`,
      )
      .bind(externalId)
      .run();
    claimed = (r.meta?.changes ?? 0) > 0;
    if (!claimed) return; // already confirmed for this order

    // The dates the payment fixed (settled once; a second call reads them back).
    const period = await settleLivePassPeriod(env.DB, reg);
    if (!period) throw new Error('live pass period not settled');
    const paidOn = businessDayOf(reg.paid_at ?? reg.created_at);
    const plan = await planLivePass(env.DB, reg.email, { today: paidOn, onlyPassesBefore: reg.id });
    // The first day of its months. A period read back from the order (a second
    // call) has none: the plan as it stood on the paid day gives the same day.
    const runsFrom = period.runsFrom ?? plan.periods[months].runsFrom ?? period.startsOn;
    const extension = hasCertExtension(reg.bumps);
    const window = extension ? await certWindowForEmail(env.DB, reg.email) : null;

    const content = livePassConfirmedEmail({
      name: reg.first_name,
      loginEmail: reg.email,
      contents: livePassContents(months),
      monthsLabel: livePassMonthsLabel(months),
      startsLabel: fmtDay(runsFrom),
      startsToday: runsFrom <= paidOn,
      untilLabel: fmtDay(period.endsOn),
      courseUntilLabel: plan.liveUntil && period.startsOn > paidOn ? fmtDay(plan.liveUntil) : null,
      monthlyUntilLabel:
        plan.monthlyUntil && period.startsOn > paidOn && (!plan.liveUntil || plan.monthlyUntil > plan.liveUntil)
          ? fmtDay(plan.monthlyUntil)
          : null,
      // An earlier pass holds this one back (its months begin after startsOn).
      passRunning: runsFrom > period.startsOn,
      certWindowUntilLabel: window?.endsOn ? fmtDay(window.endsOn) : null,
      eventsUrl: LIVE_PASS_EVENTS_URL,
    });
    await sendEmail({
      apiKey: env.RESEND_API_KEY,
      replyTo: env.RESEND_REPLY_TO,
      to: reg.email,
      subject: content.subject,
      html: content.html,
      text: content.text,
      entityRefId: externalId,
      track: { db: env.DB, type: 'live_pass_confirmed' },
    });
  } catch (err) {
    if (claimed) {
      await env.DB
        .prepare(`DELETE FROM events WHERE external_id = ? AND kind = 'live_pass.confirmation.sent'`)
        .bind(externalId)
        .run()
        .catch(() => {});
    }
    await logEvent(env.DB, {
      registration_id: null,
      kind: 'live_pass.confirmation.error',
      source: 'system',
      payload: { course_registration_id: reg.id, error: String(err) },
    }).catch(() => {});
  }
}

// "Your monthly live pass is running" — the first payment of the monthly. Later
// months send nothing (Stripe/PayPal send their own receipts). Same claim shape
// as the pass confirmation: `live-pass-monthly-confirmed-<id>`, released on failure.
async function sendMonthlyConfirmation(env: MailEnv, passed: CourseRegistration): Promise<void> {
  const reg = await getCourseRegistrationById(env.DB, passed.id).catch(() => null);
  if (!reg || reg.status !== 'paid' || reg.installments_paid < 1) return;
  const externalId = `live-pass-monthly-confirmed-${reg.id}`;
  let claimed = false;
  try {
    const r = await env.DB
      .prepare(
        `INSERT OR IGNORE INTO events (registration_id, kind, source, external_id)
         VALUES (NULL, 'live_pass.confirmation.sent', 'system', ?)`,
      )
      .bind(externalId)
      .run();
    claimed = (r.meta?.changes ?? 0) > 0;
    if (!claimed) return;
    const renewsOn = monthlyPaidThroughDay(reg);
    const currency = (reg.currency || 'EUR').toUpperCase() as SupportedCurrency;
    const firstExtra = monthlyFirstMonthExtraCents(reg.bumps);
    const sale = await monthlySaleForOrder(env.DB, reg);
    const content = livePassMonthlyConfirmedEmail({
      name: reg.first_name,
      loginEmail: reg.email,
      priceLabel: formatMoney(reg.amount_cents, currency),
      firstMonthLabel: sale ? formatMoney(sale.first_cents, currency) : firstExtra > 0 ? formatMoney(reg.amount_cents + firstExtra, currency) : null,
      secondMonthLabel: sale && sale.second_cents != null ? formatMoney(sale.second_cents, currency) : null,
      renewsLabel: renewsOn ? fmtDay(renewsOn) : null,
      extension: hasCertExtension(reg.bumps),
      manageUrl: await livePassManageUrlFor(env, reg.id),
      eventsUrl: LIVE_PASS_EVENTS_URL,
    });
    await sendEmail({
      apiKey: env.RESEND_API_KEY!,
      replyTo: env.RESEND_REPLY_TO,
      to: reg.email,
      subject: content.subject,
      html: content.html,
      text: content.text,
      entityRefId: externalId,
      track: { db: env.DB, type: 'live_pass_monthly_confirmed' },
    });
  } catch (err) {
    if (claimed) {
      await env.DB
        .prepare(`DELETE FROM events WHERE external_id = ? AND kind = 'live_pass.confirmation.sent'`)
        .bind(externalId)
        .run()
        .catch(() => {});
    }
    await logEvent(env.DB, {
      registration_id: null,
      kind: 'live_pass.confirmation.error',
      source: 'system',
      payload: { course_registration_id: reg.id, error: String(err) },
    }).catch(() => {});
  }
}

// The manage link again, to the address on the order (the pass page's "Manage
// my monthly pass" for anyone who has lost the confirmation). Throws on a failed
// send so the endpoint can say so.
export async function sendLivePassManageLink(env: MailEnv, reg: CourseRegistration): Promise<void> {
  if (!env.RESEND_API_KEY) throw new Error('email is not configured');
  const manageUrl = await livePassManageUrlFor(env, reg.id);
  if (!manageUrl) throw new Error('ADMIN_SESSION_SECRET is not set');
  const content = livePassManageLinkEmail({ name: reg.first_name, manageUrl });
  await sendEmail({
    apiKey: env.RESEND_API_KEY,
    replyTo: env.RESEND_REPLY_TO,
    to: reg.email,
    subject: content.subject,
    html: content.html,
    text: content.text,
    track: { db: env.DB, type: 'live_pass_manage_link' },
  });
}
