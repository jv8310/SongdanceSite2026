// POST { email, currency?, country?, discount_percent? } → { variant, currency,
// offers, path?, course_portal_url? }. Drives the variant block on
// /courses/certification.
//
// Currency: detected from geo by default (US → USD, GB → GBP, else EUR),
// but the client may pass an explicit `currency` to override — used when
// the buyer changes the country dropdown on the form (and wants the prices
// to follow their billing country, not their IP).
//
// `path`: when the buyer's variant is offered the Certification path (the
// `cc-bundle` product), we attach its two-line-item pricing in the same
// currency. During a live workshop window the whole path is 20% off (both
// lines — see path.ts), and a ?discount=N / ?adiscount=N override takes its
// own percent off both lines. This is the same pricing the checkout
// re-derives.
//
// Failure mode: if Drip is unreachable, return variant E (newcomer) rather
// than blocking the visitor — better to show *some* offer than nothing.

import type { APIRoute } from 'astro';
import { lookupSubscriber } from '../../../lib/contacts/subscriber';
import {
  currencyForCountry,
  isSupportedCurrency,
} from '../../../lib/workshops/currency';
import {
  decideVariant,
  getBundleOffer,
  applyLaunchPromoToOffer,
  type Currency,
  type Offer,
} from '../../../lib/courses/variant';
import { parseUrlDiscountPercent } from '../../../lib/courses/twelve-week';
import { launchPromoActive } from '../../../lib/promo';
import {
  buildCertificationPathPricing,
  buildGermanCertificationPathPricing,
  deriveTwelveWeekDiscount,
  germanCertOffer,
} from '../../../lib/courses/path';
import { deriveDeckGift, deckGiftReopenRequested } from '../../../lib/courses/deck-promo';
import { eligibleBumpOffers } from '../../../lib/courses/bumps';

export const prerender = false;

type Body = {
  email?: string;
  currency?: string;
  country?: string;
  discount_percent?: number | string;
  // ?songdeck=1 on the page: reopen the Song Deck gift (deck-promo.ts).
  songdeck?: boolean | string;
};

function detectCurrency(locals: App.Locals, request: Request): Currency {
  const cf = (locals.runtime as any)?.cf;
  const cfCountry = (cf?.country as string | undefined) ?? null;
  const headerCountry = request.headers.get('CF-IPCountry');
  const raw = (cfCountry || headerCountry || '').toUpperCase();
  const cur = currencyForCountry(raw);
  return isSupportedCurrency(cur) ? (cur as Currency) : 'EUR';
}

function parseCurrency(raw: unknown): Currency | null {
  if (typeof raw === 'string' && isSupportedCurrency(raw)) {
    return raw.toUpperCase() as Currency;
  }
  return null;
}

export const POST: APIRoute = async ({ request, locals }) => {
  const env = locals.runtime.env;

  let payload: Body;
  try {
    payload = (await request.json()) as Body;
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  // Client-provided currency wins over geo so the country dropdown can
  // drive the displayed currency.
  const currency: Currency =
    parseCurrency(payload.currency) ?? detectCurrency(locals, request);

  const email = (payload.email ?? '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: 'Please enter a valid email address.' }, 400);
  }

  const overridePercent = parseUrlDiscountPercent(payload.discount_percent);
  // The launch promo replaces the cert's mid-cohort price (50% off the list)
  // for display, unless a ?discount=N override is in play (which wins outright).
  const promoForCert = overridePercent === 0 && launchPromoActive();
  const promoOffers = (offers: Offer[]): Offer[] =>
    promoForCert ? offers.map((o) => applyLaunchPromoToOffer(o)) : offers;

  // The Certification path pricing, in the buyer's currency. Best-effort —
  // a DB hiccup must not block the offer (the client falls back to the flat
  // bundle price when `path` is missing).
  async function pathPricingFor(cur: Currency) {
    try {
      const eff = await deriveTwelveWeekDiscount(env.DB, email, overridePercent);
      return buildCertificationPathPricing(cur, eff);
    } catch {
      return undefined;
    }
  }

  try {
    const { subscriber: sub } = await lookupSubscriber(env, email);
    const decision = decideVariant(sub, {
      coursePortalUrl: env.SVH_CERT_PORTAL_URL,
      currency,
    });
    // German 12-week graduate (variant G): the cert-only offer is 20% off and
    // the path pairs the cert (20% off) with the English 12-week at 75% off.
    // Both are re-derived from the same Drip tag at checkout, so display ==
    // charge. Everyone else keeps the workshop-window path pricing.
    const isGerman = decision.variant === 'G';
    const offers = isGerman
      ? decision.offers.map((o) =>
          o.slug === 'cc-cert' ? germanCertOffer(decision.currency) : o,
        )
      : promoOffers(decision.offers);
    const path = isGerman
      ? buildGermanCertificationPathPricing(decision.currency)
      : decision.offers.some((o) => o.slug === 'cc-bundle')
        ? await pathPricingFor(decision.currency)
        : undefined;
    // Post-workshop Song Deck gift window (display truth; checkout re-derives).
    const deckGift = await deriveDeckGift(env.DB, email, Date.now(), {
      reopen: deckGiftReopenRequested(payload.songdeck),
    });
    // Order bumps the buyer doesn't already own, priced in their currency —
    // the same ASJ + Grief add-ons the 12-week checkout offers.
    const bumps = eligibleBumpOffers(decision.currency, sub?.tags ?? null);
    return json({
      ...decision,
      offers,
      path,
      deck_gift: deckGift,
      bumps,
    });
  } catch (err) {
    // Soft failure — treat as newcomer so the page still works.
    const bundle = getBundleOffer(currency);
    const fallbackOffer = promoForCert
      ? applyLaunchPromoToOffer(bundle)
      : {
          ...bundle,
          save_note: 'Includes the complete refreshed 12-week foundational course',
        };
    return json({
      variant: 'E',
      currency,
      offers: [fallbackOffer],
      path: await pathPricingFor(currency),
      // Drip wasn't consulted on the degraded path → offer all bumps (fail open).
      bumps: eligibleBumpOffers(currency, null),
      degraded: true,
      error: String(err),
    });
  }
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
