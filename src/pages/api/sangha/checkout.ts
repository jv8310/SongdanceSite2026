import type { APIRoute } from 'astro';
import {
  createPendingCourseRegistration,
  attachStripeSessionToCourse,
  attachPaypalOrderToCourse,
} from '../../../lib/courses/db';
import { edgeTimezone } from '../../../lib/geo';
import { logEventSafe } from '../../../lib/registrations/db';
import { createCheckoutSession, createCustomer, paypalEnabled } from '../../../lib/registrations/stripe';
import { paypalConfigured, createOrder as createPaypalOrder } from '../../../lib/payments/paypal';
import { encodeCustomId, parseProvider } from '../../../lib/payments/provider';
import { findCountry } from '../../../lib/countries';
import { billedTo, businessCustomerFields, businessMetadata, readBusinessFields } from '../../../lib/payments/business';
import {
  SANGHA_PAGE_PATH,
  SANGHA_PRODUCT_LABEL,
  sanghaCurrencyForCountry,
  sanghaDayLabel,
  sanghaPriceCents,
  sanghaTicketSlug,
} from '../../../lib/sangha/rules';
import { hasPaidSanghaTicket, loadSanghaSessions } from '../../../lib/sangha/sessions';

export const prerender = false;

// Checkout for one Saturday Sangha (from /sangha). The album checkout's
// sibling: one product, one price, full payment, Stripe or PayPal, with the
// company and VAT box every checkout carries.
//
// Three things are decided here and never taken from the form:
//   · the session: it must be one the member app still lists (asked again now);
//   · whether a ticket is needed at all: an address the app already lets in (a
//     live pass, a plan, a ticket) is sold nothing and told so;
//   · the price: the buyer's country picks the currency, and the half price is
//     only for an address the app calls a current student.
// The order rides course_registrations as `sangha-<session id>`; the member app
// opens that session for the buyer from the order (its entitlement sync).
type Body = {
  event?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  country?: string; // ISO-2
  company_name?: string;
  vat_number?: string;
  consent_terms?: boolean;
  provider?: string; // 'stripe' (default) | 'paypal'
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

    const eventId = (payload.event ?? '').trim().slice(0, 80);
    const firstName = (payload.first_name ?? '').trim();
    const lastName = (payload.last_name ?? '').trim();
    const email = (payload.email ?? '').trim().toLowerCase();
    const countryCode = (payload.country ?? '').trim().toUpperCase();
    const provider = parseProvider(payload.provider);
    if (provider === 'paypal' && !paypalConfigured(env)) {
      return json({ error: 'PayPal is not available right now. Please pay by card.' }, 400);
    }

    if (!firstName || !lastName || !email) {
      return json({ error: 'First name, last name and email are required.' }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({ error: 'Please enter a valid email address.' }, 400);
    }
    if (!countryCode || !findCountry(countryCode)) {
      return json({ error: 'Please select your country from the list.' }, 400);
    }
    if (!payload.consent_terms) {
      return json({ error: 'Please agree to the terms to continue.' }, 400);
    }
    const business = readBusinessFields(payload);
    if (business.error) return json({ error: business.error }, 400);

    // The calendar, asked again: the date must still be there, and the app
    // says whether this address needs a ticket and whether it pays half.
    const listing = await loadSanghaSessions(env, email);
    if (!listing.answered) {
      return json({ error: 'Tickets can’t be sold right now. Please try again in a little while, or write to support@songdance.co.' }, 503);
    }
    const session = listing.sessions.find((s) => s.id === eventId);
    if (!session) {
      return json({ error: 'This date is no longer on the calendar. Please choose another.', gone: true }, 400);
    }
    const slug = sanghaTicketSlug(session.id);
    if (session.open || (await hasPaidSanghaTicket(env.DB, email, slug))) {
      return json(
        {
          error: session.ticket
            ? 'You already have a ticket for this date. You’ll find it under Events in the Songdance app.'
            : 'This Saturday Sangha is already yours: it is open for you under Events in the Songdance app. There is nothing to pay.',
          already: true,
        },
        409,
      );
    }

    const student = listing.student;
    const currency = sanghaCurrencyForCountry(countryCode);
    const priceCents = sanghaPriceCents(currency, student);
    const label = `${SANGHA_PRODUCT_LABEL} with Karen Evans · ${sanghaDayLabel(session)}${student ? ' (student price)' : ''}`;

    const registrationId = await createPendingCourseRegistration(env.DB, {
      email,
      first_name: firstName,
      last_name: lastName,
      country: countryCode,
      phone: null,
      phone_country: null,
      company_name: business.companyName,
      vat_number: business.vatNumber,
      product_slug: slug,
      activate_choice: null,
      language_choice: null,
      source_variant: student ? 'student-half' : 'direct',
      timezone: edgeTimezone(locals),
      amount_cents: priceCents,
      currency,
      consent_terms: payload.consent_terms === true,
      payment_plan: 'full',
      installments_total: 1,
      provider,
    });

    const baseUrl = env.PUBLIC_BASE_URL.replace(/\/$/, '');
    const successPath = `${SANGHA_PAGE_PATH}?welcome=1&event=${encodeURIComponent(session.id)}`;
    const cancelUrl = `${baseUrl}${SANGHA_PAGE_PATH}?event=${encodeURIComponent(session.id)}#tickets`;
    const eventPayload = {
      course_registration_id: registrationId,
      product_slug: slug,
      currency,
      amount_cents: priceCents,
      student,
      session_starts_at: session.startsAt,
    };

    if (provider === 'paypal') {
      const order = await createPaypalOrder({
        env,
        currency,
        items: [{ name: label, description: billedTo(business), amountMinor: priceCents, category: 'DIGITAL_GOODS' }],
        customId: encodeCustomId('course', registrationId),
        description: label,
        softDescriptor: 'SONGDANCE',
        invoiceId: `sangha-${registrationId}`,
        returnUrl: `${baseUrl}/api/payments/paypal-return?dest=${encodeURIComponent(successPath)}`,
        cancelUrl,
        brandName: 'Songdance',
        payer: { email, firstName, lastName, countryCode },
        requestId: `sangha-reg-${registrationId}-pp`,
      });
      await attachPaypalOrderToCourse(env.DB, registrationId, order.id);
      await logEventSafe(env.DB, {
        registration_id: null,
        kind: 'course.checkout.paypal.order.created',
        source: 'system',
        external_id: `local-course-pp-${registrationId}`,
        payload: { ...eventPayload, order_id: order.id },
      });
      return json({ checkout_url: order.approveUrl, course_registration_id: registrationId });
    }

    // Pre-create the Stripe Customer so name/email/country pre-fill.
    let customerId: string | undefined;
    const custFields = businessCustomerFields(business, { firstName, lastName });
    try {
      const cust = await createCustomer({
        secretKey: env.STRIPE_SECRET_KEY,
        email,
        ...custFields,
        country: countryCode,
        description: `${business.companyName ? `${business.companyName} · ` : ''}${firstName} ${lastName} · ${slug} reg ${registrationId}`,
        metadata: {
          course_registration_id: String(registrationId),
          contact_first_name: firstName,
          contact_last_name: lastName,
          product_slug: slug,
          payment_plan: 'full',
          tax_class: 'eservice',
          ...custFields.metadata,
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

    const stripeSession = await createCheckoutSession({
      secretKey: env.STRIPE_SECRET_KEY,
      enablePaypal: paypalEnabled(env),
      ...(customerId ? { customer: customerId } : { customer_email: email }),
      success_url: `${baseUrl}${successPath}`,
      cancel_url: cancelUrl,
      payment_intent_description: label,
      line_items: [
        {
          name: label,
          description: billedTo(business, label),
          amount_cents: priceCents,
          currency: currency.toLowerCase(),
          quantity: 1,
          product_metadata: { tax_class: 'eservice', product_slug: slug },
        },
      ],
      metadata: {
        course_registration_id: String(registrationId),
        product_slug: slug,
        source_variant: student ? 'student-half' : 'direct',
        payment_plan: 'full',
        first_name: firstName,
        last_name: lastName,
        country: countryCode,
        currency,
        tax_class: 'eservice',
        ...businessMetadata(business),
      },
      idempotency_key: `sangha-reg-${registrationId}`,
    });

    await attachStripeSessionToCourse(env.DB, registrationId, stripeSession.id);
    await logEventSafe(env.DB, {
      registration_id: null,
      kind: 'course.checkout.session.created',
      source: 'system',
      external_id: `local-course-${registrationId}`,
      payload: { ...eventPayload, session_id: stripeSession.id },
    });

    return json({ checkout_url: stripeSession.url, course_registration_id: registrationId });
  } catch (err) {
    try {
      await locals.runtime.env.DB.prepare(
        `INSERT INTO events (registration_id, kind, source, payload_json)
         VALUES (NULL, 'course.checkout.error', 'system', ?)`,
      )
        .bind(JSON.stringify({ error: String(err), product: 'sangha' }))
        .run();
    } catch {}
    const message = String(err).replace(/^Error:\s*/, '');
    return json({ error: `Could not start checkout: ${message}` }, 500);
  }
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
