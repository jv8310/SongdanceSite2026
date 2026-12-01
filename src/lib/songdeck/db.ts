// songdeck_shipments — one parcel to post (migration 0110). See rules.ts for
// the figures and fulfil.ts for when rows are made.

import { streetLine, type ShipmentForExport } from './rules';

export type ShipmentKind = 'order' | 'gift' | 'manual';
export type ShipmentStatus = 'awaiting_payment' | 'to_ship' | 'shipped' | 'cancelled';

export type ShipmentAddress = {
  first_name: string;
  last_name: string;
  company: string;
  email: string;
  phone: string;
  country: string;
  postal_code: string;
  house_number: string;
  addition: string;
  street: string;
  city: string;
  region: string;
};

export type ShipmentRow = ShipmentAddress & {
  id: number;
  course_registration_id: number | null;
  kind: ShipmentKind;
  status: ShipmentStatus;
  quantity: number;
  value_cents: number;
  shipping_method: string | null;
  note: string | null;
  created_at: string;
  ready_at: string | null;
  exported_at: string | null;
  shipped_at: string | null;
  shipped_by: string | null;
  shipped_email_at: string | null;
  tracking_code: string | null;
  label_product_code: string | null;
  label_at: string | null;
  label_error: string | null;
};

// With the order it belongs to, read live: a refund after the parcel was put
// on the list must keep it from being posted.
export type ShipmentListRow = ShipmentRow & {
  reg_status: string | null;
  reg_amount_cents: number | null;
  reg_currency: string | null;
  reg_product_slug: string | null;
  reg_refunded_amount_cents: number | null;
};

const ADDRESS_FIELDS: (keyof ShipmentAddress)[] = [
  'first_name', 'last_name', 'company', 'email', 'phone', 'country',
  'postal_code', 'house_number', 'addition', 'street', 'city', 'region',
];

export function cleanAddress(input: Partial<Record<keyof ShipmentAddress, unknown>>): ShipmentAddress {
  const out = {} as ShipmentAddress;
  for (const k of ADDRESS_FIELDS) {
    const v = input[k];
    out[k] = (typeof v === 'string' ? v : v == null ? '' : String(v)).replace(/\s+/g, ' ').trim().slice(0, 120);
  }
  out.country = out.country.toUpperCase();
  out.email = out.email.toLowerCase();
  return out;
}

// What a parcel needs before it can go in a PostNL file.
export function addressProblems(a: ShipmentAddress): string[] {
  const p: string[] = [];
  if (!a.first_name && !a.last_name && !a.company) p.push('no name');
  if (!a.street) p.push('no street');
  if (!a.house_number) p.push('no house number');
  if (!a.city) p.push('no town');
  if (!a.country) p.push('no country');
  if (!a.postal_code && !['IE', 'HK', 'AE'].includes(a.country)) p.push('no postcode');
  return p;
}

export function shipmentReference(s: { id: number; course_registration_id: number | null }): string {
  return s.course_registration_id ? `C-${s.course_registration_id}` : `SD-${s.id}`;
}

export function addressLines(a: ShipmentAddress): string[] {
  return [
    [a.first_name, a.last_name].filter(Boolean).join(' '),
    a.company,
    streetLine(a.country, a.street, a.house_number, a.addition),
    [a.postal_code, a.city].filter(Boolean).join(' '),
    a.region,
    a.country,
  ].filter((l) => l && l.trim());
}

export function toExport(s: ShipmentRow): ShipmentForExport {
  return {
    reference: shipmentReference(s),
    firstName: s.first_name,
    lastName: s.last_name,
    company: s.company,
    email: s.email,
    phone: s.phone,
    country: s.country,
    postalCode: s.postal_code,
    houseNumber: s.house_number,
    addition: s.addition,
    street: s.street,
    city: s.city,
    region: s.region,
    quantity: s.quantity,
    valueCents: s.value_cents,
  };
}

// A refunded or cancelled order: its parcel must not be posted.
export function orderStopped(s: ShipmentListRow): boolean {
  return s.reg_status === 'refunded' || s.reg_status === 'cancelled';
}

export async function insertShipment(
  db: D1Database,
  input: ShipmentAddress & {
    course_registration_id: number | null;
    kind: ShipmentKind;
    status: ShipmentStatus;
    quantity: number;
    value_cents: number;
    shipping_method: string | null;
    note?: string | null;
  },
): Promise<number | null> {
  const ready = input.status === 'to_ship';
  const r = await db
    .prepare(
      `INSERT OR IGNORE INTO songdeck_shipments
         (course_registration_id, kind, status, quantity, first_name, last_name, company, email, phone,
          country, postal_code, house_number, addition, street, city, region, value_cents,
          shipping_method, note, ready_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${ready ? "datetime('now')" : 'NULL'})`,
    )
    .bind(
      input.course_registration_id, input.kind, input.status, input.quantity,
      input.first_name, input.last_name, input.company, input.email, input.phone,
      input.country, input.postal_code, input.house_number, input.addition, input.street,
      input.city, input.region, input.value_cents, input.shipping_method, input.note ?? null,
    )
    .run();
  if ((r.meta?.changes ?? 0) === 0) return null;
  return (r.meta?.last_row_id as number | undefined) ?? null;
}

// Payment landed: the parcel joins the list. True when this call moved it.
export async function markShipmentPaid(db: D1Database, courseRegistrationId: number): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE songdeck_shipments SET status = 'to_ship', ready_at = datetime('now')
        WHERE course_registration_id = ? AND status = 'awaiting_payment'`,
    )
    .bind(courseRegistrationId)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

export async function getShipmentByRegistration(db: D1Database, courseRegistrationId: number): Promise<ShipmentRow | null> {
  return db
    .prepare(`SELECT * FROM songdeck_shipments WHERE course_registration_id = ?`)
    .bind(courseRegistrationId)
    .first<ShipmentRow>();
}

const LIST_SELECT = `SELECT s.*, r.status AS reg_status, r.amount_cents AS reg_amount_cents, r.currency AS reg_currency,
         r.product_slug AS reg_product_slug, r.refunded_amount_cents AS reg_refunded_amount_cents
    FROM songdeck_shipments s
    LEFT JOIN course_registrations r ON r.id = s.course_registration_id`;

export async function listShipments(
  db: D1Database,
  opts: { statuses: ShipmentStatus[]; limit?: number },
): Promise<ShipmentListRow[]> {
  const marks = opts.statuses.map(() => '?').join(',');
  const res = await db
    .prepare(
      `${LIST_SELECT} WHERE s.status IN (${marks})
        ORDER BY COALESCE(s.ready_at, s.created_at) ${opts.statuses.includes('shipped') ? 'DESC' : 'ASC'}, s.id
        LIMIT ?`,
    )
    .bind(...opts.statuses, opts.limit ?? 500)
    .all<ShipmentListRow>();
  return res.results ?? [];
}

export async function getShipmentsByIds(db: D1Database, ids: number[]): Promise<ShipmentListRow[]> {
  const clean = [...new Set(ids.filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, 90);
  if (!clean.length) return [];
  const res = await db
    .prepare(`${LIST_SELECT} WHERE s.id IN (${clean.map(() => '?').join(',')}) ORDER BY COALESCE(s.ready_at, s.created_at), s.id`)
    .bind(...clean)
    .all<ShipmentListRow>();
  return res.results ?? [];
}

export async function countShipments(db: D1Database): Promise<Record<ShipmentStatus, number>> {
  const res = await db
    .prepare(`SELECT status, COUNT(*) AS n FROM songdeck_shipments GROUP BY status`)
    .all<{ status: ShipmentStatus; n: number }>();
  const out: Record<ShipmentStatus, number> = { awaiting_payment: 0, to_ship: 0, shipped: 0, cancelled: 0 };
  for (const r of res.results ?? []) out[r.status] = r.n;
  return out;
}

export async function markExported(db: D1Database, ids: number[]): Promise<void> {
  if (!ids.length) return;
  await db
    .prepare(`UPDATE songdeck_shipments SET exported_at = datetime('now') WHERE id IN (${ids.map(() => '?').join(',')})`)
    .bind(...ids)
    .run();
}

// to_ship → shipped. Returns the ids that moved (a double click moves none).
export async function markShipped(db: D1Database, ids: number[], by: string): Promise<number[]> {
  const moved: number[] = [];
  for (const id of ids) {
    const r = await db
      .prepare(
        `UPDATE songdeck_shipments SET status = 'shipped', shipped_at = datetime('now'), shipped_by = ?
          WHERE id = ? AND status = 'to_ship'`,
      )
      .bind(by, id)
      .run();
    if ((r.meta?.changes ?? 0) > 0) moved.push(id);
  }
  return moved;
}

export async function setStatus(
  db: D1Database,
  id: number,
  from: ShipmentStatus[],
  to: ShipmentStatus,
): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE songdeck_shipments
          SET status = ?,
              shipped_at = CASE WHEN ? = 'shipped' THEN shipped_at ELSE NULL END,
              ready_at = CASE WHEN ? = 'to_ship' THEN COALESCE(ready_at, datetime('now')) ELSE ready_at END
        WHERE id = ? AND status IN (${from.map(() => '?').join(',')})`,
    )
    .bind(to, to, to, id, ...from)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

export async function updateShipment(
  db: D1Database,
  id: number,
  a: ShipmentAddress & { quantity: number; note: string | null; tracking_code: string | null },
): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE songdeck_shipments
          SET first_name = ?, last_name = ?, company = ?, email = ?, phone = ?, country = ?, postal_code = ?,
              house_number = ?, addition = ?, street = ?, city = ?, region = ?, quantity = ?, note = ?,
              tracking_code = ?
        WHERE id = ?`,
    )
    .bind(
      a.first_name, a.last_name, a.company, a.email, a.phone, a.country, a.postal_code,
      a.house_number, a.addition, a.street, a.city, a.region, a.quantity, a.note, a.tracking_code, id,
    )
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

export async function stampShippedEmail(db: D1Database, id: number): Promise<boolean> {
  const r = await db
    .prepare(`UPDATE songdeck_shipments SET shipped_email_at = datetime('now') WHERE id = ? AND shipped_email_at IS NULL`)
    .bind(id)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

export async function clearShippedEmail(db: D1Database, id: number): Promise<void> {
  await db.prepare(`UPDATE songdeck_shipments SET shipped_email_at = NULL WHERE id = ?`).bind(id).run();
}
