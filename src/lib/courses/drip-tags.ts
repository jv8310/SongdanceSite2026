// The exact Drip tags a paid course registration receives — extracted as a pure
// function so the live paid-handler (pushPaidCourseRegistrationToDrip) and the
// historical contact-tag backfill compute an identical tag set and can never
// drift. This is ONLY the tag list; the Drip event name + custom fields stay in
// the handler (they aren't mirrored onto contacts).

import { GRIEF_DRIP_TAG, GRIEF_PRODUCT_SLUG } from './grief';
import { FORGIVENESS_DRIP_TAG, FORGIVENESS_PRODUCT_SLUG } from './forgiveness';
import { TWELVE_WEEK_DRIP_TAG, TWELVE_WEEK_PRODUCT_SLUG } from './twelve-week';
import { isJourneySlug, journeyDrip, type JourneyLanguageChoice } from './journeys';
import { BUMPS, isBumpSlug } from './bumps';
import { parsePurchasedBumps } from './db';
import { isAlbumProductSlug } from '../music/product';
import { isSessionProductSlug, SESSION_DRIP_TAG } from '../sessions/config';
import { isSongdeckSlug, SONGDECK_DRIP_TAG } from '../songdeck/rules';
import {
  CERT_EXTENSION_DRIP_TAG,
  CERT_EXTENSION_SLUG,
  LIVE_PASS_DRIP_TAG,
  isLivePassSlug,
  isLivePassMonthlySlug,
  LIVE_PASS_MONTHLY_DRIP_TAG,
} from './live-pass';
import { isSanghaSlug, SANGHA_DRIP_TAG } from '../sangha/rules';

// Tagging differs by course, exactly as the paid-handler applies it:
//   grief        → prod_Grief-sp
//   journeys     → DRIP_BY_SLUG tags, honouring the Dutch-edition language choice
//   svh-12week   → prod_SVH_12w + each purchased order bump's product tag
//   forgiveness-course → prod_Forgiveness + each purchased order bump's product tag
//   album-<id>   → [] here — the tag lives on the music_albums row (D1), so the
//                  paid-handler looks it up itself; this pure function must not
//                  fall through to the cert tags for an album purchase
//   live-pass-*  → prod_LivePass (+ prod_CertExtension with the add-on); the
//                  pass's dates go along as custom fields, not tags
//   qa-plan-deepening (the monthly live pass) → prod_LivePass + prod_LivePassMonthly
//   individual-session → prod_Session (the moment lives on session_bookings)
//   songdeck     → prod_Songdeck (the tag Shopify's Drip sync gave its buyers)
//   cert/bundle  → prod_SVH_9m (+ prod_SVH_12w for the bundle) + each order bump's tag
export function courseDripTags(reg: {
  product_slug: string;
  language_choice: JourneyLanguageChoice | null;
  bumps: string | null;
}): string[] {
  if (reg.product_slug === GRIEF_PRODUCT_SLUG) return [GRIEF_DRIP_TAG];

  if (isAlbumProductSlug(reg.product_slug)) return [];

  // An private session — its own tag, never the cert tags below.
  if (isSessionProductSlug(reg.product_slug)) return [SESSION_DRIP_TAG];

  // The Songdeck — its own tag, never the cert tags below.
  if (isSongdeckSlug(reg.product_slug)) return [SONGDECK_DRIP_TAG];

  // A ticket for one Saturday Sangha: its own tag, never the cert tags below.
  if (isSanghaSlug(reg.product_slug)) return [SANGHA_DRIP_TAG];

  // The monthly: the live pass tag (a pass holder, for any automation keyed on
  // it) plus its own, so the two can be told apart.
  // With the certification-window extension, its tag too.
  if (isLivePassMonthlySlug(reg.product_slug)) {
    const ext = parsePurchasedBumps(reg.bumps).some((b) => b.slug === CERT_EXTENSION_SLUG);
    return ext
      ? [LIVE_PASS_DRIP_TAG, LIVE_PASS_MONTHLY_DRIP_TAG, CERT_EXTENSION_DRIP_TAG]
      : [LIVE_PASS_DRIP_TAG, LIVE_PASS_MONTHLY_DRIP_TAG];
  }

  if (isLivePassSlug(reg.product_slug)) {
    const ext = parsePurchasedBumps(reg.bumps).some((b) => b.slug === CERT_EXTENSION_SLUG);
    return ext ? [LIVE_PASS_DRIP_TAG, CERT_EXTENSION_DRIP_TAG] : [LIVE_PASS_DRIP_TAG];
  }

  if (isJourneySlug(reg.product_slug)) {
    return journeyDrip(reg.product_slug, reg.language_choice).tags;
  }

  // Purchased order bumps (ASJ / Grief) grant their product tag, on the
  // 12-week, the cert/bundle and the forgiveness checkouts. The zero-amount
  // Song Deck gift row isn't a bump slug, so isBumpSlug skips it.
  const bumpTags: string[] = [];
  for (const b of parsePurchasedBumps(reg.bumps)) {
    if (isBumpSlug(b.slug)) bumpTags.push(BUMPS[b.slug].dripTag);
  }

  if (reg.product_slug === TWELVE_WEEK_PRODUCT_SLUG) {
    return [TWELVE_WEEK_DRIP_TAG, ...bumpTags];
  }

  if (reg.product_slug === FORGIVENESS_PRODUCT_SLUG) {
    return [FORGIVENESS_DRIP_TAG, ...bumpTags];
  }

  // cert (cc-cert) / bundle (cc-bundle).
  const tags = ['prod_SVH_9m'];
  if (reg.product_slug === 'cc-bundle') tags.push('prod_SVH_12w');
  tags.push(...bumpTags);
  return tags;
}
