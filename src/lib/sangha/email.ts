// "Your place at the Saturday Sangha": the buyer's own email when a ticket for
// one Saturday Sangha is paid. Called from notifyCourseOrder, so every
// fulfilment path sends it (Stripe webhook, PayPal, an Apple in-app purchase
// recorded by the member app, admin mark-paid, and the hourly reconcile).
//
// The session lives in the member app, so the email asks the app for its hour
// and prints it on the buyer's own clock (the timezone their checkout saw,
// else the session's own). When the app does not answer at that moment the
// email still goes, without the hour: the app shows it under Events.
//
// Transactional (it is the receipt of a place), so never suppression-gated.
// Idempotent on its own `events` claim (`sangha-confirmed-<id>`), released on
// failure so a webhook redelivery or the reconcile retries. Never throws into
// the caller: a mail hiccup must not roll back a paid order.

import { getCourseRegistrationById, type CourseRegistration } from '../courses/db';
import { LIVE_PASS_EVENTS_URL } from '../courses/live-pass-email';
import { logEvent } from '../registrations/db';
import { sanghaTicketEmail } from '../workshops/emails';
import { sendEmail } from '../workshops/resend';
import { isSanghaSlug, sanghaEventIdOf } from './rules';
import { loadSanghaSessions, sanghaWhen } from './sessions';

type MailEnv = {
  DB: D1Database;
  RESEND_API_KEY?: string;
  RESEND_REPLY_TO?: string;
  APP_ADMIN?: unknown;
};

function validTimezone(tz: string | null | undefined): string | null {
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

export async function sendSanghaTicketEmail(env: MailEnv, passed: CourseRegistration): Promise<void> {
  if (!env.RESEND_API_KEY) return;
  if (!isSanghaSlug(passed.product_slug)) return;
  // The Stripe webhook hands over the row as it was before it was marked paid:
  // read it again, and write only for a ticket that really is paid.
  const reg = await getCourseRegistrationById(env.DB, passed.id).catch(() => null);
  if (!reg || reg.status !== 'paid') return;

  const externalId = `sangha-confirmed-${reg.id}`;
  let claimed = false;
  try {
    const r = await env.DB
      .prepare(
        `INSERT OR IGNORE INTO events (registration_id, kind, source, external_id)
         VALUES (NULL, 'sangha.confirmation.sent', 'system', ?)`,
      )
      .bind(externalId)
      .run();
    claimed = (r.meta?.changes ?? 0) > 0;
    if (!claimed) return; // already confirmed for this order

    // The session's hour, from the app's calendar. Asked without the address:
    // only the date is needed here.
    const eventId = sanghaEventIdOf(reg.product_slug);
    const listing = await loadSanghaSessions(env);
    const session = listing.sessions.find((s) => s.id === eventId) ?? null;
    const timezone = validTimezone(reg.timezone) ?? validTimezone(session?.hostTimezone) ?? 'Europe/Brussels';

    const content = sanghaTicketEmail({
      name: reg.first_name,
      loginEmail: reg.email,
      when: session ? sanghaWhen(session, timezone) : null,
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
      track: { db: env.DB, type: 'sangha_ticket' },
    });
  } catch (err) {
    if (claimed) {
      await env.DB
        .prepare(`DELETE FROM events WHERE external_id = ? AND kind = 'sangha.confirmation.sent'`)
        .bind(externalId)
        .run()
        .catch(() => {});
    }
    await logEvent(env.DB, {
      registration_id: null,
      kind: 'sangha.confirmation.error',
      source: 'system',
      payload: { course_registration_id: reg.id, error: String(err) },
    }).catch(() => {});
  }
}
