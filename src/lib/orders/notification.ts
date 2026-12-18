// Internal "SD-ORDER" notification — a plain ops email to the team whenever a
// real purchase is paid through the site. NOT customer-facing: the recipients
// are jacob@ / support@ (configurable via ORDER_NOTIFICATIONS_TO), the subject
// is prefixed `SD-ORDER:` for easy inbox filtering, and the body carries every
// order detail, a primary button onto the order in the Songdance admin
// (/admin/orders/C-<id> / R-<id>), and one-click links into Quaderno (the
// invoice), Stripe (the payment) and Drip (the subscriber).
//
// Scope: retreat registrations and course registrations (grief, 12-week,
// certification, bundle). Workshop and masterclass registrations are NOT
// notified — both route through the workshop engine, which never calls this.
// That's deliberate: those are high-volume and would flood the inbox.
//
// Idempotency: each order claims a unique row in the `events` audit log
// (external_id `order-notify-<type>-<id>`) before sending, so re-delivered
// Stripe events never produce a second email. A send failure releases the
// claim so a later retry can still get through.

import type { CourseRegistration } from '../courses/db';
import { parsePurchasedBumps } from '../courses/db';
import { BUMPS, isBumpSlug, type BumpSlug } from '../courses/bumps';
import { livePassExtraLabel, livePassLabelForSlug } from '../courses/live-pass';
import {
  DECK_GIFT_BUMP_SLUG,
  DECK_GIFT_LABEL,
  parseDeckGiftShipping,
  type DeckGiftShipping,
} from '../courses/deck-promo';
import type { ShopifyEnv } from './shopify';
import { claimUrl as deckClaimUrl } from '../songdeck/link';
import { addGiftShipment, giftPlacedOnShopify, songdeckOrderPaid, songdeckOrderRows } from '../songdeck/fulfil';
import { isSongdeckSlug, SONGDECK_PRODUCT_LABEL } from '../songdeck/rules';
import { deckGiftClaimEmail, deckGiftConfirmedEmail } from '../workshops/emails';
import { sendAlbumPurchaseEmail } from '../music/delivery';
import { welcomeCourseOrder } from '../courses/emails/confirmation';
import { sendLivePassConfirmation } from '../courses/live-pass-email';
import { confirmSessionBooking, sessionOrderRows, type SessionEnv } from '../sessions/confirm';
import { isSessionProductSlug, SESSION_PRODUCT_LABEL } from '../sessions/config';
import { LANGUAGE_CHOICE_LABEL } from '../courses/journeys';
import { APPLE, APPLE_GATEWAY_LABEL, BANK_TRANSFER, type OrderProvider } from '../payments/provider';
import { makeOrderNo } from '../admin/orders';
import type { Registration } from '../registrations/db';
import { logEvent } from '../registrations/db';
import { getSubscriber } from '../registrations/drip';
import { formatMoney } from '../workshops/currency';
import { sendEmail } from '../workshops/resend';
import { sendSacredRemembranceConfirmation } from '../registrations/sacred-remembrance-email';
import type { EmailContent } from '../workshops/emails';
import { sanghaLabelForSlug } from '../sangha/rules';
import { sendSanghaTicketEmail } from '../sangha/email';

export type OrderEnv = {
  DB: D1Database;
  RESEND_API_KEY?: string;
  RESEND_REPLY_TO?: string;
  QUADERNO_ACCOUNT?: string;
  DRIP_API_TOKEN?: string;
  DRIP_ACCOUNT_ID?: string;
  ORDER_NOTIFICATIONS_TO?: string;
  // Used to build the album player link in the buyer's delivery email.
  PUBLIC_BASE_URL?: string;
  // Signs the monthly live pass's manage link in its confirmation email, and
  // the course confirmation + sequence emails (src/lib/courses/emails/).
  ADMIN_SESSION_SECRET?: string;
  MARKETING_FROM?: string;
  MARKETING_REPLY_TO?: string;
  // The member app (service binding): the Saturday Sangha ticket's email asks
  // it for the session's hour. Optional: without it the email leaves the hour out.
  APP_ADMIN?: unknown;
} & ShopifyEnv &
  // An private session is confirmed from here (Zoom + calendar), so the
  // worker env's Zoom and Google settings ride along; all optional.
  Omit<SessionEnv, 'DB'>;

// Where SD-ORDER notifications land when ORDER_NOTIFICATIONS_TO is unset.
const DEFAULT_RECIPIENTS = ['jacob@songdance.co', 'support@songdance.co'];

// Course product slug → human label (matches the labels used on the course
// pages — see src/lib/courses/variant.ts, grief.ts, twelve-week.ts).
const COURSE_PRODUCT_LABELS: Record<string, string> = {
  'cc-cert': 'SVH Certification Course',
  'cc-bundle': '12-Week Course + Certification Course',
  'grief-course': 'The Grief Course',
  'forgiveness-course': 'The Forgiveness Course',
  'svh-12week': '12-Week SVH Course',
  'individual-session': SESSION_PRODUCT_LABEL,
  songdeck: SONGDECK_PRODUCT_LABEL,
};

const PAYMENT_PLAN_LABELS: Record<string, string> = {
  full: 'Paid in full',
  '3x': '3× monthly installments',
  '6x': '6× monthly installments',
  '12x': '12× monthly installments',
  subscription: 'monthly, renews until cancelled',
};

export type OrderNotificationInput = {
  orderType: 'course' | 'retreat';
  orderId: number;
  productName: string;
  productSlug?: string | null;
  tierName?: string | null;
  firstName: string;
  customerName: string;
  email: string;
  phone?: string | null;
  country?: string | null;
  companyName?: string | null;
  vatNumber?: string | null;
  amountCents: number;
  currency: string;
  // One-time order bumps bought alongside a course (label + amount). Rendered as
  // an "Add-ons" row plus an "Order total" (amountCents + bumps). Omit for none.
  bumps?: Array<{ label: string; amountCents: number }>;
  // The workshop this buyer came through, if any — looked up by email against
  // paid/coupon workshop registrations (prefer the one they attended, else the
  // most recent). Lets the ops inbox see which workshop a course sale traces to.
  // `moreCount` = additional matching workshops beyond the one shown.
  attendedWorkshop?: {
    title: string;
    startsAtUtc: string | null;
    isReplay: boolean;
    attendanceStatus: string; // 'registered' | 'attended' | 'no_show'
    moreCount?: number;
  } | null;
  // Extra [label, value] rows shown right under the product (an individual
  // session's time, Zoom link and calendar state).
  extraRows?: Array<[string, string]>;
  paymentPlan?: string | null;
  installmentsTotal?: number | null;
  activateChoice?: string | null;
  languageChoice?: string | null;
  sourceVariant?: string | null;
  dietary?: string | null;
  notes?: string | null;
  paidAt?: string | null;
  provider?: OrderProvider;
  stripePaymentIntent?: string | null;
  stripeSubscriptionId?: string | null;
  paypalCaptureId?: string | null;
  paypalSubscriptionId?: string | null;
};

// Link config resolved from env at send time (kept out of the pure builder so
// the builder stays trivially previewable with sample data).
type LinkContext = {
  // Origin of the site, for the admin order link. Defaults to songdance.co.
  siteBaseUrl?: string | null;
  quadernoAccount?: string | null;
  dripAccountId?: string | null;
  dripSubscriberId?: string | null;
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function firstNameOf(first: string | null | undefined, fallback: string): string {
  const f = (first ?? '').trim().split(' ')[0];
  return f || fallback;
}

// "12 Jun 2026" in the workshop's home timezone. Accepts both ISO ("…Z") and
// SQLite "YYYY-MM-DD HH:MM:SS" (also UTC).
function workshopDateLabel(iso: string): string {
  const ms = Date.parse(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Brussels',
  }).format(new Date(ms));
}

// One-line summary of the workshop a course buyer came through, for the
// "Workshop attended" row: "SVH Workshop · 12 Jun 2026 · attended (+1 more)".
function attendedWorkshopValue(aw: OrderNotificationInput['attendedWorkshop']): string | null {
  if (!aw) return null;
  const title = aw.title.replace(/Somatic Vocal Healing/gi, 'SVH');
  const when = aw.isReplay
    ? 'on-demand'
    : aw.startsAtUtc
      ? workshopDateLabel(aw.startsAtUtc)
      : null;
  const attend =
    aw.attendanceStatus === 'attended'
      ? 'attended'
      : aw.attendanceStatus === 'no_show'
        ? 'registered · no-show'
        : 'registered';
  const more = aw.moreCount && aw.moreCount > 0 ? ` (+${aw.moreCount} more)` : '';
  return [title, when, attend].filter(Boolean).join(' · ') + more;
}

function resolveRecipients(env: OrderEnv): string[] {
  const raw = (env.ORDER_NOTIFICATIONS_TO ?? '').trim();
  if (!raw) return DEFAULT_RECIPIENTS;
  const list = raw
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length ? list : DEFAULT_RECIPIENTS;
}

// The Quaderno invoice is created asynchronously by the Stripe↔Quaderno sync,
// so we don't know its id at webhook time — we link to the invoices list
// filtered by the buyer's email, which lands on (or right beside) it.
function quadernoUrl(ctx: LinkContext, email: string): string | null {
  if (!ctx.quadernoAccount) return null;
  return `https://${ctx.quadernoAccount}.quadernoapp.com/invoices?q=${encodeURIComponent(email)}`;
}

// A course order given away with no payment carries a synthetic payment intent:
// `comp-<id>` (a free live pass, live-pass-grant.ts) or `free-100-<id>` (a
// 100%-off checkout, free-checkout.ts). No gateway ever saw it.
export function isFreeOrderIntent(intent: string | null | undefined): boolean {
  return !!intent && (intent.startsWith('comp-') || intent.startsWith('free-100-'));
}

function gatewayLabel(provider: OrderProvider | undefined, intent?: string | null): string {
  if (isFreeOrderIntent(intent)) return 'None (given free)';
  if (provider === BANK_TRANSFER) return 'Bank transfer';
  if (provider === APPLE) return APPLE_GATEWAY_LABEL;
  return provider === 'paypal' ? 'PayPal' : 'Stripe';
}

// Provider-aware deep link into the gateway dashboard for this payment.
function paymentUrl(input: OrderNotificationInput): string | null {
  // A manual IBAN transfer never touched a gateway, so there is nothing to
  // link to — the money is in the bank statement.
  if (input.provider === BANK_TRANSFER) return null;
  // Nor did an Apple in-app purchase touch one of ours.
  if (input.provider === APPLE) return null;
  if (isFreeOrderIntent(input.stripePaymentIntent)) return null;
  if (input.provider === 'paypal') {
    if (input.paypalSubscriptionId) {
      return `https://www.paypal.com/billing/subscriptions/${input.paypalSubscriptionId}`;
    }
    if (input.paypalCaptureId) {
      return `https://www.paypal.com/activity/payment/${input.paypalCaptureId}`;
    }
    return `https://www.paypal.com/listing/transactions`;
  }
  if (input.stripeSubscriptionId) {
    return `https://dashboard.stripe.com/subscriptions/${input.stripeSubscriptionId}`;
  }
  if (input.stripePaymentIntent) {
    return `https://dashboard.stripe.com/payments/${input.stripePaymentIntent}`;
  }
  return `https://dashboard.stripe.com/search?query=${encodeURIComponent(input.email)}`;
}

function dripUrl(ctx: LinkContext): string | null {
  if (!ctx.dripAccountId) return null;
  if (ctx.dripSubscriberId) {
    return `https://www.getdrip.com/${ctx.dripAccountId}/subscribers/${ctx.dripSubscriberId}`;
  }
  return `https://www.getdrip.com/${ctx.dripAccountId}/subscribers`;
}

// The order's own page in the Songdance admin — the one place that shows the
// whole order (plan, installments, refunds, the person) and acts on it.
function adminOrderUrl(input: OrderNotificationInput, ctx: LinkContext): string {
  const base = (ctx.siteBaseUrl || 'https://songdance.co').replace(/\/+$/, '');
  return `${base}/admin/orders/${makeOrderNo(input.orderType, input.orderId)}`;
}

// ── The email itself ───────────────────────────────────────────────────────
export function buildOrderNotificationEmail(
  input: OrderNotificationInput,
  ctx: LinkContext = {},
): EmailContent {
  const first = firstNameOf(input.firstName, input.customerName || input.email);
  const subject = `SD-ORDER: ${input.productName} by ${first} (#${input.orderId})`;

  const amount = formatMoney(input.amountCents, input.currency);
  const planLabel = input.paymentPlan
    ? PAYMENT_PLAN_LABELS[input.paymentPlan] ?? input.paymentPlan
    : null;

  // One-time add-ons (order bumps): an itemised "Add-ons" row + an "Order total"
  // (course + bumps). Both drop out when there are no bumps.
  const bumps = input.bumps ?? [];
  const bumpsTotal = bumps.reduce((s, b) => s + b.amountCents, 0);
  const addonsValue = bumps.length
    ? bumps
        .map((b) => `${b.label} (${formatMoney(b.amountCents, input.currency)})`)
        .join(', ')
    : null;
  const orderTotal = bumps.length
    ? formatMoney(input.amountCents + bumpsTotal, input.currency)
    : null;

  // Build the field list. Each entry is [label, value]; null/empty values are
  // dropped so the email only shows what's actually there.
  const fields: Array<[string, string | null | undefined]> = [
    ['Order', `#${input.orderId} · ${input.orderType === 'course' ? 'Course' : 'Retreat'}`],
    ['Product', input.tierName ? `${input.productName} — ${input.tierName}` : input.productName],
    ...(input.extraRows ?? []),
    ['Workshop attended', attendedWorkshopValue(input.attendedWorkshop)],
    ['Amount', planLabel ? `${amount} (${planLabel})` : amount],
    ['Add-ons', addonsValue],
    ['Order total', orderTotal],
    ['Gateway', gatewayLabel(input.provider, input.stripePaymentIntent)],
    ['Name', input.customerName],
    ['Email', input.email],
    ['Phone', input.phone],
    ['Country', input.country],
    ['Company', input.companyName],
    ['VAT number', input.vatNumber],
    [
      'Activation',
      input.activateChoice
        ? input.activateChoice === 'now'
          ? 'Activate certification now'
          : 'Wait (12-week first)'
        : null,
    ],
    ['Journey language', input.languageChoice],
    ['Dietary', input.dietary],
    ['Notes', input.notes],
    ['Source', input.sourceVariant],
    ['Paid at', input.paidAt],
  ];

  const adminUrl = adminOrderUrl(input, ctx);
  const links: Array<[string, string | null]> = [
    // Apple is the seller of an in-app purchase: no invoice of ours exists.
    ['Quaderno invoice', input.provider === APPLE ? null : quadernoUrl(ctx, input.email)],
    [`${gatewayLabel(input.provider, input.stripePaymentIntent)} payment`, paymentUrl(input)],
    ['Drip subscriber', dripUrl(ctx)],
  ];

  // ── HTML ──
  const rowsHtml = fields
    .filter(([, v]) => v != null && String(v).trim() !== '')
    .map(
      ([label, v]) =>
        `<tr>
          <td style="padding:7px 14px 7px 0;font-size:13px;color:#6b7280;white-space:nowrap;vertical-align:top;">${escapeHtml(label)}</td>
          <td style="padding:7px 0;font-size:14px;color:#111827;vertical-align:top;">${escapeHtml(String(v))}</td>
        </tr>`,
    )
    .join('');

  const linksHtml = links
    .filter(([, href]) => !!href)
    .map(
      ([label, href]) =>
        `<a href="${href}" style="display:inline-block;margin:0 10px 8px 0;padding:9px 16px;background:#111827;color:#ffffff;font-size:13px;text-decoration:none;border-radius:8px;">${escapeHtml(label)} →</a>`,
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3f4f6;">
    <tr><td align="center" style="padding:28px 16px;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:100%;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
        <tr><td style="padding:22px 26px 6px;">
          <p style="margin:0 0 2px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#9ca3af;">New order · ${escapeHtml(input.orderType === 'course' ? 'Course' : 'Retreat')}</p>
          <h1 style="margin:0;font-size:20px;font-weight:600;color:#111827;">${escapeHtml(input.productName)}</h1>
          <p style="margin:4px 0 0;font-size:14px;color:#6b7280;">by ${escapeHtml(input.customerName)} · #${input.orderId}</p>
        </td></tr>
        <tr><td style="padding:14px 26px 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rowsHtml}</table>
        </td></tr>
        <tr><td style="padding:20px 26px 4px;">
          <a href="${adminUrl}" style="display:block;padding:14px 20px;background:#c2410c;color:#ffffff;font-size:15px;font-weight:600;text-align:center;text-decoration:none;border-radius:10px;">Open order ${escapeHtml(makeOrderNo(input.orderType, input.orderId))} in Songdance admin →</a>
        </td></tr>
        <tr><td style="padding:14px 26px 26px;">
          ${linksHtml || '<p style="margin:0;font-size:13px;color:#9ca3af;">No external links available.</p>'}
        </td></tr>
      </table>
      <p style="margin:14px 0 0;font-size:11px;color:#9ca3af;">Automated order notification · Songdance</p>
    </td></tr>
  </table>
</body></html>`;

  // ── Plain text ──
  const textLines = [
    subject,
    '',
    `Open in Songdance admin: ${adminUrl}`,
    '',
    ...fields
      .filter(([, v]) => v != null && String(v).trim() !== '')
      .map(([label, v]) => `${label}: ${v}`),
    '',
    ...links.filter(([, href]) => !!href).map(([label, href]) => `${label}: ${href}`),
  ];

  return { subject, html, text: textLines.join('\n') };
}

// ── Send (with idempotency claim) ──────────────────────────────────────────
async function claimOrderNotification(db: D1Database, externalId: string): Promise<boolean> {
  const r = await db
    .prepare(
      `INSERT OR IGNORE INTO events (registration_id, kind, source, external_id)
       VALUES (NULL, 'order.notification.sent', 'system', ?)`,
    )
    .bind(externalId)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

async function releaseOrderNotification(db: D1Database, externalId: string): Promise<void> {
  await db
    .prepare(`DELETE FROM events WHERE external_id = ? AND kind = 'order.notification.sent'`)
    .bind(externalId)
    .run();
}

// Best-effort by contract: this never throws into the webhook. Any failure
// releases the idempotency claim (so a Stripe redelivery can retry) and is
// logged to the events audit log.
export async function sendOrderNotification(
  env: OrderEnv,
  input: OrderNotificationInput,
): Promise<void> {
  if (!env.RESEND_API_KEY) return;

  const externalId = `order-notify-${input.orderType}-${input.orderId}`;
  let claimed = false;
  try {
    claimed = await claimOrderNotification(env.DB, externalId);
    if (!claimed) return; // already notified for this order

    // Best-effort Drip subscriber id, so the Drip link is a precise deep link
    // rather than the subscribers index. Never blocks the send.
    let dripSubscriberId: string | null = null;
    if (env.DRIP_API_TOKEN && env.DRIP_ACCOUNT_ID) {
      try {
        const sub = await getSubscriber(
          { apiToken: env.DRIP_API_TOKEN, accountId: env.DRIP_ACCOUNT_ID },
          input.email,
        );
        dripSubscriberId = sub?.id ?? null;
      } catch {
        /* fall back to the subscribers index link */
      }
    }

    const content = buildOrderNotificationEmail(input, {
      siteBaseUrl: env.PUBLIC_BASE_URL ?? null,
      quadernoAccount: env.QUADERNO_ACCOUNT ?? null,
      dripAccountId: env.DRIP_ACCOUNT_ID ?? null,
      dripSubscriberId,
    });

    await sendEmail({
      apiKey: env.RESEND_API_KEY,
      to: resolveRecipients(env),
      // Reply goes straight to the buyer — handy for an order notification.
      replyTo: input.email,
      subject: content.subject,
      html: content.html,
      text: content.text,
      entityRefId: externalId,
    });
  } catch (err) {
    // Let a future redelivery retry by releasing the claim.
    if (claimed) await releaseOrderNotification(env.DB, externalId).catch(() => {});
    await logEvent(env.DB, {
      registration_id: null,
      kind: 'order.notification.error',
      source: 'system',
      payload: { order_type: input.orderType, order_id: input.orderId, error: String(err) },
    }).catch(() => {});
  }
}

// Which workshop a buyer came through, matched by email against completed
// (paid/coupon) workshop registrations. Prefers a workshop they *attended*,
// then the most recent by start date; `moreCount` counts the rest. Returns null
// when the buyer never registered for a workshop — a pure course purchase.
export async function findAttendedWorkshopForEmail(
  db: D1Database,
  email: string,
): Promise<OrderNotificationInput['attendedWorkshop']> {
  const e = (email ?? '').trim().toLowerCase();
  if (!e) return null;
  const res = await db
    .prepare(
      `SELECT w.title AS title, w.starts_at_utc AS starts_at_utc,
              w.is_replay AS is_replay, r.attendance_status AS attendance_status
         FROM workshop_registrations r
         JOIN workshops w ON w.id = r.workshop_id
        WHERE lower(r.email) = ?
          AND r.payment_status IN ('paid','coupon')
          AND w.deleted = 0
        ORDER BY (r.attendance_status = 'attended') DESC, w.starts_at_utc DESC`,
    )
    .bind(e)
    .all<{ title: string; starts_at_utc: string; is_replay: number; attendance_status: string }>();
  const rows = res.results ?? [];
  if (!rows.length) return null;
  const top = rows[0];
  return {
    title: top.title,
    startsAtUtc: top.starts_at_utc ?? null,
    isReplay: top.is_replay === 1,
    attendanceStatus: top.attendance_status,
    moreCount: rows.length - 1,
  };
}

// ── Thin adapters that gather the data from a paid registration row ─────────
export async function notifyCourseOrder(
  env: OrderEnv,
  reg: CourseRegistration,
  // `notes`: a line for the SD-ORDER's Notes row (a free live pass: who gave it
  // and why).
  opts?: { stripePaymentIntent?: string | null; stripeSubscriptionId?: string | null; notes?: string },
): Promise<void> {
  const productName =
    COURSE_PRODUCT_LABELS[reg.product_slug] ?? livePassLabelForSlug(reg.product_slug) ?? sanghaLabelForSlug(reg.product_slug) ?? reg.product_slug;
  // An private session is confirmed first (the moment, its Zoom meeting,
  // Jacob's calendar, the client's email), so the SD-ORDER below can say when
  // it is and whether everything landed. Idempotent; never throws.
  const sessionRows = isSessionProductSlug(reg.product_slug)
    ? sessionOrderRows(await confirmSessionBooking(env, reg))
    : null;
  // A Songdeck order: its parcel joins the shipping list (/admin/songdeck) and
  // the buyer gets "Your Songdeck is ordered". Idempotent; never throws.
  const songdeckRows = isSongdeckSlug(reg.product_slug)
    ? songdeckOrderRows(await songdeckOrderPaid(env, reg))
    : null;
  // Best-effort: which workshop did this buyer come through? Never blocks send.
  let attendedWorkshop: OrderNotificationInput['attendedWorkshop'] = null;
  try {
    attendedWorkshop = await findAttendedWorkshopForEmail(env.DB, reg.email);
  } catch {
    /* leave null — the notification still goes out */
  }
  const fullName =
    [reg.first_name, reg.last_name].filter(Boolean).join(' ').trim() ||
    reg.email.split('@')[0];
  const bumps = parsePurchasedBumps(reg.bumps)
    .filter((b) => isBumpSlug(b.slug) || b.slug === DECK_GIFT_BUMP_SLUG || livePassExtraLabel(b.slug) != null)
    .map((b) => ({
      // The Song Deck gift is a zero-amount add-on: with a shipping address it
      // joins the shipping list on /admin/songdeck (fulfilDeckGift, below);
      // without one the buyer gets a link to send us the address.
      label: isBumpSlug(b.slug)
        ? BUMPS[b.slug as BumpSlug].label
        : livePassExtraLabel(b.slug) ??
          `🎁 ${DECK_GIFT_LABEL} (on the shipping list at /admin/songdeck when an address was given, else a claim link by email)`,
      amountCents: b.amount_cents,
    }));
  await sendOrderNotification(env, {
    orderType: 'course',
    orderId: reg.id,
    productName,
    productSlug: reg.product_slug,
    attendedWorkshop,
    firstName: firstNameOf(reg.first_name, reg.email.split('@')[0]),
    customerName: fullName,
    email: reg.email,
    phone: reg.phone,
    country: reg.country,
    companyName: reg.company_name,
    vatNumber: reg.vat_number,
    amountCents: reg.amount_cents,
    currency: reg.currency,
    bumps: bumps.length ? bumps : undefined,
    extraRows: sessionRows ?? songdeckRows ?? undefined,
    notes: sessionRows ? await sessionNote(env.DB, reg.id) : opts?.notes,
    paymentPlan: reg.payment_plan,
    installmentsTotal: reg.installments_total,
    activateChoice: reg.activate_choice,
    languageChoice: reg.language_choice
      ? LANGUAGE_CHOICE_LABEL[reg.language_choice] ?? reg.language_choice
      : null,
    sourceVariant: reg.source_variant,
    paidAt: reg.paid_at ?? new Date().toISOString(),
    provider: reg.provider,
    stripePaymentIntent: opts?.stripePaymentIntent ?? reg.stripe_payment_intent,
    stripeSubscriptionId: opts?.stripeSubscriptionId ?? reg.stripe_subscription_id,
    paypalCaptureId: reg.paypal_capture_id,
    paypalSubscriptionId: reg.paypal_subscription_id,
  });

  // Song Deck gift: a buyer whose registration carries the zero-amount gift row
  // is fulfilled — either the deck order is placed on Shopify (when configured +
  // a shipping address was collected) and a confirmation email goes out, or the
  // buyer gets the SVH-BONUS claim email to self-order. Riding notifyCourseOrder
  // means every fulfilment path triggers it — Stripe webhook, PayPal, free
  // checkout, admin mark-paid, and the hourly order-notification reconcile.
  await fulfilDeckGift(env, reg);

  // A music album bought on its own (product slug `album-<id>`): hand the buyer
  // their player link. Same reasoning as the deck gift above — riding
  // notifyCourseOrder means every fulfilment path delivers it, including the
  // hourly reconcile if a webhook was ever dropped. No-op for every other
  // product; idempotent on its own claim.
  await sendAlbumPurchaseEmail(env, reg);

  // A live pass: "your live pass is confirmed", with what it holds and the day
  // it starts. Same reasoning; no-op for every other product.
  await sendLivePassConfirmation(env, reg);

  // A ticket for one Saturday Sangha: "your place", with the day and the way
  // in. Same reasoning; no-op for every other product.
  await sendSanghaTicketEmail(env, reg);

  // The buyer's own confirmation (and the sequence that follows it) — sent by
  // the site once that course is switched over from Drip on
  // /admin/emails/courses; a no-op until then (and always for a live pass or an
  // album, which carry their own emails above). Re-reads the row itself (the
  // Stripe paths hand over one read before it was marked paid), idempotent on
  // its own claim, never throws.
  await welcomeCourseOrder(env, reg);
}

// What the client wrote under "what brings you" — for the SD-ORDER.
async function sessionNote(db: D1Database, regId: number): Promise<string | undefined> {
  try {
    const r = await db
      .prepare(`SELECT note FROM session_bookings WHERE course_registration_id = ? ORDER BY id DESC LIMIT 1`)
      .bind(regId)
      .first<{ note: string | null }>();
    return r?.note ?? undefined;
  } catch {
    return undefined;
  }
}

// Turn the stored shipping address into the display lines the confirmation email
// echoes back to the buyer.
export function deckGiftAddressLines(ship: DeckGiftShipping): string[] {
  const cityLine = [ship.postal_code, ship.city].filter(Boolean).join(' ');
  const regionLine = [ship.region].filter(Boolean).join('');
  return [
    ship.name,
    ship.line1,
    ship.line2,
    cityLine,
    regionLine,
    ship.country,
  ].filter((l) => (l ?? '').trim());
}

// Orchestrate deck-gift fulfilment. Never throws into the caller. Each branch is
// independently idempotent (its own claim), so it's safe to re-run from the
// reconcile: a parcel is never listed twice, a sent email never re-sends.
//
//   address on file → the parcel joins /admin/songdeck's list, then confirm.
//   no address      → the claim email, with a link to send us the address.
// (Until December 2026 the gift was placed on the Songdeck Shopify store; a
// gift already placed there stays Shopify's.)
export async function fulfilDeckGift(env: OrderEnv, reg: CourseRegistration): Promise<void> {
  const hasGift = parsePurchasedBumps(reg.bumps).some((b) => b.slug === DECK_GIFT_BUMP_SLUG);
  if (!hasGift) return;
  try {
    if (await giftPlacedOnShopify(env.DB, reg.id)) return;
  } catch {
    return; // can't tell — the hourly reconcile tries again
  }

  const ship = parseDeckGiftShipping(reg.deck_gift_shipping);
  if (ship) {
    await addGiftShipment(env, reg, ship);
    await sendDeckGiftConfirmedEmail(env, reg, ship);
    return;
  }

  await sendDeckGiftClaimEmail(env, reg);
}

// Buyer-facing, transactional (part of the purchase — never suppression-gated).
// Idempotent on its own events claim, released on failure so a redelivery /
// reconcile can retry. Never throws into the caller.
export async function sendDeckGiftConfirmedEmail(
  env: OrderEnv,
  reg: CourseRegistration,
  ship: DeckGiftShipping,
): Promise<void> {
  if (!env.RESEND_API_KEY) return;

  const externalId = `deck-gift-confirmed-${reg.id}`;
  let claimed = false;
  try {
    const r = await env.DB
      .prepare(
        `INSERT OR IGNORE INTO events (registration_id, kind, source, external_id)
         VALUES (NULL, 'deck.gift.confirmed.sent', 'system', ?)`,
      )
      .bind(externalId)
      .run();
    claimed = (r.meta?.changes ?? 0) > 0;
    if (!claimed) return; // already sent for this order

    const content = deckGiftConfirmedEmail({
      name: reg.first_name,
      addressLines: deckGiftAddressLines(ship),
    });
    await sendEmail({
      apiKey: env.RESEND_API_KEY,
      to: reg.email,
      subject: content.subject,
      html: content.html,
      text: content.text,
      entityRefId: externalId,
      track: { db: env.DB, type: 'deck_gift_confirmed' },
    });
  } catch (err) {
    if (claimed) {
      await env.DB
        .prepare(`DELETE FROM events WHERE external_id = ? AND kind = 'deck.gift.confirmed.sent'`)
        .bind(externalId)
        .run()
        .catch(() => {});
    }
    await logEvent(env.DB, {
      registration_id: null,
      kind: 'deck.gift.confirmed.error',
      source: 'system',
      payload: { course_registration_id: reg.id, error: String(err) },
    }).catch(() => {});
  }
}

// Buyer-facing, transactional (part of the purchase — never suppression-gated).
// Idempotent on its own events claim, released on failure so a webhook
// redelivery / reconcile pass can retry. Never throws into the caller.
export async function sendDeckGiftClaimEmail(
  env: OrderEnv,
  reg: CourseRegistration,
): Promise<void> {
  if (!env.RESEND_API_KEY || !env.ADMIN_SESSION_SECRET) return;
  const hasGift = parsePurchasedBumps(reg.bumps).some(
    (b) => b.slug === DECK_GIFT_BUMP_SLUG,
  );
  if (!hasGift) return;

  const externalId = `deck-gift-claim-${reg.id}`;
  let claimed = false;
  try {
    const r = await env.DB
      .prepare(
        `INSERT OR IGNORE INTO events (registration_id, kind, source, external_id)
         VALUES (NULL, 'deck.gift.claim.sent', 'system', ?)`,
      )
      .bind(externalId)
      .run();
    claimed = (r.meta?.changes ?? 0) > 0;
    if (!claimed) return; // already sent for this order

    const content = deckGiftClaimEmail({
      name: reg.first_name,
      claimUrl: await deckClaimUrl(env.ADMIN_SESSION_SECRET ?? '', env.PUBLIC_BASE_URL ?? 'https://songdance.co', reg.id),
    });
    await sendEmail({
      apiKey: env.RESEND_API_KEY,
      to: reg.email,
      subject: content.subject,
      html: content.html,
      text: content.text,
      entityRefId: externalId,
      track: { db: env.DB, type: 'deck_gift_claim' },
    });
  } catch (err) {
    if (claimed) {
      await env.DB
        .prepare(`DELETE FROM events WHERE external_id = ? AND kind = 'deck.gift.claim.sent'`)
        .bind(externalId)
        .run()
        .catch(() => {});
    }
    await logEvent(env.DB, {
      registration_id: null,
      kind: 'deck.gift.claim.error',
      source: 'system',
      payload: { course_registration_id: reg.id, error: String(err) },
    }).catch(() => {});
  }
}

export async function notifyRetreatOrder(
  env: OrderEnv,
  reg: Registration,
  opts?: { stripePaymentIntent?: string | null },
): Promise<void> {
  const product = await env.DB.prepare('SELECT name, slug FROM products WHERE id = ?')
    .bind(reg.product_id)
    .first<{ name: string; slug: string }>();
  const tier = await env.DB.prepare('SELECT name FROM tiers WHERE id = ?')
    .bind(reg.tier_id)
    .first<{ name: string }>();
  // The guest's own confirmation, for the retreats that have one (India 2027).
  // Before the SD-ORDER and independent of it: its own claim, its own errors.
  await sendSacredRemembranceConfirmation(env, reg, product ?? null, tier ?? null);
  await sendOrderNotification(env, {
    orderType: 'retreat',
    orderId: reg.id,
    productName: product?.name ?? `Product #${reg.product_id}`,
    productSlug: product?.slug ?? null,
    tierName: tier?.name ?? null,
    firstName: firstNameOf(reg.first_name ?? reg.name, reg.email.split('@')[0]),
    customerName: reg.name,
    email: reg.email,
    phone: reg.phone,
    country: reg.country,
    companyName: reg.company_name,
    vatNumber: reg.vat_number,
    amountCents: reg.amount_cents,
    currency: reg.currency,
    dietary: reg.dietary,
    notes: reg.notes,
    paidAt: reg.paid_at ?? new Date().toISOString(),
    provider: reg.provider,
    stripePaymentIntent: opts?.stripePaymentIntent ?? reg.stripe_payment_intent,
    paypalCaptureId: reg.paypal_capture_id,
  });
}
