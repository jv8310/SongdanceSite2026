// The pure rules of an Apple in-app purchase recorded as a site order
// (src/lib/courses/apple-order-rules.ts). Run with `npm test`: Node reads the
// TypeScript file directly (type stripping, Node 22.18 or later).

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APPLE_ORDER_SLUGS,
  appleOrderDefaults,
  appleOrderKey,
  appleOrderNote,
  applePaymentIntent,
  appleRefundKey,
  appleSourceVariant,
  isAppleOrderIntent,
  isAppleOrderSlug,
  parseAppleOrderInput,
  parseAppleRefundInput,
  utcStampOf,
} from '../src/lib/courses/apple-order-rules.ts';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const good = {
  email: '  Member@Example.com ',
  firstName: ' Ada ',
  lastName: 'Lovelace',
  country: 'be',
  timezone: 'Europe/Brussels',
  slug: 'live-pass-3m',
  amountCents: 13999,
  currency: 'eur',
  transactionId: '2000000123456789',
  originalTransactionId: '2000000123456789',
  environment: 'Production',
  purchasedAt: '2026-11-30T10:15:30Z',
};

test('a good order is tidied, not changed', () => {
  const p = parseAppleOrderInput(good, NOW);
  assert.equal(p.ok, true);
  assert.deepEqual(p, {
    ok: true,
    email: 'member@example.com',
    firstName: 'Ada',
    lastName: 'Lovelace',
    country: 'BE',
    timezone: 'Europe/Brussels',
    slug: 'live-pass-3m',
    amountCents: 13999,
    currency: 'EUR',
    transactionId: '2000000123456789',
    originalTransactionId: '2000000123456789',
    environment: 'Production',
    paidAt: '2026-11-30 10:15:30',
  });
});

test('the allow-list is exactly the thirteen products the app sells', () => {
  assert.equal(APPLE_ORDER_SLUGS.length, 13);
  for (const slug of APPLE_ORDER_SLUGS) {
    assert.equal(isAppleOrderSlug(slug), true);
    assert.equal(parseAppleOrderInput({ ...good, slug }, NOW).ok, true);
  }
  for (const slug of ['asj-pro', 'journeys-bundle', 'qa-plan-deepening', 'individual-session', 'live-pass-2m', 'album-other', 'sangha-', 'sangha-ab', 'sangha-Has Spaces', 'sangha', '', null, 7]) {
    assert.equal(isAppleOrderSlug(slug), false);
    const p = parseAppleOrderInput({ ...good, slug }, NOW);
    assert.equal(p.ok, false);
    assert.equal(p.error, 'unknown-product');
  }
});

test('a ticket for one Saturday Sangha is sold too, under the session it is for', () => {
  for (const slug of ['sangha-0f3b2c1d-9a8e-4f6b-b1c2-3d4e5f6a7b8c', 'sangha-ev-2027-01-16']) {
    assert.equal(isAppleOrderSlug(slug), true);
    const p = parseAppleOrderInput({ ...good, slug }, NOW);
    assert.equal(p.ok, true);
    assert.equal(p.slug, slug);
  }
});

test('a Sandbox purchase is an order at 0, whatever was sent', () => {
  const p = parseAppleOrderInput({ ...good, environment: 'Sandbox', amountCents: 79700 }, NOW);
  assert.equal(p.ok, true);
  assert.equal(p.amountCents, 0);
  assert.equal(appleSourceVariant('Sandbox'), 'app-ios-sandbox');
  assert.equal(appleSourceVariant('Production'), 'app-ios');
});

test('the environment is never guessed', () => {
  for (const environment of [undefined, '', 'production', 'Xcode', 'sandbox']) {
    const p = parseAppleOrderInput({ ...good, environment }, NOW);
    assert.equal(p.ok, false);
    assert.equal(p.error, 'invalid-environment');
  }
});

test('refusals: email, transaction, currency, amount', () => {
  const err = (over) => {
    const p = parseAppleOrderInput({ ...good, ...over }, NOW);
    return p.ok ? null : p.error;
  };
  assert.equal(err({ email: 'nobody' }), 'invalid-email');
  assert.equal(err({ transactionId: '' }), 'invalid-transaction');
  assert.equal(err({ transactionId: "1' OR 1=1" }), 'invalid-transaction');
  assert.equal(err({ originalTransactionId: 'abc' }), 'invalid-transaction');
  assert.equal(err({ currency: 'EURO' }), 'invalid-currency');
  assert.equal(err({ amountCents: -1 }), 'invalid-amount');
  assert.equal(err({ amountCents: 12.5 }), 'invalid-amount');
  assert.equal(err({ amountCents: '13999' }), 'invalid-amount');
  assert.equal(err({ amountCents: 100_000_001 }), 'invalid-amount');
  assert.equal(err({ amountCents: 0 }), null);
  assert.equal(parseAppleOrderInput(null, NOW).ok, false);
});

test('what is optional falls away without a refusal', () => {
  const p = parseAppleOrderInput(
    { ...good, firstName: '  ', lastName: null, country: 'BEL', timezone: 'Mars/Olympus', purchasedAt: 'yesterday' },
    NOW,
  );
  assert.equal(p.ok, true);
  assert.equal(p.firstName, null);
  assert.equal(p.lastName, null);
  assert.equal(p.country, null);
  assert.equal(p.timezone, null);
  assert.equal(p.paidAt, null);
});

test('a purchase time ahead of now is not kept', () => {
  assert.equal(utcStampOf('2026-12-01T12:00:00Z', NOW), null);
  assert.equal(utcStampOf('2026-11-30T12:02:00Z', NOW), '2026-11-30 12:00:00');
  assert.equal(utcStampOf('2026-11-29T23:30:00+01:00', NOW), '2026-11-29 22:30:00');
  assert.equal(utcStampOf(1764500000000, NOW), null);
});

test('the keys and the payment intent', () => {
  assert.equal(appleOrderKey('123'), 'apple-order-123');
  assert.equal(appleRefundKey('123'), 'apple-refund-123');
  assert.equal(applePaymentIntent('123'), 'apple-123');
  assert.equal(isAppleOrderIntent('apple-123'), true);
  assert.equal(isAppleOrderIntent('comp-123'), false);
  assert.equal(isAppleOrderIntent(null), false);
});

test('the defaults the web checkout stores for a buyer who chooses nothing', () => {
  assert.deepEqual(appleOrderDefaults('cc-cert'), { activate_choice: 'now', language_choice: null });
  assert.deepEqual(appleOrderDefaults('cc-bundle'), { activate_choice: 'wait', language_choice: null });
  for (const slug of APPLE_ORDER_SLUGS.filter((s) => !s.startsWith('cc-'))) {
    assert.deepEqual(appleOrderDefaults(slug), { activate_choice: null, language_choice: null });
  }
});

test('the SD-ORDER note', () => {
  assert.equal(appleOrderNote('123', 'Production'), 'Bought in the iPhone app (Apple in-app purchase, transaction 123)');
  assert.equal(
    appleOrderNote('123', 'Sandbox'),
    'Bought in the iPhone app (Apple in-app purchase, transaction 123, Sandbox test purchase)',
  );
});

test('a refund is found by its transaction', () => {
  assert.deepEqual(parseAppleRefundInput({ transactionId: ' 123 ', refundedAt: '2026-11-30T09:00:00Z', reason: ' asked ' }, NOW), {
    ok: true,
    transactionId: '123',
    refundedAt: '2026-11-30 09:00:00',
    reason: 'asked',
  });
  assert.deepEqual(parseAppleRefundInput({ transactionId: '123' }, NOW), { ok: true, transactionId: '123', refundedAt: null, reason: null });
  assert.equal(parseAppleRefundInput({ transactionId: 'x' }, NOW).ok, false);
  assert.equal(parseAppleRefundInput(undefined, NOW).ok, false);
});
