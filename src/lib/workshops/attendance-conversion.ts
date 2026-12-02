// The database half of the "Live, replay or not at all" panel on
// /admin/workshops/performance: reads the seats, the sessions and every 12-week
// / certification purchase, and hands them to the pure rules in
// attendance-conversion-rules.ts (which say what counts and why).
//
// The period picks the PEOPLE — seats registered inside it, by Brussels day,
// like every other figure on the page. Their purchases are read through to
// today: a replay watched in March and a course bought in May belong together
// however the window is cut.
//
// A purchase is either a course order (`course_registrations`: svh-12week, or
// cc-cert / cc-bundle for the certification, the path counting as the
// certification as it does on the session cards) or a course add-on bought at a
// workshop checkout (the `12w-course` / `cert-course` lines). A refunded order
// was not a purchase; a €0 order holds the course without being a sale.

import { businessWindowUtc } from './periods';
import {
  computeAttendanceConversion,
  type AttendanceConversion,
  type ConversionPurchase,
} from './attendance-conversion-rules';

function parseUtcMs(s: string | null | undefined): number | null {
  if (!s) return null;
  const ms = Date.parse(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
  return Number.isFinite(ms) ? ms : null;
}

export async function loadAttendanceConversion(
  db: D1Database,
  opts: { from?: string | null; to?: string | null; nowMs?: number } = {},
): Promise<AttendanceConversion> {
  const bounds = businessWindowUtc(opts.from, opts.to);
  const binds: unknown[] = [];
  const where: string[] = ["payment_status IN ('paid','coupon')"];
  if (bounds.start) { where.push('created_at >= ?'); binds.push(bounds.start); }
  if (bounds.end) { where.push('created_at < ?'); binds.push(bounds.end); }

  const [sessionRes, seatRes, orderRes, addonRes] = await db.batch([
    db.prepare(
      `SELECT w.id, w.starts_at_utc, w.ends_at_utc, w.is_replay,
              CASE WHEN p.slug LIKE '%masterclass%' THEN 1 ELSE 0 END AS is_masterclass
         FROM workshops w
         LEFT JOIN workshop_products p ON p.id = w.main_product_id
        WHERE w.deleted = 0`,
    ),
    db.prepare(
      `SELECT workshop_id, lower(trim(email)) AS email, attendance_status, joined_at_utc, created_at
         FROM workshop_registrations
        WHERE ${where.join(' AND ')}`,
    ).bind(...binds),
    db.prepare(
      `SELECT lower(trim(email)) AS email, product_slug, paid_at, amount_cents
         FROM course_registrations
        WHERE product_slug IN ('svh-12week','cc-cert','cc-bundle')
          AND paid_at IS NOT NULL
          AND status NOT IN ('pending','expired','refunded')`,
    ),
    db.prepare(
      `SELECT lower(trim(r.email)) AS email, prod.slug AS slug, p.created_at AS paid_at,
              pur.amount_minor
         FROM workshop_purchases pur
         JOIN workshop_payments p ON p.id = pur.payment_id AND p.status = 'paid'
         JOIN workshop_registrations r ON r.id = pur.registration_id
         JOIN workshop_products prod ON prod.id = pur.product_id
        WHERE pur.product_type = 'course' AND prod.slug IN ('12w-course','cert-course')`,
    ),
  ]);

  type SessionRow = { id: number; starts_at_utc: string | null; ends_at_utc: string | null; is_replay: number; is_masterclass: number };
  type SeatRow = { workshop_id: number; email: string; attendance_status: string; joined_at_utc: string | null; created_at: string };
  type OrderRow = { email: string; product_slug: string; paid_at: string; amount_cents: number | null };
  type AddonRow = { email: string; slug: string; paid_at: string; amount_minor: number | null };

  const purchases: ConversionPurchase[] = [];
  for (const o of (orderRes.results ?? []) as OrderRow[]) {
    const paidMs = parseUtcMs(o.paid_at);
    if (paidMs == null || !o.email) continue;
    purchases.push({
      email: o.email,
      kind: o.product_slug === 'svh-12week' ? 'twelve-week' : 'cert',
      paidMs,
      free: !(Number(o.amount_cents) > 0),
    });
  }
  for (const a of (addonRes.results ?? []) as AddonRow[]) {
    const paidMs = parseUtcMs(a.paid_at);
    if (paidMs == null || !a.email) continue;
    purchases.push({
      email: a.email,
      kind: a.slug === '12w-course' ? 'twelve-week' : 'cert',
      paidMs,
      free: !(Number(a.amount_minor) > 0),
    });
  }

  return computeAttendanceConversion({
    sessions: ((sessionRes.results ?? []) as SessionRow[]).map((s) => ({
      id: s.id,
      startMs: parseUtcMs(s.starts_at_utc),
      endMs: parseUtcMs(s.ends_at_utc),
      isReplay: s.is_replay === 1,
      isMasterclass: s.is_masterclass === 1,
    })),
    seats: ((seatRes.results ?? []) as SeatRow[]).map((r) => ({
      workshopId: r.workshop_id,
      email: r.email,
      attendance: r.attendance_status,
      joinedMs: parseUtcMs(r.joined_at_utc),
      registeredMs: parseUtcMs(r.created_at),
    })),
    purchases,
    nowMs: opts.nowMs ?? Date.now(),
  });
}
