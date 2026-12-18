// The revenue share of a retreat held with a partner
// (src/lib/registrations/revenue-share-rules.ts): Songdance keeps its percent
// of what the guests paid, the partner everything else less the gateways'
// fees. Sacred Remembrance: 15% to Songdance, the rest to Vandana.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REVENUE_SHARES,
  buildShareReport,
  feeInChargeCurrency,
  revenueShareFor,
  splitRevenue,
} from '../src/lib/registrations/revenue-share-rules.ts';

test('Sacred Remembrance: 15% to Songdance, and no other retreat has a split', () => {
  const sr = revenueShareFor('sacred-remembrance-2027');
  assert.equal(sr?.songdancePercent, 15);
  assert.equal(sr?.partner, 'Vandana Sharma');
  assert.equal(revenueShareFor('dolphin-and-sound-2026'), null);
  assert.equal(revenueShareFor('toString'), null);
  assert.deepEqual(Object.keys(REVENUE_SHARES), ['sacred-remembrance-2027']);
});

test('the fees come out of the partner’s part, never out of the 15%', () => {
  // A place at $2,222 paid in full, Stripe keeping $70.15.
  const s = splitRevenue(222200, 7015, 15);
  assert.equal(s.songdanceMinor, 33330);
  assert.equal(s.partnerMinor, 222200 - 33330 - 7015);
  assert.equal(s.songdanceMinor + s.partnerMinor + s.feesMinor, s.revenueMinor);
  // Without fees the two parts are the whole.
  const clean = splitRevenue(266600, 0, 15);
  assert.equal(clean.songdanceMinor, 39990);
  assert.equal(clean.partnerMinor, 226610);
});

test('a fee Stripe reports in euros is brought back to dollars at the payment’s own rate', () => {
  // $2,222.00 settled as €2,044.24; a fee of €64.54 is $70.15.
  assert.equal(
    feeInChargeCurrency({
      feeMinor: 6454,
      feeCurrency: 'eur',
      chargeMinor: 222200,
      chargeCurrency: 'USD',
      settledGrossMinor: 204424,
    }),
    Math.round((6454 * 222200) / 204424),
  );
  // Same currency: the fee as it is.
  assert.equal(
    feeInChargeCurrency({ feeMinor: 6474, feeCurrency: 'USD', chargeMinor: 222200, chargeCurrency: 'usd', settledGrossMinor: null }),
    6474,
  );
  // Another currency and nothing to convert with: unknown, never a guess.
  assert.equal(
    feeInChargeCurrency({ feeMinor: 6454, feeCurrency: 'EUR', chargeMinor: 222200, chargeCurrency: 'USD', settledGrossMinor: null }),
    null,
  );
});

test('the report: deposits, balances still owed, a refund, an unread fee and a held booking', () => {
  const bookings = [
    // Paid in full by card.
    { id: 1, name: 'A', room: 'Deluxe · Rama', status: 'paid', receivedMinor: 222200, outstandingMinor: 0 },
    // A 15% deposit on a suite, the balance still owed.
    { id: 2, name: 'B', room: 'Suite · Krishna', status: 'paid', receivedMinor: 39990, outstandingMinor: 226610 },
    // Refunded in full: nothing received, but its fee stays with the gateway.
    { id: 3, name: 'C', room: 'Deluxe · Kalki', status: 'refunded', receivedMinor: 0, outstandingMinor: 0 },
    // On the payment page right now.
    { id: 4, name: 'D', room: 'Super Deluxe · Vamana', status: 'pending', receivedMinor: 0, outstandingMinor: 244400 },
    // A host: no money either way, so no row.
    { id: 5, name: 'Host', room: 'Buddha', status: 'paid', receivedMinor: 0, outstandingMinor: 0 },
  ];
  const fees = [
    { registrationId: 1, feeMinor: 7015 },
    { registrationId: 2, feeMinor: null }, // not read yet
    { registrationId: 3, feeMinor: 1290 },
  ];
  const r = buildShareReport(bookings, fees, 15);

  assert.deepEqual(r.rows.map((x) => x.id), [1, 2, 3, 4]);
  assert.equal(r.feesUnread, 1);

  const [a, b, c, d] = r.rows;
  // The refunded booking: its fee still comes off the partner's part.
  assert.equal(c.songdanceMinor, 0);
  assert.equal(c.partnerMinor, -1290);
  assert.equal(a.songdanceMinor, 33330);
  assert.equal(a.partnerMinor, 222200 - 33330 - 7015);
  assert.equal(b.songdanceMinor, Math.round(39990 * 0.15));
  assert.equal(b.feesUnread, 1);
  assert.equal(d.songdanceMinor, 0);
  assert.equal(d.partnerMinor, 0);

  // The totals are the rows added up, and every dollar is in exactly one place.
  assert.equal(r.received.revenueMinor, 222200 + 39990);
  assert.equal(
    r.received.songdanceMinor + r.received.partnerMinor + r.received.feesMinor,
    r.received.revenueMinor,
  );
  assert.equal(r.received.songdanceMinor, a.songdanceMinor + b.songdanceMinor);

  // Still to come: the suite's balance and the held booking, split 15 / 85 before fees.
  assert.equal(r.toCome.revenueMinor, 226610 + 244400);
  assert.equal(r.toCome.songdanceMinor, Math.round(226610 * 0.15) + Math.round(244400 * 0.15));
  assert.equal(r.toCome.partnerMinor, r.toCome.revenueMinor - r.toCome.songdanceMinor);
  assert.equal(r.toCome.feesMinor, 0);
});
