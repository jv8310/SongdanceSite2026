// The site's half of the member app's MCP tool `list_course_buyers`: who bought
// a course, by first and last name, so Claude can paste the list for Jacob
// (6 Dec 2026: "a list of first and last names of the orders, ready to copy
// paste"). Reached only through the AppBridge entrypoint
// (src/worker-entrypoint.ts), never over HTTP.
//
// Read-only. One row per address: the buyer's earliest order that took the
// course (status `paid`, which a partial refund leaves as it is). An order
// refunded in full is left out unless asked for. The names are printed as the
// emails print them (tidyName: a name typed in one case is re-cased, one that
// carries both cases is left as typed). Only orders of the product itself
// count, not a course taken as an order bump on another checkout.

import { tidyName } from '../email/names';

export type CourseBuyer = {
  orderNo: string;
  firstName: string;
  lastName: string;
  email: string;
  paidAt: string | null;
  status: 'paid' | 'refunded';
  free: boolean; // an order at 0 (a comp, a free place, a Sandbox purchase)
};

export type CourseBuyersAnswer =
  | { ok: true; slug: string; count: number; refundedLeftOut: number; buyers: CourseBuyer[] }
  | { ok: false; error: string; message: string };

type BuyersEnv = { DB: D1Database };

type Row = {
  id: number;
  email: string;
  first_name: string | null;
  last_name: string | null;
  status: string;
  amount_cents: number;
  paid_at: string | null;
  created_at: string;
};

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const refuse = (error: string, message: string): CourseBuyersAnswer => ({ ok: false, error, message });

export async function buyersForApp(
  env: BuyersEnv,
  input: { slug?: unknown; includeRefunded?: unknown; actor?: unknown },
  log?: (payload: Record<string, unknown>) => Promise<void> | void,
): Promise<CourseBuyersAnswer> {
  const slug = String(input?.slug ?? '').trim().toLowerCase();
  if (!SLUG_RE.test(slug)) return refuse('invalid-input', 'Give the product slug, e.g. "forgiveness-course".');
  const includeRefunded = input?.includeRefunded === true;
  const actor = String(input?.actor ?? '').trim().slice(0, 120) || 'unknown';

  const r = await env.DB.prepare(
    `SELECT id, email, first_name, last_name, status, amount_cents, paid_at, created_at
       FROM course_registrations
      WHERE product_slug = ? AND status IN ('paid', 'refunded')
      ORDER BY COALESCE(paid_at, created_at) ASC, id ASC`,
  )
    .bind(slug)
    .all<Row>();

  // One person, one line: an address that bought twice (a second order, a
  // refund and a new purchase) is listed once, by the order that still holds.
  const byEmail = new Map<string, Row>();
  for (const row of r.results ?? []) {
    const key = row.email.trim().toLowerCase();
    const seen = byEmail.get(key);
    if (!seen || (seen.status !== 'paid' && row.status === 'paid')) byEmail.set(key, row);
  }

  let refundedLeftOut = 0;
  const buyers: CourseBuyer[] = [];
  for (const [email, row] of byEmail) {
    if (row.status !== 'paid' && !includeRefunded) {
      refundedLeftOut++;
      continue;
    }
    buyers.push({
      orderNo: `C-${row.id}`,
      firstName: tidyName(row.first_name),
      lastName: tidyName(row.last_name),
      email,
      paidAt: row.paid_at,
      status: row.status === 'paid' ? 'paid' : 'refunded',
      free: Number(row.amount_cents) === 0,
    });
  }

  await log?.({ slug, count: buyers.length, includeRefunded, actor });
  return { ok: true, slug, count: buyers.length, refundedLeftOut, buyers };
}
