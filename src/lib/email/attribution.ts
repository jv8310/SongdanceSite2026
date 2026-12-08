// Which email led to a purchase — the D1 side (December 2026). The rules are in
// attribution-rules.ts; this reads the clicks (email_sends) and the paid
// orders, and values each order the way the stats pages do:
//
//   • a course order (course_registrations): the whole sale, a payment plan in
//     full with its order bumps (contractedMinorOf), net of VAT, in EUR —
//     the figure ad attribution uses;
//   • a workshop / masterclass seat (workshop_payments): what was charged,
//     net of VAT, in EUR (grossEurMinor, then the payment's own subtotal);
//   • a retreat booking (registrations): what was charged, the retreat's VAT
//     rate taken off, in EUR. Hosts and €0 bookings left out.
//
// Free orders (€0) and orders refunded in full make nobody a buyer here.
// Read-only; every query is wrapped so a missing table reads as "nothing".

import {
  attributePurchases,
  salesByEmail,
  stampMs,
  ATTRIBUTION_DAYS_DEFAULT,
  type AttributedPurchase,
  type EmailClick,
  type EmailPurchase,
  type EmailSalesRow,
} from './attribution-rules';
import {
  contractedMinorOf,
  courseNetEur,
  fxRateToEur,
  grossEurMinor,
  resolveCourseTaxRates,
  type CourseMoneyRow,
  type MoneyOpts,
} from '../workshops/stats';
import { getFxRatesToEur } from '../admin/fx';
import { courseLabel } from '../admin/orders';

export { ATTRIBUTION_DAYS_DEFAULT };
export type { AttributedPurchase, EmailSalesRow };

const DAY_MS = 86_400_000;

// SQLite's own stamp format for a bound: 'YYYY-MM-DD HH:MM:SS'.
const sqlStamp = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

async function loadClicks(db: D1Database, sinceMs: number): Promise<EmailClick[]> {
  try {
    // last_clicked_at >= cutoff finds every row with a click in the window
    // (the last is never before the first); it rides the partial index of 0103.
    const r = await db
      .prepare(
        `SELECT lower(to_email) AS email, email_type, first_clicked_at, last_clicked_at
           FROM email_sends
          WHERE last_clicked_at IS NOT NULL AND last_clicked_at >= ?`,
      )
      .bind(new Date(sinceMs).toISOString())
      .all<{ email: string; email_type: string; first_clicked_at: string | null; last_clicked_at: string | null }>();
    return (r.results ?? []).map((row) => {
      const lastMs = stampMs(row.last_clicked_at);
      const firstMs = stampMs(row.first_clicked_at);
      return {
        email: row.email,
        emailType: row.email_type,
        firstMs: Number.isFinite(firstMs) ? firstMs : lastMs,
        lastMs,
      };
    });
  } catch {
    return [];
  }
}

type CourseRow = CourseMoneyRow & {
  id: number;
  email: string;
  product_slug: string;
  paid_at: string;
  currency: string | null;
  country: string | null;
  vat_number: string | null;
};

async function loadCoursePurchases(db: D1Database, sinceMs: number, money: Required<Pick<MoneyOpts, 'fxRates'>> & MoneyOpts): Promise<EmailPurchase[]> {
  try {
    const r = await db
      .prepare(
        `SELECT id, email, product_slug, paid_at, amount_cents, currency, country, vat_number,
                payment_plan, installments_paid, installments_total, refunded_amount_cents,
                status, cancel_after_installment, bumps
           FROM course_registrations
          WHERE paid_at IS NOT NULL AND paid_at >= ?
            AND status NOT IN ('pending', 'expired', 'refunded')
            AND amount_cents > 0`,
      )
      .bind(sqlStamp(sinceMs))
      .all<CourseRow>();
    const rows = r.results ?? [];
    const taxRates = await resolveCourseTaxRates(rows, money.taxCfg);
    const out: EmailPurchase[] = [];
    for (const row of rows) {
      const atMs = stampMs(row.paid_at);
      if (!Number.isFinite(atMs)) continue;
      const { eurMinor } = courseNetEur(contractedMinorOf(row), row, taxRates, money.fxRates);
      if (eurMinor <= 0) continue;
      out.push({
        key: `C-${row.id}`,
        email: row.email.trim().toLowerCase(),
        atMs,
        valueEurMinor: eurMinor,
        label: courseLabel(row.product_slug),
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function loadWorkshopPurchases(db: D1Database, sinceMs: number, fx: Record<string, number>): Promise<EmailPurchase[]> {
  try {
    const r = await db
      .prepare(
        `SELECT wp.id, wp.registration_id, wp.created_at, wp.amount_minor, wp.currency,
                wp.settlement_amount_minor, wp.settlement_currency, wp.subtotal_minor,
                wr.email, w.title
           FROM workshop_payments wp
           JOIN workshop_registrations wr ON wr.id = wp.registration_id
           JOIN workshops w ON w.id = wr.workshop_id
          WHERE wp.status = 'paid' AND wp.amount_minor > 0 AND wp.created_at >= ?`,
      )
      .bind(sqlStamp(sinceMs))
      .all<{
        id: number;
        registration_id: number;
        created_at: string;
        amount_minor: number;
        currency: string;
        settlement_amount_minor: number | null;
        settlement_currency: string | null;
        subtotal_minor: number | null;
        email: string;
        title: string;
      }>();
    const out: EmailPurchase[] = [];
    for (const p of r.results ?? []) {
      const atMs = stampMs(p.created_at);
      if (!Number.isFinite(atMs)) continue;
      const gross = grossEurMinor(p, fx);
      const net = p.subtotal_minor != null && p.amount_minor > 0 ? Math.round(p.subtotal_minor * (gross / p.amount_minor)) : gross;
      out.push({
        key: `W-${p.registration_id}-${p.id}`,
        email: p.email.trim().toLowerCase(),
        atMs,
        valueEurMinor: net,
        label: p.title,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function loadRetreatPurchases(db: D1Database, sinceMs: number, fx: Record<string, number>): Promise<EmailPurchase[]> {
  try {
    const r = await db
      .prepare(
        `SELECT r.id, r.email, r.paid_at, r.amount_cents, r.currency, p.name, p.vat_rate
           FROM registrations r
           JOIN products p ON p.id = r.product_id
          WHERE r.status = 'paid' AND r.paid_at IS NOT NULL AND r.paid_at >= ?
            AND r.amount_cents > 0 AND COALESCE(r.host, 0) = 0`,
      )
      .bind(sqlStamp(sinceMs))
      .all<{ id: number; email: string; paid_at: string; amount_cents: number; currency: string | null; name: string; vat_rate: number | null }>();
    const out: EmailPurchase[] = [];
    for (const row of r.results ?? []) {
      const atMs = stampMs(row.paid_at);
      if (!Number.isFinite(atMs)) continue;
      const eur = row.amount_cents * fxRateToEur(row.currency, fx);
      out.push({
        key: `R-${row.id}`,
        email: row.email.trim().toLowerCase(),
        atMs,
        valueEurMinor: Math.round(eur / (1 + (row.vat_rate ?? 0))),
        label: row.name,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export type EmailSalesReport = {
  sinceMs: number;
  windowDays: number;
  rows: EmailSalesRow[];
  purchases: AttributedPurchase[];
  // Every paid order in the period, credited to an email or not — so a page
  // can say "N of M orders came after an email click".
  totalPurchases: number;
  totalValueEurMinor: number;
};

// Purchases paid from `sinceMs` on, each credited to the email clicked last
// before it within `windowDays`. Clicks are read from a window earlier, so a
// purchase on the first day can still find the click that led to it.
export async function emailSalesReport(
  db: D1Database,
  opts: { sinceMs: number; windowDays?: number; money?: MoneyOpts },
): Promise<EmailSalesReport> {
  const windowDays = opts.windowDays ?? ATTRIBUTION_DAYS_DEFAULT;
  const fxRates = opts.money?.fxRates ?? (await getFxRatesToEur(db));
  const money = { ...opts.money, fxRates };
  const [clicks, courses, workshops, retreats] = await Promise.all([
    loadClicks(db, opts.sinceMs - windowDays * DAY_MS),
    loadCoursePurchases(db, opts.sinceMs, money),
    loadWorkshopPurchases(db, opts.sinceMs, fxRates),
    loadRetreatPurchases(db, opts.sinceMs, fxRates),
  ]);
  const all = [...courses, ...workshops, ...retreats];
  const purchases = attributePurchases(clicks, all, windowDays);
  // Clickers per email count only clicks inside the period itself.
  const periodClicks = clicks.filter((c) => c.lastMs >= opts.sinceMs);
  return {
    sinceMs: opts.sinceMs,
    windowDays,
    rows: salesByEmail(periodClicks, purchases),
    purchases,
    totalPurchases: all.length,
    totalValueEurMinor: all.reduce((s, p) => s + p.valueEurMinor, 0),
  };
}
