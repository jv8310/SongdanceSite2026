import type { APIRoute } from 'astro';
import {
  createPendingCourseRegistration,
  attachStripeSessionToCourse,
  attachPaypalOrderToCourse,
} from '../../../lib/courses/db';
import { edgeTimezone } from '../../../lib/geo';
import { logEventSafe } from '../../../lib/registrations/db';
import {
  createCheckoutSession,
  createCustomer,
  paypalEnabled,
  stripeTaxIdTypeFor,
} from '../../../lib/registrations/stripe';
import { paypalConfigured, createOrder as createPaypalOrder } from '../../../lib/payments/paypal';
import { encodeCustomId, parseProvider } from '../../../lib/payments/provider';
import { findCountry } from '../../../lib/countries';
import {
  SONGDECK_PRODUCT_LABEL,
  SONGDECK_PRODUCT_SLUG,
  songdeckQuote,
} from '../../../lib/songdeck/rules';
import { addressProblems, cleanAddress, insertShipment } from '../../../lib/songdeck/db';

export const prerender = false;

// Checkout for the Songdeck, from /music/songdeck. The album checkout's
// sibling with an address: full payment, B2C, Stripe or PayPal, always in
// euros. The quantity and the country decide the price (the bundle discount
// and the postage, src/lib/songdeck/rules.ts — the same function the page
// draws with, so the figure shown is the figure charged).
//
// The order rides course_registrations under product slug `songdeck`
// (amount = boxes + postage), so the webhooks, the PayPal return, the
// reconciles, refunds, the orders page, SD-ORDER, Drip and Meta all work
// unchanged. The parcel is written now, as 'awaiting_payment', with the
// address in PostNL's pieces; the payment moves it onto the shipping list
// (/admin/songdeck) from notifyCourseOrder.

const STATE_REQUIRED = new Set(['US', 'CA', 'AU']);

type Body = Record<string, unknown> & {
  quantity?: number | string;
  consent_terms?: boolean;
  provider?: string;
};

export const POST: APIRoute = async ({ request, locals }) => {
  const env = locals.runtime.env;
  try {
    let payload: Body;
    try {
      payload = (await request.json()) as Body;
    } catch {
      return json({ error: 'Invalid JSON' }, 400);
    }

    const addr = cleanAddress({
      first_name: payload.first_name,
      last_name: payload.last_name,
      company: payload.company,
      email: payload.email,
      phone: String(payload.phone ?? '').replace(/[^\d+]/g, ''),
      country: payload.country,
      postal_code: payload.postal_code,
      house_number: payload.house_number,
      addition: payload.addition,
      street: payload.street,
      city: payload.city,
      region: payload.region,
    });
    const provider = parseProvider(payload.provider);
    if (provider === 'paypal' && !paypalConfigured(env)) {
      return json({ error: 'PayPal is not available right now. Please pay by card.' }, 400);
    }
    if (!addr.first_name || !addr.last_name || !addr.email) {
      return json({ error: 'First name, last name and email are required.' }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr.email)) {
      return json({ error: 'Please enter a valid email address.' }, 400);
    }
    if (!addr.country || !findCountry(addr.country)) {
      return json({ error: 'Please choose the country we ship to.' }, 400);
    }
    const missing = addressProblems(addr);
    if (missing.length) {
      return json({ error: `The address is not complete yet: ${missing.join(', ')}.` }, 400);
    }
    if (STATE_REQUIRED.has(addr.country) && !addr.region) {
      return json({ error: 'Please add the state or province.' }, 400);
    }
    // A company may add its VAT number (the field shows once a company name is
    // typed): kept on the order and attached to the Stripe customer as a tax id,
    // which Quaderno's Stripe sync reads for the reverse charge — the same as
    // every course checkout (grief-checkout.ts).
    const vatNumber = String(payload.vat_number ?? '').trim().replace(/[\s.-]+/g, '').toUpperCase() || null;
    if (vatNumber && !addr.company) {
      return json({ error: 'Please add your company name to use a VAT number.' }, 400);
    }
    if (vatNumber && !/^[A-Z]{2}[A-Z0-9]{6,14}$/.test(vatNumber)) {
      return json(
        { error: 'That VAT number does not look right. It should start with the two-letter country code (e.g. BE0123456789).' },
        400,
      );
    }
    if (!payload.consent_terms) {
      return json({ error: 'Please agree to the terms to continue.' }, 400);
    }

    const q = songdeckQuote(payload.quantity, addr.country);
    const currency = 'EUR';
    const label = q.quantity === 1 ? SONGDECK_PRODUCT_LABEL : `${SONGDECK_PRODUCT_LABEL} × ${q.quantity}`;

    const registrationId = await createPendingCourseRegistration(env.DB, {
      email: addr.email,
      first_name: addr.first_name,
      last_name: addr.last_name,
      country: addr.country,
      phone: addr.phone || null,
      phone_country: null,
      company_name: addr.company || null,
      vat_number: vatNumber,
      product_slug: SONGDECK_PRODUCT_SLUG,
      activate_choice: null,
      language_choice: null,
      source_variant: q.percent ? `bundle-${q.quantity}` : 'direct',
      timezone: edgeTimezone(locals),
      amount_cents: q.totalCents,
      currency,
      consent_terms: true,
      payment_plan: 'full',
      installments_total: 1,
      provider,
    });

    // The parcel, before any gateway: no payment without its address on file.
    await insertShipment(env.DB, {
      ...addr,
      course_registration_id: registrationId,
      kind: 'order',
      status: 'awaiting_payment',
      quantity: q.quantity,
      value_cents: q.goodsCents,
      shipping_method: q.shippingMethod,
    });

    const baseUrl = env.PUBLIC_BASE_URL.replace(/\/$/, '');
    const successPath = `/music/songdeck?ordered=${registrationId}#order`;
    const cancelUrl = `${baseUrl}/music/songdeck#order`;
    const unitName = q.percent ? `${SONGDECK_PRODUCT_LABEL} (${q.percent}% bundle discount)` : SONGDECK_PRODUCT_LABEL;
    const shippingName = `Shipping — ${q.shippingMethod}`;
    const checkoutPayload = {
      course_registration_id: registrationId,
      product_slug: SONGDECK_PRODUCT_SLUG,
      quantity: q.quantity,
      percent: q.percent,
      shipping_cents: q.shippingCents,
      currency,
      amount_cents: q.totalCents,
      country: addr.country,
      ...(addr.company ? { company_name: addr.company } : {}),
      ...(vatNumber ? { vat_number: vatNumber } : {}),
    };

    if (provider === 'paypal') {
      const order = await createPaypalOrder({
        env,
        currency,
        items: [
          { name: unitName, amountMinor: q.unitCents, quantity: q.quantity, category: 'PHYSICAL_GOODS' },
          ...(q.shippingCents
            ? [{ name: shippingName, amountMinor: q.shippingCents, category: 'PHYSICAL_GOODS' as const }]
            : []),
        ],
        customId: encodeCustomId('course', registrationId),
        description: label,
        softDescriptor: 'SONGDANCE',
        invoiceId: `songdeck-${registrationId}`,
        returnUrl: `${baseUrl}/api/payments/paypal-return?dest=${encodeURIComponent(successPath)}`,
        cancelUrl,
        brandName: 'Songdance',
        payer: { email: addr.email, firstName: addr.first_name, lastName: addr.last_name, countryCode: addr.country },
        requestId: `songdeck-reg-${registrationId}-pp`,
      });
      await attachPaypalOrderToCourse(env.DB, registrationId, order.id);
      await logEventSafe(env.DB, {
        registration_id: null,
        kind: 'course.checkout.paypal.order.created',
        source: 'system',
        external_id: `local-course-pp-${registrationId}`,
        payload: { ...checkoutPayload, order_id: order.id },
      });
      return json({ checkout_url: order.approveUrl, course_registration_id: registrationId });
    }

    let customerId: string | undefined;
    const taxIdType = vatNumber ? stripeTaxIdTypeFor(vatNumber.slice(0, 2)) : null;
    try {
      const cust = await createCustomer({
        secretKey: env.STRIPE_SECRET_KEY,
        email: addr.email,
        name: addr.company ? `${addr.company} (${addr.first_name} ${addr.last_name})` : `${addr.first_name} ${addr.last_name}`,
        phone: addr.phone || undefined,
        country: addr.country,
        description: `${addr.company ? `${addr.company} · ` : ''}${addr.first_name} ${addr.last_name} · songdeck reg ${registrationId}`,
        tax_id: vatNumber && taxIdType ? { type: taxIdType, value: vatNumber } : undefined,
        metadata: {
          ...(addr.company ? { company_name: addr.company } : {}),
          ...(vatNumber ? { vat_number: vatNumber } : {}),
          course_registration_id: String(registrationId),
          contact_first_name: addr.first_name,
          contact_last_name: addr.last_name,
          product_slug: SONGDECK_PRODUCT_SLUG,
          payment_plan: 'full',
          tax_class: 'standard',
        },
      });
      customerId = cust.id;
    } catch (err) {
      await logEventSafe(env.DB, {
        registration_id: null,
        kind: 'stripe.customer.error',
        source: 'system',
        payload: { course_registration_id: registrationId, error: String(err) },
      });
    }

    const session = await createCheckoutSession({
      secretKey: env.STRIPE_SECRET_KEY,
      enablePaypal: paypalEnabled(env),
      ...(customerId ? { customer: customerId } : { customer_email: addr.email }),
      success_url: `${baseUrl}${successPath}`,
      cancel_url: cancelUrl,
      payment_intent_description: label,
      line_items: [
        {
          name: unitName,
          amount_cents: q.unitCents,
          currency: 'eur',
          quantity: q.quantity,
          product_metadata: { tax_class: 'standard', product_slug: SONGDECK_PRODUCT_SLUG },
        },
        ...(q.shippingCents
          ? [
              {
                name: shippingName,
                amount_cents: q.shippingCents,
                currency: 'eur',
                quantity: 1,
                product_metadata: { tax_class: 'standard', product_slug: 'songdeck-shipping' },
              },
            ]
          : []),
      ],
      metadata: {
        course_registration_id: String(registrationId),
        product_slug: SONGDECK_PRODUCT_SLUG,
        source_variant: q.percent ? `bundle-${q.quantity}` : 'direct',
        payment_plan: 'full',
        first_name: addr.first_name,
        last_name: addr.last_name,
        country: addr.country,
        currency,
        quantity: String(q.quantity),
        tax_class: 'standard',
        ...(addr.company ? { company_name: addr.company } : {}),
        ...(vatNumber ? { vat_number: vatNumber } : {}),
      },
      idempotency_key: `songdeck-reg-${registrationId}`,
    });

    await attachStripeSessionToCourse(env.DB, registrationId, session.id);
    await logEventSafe(env.DB, {
      registration_id: null,
      kind: 'course.checkout.session.created',
      source: 'system',
      external_id: `local-course-${registrationId}`,
      payload: { ...checkoutPayload, session_id: session.id },
    });
    return json({ checkout_url: session.url, course_registration_id: registrationId });
  } catch (err) {
    try {
      await locals.runtime.env.DB.prepare(
        `INSERT INTO events (registration_id, kind, source, payload_json)
         VALUES (NULL, 'course.checkout.error', 'system', ?)`,
      )
        .bind(JSON.stringify({ error: String(err), product: 'songdeck' }))
        .run();
    } catch {}
    const message = String(err).replace(/^Error:\s*/, '');
    return json({ error: `Could not start checkout: ${message}` }, 500);
  }
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
