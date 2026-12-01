// When Songdeck parcels join the shipping list, and the emails that go with
// them. Everything here is idempotent and never throws into its caller: it
// rides notifyCourseOrder (every paid path: webhook, PayPal return, hourly
// reconcile, admin mark-paid) and the admin's "Mark as shipped".

import type { CourseRegistration } from '../courses/db';
import type { DeckGiftShipping } from '../courses/deck-promo';
import { logEventSafe } from '../registrations/db';
import { sendEmail } from '../workshops/resend';
import {
  addressLines,
  getShipmentByRegistration,
  insertShipment,
  markShipmentPaid,
  shipmentReference,
  stampShippedEmail,
  clearShippedEmail,
  type ShipmentRow,
} from './db';
import { isSongdeckSlug, songdeckQuote, splitStreetLine, SONGDECK_UNIT_EUR_CENTS } from './rules';
import { songdeckOrderEmail, songdeckShippedEmail } from './emails';

export type SongdeckEnv = {
  DB: D1Database;
  RESEND_API_KEY?: string;
};

// The Songdeck order's payment landed: its parcel joins the list, the buyer
// gets "Your Songdeck is ordered". Returns the parcel for the SD-ORDER.
export async function songdeckOrderPaid(env: SongdeckEnv, reg: CourseRegistration): Promise<ShipmentRow | null> {
  if (!isSongdeckSlug(reg.product_slug)) return null;
  try {
    await markShipmentPaid(env.DB, reg.id);
    const s = await getShipmentByRegistration(env.DB, reg.id);
    if (s) await sendOrderEmail(env, reg, s);
    return s;
  } catch (err) {
    await logEventSafe(env.DB, {
      registration_id: null,
      kind: 'songdeck.order.paid_error',
      source: 'system',
      payload: { course_registration_id: reg.id, error: String(err) },
    });
    return null;
  }
}

async function claim(db: D1Database, kind: string, externalId: string): Promise<boolean> {
  const r = await db
    .prepare(`INSERT OR IGNORE INTO events (registration_id, kind, source, external_id) VALUES (NULL, ?, 'system', ?)`)
    .bind(kind, externalId)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

async function release(db: D1Database, externalId: string): Promise<void> {
  await db.prepare(`DELETE FROM events WHERE external_id = ?`).bind(externalId).run().catch(() => {});
}

async function sendOrderEmail(env: SongdeckEnv, reg: CourseRegistration, s: ShipmentRow): Promise<void> {
  if (!env.RESEND_API_KEY || s.kind !== 'order') return;
  const externalId = `songdeck-order-email-${reg.id}`;
  if (!(await claim(env.DB, 'songdeck.order.email.sent', externalId))) return;
  try {
    const q = songdeckQuote(s.quantity, s.country);
    const shippingCents = Math.max(0, reg.amount_cents - s.value_cents);
    const content = songdeckOrderEmail({
      name: reg.first_name,
      orderNo: shipmentReference(s),
      quantity: s.quantity,
      percent: q.percent,
      goodsCents: s.value_cents,
      shippingCents,
      shippingMethod: s.shipping_method ?? q.shippingMethod,
      totalCents: reg.amount_cents,
      addressLines: addressLines(s),
    });
    await sendEmail({
      apiKey: env.RESEND_API_KEY,
      to: reg.email,
      subject: content.subject,
      html: content.html,
      text: content.text,
      entityRefId: externalId,
      track: { db: env.DB, type: 'songdeck_order', registrationId: null },
    });
  } catch (err) {
    await release(env.DB, externalId);
    await logEventSafe(env.DB, {
      registration_id: null,
      kind: 'songdeck.order.email_error',
      source: 'system',
      payload: { course_registration_id: reg.id, error: String(err) },
    });
  }
}

// A gift that Shopify already holds (placed there before December 2026) is
// Shopify's to ship, so it never joins this list a second time.
export async function giftPlacedOnShopify(db: D1Database, regId: number): Promise<boolean> {
  const r = await db
    .prepare(`SELECT 1 AS x FROM events WHERE external_id = ? LIMIT 1`)
    .bind(`deck-gift-shopify-${regId}`)
    .first<{ x: number }>();
  return !!r;
}

// The free Songdeck of a course order, with the address the buyer gave (at
// checkout, or later from the claim link): it joins the list. The one-line
// street is split into PostNL's pieces; what can't be split is left for the
// admin to finish on /admin/songdeck. True when this call added it.
export async function addGiftShipment(
  env: SongdeckEnv,
  reg: CourseRegistration,
  ship: DeckGiftShipping & { house_number?: string; addition?: string; street?: string },
): Promise<boolean> {
  try {
    const parts =
      ship.street && ship.house_number
        ? { street: ship.street, houseNumber: ship.house_number, addition: ship.addition ?? '' }
        : splitStreetLine(ship.line1);
    const [first, ...rest] = (ship.name || [reg.first_name, reg.last_name].filter(Boolean).join(' ')).trim().split(/\s+/);
    const id = await insertShipment(env.DB, {
      course_registration_id: reg.id,
      kind: 'gift',
      status: 'to_ship',
      quantity: 1,
      first_name: first ?? '',
      last_name: rest.join(' '),
      company: '',
      email: reg.email.toLowerCase(),
      phone: ship.phone || reg.phone || '',
      country: ship.country,
      postal_code: ship.postal_code,
      house_number: parts.houseNumber,
      addition: [parts.addition, ship.line2].filter(Boolean).join(' ').slice(0, 40),
      street: parts.street,
      city: ship.city,
      region: ship.region,
      value_cents: SONGDECK_UNIT_EUR_CENTS,
      shipping_method: songdeckQuote(1, ship.country).shippingMethod,
      note: 'Free with the course (gift hour)',
    });
    return id != null;
  } catch (err) {
    await logEventSafe(env.DB, {
      registration_id: null,
      kind: 'songdeck.gift.shipment_error',
      source: 'system',
      payload: { course_registration_id: reg.id, error: String(err) },
    });
    return false;
  }
}

// "On its way", once per parcel. True when it went.
export async function sendShippedEmail(env: SongdeckEnv, s: ShipmentRow): Promise<boolean> {
  if (!env.RESEND_API_KEY || !s.email) return false;
  if (!(await stampShippedEmail(env.DB, s.id))) return false;
  try {
    const content = songdeckShippedEmail({
      name: s.first_name,
      quantity: s.quantity,
      gift: s.kind === 'gift',
      addressLines: addressLines(s),
      trackingCode: s.tracking_code,
    });
    await sendEmail({
      apiKey: env.RESEND_API_KEY,
      to: s.email,
      subject: content.subject,
      html: content.html,
      text: content.text,
      entityRefId: `songdeck-shipped-${s.id}`,
      track: { db: env.DB, type: 'songdeck_shipped', registrationId: null },
    });
    return true;
  } catch (err) {
    await clearShippedEmail(env.DB, s.id);
    await logEventSafe(env.DB, {
      registration_id: null,
      kind: 'songdeck.shipped.email_error',
      source: 'system',
      payload: { shipment_id: s.id, error: String(err) },
    });
    return false;
  }
}

// For the SD-ORDER: what to post, and where.
export function songdeckOrderRows(s: ShipmentRow | null): Array<[string, string]> {
  if (!s) return [['Songdeck', 'No parcel found for this order — see /admin/songdeck']];
  return [
    ['Boxes', String(s.quantity)],
    ['Ship to', addressLines(s).join(', ')],
    ['Shipping', s.shipping_method ?? '—'],
    ['Parcel', 'On the list at /admin/songdeck'],
  ];
}
