// "Your place on Sacred Remembrance is reserved" — the guest's own
// confirmation for the India retreat (migration 0118).
//
// Why the site sends it: a retreat's welcome used to come from Drip, which is
// cancelled (December 2026), so without this a guest who pays a deposit gets a
// card receipt and nothing from us. Called from notifyRetreatOrder, so every
// paid path sends it (Stripe webhook, PayPal, admin "Mark paid", the hourly
// reconcile). Transactional, once per booking: claimed in `events`
// (`retreat-confirmation-<id>`), released if the send fails so a later path
// retries. The balance payment does not come through notifyRetreatOrder, so
// it never sends this a second time.

import { logEvent, type Registration } from './db';
import { retreatEmail, type RetreatEmailContent } from './waitlist-emails';
import {
  SR_BALANCE_DUE_LABEL,
  SR_DEPOSIT_PERCENT,
  SR_PRODUCT_SLUG,
  SR_WHEN,
} from './sacred-remembrance';
import { tidyFirstName } from '../email/names';
import { formatMoney } from '../workshops/currency';
import { sendEmail } from '../workshops/resend';

// Replies reach a person, not the support queue: questions about a journey to
// India are answered by hand.
const REPLY_TO = 'info@songdance.co';

export function sacredRemembranceConfirmationEmail(args: {
  first_name: string | null;
  room: string;
  paid_cents: number;
  balance_cents: number;
  currency: string;
}): RetreatEmailContent {
  const name = tidyFirstName(args.first_name);
  const money = (c: number) => formatMoney(c, args.currency);
  const deposit = args.balance_cents > 0;
  return retreatEmail({
    subject: 'Your place on Sacred Remembrance is reserved',
    greet: name ? `Dear ${name},` : 'Hello,',
    paragraphs: [
      'Thank you. Your place on Sacred Remembrance, the pilgrimage and ashram immersion on the banks of the Ganga in Rishikesh, is reserved.',
    ],
    details: [
      { label: 'Dates', value: SR_WHEN },
      { label: 'Your room', value: args.room },
      {
        label: deposit ? `Paid (${SR_DEPOSIT_PERCENT}% deposit)` : 'Paid in full',
        value: money(args.paid_cents),
      },
      ...(deposit
        ? [{ label: 'Still to pay', value: `${money(args.balance_cents)}, ${SR_BALANCE_DUE_LABEL}` }]
        : []),
    ],
    paragraphsAfter: [
      ...(deposit
        ? ['We will send you a link for the remaining amount in good time. There is nothing more to do today.']
        : []),
      'In the coming weeks we will write to you with what you need to prepare: how to reach Rishikesh, the visa for India, what to bring, and a few questions so we can welcome you well. If you would like to book your flights before then, reply to this email first and we will tell you the arrival and departure times that fit.',
      'Any question in the meantime, simply reply. We read every message.',
    ],
    sig: 'With warmth,\nJacob, Vandana and Selestine',
  });
}

type ConfirmationEnv = {
  DB: D1Database;
  RESEND_API_KEY?: string;
};

export async function sendSacredRemembranceConfirmation(
  env: ConfirmationEnv,
  reg: Registration,
  product: { slug: string } | null,
  tier: { name: string } | null,
): Promise<void> {
  if (!env.RESEND_API_KEY) return;
  if (product?.slug !== SR_PRODUCT_SLUG) return;
  if (reg.status !== 'paid') return;

  const externalId = `retreat-confirmation-${reg.id}`;
  let claimed = false;
  try {
    const r = await env.DB
      .prepare(
        `INSERT OR IGNORE INTO events (registration_id, kind, source, external_id)
         VALUES (?, 'retreat.confirmation.sent', 'system', ?)`,
      )
      .bind(reg.id, externalId)
      .run();
    claimed = (r.meta?.changes ?? 0) > 0;
    if (!claimed) return; // already sent for this booking

    const content = sacredRemembranceConfirmationEmail({
      first_name: reg.first_name ?? (reg.name ? reg.name.split(' ')[0] : null),
      room: tier?.name ?? 'Your room at Sri Bhagvatam',
      paid_cents: reg.amount_cents,
      balance_cents: reg.balance_paid_at ? 0 : (reg.balance_due_cents ?? 0),
      currency: reg.currency || 'USD',
    });
    await sendEmail({
      apiKey: env.RESEND_API_KEY,
      to: reg.email,
      replyTo: REPLY_TO,
      subject: content.subject,
      html: content.html,
      text: content.text,
      entityRefId: externalId,
      track: { db: env.DB, type: 'retreat_confirmation_sacred_remembrance' },
    });
  } catch (err) {
    if (claimed) {
      await env.DB
        .prepare(`DELETE FROM events WHERE external_id = ? AND kind = 'retreat.confirmation.sent'`)
        .bind(externalId)
        .run()
        .catch(() => {});
    }
    await logEvent(env.DB, {
      registration_id: reg.id,
      kind: 'retreat.confirmation.error',
      source: 'system',
      payload: { error: String(err) },
    }).catch(() => {});
  }
}
