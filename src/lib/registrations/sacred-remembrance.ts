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

// ── The deadline to book ───────────────────────────────────────────────────
// Jacob, 18 Dec 2026: "deadline to book needs to be said somewhere as 11 jan".
// The page says it in the hero, over the room prices, in the form and in the
// questions; the checkout refuses a new booking once the day is over anywhere
// on earth (noon UTC on the 12th), and the form then shows a note in its
// place. A waiting-list claim link still books: that place was offered by
// hand. Change the two lines together.
export const SR_BOOK_BY_LABEL = '11 January 2027';
const SR_BOOK_BY_END_UTC = Date.parse('2027-01-12T12:00:00Z');

export function srBookingOpen(now: number = Date.now()): boolean {
  return now < SR_BOOK_BY_END_UTC;
}

// ── Deposit ────────────────────────────────────────────────────────────────
export const SR_DEPOSIT_PERCENT = 15;

export function srDepositCents(priceCents: number): number {
  return Math.round((priceCents * SR_DEPOSIT_PERCENT) / 100);
}

// The balance is due on the same day booking closes, 11 January 2027 (Vandana
// asked for it and Jacob said yes, 18 Dec 2026; until then a default of 23
// January stood here). Songdance collects it: the deposit and the rest are
// both paid through this site, so one party holds the money. The deposit is
// offered for as long as booking is open, so the form never promises "the
// rest by" a day that has gone. Change the label with SR_BOOK_BY_LABEL.
export const SR_BALANCE_DUE_LABEL = 'by 11 January 2027';
const SR_BALANCE_DUE_END_UTC = SR_BOOK_BY_END_UTC;

export function srDepositOpen(now: number = Date.now()): boolean {
  return now < SR_BALANCE_DUE_END_UTC;
}

// ── Rooms ──────────────────────────────────────────────────────────────────
// One entry per room category at Sri Bhagvatam, in the order the form lists
// them. `slug` is the tier: one place, two guests sharing the room. `label`
// is the tier's name as migration 0118 wrote it.
// `photos` are the hotel's own pictures of each room, one per room, in
// /public/images/sacred-remembrance/ (see SR_HOUSE_PHOTOS below).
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
    photos: [
      { room: 'Rama', file: 'room-rama.webp', alt: 'The Rama room: a wide bed, a warm red floor and an arched window onto the trees' },
      { room: 'Kalki', file: 'room-kalki.webp', alt: 'The Kalki room: a bed under arches of coloured glass, with a door to the balcony' },
    ],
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
    photos: [
      { room: 'Parshurama', file: 'room-parshurama.webp', alt: 'The Parshurama room: a bed set in an arched alcove, with a door to the river side' },
      { room: 'Vamana', file: 'room-vamana.webp', alt: 'The Vamana room: a bed under windows of coloured glass' },
    ],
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
    photos: [
      { room: 'Matsya', file: 'room-matsya.webp', alt: 'The Matsya suite: soft pink walls, a carved mirror and doors onto the balcony' },
      { room: 'Kurma', file: 'room-kurma.webp', alt: 'The Kurma suite: a sitting corner and a bed by tall curtained windows' },
      { room: 'Krishna', file: 'room-krishna.webp', alt: 'The Krishna suite: a white bed under coloured glass, with doors onto the balcony and the hills' },
    ],
  },
] as const;

// ── The house in pictures ──────────────────────────────────────────────────
// Sri Bhagvatam's own photographs, taken from the hotel's website on
// 17 December 2026 (Jacob asked for the house, its hall and its rooms on the
// page; Vandana's Drive holds none of them). The two pictures on the hotel's
// wellness page are machine-made and were left out: real photography only.
export const SR_PHOTO_BASE = '/images/sacred-remembrance/';

export const SR_HOUSE_PHOTOS = [
  { file: 'bhagvatam-terrace.webp', caption: 'The terrace over the river', alt: 'Two chairs on a terrace with a balustrade, the Ganga and the hills beyond' },
  { file: 'bhagvatam-garden.webp', caption: 'The garden under the trees', alt: 'A lawn under old trees with stone steps up to the yellow house' },
  { file: 'bhagvatam-above.webp', caption: 'The house, the pool and the Ganga', alt: 'Sri Bhagvatam from above: the house among trees, a small pool and the river below' },
  { file: 'bhagvatam-ghat.webp', caption: 'The steps down to the water', alt: 'Stone steps and a small pavilion at the edge of the Ganga' },
  { file: 'bhagvatam-balcony.webp', caption: 'A balcony on the river side', alt: 'Open doors and curtains framing a balcony with chairs, the river behind the trees' },
  { file: 'bhagvatam-river.webp', caption: 'The Ganga, from the bank below', alt: 'The Ganga between green hills, seen from the bank below the house' },
] as const;

export type SrTierSlug = (typeof SR_ROOMS)[number]['slug'];

export const SR_TIER_SLUGS: readonly SrTierSlug[] = SR_ROOMS.map((r) => r.slug);

/** "$2,222": a whole-dollar figure as the page prints it. */
export function srUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US')}`;
}
