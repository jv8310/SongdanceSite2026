import type { APIRoute } from 'astro';
import {
  getProductBySlug,
  getTierBySlug,
  computeTierAvailability,
  createPendingRegistration,
  attachStripeSession,
  attachPaypalOrder,
  logEventSafe,
} from '../../../lib/registrations/db';
import {
  attachRegistration,
  countActiveOffersByTier,
  getLiveOfferByToken,
  releaseClaimCheckoutHold,
} from '../../../lib/registrations/waitlist';
import { edgeTimezone } from '../../../lib/geo';
import {
  createCheckoutSession,
  createCustomer,
  paypalEnabled,
} from '../../../lib/registrations/stripe';
import {
  paypalConfigured,
  createOrder as createPaypalOrder,
} from '../../../lib/payments/paypal';
import { encodeCustomId, parseProvider } from '../../../lib/payments/provider';
import {
  businessCustomerFields,
  readBusinessFields,
} from '../../../lib/payments/business';
import { formatMoney } from '../../../lib/workshops/currency';
import { findCountry } from '../../../lib/countries';
import {
  SR_BALANCE_DUE_LABEL,
  SR_BOOK_BY_LABEL,
  SR_DEPOSIT_PERCENT,
  SR_PAGE_PATH,
  SR_PRODUCT_SLUG,
  SR_TIER_SLUGS,
  srDepositCents,
  srBookingOpen,
  srDepositOpen,
  type SrTierSlug,
} from '../../../lib/registrations/sacred-remembrance';

export const prerender = false;

// Sacred Remembrance — a pilgrimage and ashram immersion in Rishikesh, India,
// 23 February – 1 March 2027 (migration 0118). The Dolphin & Sound checkout
// with three differences, all Jacob's (17 December 2026):
//
//   • US dollars. The product's currency is USD, so every amount this file
//     prints goes through formatMoney with that currency, never a "€".
//   • A 15% deposit to reserve (not 50%), the rest due by the date in
//     sacred-remembrance.ts. Once that date has passed the deposit is no
//     longer offered and a booking is paid in full.
//   • No bank transfer. The Songdance account is a euro account in Belgium;
//     a dollar booking is paid by card or PayPal.
//
// Rooms: the seven double rooms of Sri Bhagvatam, sold by the place (two
// guests sharing a room), one tier per room category. No private room. The
// facts every reader shares (slugs, room list, deposit, dates) live in
// src/lib/registrations/sacred-remembrance.ts.
const PRODUCT_SLUG = SR_PRODUCT_SLUG;
const PUBLIC_TIER_SLUGS = SR_TIER_SLUGS;
type PublicTierSlug = SrTierSlug;
const HOLD_MINUTES = 30;

// GET → per-room prices + live availability for the registration form.
//
// `?claim=<token>` is a waiting-list claim link: it excludes that person's own
// hold, so the room being kept for them reads as open — for them only.
export const GET: APIRoute = async ({ url, locals }) => {
  const env = locals.runtime.env;
  const product = await getProductBySlug(env.DB, PRODUCT_SLUG);
  if (!product) return json({ error: 'Unknown product' }, 404);

  const claim = await resolveClaim(env.DB, product.id, url.searchParams.get('claim'));
  const [rawAvailability, holds] = await Promise.all([
    computeTierAvailability(env.DB, product.id),
    countActiveOffersByTier(env.DB, product.id, { exceptEntryId: claim?.id ?? null }),
  ]);
  const bySlug = new Map(rawAvailability.map((a) => [a.tier.slug, a]));

  const tiers = PUBLIC_TIER_SLUGS.map((slug) => {
    const a = bySlug.get(slug);
    if (!a) return null;
    const price = a.tier.price_cents;
    // Places promised to people on the waiting list are not on sale.
    const remaining = Math.max(0, a.remaining - (holds.get(a.tier.id) ?? 0));
    return {
      slug,
      name: a.tier.name,
      price_cents: price,
      deposit_cents: srDepositCents(price),
      remaining,
      capacity: a.capacity,
      sold_out: remaining <= 0,
      unit_label: 'per person',
    };
  }).filter((t): t is NonNullable<typeof t> => t !== null);

  const totalRemaining = tiers.reduce((n, t) => n + Math.max(0, t.remaining), 0);

  return new Response(
    JSON.stringify({
      tiers,
      total_remaining: totalRemaining,
      currency: product.currency,
      deposit_percent: SR_DEPOSIT_PERCENT,
      deposit_available: srDepositOpen(),
      balance_due: SR_BALANCE_DUE_LABEL,
      book_by: SR_BOOK_BY_LABEL,
      booking_open: srBookingOpen(),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } },
  );
};

type Body = {
  tier_slug?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  country?: string; // ISO-2
  phone_country?: string; // ISO-2
  phone?: string; // local number, no dial prefix
  company_name?: string;
  vat_number?: string;
  roommate_pref?: string;
  dietary?: string;
  notes?: string;
  payment_mode?: 'full' | 'deposit';
  consent_terms?: boolean;
  provider?: string; // 'stripe' (default) | 'paypal'
  claim_token?: string; // waiting-list claim link
};

// A waiting-list claim link, if it's real, live, and for this retreat.
async function resolveClaim(
  db: D1Database,
  productId: number,
  token: string | null | undefined,
) {
  if (!token) return null;
  const entry = await getLiveOfferByToken(db, token);
  return entry && entry.product_id === productId ? entry : null;
}

export const POST: APIRoute = async ({ request, locals }) => {
  const env = locals.runtime.env;
  let payload: Body;
  try {
    payload = (await request.json()) as Body;
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const tierSlug = (payload.tier_slug ?? '').trim() as PublicTierSlug;
  const firstName = (payload.first_name ?? '').trim();
  const lastName = (payload.last_name ?? '').trim();
  const email = (payload.email ?? '').trim().toLowerCase();
  const countryCode = (payload.country ?? '').trim().toUpperCase();
  const phoneCountryCode = (payload.phone_country ?? '').trim().toUpperCase();
  const phoneLocal = (payload.phone ?? '').trim();
  const business = readBusinessFields(payload);
  const companyName = business.companyName ?? '';
  const vatNumber = business.vatNumber ?? '';
  // The deposit is only on offer until the balance date; after it a booking
  // is paid in full, whatever the form posted.
  const isDeposit = payload.payment_mode === 'deposit' && srDepositOpen();
  const provider = parseProvider(payload.provider);
  if (provider === 'paypal' && !paypalConfigured(env)) {
    return json({ error: 'PayPal is not available right now. Please pay by card.' }, 400);
  }

  if (!PUBLIC_TIER_SLUGS.includes(tierSlug)) {
    return json({ error: 'Please choose a room.' }, 400);
  }
  if (!firstName || !lastName || !email) {
    return json({ error: 'Please fill in your first name, last name and email.' }, 400);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: 'Please enter a valid email address.' }, 400);
  }
  if (!countryCode || !findCountry(countryCode)) {
    return json({ error: 'Please select your country.' }, 400);
  }
  if (!phoneCountryCode || !findCountry(phoneCountryCode) || !phoneLocal) {
    return json({ error: 'Please enter a phone number with country code.' }, 400);
  }
  if (business.error) {
    return json({ error: business.error }, 400);
  }
  if (!payload.consent_terms) {
    return json({ error: 'Please agree to the terms and conditions to continue.' }, 400);
  }

  const product = await getProductBySlug(env.DB, PRODUCT_SLUG);
  if (!product) {
    await logEventSafe(env.DB, {
      registration_id: null,
      kind: 'checkout.product.unknown',
      payload: { product_slug: PRODUCT_SLUG },
    });
    return json(
      { error: 'This retreat isn\'t available right now. Please refresh, or email info@songdance.co.' },
      404,
    );
  }

  const tier = await getTierBySlug(env.DB, product.id, tierSlug);
  if (!tier) {
    return json(
      { error: 'This room isn\'t available right now. Please refresh, or email info@songdance.co.' },
      404,
    );
  }

  // Capacity guard — computed from the room model (the reserved team room is
  // never counted), then minus
  // any place currently promised to someone on the waiting list. A claim link
  // excludes its own hold, so the invited guest can book what's kept for them.
  const claim = await resolveClaim(env.DB, product.id, payload.claim_token);
  // The deadline to book. A place offered from the waiting list was offered by
  // hand, so its claim link still books after it.
  if (!srBookingOpen() && !claim) {
    await logEventSafe(env.DB, {
      registration_id: null,
      kind: 'checkout.closed',
      payload: { product_slug: PRODUCT_SLUG, book_by: SR_BOOK_BY_LABEL },
    });
    return json(
      {
        error: `Registration for this journey closed on ${SR_BOOK_BY_LABEL}. Write to info@songdance.co and we will see what is still possible.`,
      },
      409,
    );
  }
  // A second run at the same claim link replaces the first, rather than
  // holding a second place alongside it.
  await releaseClaimCheckoutHold(env.DB, claim);
  const [availability, holds] = await Promise.all([
    computeTierAvailability(env.DB, product.id),
    countActiveOffersByTier(env.DB, product.id, { exceptEntryId: claim?.id ?? null }),
  ]);
  const tierAvail = availability.find((a) => a.tier.id === tier.id);
  const heldForWaitlist = holds.get(tier.id) ?? 0;
  if (!tierAvail || tierAvail.remaining - heldForWaitlist <= 0) {
    await logEventSafe(env.DB, {
      registration_id: null,
      kind: 'checkout.tier.full',
      payload: { tier_slug: tierSlug, held_for_waitlist: heldForWaitlist },
    });
    const heldOut = !!tierAvail && tierAvail.remaining > 0;
    return json(
      {
        error: heldOut
          ? 'That room is being held for someone on the waiting list. Please choose another, or put your name down and we\'ll come back to you.'
          : 'That room is fully booked. Please choose another, or join the waiting list below.',
      },
      409,
    );
  }

  // No room is assigned yet. Policy ("free until paid", as on the Dolphin
  // retreat): a pending/unpaid registration must not hold a room — the place stays open for others
  // until the deposit/payment actually lands, at which point the paid path
  // (Stripe webhook / PayPal fulfilment / admin "Mark paid") places the guest
  // via assignRoomOnPaid. The capacity guard above still blocks a genuinely
  // sold-out tier (counted from paid + held bookings).

  // Deposit = 15% now, balance settled by the date in sacred-remembrance.ts.
  // The balance is tracked on the registration (balance_due_cents) so the
  // admin can later send the pay link for the remainder
  // (/admin/retreats/<slug> → "Balance due").
  const fullCents = tier.price_cents;
  const depositCents = srDepositCents(fullCents);
  const amountCents = isDeposit ? depositCents : fullCents;
  const balanceCents = isDeposit ? fullCents - depositCents : 0;
  const money = (c: number) => formatMoney(c, product.currency);

  const depositNote = isDeposit
    ? `${SR_DEPOSIT_PERCENT}% deposit paid (${money(depositCents)}); balance ${money(balanceCents)} due ${SR_BALANCE_DUE_LABEL}.`
    : null;
  const combinedNotes = [payload.notes?.trim() || null, depositNote]
    .filter(Boolean)
    .join(' — ') || null;

  const phoneCountry = findCountry(phoneCountryCode);
  const phoneE164 = phoneCountry
    ? `+${phoneCountry.dial}${phoneLocal.replace(/[^0-9]/g, '')}`
    : phoneLocal;

  // The receipt line — reused as the PaymentIntent / PayPal item name.
  const lineItemName = isDeposit
    ? `${product.name} — ${tier.name} (${SR_DEPOSIT_PERCENT}% deposit, balance ${money(balanceCents)} due ${SR_BALANCE_DUE_LABEL})`
    : `${product.name} — ${tier.name}`;

  const registrationId = await createPendingRegistration(env.DB, {
    product_id: product.id,
    tier_id: tier.id,
    inventory_unit_id: null,
    first_name: firstName,
    last_name: lastName,
    email,
    phone: phoneE164,
    phone_country: phoneCountryCode,
    country: countryCode,
    timezone: edgeTimezone(locals),
    company_name: companyName || null,
    vat_number: vatNumber || null,
    address: null,
    roommate_pref: payload.roommate_pref?.trim() || null,
    dietary: payload.dietary?.trim() || null,
    notes: combinedNotes,
    consent_framework: true,
    consent_terms: payload.consent_terms === true,
    amount_cents: amountCents,
    currency: product.currency,
    hold_minutes: HOLD_MINUTES,
    balance_due_cents: balanceCents,
    provider,
  });

  // A claimed place: remember which booking came out of the offer. The entry
  // stays `invited` — so the hold follows them through checkout — until the
  // payment lands (settleWaitlistOnPaid closes it).
  if (claim) {
    await attachRegistration(env.DB, claim.id, registrationId);
    await logEventSafe(env.DB, {
      registration_id: registrationId,
      kind: 'waitlist.claim.checkout',
      payload: { waitlist_id: claim.id, tier_slug: tier.slug },
    });
  }

  const baseUrl = env.PUBLIC_BASE_URL.replace(/\/$/, '');

  // ── PayPal branch (one-off / 15% deposit). Same receipt line as Stripe so
  //    the PayPal→Quaderno invoice reads right; physical event → physical goods.
  if (provider === 'paypal') {
    const order = await createPaypalOrder({
      env,
      currency: product.currency,
      items: [
        {
          name: lineItemName,
          description: tier.description ?? undefined,
          amountMinor: amountCents,
          category: 'PHYSICAL_GOODS',
        },
      ],
      customId: encodeCustomId('retreat', registrationId),
      description: lineItemName,
      softDescriptor: 'SONGDANCE',
      invoiceId: `reg-${registrationId}`,
      returnUrl: `${baseUrl}/api/payments/paypal-return?dest=${encodeURIComponent('/registrations/thanks')}`,
      cancelUrl: `${baseUrl}${SR_PAGE_PATH}#register`,
      brandName: 'Songdance',
      payer: { email, firstName, lastName, countryCode },
      requestId: `reg-${registrationId}-pp`,
    });
    await attachPaypalOrder(env.DB, registrationId, order.id);
    await logEventSafe(env.DB, {
      registration_id: registrationId,
      kind: 'checkout.paypal.order.created',
      external_id: `local-checkout-pp-${registrationId}`,
      payload: {
        order_id: order.id,
        tier: tier.slug,
        room_assignment: 'deferred-until-paid',
        payment_mode: isDeposit ? 'deposit' : 'full',
        amount_cents: amountCents,
        deposit_balance_cents: balanceCents,
      },
    });
    return json({ checkout_url: order.approveUrl, registration_id: registrationId });
  }

  // Pre-create a Stripe Customer so Checkout pre-fills email/name/country
  // (and carries the company and VAT number, read like every checkout's).
  let customerId: string | undefined;
  try {
    const custFields = businessCustomerFields(business, { firstName, lastName });
    const cust = await createCustomer({
      secretKey: env.STRIPE_SECRET_KEY,
      email,
      name: custFields.name,
      phone: phoneE164,
      country: countryCode,
      description: companyName
        ? `${companyName} · ${firstName} ${lastName} · reg ${registrationId}`
        : `${firstName} ${lastName} · reg ${registrationId}`,
      tax_id: custFields.tax_id,
      metadata: {
        registration_id: String(registrationId),
        contact_first_name: firstName,
        contact_last_name: lastName,
        ...custFields.metadata,
      },
    });
    customerId = cust.id;
  } catch (err) {
    await logEventSafe(env.DB, {
      registration_id: registrationId,
      kind: 'stripe.customer.error',
      payload: { error: String(err) },
    });
  }

  const session = await createCheckoutSession({
    secretKey: env.STRIPE_SECRET_KEY,
    enablePaypal: paypalEnabled(env),
    ...(customerId ? { customer: customerId } : { customer_email: email }),
    success_url: `${baseUrl}/registrations/thanks?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}${SR_PAGE_PATH}#register`,
    payment_intent_description: lineItemName,
    line_items: [
      {
        name: lineItemName,
        description: tier.description ?? undefined,
        amount_cents: amountCents,
        currency: product.currency.toLowerCase(),
        quantity: 1,
      },
    ],
    metadata: {
      registration_id: String(registrationId),
      product_slug: product.slug,
      tier_slug: tier.slug,
      first_name: firstName,
      last_name: lastName,
      country: countryCode,
      phone: phoneE164,
      company_name: companyName,
      vat_number: vatNumber,
      payment_mode: isDeposit ? 'deposit' : 'full',
      deposit_balance_cents: String(balanceCents),
    },
    idempotency_key: `reg-${registrationId}`,
  });

  await attachStripeSession(env.DB, registrationId, session.id);
  await logEventSafe(env.DB, {
    registration_id: registrationId,
    kind: 'checkout.session.created',
    external_id: `local-checkout-${registrationId}`,
    payload: {
      session_id: session.id,
      tier: tier.slug,
      room_assignment: 'deferred-until-paid',
      payment_mode: isDeposit ? 'deposit' : 'full',
      amount_cents: amountCents,
      deposit_balance_cents: balanceCents,
    },
  });

  return json({ checkout_url: session.url, registration_id: registrationId });
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
