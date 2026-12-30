// The Saturday Sangha: Karen Evans' monthly gathering for the Songdance
// community (Jacob, 17 December 2026). The pure rules; no database, no network,
// so `npm test` reads this file as it is (tests/sangha.test.mjs).
//
// What is sold is a ticket for ONE session. The sessions themselves live in the
// member app (its calendar holds the date and the Zoom link); this site asks the
// app which are coming (`APP_ADMIN.sanghaSessions`, src/lib/sangha/sessions.ts)
// and sells a ticket for each on /sangha. A ticket is an ordinary paid order on
// `course_registrations` under the product slug `sangha-<the app's session id>`,
// so every fulfilment path (webhooks, PayPal return, reconciles, admin
// mark-paid, SD-ORDER, refunds) works unchanged, and the app opens exactly that
// session for the buyer (songdance-app, packages/shared/src/products.ts:
// `sanghaEventIdOf`). The two repos must agree on the slug's shape.
//
// Price (Jacob: "€25 US, €20", read as $25 in the United States and €20 in
// euros): one figure per currency, the others scaled from €20 with the albums'
// ratios and rounded to a clean number. Current students of the 12-week or the
// certification course pay half ("Students get 50% discount", then "Only
// current students get the discount": their course is running now); who is one
// is the member app's answer (its isCurrentStudent), never the form's. A live pass includes the Sangha,
// so a pass holder is sold nothing.

import type { EventCard } from '../events/db';

export const SANGHA_SLUG_PREFIX = 'sangha-';
export const SANGHA_PRODUCT_LABEL = 'Saturday Sangha';
export const SANGHA_DRIP_TAG = 'prod_Sangha';
export const SANGHA_DRIP_EVENT = 'Completed Saturday Sangha ticket purchase';
export const SANGHA_PAGE_PATH = '/sangha';

// The app's session ids are lowercase letters, digits and dashes. Anything else
// is not a session, so `sangha-` followed by something odd is never a ticket.
const EVENT_ID = /^[a-z0-9][a-z0-9-]{5,63}$/;

export function sanghaTicketSlug(eventId: string): `sangha-${string}` {
  return `${SANGHA_SLUG_PREFIX}${eventId}`;
}

export function sanghaEventIdOf(slug: string | null | undefined): string | null {
  if (!slug || !slug.startsWith(SANGHA_SLUG_PREFIX)) return null;
  const id = slug.slice(SANGHA_SLUG_PREFIX.length);
  return EVENT_ID.test(id) ? id : null;
}

export function isSanghaSlug(slug: string | null | undefined): boolean {
  return sanghaEventIdOf(slug) != null;
}

// What an order's lists print for a ticket, or null for any other product.
export function sanghaLabelForSlug(slug: string | null | undefined): string | null {
  return isSanghaSlug(slug) ? `${SANGHA_PRODUCT_LABEL} (one session)` : null;
}

export type SanghaCurrency = 'EUR' | 'USD' | 'GBP' | 'CAD' | 'CHF' | 'AUD' | 'NZD' | 'NOK' | 'SEK' | 'DKK';

// One ticket, in minor units. €20 and $25 are Jacob's; the rest is €20 by the
// albums' ratios (src/lib/music/product.ts), rounded to a whole unit (5 for the
// krona family).
export const SANGHA_PRICE_CENTS: Record<SanghaCurrency, number> = {
  EUR: 2000,
  USD: 2500,
  GBP: 1800,
  CAD: 2900,
  CHF: 1900,
  AUD: 3300,
  NZD: 3700,
  NOK: 23500,
  SEK: 22000,
  DKK: 15000,
};

export const SANGHA_STUDENT_PERCENT = 50;

const NON_EUR: Record<string, SanghaCurrency> = {
  US: 'USD', CA: 'CAD', GB: 'GBP', CH: 'CHF', NO: 'NOK', SE: 'SEK', DK: 'DKK', AU: 'AUD', NZ: 'NZD',
};

// The currency a country pays in: its own where we hold a price, else euros.
// The same table as src/lib/workshops/currency.ts (kept here so this file
// imports nothing; the test holds the two together).
export function sanghaCurrencyForCountry(country: string | null | undefined): SanghaCurrency {
  return (country && NON_EUR[country.toUpperCase()]) || 'EUR';
}

// What one ticket costs. Half for a current student: exactly half, and in the krona
// family floored to 5 kr, so the half is never under-delivered.
export function sanghaPriceCents(currency: SanghaCurrency, student = false): number {
  const full = SANGHA_PRICE_CENTS[currency];
  if (!student) return full;
  const half = Math.floor((full * (100 - SANGHA_STUDENT_PERCENT)) / 100);
  const step = currency === 'NOK' || currency === 'SEK' || currency === 'DKK' ? 500 : 50;
  return Math.max(step, Math.floor(half / step) * step);
}

// The session as the app lists it (songdance-app, apps/api/src/lib/sangha.ts).
export type SanghaSession = {
  id: string;
  title: string;
  startsAt: string; // UTC ISO
  endsAt: string;
  hostTimezone: string;
  // Only when the app was asked about an address:
  open?: boolean; // they may already come (a live pass, a plan or a ticket)
  ticket?: boolean; // they hold a ticket for this session
};

// A ticket is sold until its session ends.
export function sanghaOnSale(session: Pick<SanghaSession, 'endsAt'>, nowMs: number): boolean {
  const end = Date.parse(session.endsAt);
  return Number.isFinite(end) && end > nowMs;
}

// The app's answer, read defensively: the page and the checkout trust nothing
// they cannot read, and a session without an id or a start is left out.
export function readSanghaAnswer(data: unknown): { sessions: SanghaSession[]; student: boolean } {
  const d = (data ?? {}) as { sessions?: unknown; student?: unknown };
  const out: SanghaSession[] = [];
  for (const raw of Array.isArray(d.sessions) ? d.sessions : []) {
    const s = (raw ?? {}) as Record<string, unknown>;
    const id = typeof s.id === 'string' ? s.id : '';
    const startsAt = typeof s.startsAt === 'string' ? s.startsAt : '';
    const endsAt = typeof s.endsAt === 'string' ? s.endsAt : '';
    if (!EVENT_ID.test(id) || !Number.isFinite(Date.parse(startsAt)) || !Number.isFinite(Date.parse(endsAt))) continue;
    out.push({
      id,
      title: typeof s.title === 'string' && s.title.trim() ? s.title.trim() : SANGHA_PRODUCT_LABEL,
      startsAt,
      endsAt,
      hostTimezone: typeof s.hostTimezone === 'string' && s.hostTimezone ? s.hostTimezone : 'America/Phoenix',
      ...(typeof s.open === 'boolean' ? { open: s.open } : {}),
      ...(typeof s.ticket === 'boolean' ? { ticket: s.ticket } : {}),
    });
  }
  out.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  return { sessions: out, student: d.student === true };
}

// The day a session falls on where its host is ("Saturday 9 January 2027"): the
// name of the ticket on a receipt, the same for every buyer.
export function sanghaDayLabel(session: Pick<SanghaSession, 'startsAt' | 'hostTimezone'>): string {
  const at = new Date(session.startsAt);
  // Built from its parts: runtimes disagree on a comma after the weekday.
  const fmt = (timeZone: string) => {
    const parts = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone }).formatToParts(at);
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return `${part('weekday')} ${part('day')} ${part('month')} ${part('year')}`;
  };
  try {
    return fmt(session.hostTimezone);
  } catch {
    return fmt('UTC');
  }
}

// ── The card on /events (Jacob, 30 Dec 2026: "will the sangha show under events
// on the site?") ──────────────────────────────────────────────────────────────
// The grid's cards are rows of `calendar_events`, typed in by hand. A Sangha's
// date lives on the member app's calendar instead, so its card is made from the
// next session the app lists: its day on the reader's calendar, its hour on the
// reader's clock (`hourLabel`, formatInTz on the page), the full ticket in the
// reader's currency (`price`). No session ahead means no card.

export const SANGHA_EVENT_ID = 'saturday-sangha';
export const SANGHA_CARD_IMAGE = '/images/sound-art/sangha-lake-800.webp';

// The calendar day an instant falls on in a timezone, as YYYY-MM-DD.
export function sanghaDayIn(iso: string, timezone: string): string {
  const at = new Date(iso);
  const fmt = (timeZone: string) => {
    const parts = new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).formatToParts(at);
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  };
  try {
    return fmt(timezone);
  } catch {
    return fmt('UTC');
  }
}

export function sanghaEventCard(
  sessions: SanghaSession[],
  reader: { timezone: string; price: string; hourLabel: (utcIso: string) => string },
  nowMs: number = Date.now(),
): EventCard | null {
  const next = sessions
    .filter((s) => sanghaOnSale(s, nowMs))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  if (!next) return null;
  return {
    id: SANGHA_EVENT_ID,
    title: 'Saturday Sangha',
    category: 'online',
    language: 'en',
    facilitators: ['Karen Evans'],
    startDate: sanghaDayIn(next.startsAt, reader.timezone),
    endDate: null,
    location: `Online (Zoom) · ${reader.hourLabel(next.startsAt)}`,
    capacity: null,
    price: reader.price,
    status: 'open',
    summary:
      'Once a month the Songdance community gathers with Karen Evans for 75 minutes: the Sound of the Moment, discussion, free writing and movement. Included in every live pass, and current students pay half.',
    href: SANGHA_PAGE_PATH,
    imageUrl: SANGHA_CARD_IMAGE,
    productSlug: null,
    bookedPercent: null,
    ongoing: false,
    marketingProduct: null,
    priceLabel: reader.price,
    compareStrike: false,
  };
}
