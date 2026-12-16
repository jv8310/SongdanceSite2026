// The post-workshop Song Deck gift — a one-hour "celebrate your yes" promo on
// the course checkouts (12-week + certification path).
//
// Anyone holding a secured (paid/coupon) seat at a workshop or masterclass
// sees, on both course checkouts, a free Song Deck with free worldwide
// shipping — from the moment their session starts until ONE HOUR after it
// ends. A 70-minute workshop at 20:00 runs the gift 20:00–22:10; a 100-minute
// masterclass runs it 30 minutes longer. While the gift window is live the
// checkout swaps its 48h discount countdown for the gift's own countdown; the
// window closing simply reveals the 48h countdown again (the 20%/30% course
// discount itself is untouched by any of this).
//
// **Reopened by link** (16 Dec 2026, Jacob): `?songdeck=1` on the 12-week or
// certification page opens the gift again for someone whose hour has passed,
// so a buyer who decides the next morning can still have it. It only opens for
// an address holding a secured seat on a session that started in the last
// DECK_GIFT_REOPEN_DAYS days (the link can be passed on, the gift can't), and
// while open it reads as DECK_GIFT_REOPEN_HOLD_MS from now, re-derived on every
// call, so the countdown never runs out under the buyer.
//
// The window is re-derived server-side at checkout time from the same
// email↔workshop link the discount uses, so the gift can't be spoofed by a
// tampered client. The gift is recorded as a zero-amount row in the
// registration's `bumps` JSON; on payment it joins the site's own Songdeck
// shipping list (/admin/songdeck, src/lib/songdeck/) with the address given at
// checkout, or — without one — the buyer gets a signed link to send us the
// address (/music/songdeck/claim). Until December 2026 the gift went through
// the Songdeck Shopify store (a €0 draft order, or the SVH-BONUS coupon).

import { DEFAULT_DURATION_MS } from '../workshops/time';
import { listSecuredWorkshopLinksByEmail } from '../workshops/db';
import {
  deckGiftWindow,
  DECK_GIFT_INACTIVE,
  type DeckGiftOptions,
  type DeckGiftStatus,
} from './deck-gift-window';

export {
  DECK_GIFT_AFTER_END_MS,
  DECK_GIFT_INACTIVE,
  DECK_GIFT_REOPEN_DAYS,
  DECK_GIFT_REOPEN_HOLD_MS,
  DECK_GIFT_REOPEN_PARAM,
  deckGiftReopenRequested,
} from './deck-gift-window';
export type { DeckGiftOptions, DeckGiftStatus } from './deck-gift-window';

// The zero-amount `bumps` row that marks a registration as carrying the gift.
// NOT a real order bump (no price, no Drip tag) — parsePurchasedBumps carries
// it through, the SD-ORDER notification labels it, and the claim email keys on
// it; every bump consumer that grants access filters on isBumpSlug and so
// skips it.
export const DECK_GIFT_BUMP_SLUG = 'songdeck-gift';
export const DECK_GIFT_LABEL = 'Song Deck — free gift, ships free worldwide';

// The Shopify coupon the gift used while the deck was sold on songdeck.shop
// (until December 2026). Only the old Shopify repair tool still names it.
export const DECK_GIFT_COUPON_CODE = 'SVH-BONUS';

// The shipping address the buyer enters on the course checkout while the gift
// window is live, so the free Song Deck can be shipped to them. Stored as JSON
// on course_registrations.deck_gift_shipping (migration 0075) and read at
// fulfilment time to place the €0 Shopify order. `verified` records whether the
// address passed (or was standardised by) Google's Address Validation API.
export type DeckGiftShipping = {
  name: string;
  line1: string;
  line2: string;
  city: string;
  region: string; // state / province — optional for many countries
  postal_code: string;
  country: string; // ISO-2
  phone: string;
  verified: boolean;
};

// The minimum an address needs to be worth shipping to: a recipient, a street,
// a city and a country. (Region/postal vary too much by country to hard-require.)
export function deckGiftShippingComplete(s: DeckGiftShipping | null): s is DeckGiftShipping {
  return !!s && !!s.name.trim() && !!s.line1.trim() && !!s.city.trim() && !!s.country.trim();
}

// Build a DeckGiftShipping from loose checkout-request fields, trimming and
// upper-casing the country. Returns null when nothing shippable was provided
// (so a blank address never records a row and never blocks the sale).
export function normalizeDeckGiftShipping(input: {
  name?: unknown;
  line1?: unknown;
  line2?: unknown;
  city?: unknown;
  region?: unknown;
  postal_code?: unknown;
  country?: unknown;
  phone?: unknown;
  verified?: unknown;
}): DeckGiftShipping | null {
  const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const s: DeckGiftShipping = {
    name: str(input.name),
    line1: str(input.line1),
    line2: str(input.line2),
    city: str(input.city),
    region: str(input.region),
    postal_code: str(input.postal_code),
    country: str(input.country).toUpperCase(),
    phone: str(input.phone),
    verified: input.verified === true,
  };
  return deckGiftShippingComplete(s) ? s : null;
}

// Parse the JSON `deck_gift_shipping` column back into a validated address, or
// null for empty / malformed input.
export function parseDeckGiftShipping(raw: string | null | undefined): DeckGiftShipping | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object') return null;
    return normalizeDeckGiftShipping(o as Record<string, unknown>);
  } catch {
    return null;
  }
}

// The window itself is decided in deck-gift-window.ts (pure, tested by
// `npm test`); this is it with the workshops' default length.
export function deckGiftStatus(
  links: Array<{ starts_at_utc: string; ends_at_utc: string | null }>,
  nowMs: number = Date.now(),
  opts: DeckGiftOptions = {},
): DeckGiftStatus {
  return deckGiftWindow(links, nowMs, DEFAULT_DURATION_MS, opts);
}

// Server-side derivation by email — the authoritative check the checkout
// endpoints run. Fails closed but soft: a DB hiccup means "no gift", never a
// blocked checkout.
export async function deriveDeckGift(
  db: D1Database,
  email: string,
  nowMs: number = Date.now(),
  opts: DeckGiftOptions = {},
): Promise<DeckGiftStatus> {
  try {
    const links = await listSecuredWorkshopLinksByEmail(db, email);
    return deckGiftStatus(links, nowMs, opts);
  } catch {
    return DECK_GIFT_INACTIVE;
  }
}
