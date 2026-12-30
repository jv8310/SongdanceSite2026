// The Forgiveness Course — four recorded classes with Daniela Hess & Jacob, to
// walk in your own time. Taught live on Zoom in December 2026 at €147; sold as a
// self-paced course since, at €119, the course alone (Jacob, 30 December 2026).
//
// Sold like the Grief Course (./grief.ts): one product, one price, full payment
// only, B2C by default with an optional company + VAT number, the URL discount
// (`?discount=N`) and the owner's free link (`?adiscount=100`). The ASJ and
// Grief order bumps (./bumps.ts) ride the same checkout, as on the 12-week and
// certification checkouts. Registration never closes.
//
// Where the buyer goes: the member app. A paid `forgiveness-course` row opens
// the course `forgiveness-course` in the CiRCLE (songdance-app,
// SITE_SLUG_TO_PRODUCTS): four lessons, each a video with its notes, the notes
// as a PDF and, under classes two and four, the mantras.
//
// On payment the shared paid-handler tags the Drip subscriber with
// `prod_Forgiveness` and the site sends the buyer's confirmation itself (Drip
// has no workflow for this course): ./emails/confirmation.ts.

import {
  currencyForCountry,
  isSupportedCurrency,
  type SupportedCurrency,
} from '../workshops/currency';

export type ForgivenessCurrency = SupportedCurrency;

export const FORGIVENESS_PRODUCT_SLUG = 'forgiveness-course';
export const FORGIVENESS_DRIP_TAG = 'prod_Forgiveness';
export const FORGIVENESS_DRIP_EVENT = 'Completed Forgiveness course registration';
export const FORGIVENESS_LABEL = 'The Forgiveness Course';

// Regional price points (major units), on the same EUR-relative ratios as the
// rest of the catalogue (grief.ts, the albums), rounded to clean headline
// numbers. Price points, NOT runtime FX: edit a number to retune a market.
// The iPhone app sells the course at Apple's own price step, set in App Store
// Connect (songdance-app, docs/store/in-app-purchases.md): keep the two close.
export const FORGIVENESS_PRICE: Record<ForgivenessCurrency, number> = {
  EUR: 119,
  USD: 119,
  GBP: 105,
  CAD: 175,
  CHF: 115,
  AUD: 199,
  NZD: 225,
  NOK: 1375,
  SEK: 1325,
  DKK: 895,
};

export type ForgivenessClass = {
  n: 1 | 2 | 3 | 4;
  title: string;
  // Length of the edited recording, rounded to the minute.
  minutes: number;
  // The mantras that play under this class in the app.
  music: string[];
};

export const FORGIVENESS_CLASSES: ForgivenessClass[] = [
  { n: 1, title: 'The dynamics of forgiveness', minutes: 104, music: [] },
  { n: 2, title: 'Forgiving others', minutes: 99, music: ['Forgiveness Mantra'] },
  { n: 3, title: 'Forgiving self', minutes: 100, music: [] },
  { n: 4, title: 'Living with forgiveness', minutes: 106, music: ['Therefore I Forgive', 'I Don’t Like It'] },
];

// "1 h 44 min"
export function forgivenessClassLength(minutes: number): string {
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

// The live run of 6–16 December 2026 (19:00–21:00 Brussels). Nothing a visitor
// sees reads these any more; the ads report measures that run by them
// (src/lib/ads/forgiveness-report.ts).
export type ForgivenessSession = { n: 1 | 2 | 3 | 4; startsAtUtc: string; endsAtUtc: string };

export const FORGIVENESS_SESSIONS: ForgivenessSession[] = [
  { n: 1, startsAtUtc: '2026-12-06T18:00:00Z', endsAtUtc: '2026-12-06T20:00:00Z' },
  { n: 2, startsAtUtc: '2026-12-09T18:00:00Z', endsAtUtc: '2026-12-09T20:00:00Z' },
  { n: 3, startsAtUtc: '2026-12-13T18:00:00Z', endsAtUtc: '2026-12-13T20:00:00Z' },
  { n: 4, startsAtUtc: '2026-12-16T18:00:00Z', endsAtUtc: '2026-12-16T20:00:00Z' },
];

// True until the last live session had ended.
export function forgivenessLiveRunOpen(nowMs: number = Date.now()): boolean {
  const last = FORGIVENESS_SESSIONS[FORGIVENESS_SESSIONS.length - 1];
  return nowMs < Date.parse(last.endsAtUtc);
}

// The live sessions still ahead (none once the last has started).
export function upcomingForgivenessSessions(nowMs: number = Date.now()): ForgivenessSession[] {
  return FORGIVENESS_SESSIONS.filter((s) => Date.parse(s.startsAtUtc) > nowMs);
}

export type ForgivenessOffer = {
  slug: typeof FORGIVENESS_PRODUCT_SLUG;
  label: string;
  currency: ForgivenessCurrency;
  price: number;
  price_cents: number;
};

export function forgivenessOffer(currency: ForgivenessCurrency): ForgivenessOffer {
  const price = FORGIVENESS_PRICE[currency];
  return {
    slug: FORGIVENESS_PRODUCT_SLUG,
    label: FORGIVENESS_LABEL,
    currency,
    price,
    price_cents: price * 100,
  };
}

// Country (ISO-2) → the currency we price the course in (US→USD, GB→GBP, …,
// everywhere we hold no price point → EUR).
export function forgivenessCurrencyForCountry(
  country: string | null | undefined,
): ForgivenessCurrency {
  const c = currencyForCountry(country);
  return isSupportedCurrency(c) ? c : 'EUR';
}
