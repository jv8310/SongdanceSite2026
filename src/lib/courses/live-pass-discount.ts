// The live pass's price under a percent off — the site sale's or a discount
// link's (`?discount=N` / `?adiscount=N`, December 2026) — as pure arithmetic,
// so `npm test` can read it without the rest of live-pass.ts. No runtime
// imports on purpose (tests/live-pass-discount.test.mjs loads this file
// directly).
//
// The rules:
// - The percent comes off the pass as it stands for that buyer: its usual
//   price, already discounted for its length (3 months 15%, 6 months 25%, 12
//   months 30%).
// - A link and the sale never stack: the larger percent is taken.
// - Floored to a whole unit (5 for the krona family), like every price in
//   live-pass.ts, so the advertised percent is never under-delivered — but
//   never below one unit, so no percent can bring a pass to 0.
// - The certification-window add-on is 20% of the pass as charged (so it
//   follows the discount, as it follows the sale), floored the same way and
//   never below one unit either.
// - The monthly is not discounted by a link: the site sale has its own
//   first-month price for it, a link has none.

// The largest percent a link may take off a pass: the courses' public
// `?discount` limit (99, clampCoursePct). `?adiscount=100` (a complimentary
// course place) has no meaning here and is read as 99.
export const LIVE_PASS_LINK_DISCOUNT_MAX = 99;

export type LivePassPercentOff = {
  // The percent actually taken off (0 = the usual price).
  percent: number;
  // Which one won: the site sale, the discount link, or nothing.
  source: 'sale' | 'link' | null;
};

// The sale's percent or the link's, whichever is larger (the sale on a tie).
export function livePassPercentOff(salePercent: number, linkPercent: number): LivePassPercentOff {
  const sale = Number.isFinite(salePercent) && salePercent > 0 ? Math.floor(salePercent) : 0;
  const link = Number.isFinite(linkPercent) && linkPercent > 0 ? Math.min(Math.floor(linkPercent), LIVE_PASS_LINK_DISCOUNT_MAX) : 0;
  if (!sale && !link) return { percent: 0, source: null };
  return link > sale ? { percent: link, source: 'link' } : { percent: sale, source: 'sale' };
}

// `regularCents` less `percent`, floored to `stepCents`, never under one step.
export function livePassDiscountedCents(regularCents: number, percent: number, stepCents: number): number {
  if (!(percent > 0)) return regularCents;
  const off = Math.floor((regularCents * (100 - percent)) / 100 / stepCents) * stepCents;
  return Math.max(stepCents, off);
}

// The add-on: `extensionPercent` of the pass as charged, floored to a step,
// never under one step.
export function livePassExtensionCents(passCents: number, extensionPercent: number, stepCents: number): number {
  const ext = Math.floor((passCents * extensionPercent) / 100 / stepCents) * stepCents;
  return Math.max(stepCents, ext);
}
