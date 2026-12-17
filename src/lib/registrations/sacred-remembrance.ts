// Sacred Remembrance — a pilgrimage and ashram immersion in Rishikesh, India,
// 23 February – 1 March 2027. Offered by Songdance, held by Vandana Sharma
// and Selestine Overholser.
//
// The facts the page, the registration form and the checkout all read, so a
// change is made once. What is CHARGED is the tier's own price (migration
// 0118), which reaches the form through the checkout's GET; `priceUsd` below
// is only what the static page prints before that answer is in. Keep the two
// the same.
//
// Jacob's decisions (17 December 2026): base price US$2,222 in US dollars, a
// 15% deposit, no VAT, 14 guests in the seven double rooms of Sri Bhagvatam
// (the Buddha suite is the team's), and room prices that step up by $222 per
// category. Every place is one of two sharing a room: there is no private
// room (no capacity for one).

export const SR_PRODUCT_SLUG = 'sacred-remembrance-2027';
export const SR_PAGE_PATH = '/retreats/sacred-remembrance';

export const SR_WHEN = '23 February – 1 March 2027';
export const SR_WHERE = 'Rishikesh, India';
export const SR_MAX_GUESTS = 14;

// ── Deposit ────────────────────────────────────────────────────────────────
export const SR_DEPOSIT_PERCENT = 15;

export function srDepositCents(priceCents: number): number {
  return Math.round((priceCents * SR_DEPOSIT_PERCENT) / 100);
}

// The balance is due a month before the journey starts. The date is a
// DEFAULT put in while building (Jacob and Vandana had not named one): change
// both lines together. After it has passed the deposit is no longer offered,
// so the form never promises "the rest by" a day that has gone.
export const SR_BALANCE_DUE_LABEL = 'by 23 January 2027';
const SR_BALANCE_DUE_END_UTC = Date.parse('2027-01-24T00:00:00Z');

export function srDepositOpen(now: number = Date.now()): boolean {
  return now < SR_BALANCE_DUE_END_UTC;
}

// ── Rooms ──────────────────────────────────────────────────────────────────
// One entry per room category at Sri Bhagvatam, in the order the form lists
// them. `slug` is the tier: one place, two guests sharing the room. `label`
// is the tier's name as migration 0118 wrote it.
export const SR_ROOMS = [
  {
    slug: 'deluxe',
    name: 'Deluxe room',
    label: 'Deluxe room, mountain view',
    view: 'Mountain view',
    rooms: 'Rama · Kalki',
    blurb: 'Two rooms on the mountain side, looking up into the green hills behind the house.',
    places: 4,
    priceUsd: 2222,
  },
  {
    slug: 'super-deluxe',
    name: 'Super Deluxe room',
    label: 'Super Deluxe room, Ganga view',
    view: 'Ganga view',
    rooms: 'Parshurama · Vamana',
    blurb: 'Two rooms on the river side. You wake up to the Ganga.',
    places: 4,
    priceUsd: 2444,
  },
  {
    slug: 'suite',
    name: 'Suite',
    label: 'Suite, Ganga view',
    view: 'Ganga view',
    rooms: 'Matsya · Kurma · Krishna',
    blurb: 'The three suites of the house, the most space, all looking onto the river.',
    places: 6,
    priceUsd: 2666,
  },
] as const;

export type SrTierSlug = (typeof SR_ROOMS)[number]['slug'];

export const SR_TIER_SLUGS: readonly SrTierSlug[] = SR_ROOMS.map((r) => r.slug);

/** "$2,222": a whole-dollar figure as the page prints it. */
export function srUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US')}`;
}
