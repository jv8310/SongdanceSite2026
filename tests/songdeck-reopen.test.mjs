// `?songdeck=1` reopens the Song Deck gift after its hour (Jacob, 16 Dec 2026):
// a buyer who decides the morning after the workshop can still have the deck.
// It only opens for an address with a seat on a session that started in the
// last 90 days. Run with `npm test`.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  deckGiftWindow,
  deckGiftReopenRequested,
  DECK_GIFT_REOPEN_DAYS,
  DECK_GIFT_REOPEN_HOLD_MS,
} from '../src/lib/courses/deck-gift-window.ts';
import { songdeckReopenRequested } from '../src/lib/client/deck-gift-shipping.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const LEN = 70 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const NOW = Date.parse('2026-12-16T08:00:00Z');
const seat = (startMs, endMs = null) => ({
  starts_at_utc: iso(startMs),
  ends_at_utc: endMs == null ? null : iso(endMs),
});

test('without the link, a session yesterday gives no gift', () => {
  const g = deckGiftWindow([seat(NOW - DAY)], NOW, LEN);
  assert.equal(g.active, false);
});

test('with the link, a session yesterday opens it for a day from now', () => {
  const g = deckGiftWindow([seat(NOW - DAY)], NOW, LEN, { reopen: true });
  assert.equal(g.active, true);
  assert.equal(g.ends_at_ms, NOW + DECK_GIFT_REOPEN_HOLD_MS);
});

test('the link opens nothing for an address with no seat', () => {
  assert.equal(deckGiftWindow([], NOW, LEN, { reopen: true }).active, false);
});

test('the link opens nothing for a seat older than the limit', () => {
  const old = NOW - (DECK_GIFT_REOPEN_DAYS + 1) * DAY;
  assert.equal(deckGiftWindow([seat(old)], NOW, LEN, { reopen: true }).active, false);
});

test('the link opens nothing for a session that has not started', () => {
  assert.equal(deckGiftWindow([seat(NOW + DAY)], NOW, LEN, { reopen: true }).active, false);
});

test('inside the live hour the link changes nothing', () => {
  const start = NOW - HOUR;
  const end = start + LEN;
  const plain = deckGiftWindow([seat(start, end)], NOW, LEN);
  const linked = deckGiftWindow([seat(start, end)], NOW, LEN, { reopen: true });
  assert.equal(plain.active, true);
  assert.deepEqual(linked, plain);
});

test('the body flag is read leniently, and only yes means yes', () => {
  for (const v of [true, 1, '1', 'true', 'YES', ' on ']) assert.equal(deckGiftReopenRequested(v), true, String(v));
  for (const v of [false, 0, '0', 'false', '', undefined, null, {}]) assert.equal(deckGiftReopenRequested(v), false, String(v));
});

test('the page reads ?songdeck from its address', () => {
  assert.equal(songdeckReopenRequested('?songdeck=1'), true);
  assert.equal(songdeckReopenRequested('?email=a%40b.c&songdeck=true'), true);
  assert.equal(songdeckReopenRequested('?songdeck'), true);
  assert.equal(songdeckReopenRequested('?songdeck=0'), false);
  assert.equal(songdeckReopenRequested('?email=a%40b.c'), false);
  assert.equal(songdeckReopenRequested(''), false);
});

test('both forms send the flag to every status and checkout call', () => {
  const tw = read('src/components/svh-twelve-week/TWRegister.astro');
  assert.match(tw, /songdeckReopenRequested\(location\.search\)/);
  assert.equal((tw.match(/songdeck: urlSongdeck \|\| undefined/g) ?? []).length, 3);
  const cc = read('src/components/certification-course/CCRegister.astro');
  assert.match(cc, /songdeckReopenRequested\(window\.location\.search\)/);
  assert.equal((cc.match(/songdeck: urlSongdeck \|\| undefined/g) ?? []).length, 4);
});

test('all four endpoints pass the flag to the gift window', () => {
  for (const f of [
    'src/pages/api/courses/twelve-week-status.ts',
    'src/pages/api/courses/twelve-week-checkout.ts',
    'src/pages/api/courses/subscriber-status.ts',
    'src/pages/api/courses/checkout.ts',
  ]) {
    assert.match(read(f), /reopen: deckGiftReopenRequested\(payload\.songdeck\)/, f);
  }
});
