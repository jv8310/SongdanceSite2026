// Which email led to a purchase — the pure rules (December 2026).
//
// Every email the site sends is a row in email_sends, and Resend's webhook
// stamps the first and the last time its reader clicked a link in it. Every
// order carries the buyer's address and the moment it was paid. So "this email
// led to that purchase" needs no new link tracking: a purchase is credited to
// the email whose link its buyer clicked LAST before paying, within the
// attribution window (7 days by default). One purchase, one email — last
// click wins, like every ad platform's default — so the figures per email add
// up to the whole and never count a sale twice.
//
// What this can't see: a buyer who paid with another address than the one the
// email went to (rare: the links carry {{prefill}}, so the checkout opens with
// that address), and a purchase after reading without clicking. It counts a
// click before a purchase, not proof that the email made someone buy — a
// reader who was going to buy anyway and clicked on the way still counts.
//
// No D1 here, so `npm test` reads it (tests/email-attribution.test.mjs).

export const ATTRIBUTION_DAYS_DEFAULT = 7;
const DAY_MS = 86_400_000;

export type EmailClick = {
  email: string; // lowercased
  emailType: string; // broadcast_31, post_attended_2, …
  firstMs: number;
  lastMs: number;
};

export type EmailPurchase = {
  key: string; // unique per order: C-12, W-34, R-5
  email: string; // lowercased
  atMs: number;
  valueEurMinor: number; // net of VAT, a payment plan in full
  label: string;
};

export type AttributedPurchase = EmailPurchase & { emailType: string; clickMs: number };

// The last moment this email's link was clicked at or before `atMs`, or null.
// We only hold the first and the last click: when the last came after the
// purchase but the first before it, the first is the one that counts.
export function clickAtOrBefore(c: Pick<EmailClick, 'firstMs' | 'lastMs'>, atMs: number): number | null {
  if (Number.isFinite(c.lastMs) && c.lastMs <= atMs) return c.lastMs;
  if (Number.isFinite(c.firstMs) && c.firstMs <= atMs) return c.firstMs;
  return null;
}

// Credit each purchase to the email clicked last before it, inside the window.
// A purchase with no click in the window is left out (not credited to email).
export function attributePurchases(
  clicks: EmailClick[],
  purchases: EmailPurchase[],
  windowDays = ATTRIBUTION_DAYS_DEFAULT,
): AttributedPurchase[] {
  const windowMs = windowDays * DAY_MS;
  const byEmail = new Map<string, EmailClick[]>();
  for (const c of clicks) {
    const list = byEmail.get(c.email);
    if (list) list.push(c);
    else byEmail.set(c.email, [c]);
  }
  const out: AttributedPurchase[] = [];
  for (const p of purchases) {
    const mine = byEmail.get(p.email);
    if (!mine) continue;
    let best: { type: string; at: number } | null = null;
    for (const c of mine) {
      const at = clickAtOrBefore(c, p.atMs);
      if (at === null || at < p.atMs - windowMs) continue;
      // Latest click wins; a tie goes to the email sent first in the list.
      if (!best || at > best.at) best = { type: c.emailType, at };
    }
    if (best) out.push({ ...p, emailType: best.type, clickMs: best.at });
  }
  return out.sort((a, b) => b.atMs - a.atMs);
}

export type EmailSalesRow = {
  emailType: string;
  clickers: number; // distinct readers who clicked it
  buyers: number; // distinct buyers credited to it
  purchases: number;
  valueEurMinor: number;
};

// One row per email that was clicked: how many readers clicked, and what the
// purchases credited to it come to. Sorted by value, then buyers.
export function salesByEmail(clicks: EmailClick[], attributed: AttributedPurchase[]): EmailSalesRow[] {
  const rows = new Map<string, EmailSalesRow & { clickerSet: Set<string>; buyerSet: Set<string> }>();
  const row = (t: string) => {
    let r = rows.get(t);
    if (!r) {
      r = { emailType: t, clickers: 0, buyers: 0, purchases: 0, valueEurMinor: 0, clickerSet: new Set(), buyerSet: new Set() };
      rows.set(t, r);
    }
    return r;
  };
  for (const c of clicks) row(c.emailType).clickerSet.add(c.email);
  for (const p of attributed) {
    const r = row(p.emailType);
    r.buyerSet.add(p.email);
    r.purchases += 1;
    r.valueEurMinor += p.valueEurMinor;
  }
  return [...rows.values()]
    .map(({ clickerSet, buyerSet, ...r }) => ({ ...r, clickers: clickerSet.size, buyers: buyerSet.size }))
    .sort((a, b) => b.valueEurMinor - a.valueEurMinor || b.buyers - a.buyers || b.clickers - a.clickers);
}

// A stamp from D1 as milliseconds: SQLite's 'YYYY-MM-DD HH:MM:SS' (UTC) and
// Resend's ISO instants alike. NaN when unreadable.
export function stampMs(s: string | null | undefined): number {
  if (!s) return NaN;
  const t = String(s).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(t)) return Date.parse(`${t.replace(' ', 'T')}Z`);
  return Date.parse(t);
}
