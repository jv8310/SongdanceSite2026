// The Saturday Sangha's pure rules (src/lib/sangha/rules.ts): the ticket's
// slug, its price per currency, the current students' half, and how the member
// app's answer is read.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SANGHA_PRICE_CENTS,
  isSanghaSlug,
  readSanghaAnswer,
  sanghaCurrencyForCountry,
  sanghaDayLabel,
  sanghaEventIdOf,
  sanghaLabelForSlug,
  sanghaOnSale,
  sanghaPriceCents,
  sanghaTicketSlug,
} from '../src/lib/sangha/rules.ts';
import { currencyForCountry, SUPPORTED_CURRENCIES } from '../src/lib/workshops/currency.ts';
import { isAppleOrderSlug } from '../src/lib/courses/apple-order-rules.ts';

const ID = '0f3b2c1d-9a8e-4f6b-b1c2-3d4e5f6a7b8c';

test('a ticket is sold under the session it is for', () => {
  const slug = sanghaTicketSlug(ID);
  assert.equal(slug, `sangha-${ID}`);
  assert.equal(sanghaEventIdOf(slug), ID);
  assert.equal(isSanghaSlug(slug), true);
  assert.equal(sanghaLabelForSlug(slug), 'Saturday Sangha (one session)');
  // the Apple door takes the same shape
  assert.equal(isAppleOrderSlug(slug), true);
});

test('nothing else reads as a ticket', () => {
  for (const slug of ['sangha', 'sangha-', 'sangha-ab', 'sangha-Has Spaces', 'live-pass-3m', 'svh-12week', 'album-sangha-evening', '', null, undefined]) {
    assert.equal(isSanghaSlug(slug), false, String(slug));
    assert.equal(sanghaEventIdOf(slug), null, String(slug));
    assert.equal(sanghaLabelForSlug(slug), null, String(slug));
  }
});

test('the price is Jacob\'s: 20 euros, 25 dollars in the United States', () => {
  assert.equal(sanghaPriceCents('EUR'), 2000);
  assert.equal(sanghaPriceCents('USD'), 2500);
  assert.equal(sanghaCurrencyForCountry('US'), 'USD');
  assert.equal(sanghaCurrencyForCountry('BE'), 'EUR');
  assert.equal(sanghaCurrencyForCountry('be'), 'EUR');
  assert.equal(sanghaCurrencyForCountry('JP'), 'EUR');
  assert.equal(sanghaCurrencyForCountry(null), 'EUR');
});

test('every currency the site charges in has a price, and countries map as they do everywhere', () => {
  assert.deepEqual(Object.keys(SANGHA_PRICE_CENTS).sort(), [...SUPPORTED_CURRENCIES].sort());
  for (const cc of ['US', 'CA', 'GB', 'CH', 'NO', 'SE', 'DK', 'AU', 'NZ', 'BE', 'NL', 'DE', 'FR', 'ZA', 'IN', 'BR']) {
    assert.equal(sanghaCurrencyForCountry(cc), currencyForCountry(cc), cc);
  }
});

test('a current student pays half, never more', () => {
  assert.equal(sanghaPriceCents('EUR', true), 1000);
  assert.equal(sanghaPriceCents('USD', true), 1250);
  assert.equal(sanghaPriceCents('GBP', true), 900);
  assert.equal(sanghaPriceCents('CAD', true), 1450);
  assert.equal(sanghaPriceCents('CHF', true), 950);
  assert.equal(sanghaPriceCents('AUD', true), 1650);
  assert.equal(sanghaPriceCents('NZD', true), 1850);
  // the krona family in steps of 5 kr, rounded down
  assert.equal(sanghaPriceCents('NOK', true), 11500);
  assert.equal(sanghaPriceCents('SEK', true), 11000);
  assert.equal(sanghaPriceCents('DKK', true), 7500);
  for (const cur of Object.keys(SANGHA_PRICE_CENTS)) {
    assert.ok(sanghaPriceCents(cur, true) * 2 <= sanghaPriceCents(cur), cur);
    assert.ok(sanghaPriceCents(cur, true) > 0, cur);
  }
});

test('a ticket is sold until its session ends', () => {
  const s = { endsAt: '2027-01-16T18:30:00.000Z' };
  assert.equal(sanghaOnSale(s, Date.parse('2027-01-16T17:00:00Z')), true);
  assert.equal(sanghaOnSale(s, Date.parse('2027-01-16T18:30:00Z')), false);
  assert.equal(sanghaOnSale({ endsAt: 'not a date' }, 0), false);
});

test('the app\'s answer is read defensively', () => {
  assert.deepEqual(readSanghaAnswer(null), { sessions: [], student: false });
  assert.deepEqual(readSanghaAnswer({ sessions: 'no', student: 'yes' }), { sessions: [], student: false });
  const answer = readSanghaAnswer({
    student: true,
    sessions: [
      { id: 'second-session-id', title: ' Saturday Sangha with Karen ', startsAt: '2027-02-13T17:00:00.000Z', endsAt: '2027-02-13T18:30:00.000Z', hostTimezone: 'America/Phoenix', open: true, ticket: false },
      { id: 'no start', startsAt: '2027-01-16T17:00:00.000Z', endsAt: '2027-01-16T18:30:00.000Z' },
      { id: 'first-session-id', startsAt: '2027-01-16T17:00:00.000Z', endsAt: '2027-01-16T18:30:00.000Z' },
      { id: 'broken-dates-id', startsAt: 'soon', endsAt: '2027-01-16T18:30:00.000Z' },
      null,
    ],
  });
  assert.equal(answer.student, true);
  // earliest first; the broken ones left out
  assert.deepEqual(answer.sessions.map((s) => s.id), ['first-session-id', 'second-session-id']);
  assert.equal(answer.sessions[0].title, 'Saturday Sangha');
  assert.equal(answer.sessions[0].hostTimezone, 'America/Phoenix');
  assert.equal('open' in answer.sessions[0], false);
  assert.equal(answer.sessions[1].title, 'Saturday Sangha with Karen');
  assert.equal(answer.sessions[1].open, true);
  assert.equal(answer.sessions[1].ticket, false);
});

test('a receipt names the day where the host is', () => {
  // 03:00 UTC on Sunday is still Saturday evening in Phoenix
  assert.equal(
    sanghaDayLabel({ startsAt: '2027-01-17T03:00:00.000Z', hostTimezone: 'America/Phoenix' }),
    'Saturday 16 January 2027',
  );
  assert.equal(
    sanghaDayLabel({ startsAt: '2027-01-16T17:00:00.000Z', hostTimezone: 'Not/AZone' }),
    'Saturday 16 January 2027',
  );
});

// ── The card on /events (sanghaEventCard in rules.ts) ─────────────────────
import { sanghaEventCard } from '../src/lib/sangha/rules.ts';
import { formatInTz } from '../src/lib/workshops/time.ts';
import { formatMoney } from '../src/lib/workshops/currency.ts';

const JAN = { id: ID, title: 'Saturday Sangha', startsAt: '2027-01-16T17:00:00.000Z', endsAt: '2027-01-16T18:15:00.000Z', hostTimezone: 'America/Phoenix' };
const FEB = { ...JAN, id: '1f3b2c1d-9a8e-4f6b-b1c2-3d4e5f6a7b8c', startsAt: '2027-02-13T17:00:00.000Z', endsAt: '2027-02-13T18:15:00.000Z' };
const DEC30 = Date.parse('2026-12-30T12:00:00Z');
const reader = (timezone, country) => {
  const cur = sanghaCurrencyForCountry(country);
  return {
    timezone,
    price: formatMoney(sanghaPriceCents(cur, false), cur),
    hourLabel: (iso) => formatInTz(iso, timezone, { weekday: undefined, day: undefined, month: undefined, year: undefined }),
  };
};

test('the /events card shows the next Sangha, on the reader\'s clock and in their currency', () => {
  const be = sanghaEventCard([FEB, JAN], reader('Europe/Brussels', 'BE'), DEC30);
  assert.equal(be.startDate, '2027-01-16');
  assert.equal(be.location, 'Online (Zoom) · 18:00 Brussels time');
  assert.equal(be.priceLabel, '€20');
  assert.equal(be.href, '/sangha');
  assert.deepEqual(be.facilitators, ['Karen Evans']);
  const us = sanghaEventCard([JAN], reader('America/Phoenix', 'US'), DEC30);
  assert.match(us.location, /10:00\s?AM Phoenix time$/);
  assert.equal(us.priceLabel, '$25');
  // In Sydney 17:00 UTC on Saturday is already Sunday morning.
  assert.equal(sanghaEventCard([JAN], reader('Australia/Sydney', 'AU'), DEC30).startDate, '2027-01-17');
});

test('no Sangha ahead means no card', () => {
  assert.equal(sanghaEventCard([], reader('Europe/Brussels', 'BE'), DEC30), null);
  const after = Date.parse('2027-01-16T18:20:00Z');
  assert.equal(sanghaEventCard([JAN], reader('Europe/Brussels', 'BE'), after), null);
  assert.equal(sanghaEventCard([JAN, FEB], reader('Europe/Brussels', 'BE'), after).startDate, '2027-02-13');
});

test('the card\'s words keep the copy book', () => {
  const card = sanghaEventCard([JAN], reader('Europe/Brussels', 'BE'), DEC30);
  const words = `${card.title} ${card.summary}`.toLowerCase();
  for (const banned of ['release', 'letting go', 'singing', 'hamer', 'german new medicine']) {
    assert.ok(!words.includes(banned), banned);
  }
});
