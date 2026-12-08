// Which email led to a purchase (src/lib/email/attribution-rules.ts) and the
// email topics behind "stop emails about this course" (src/lib/email/topics.ts).
// Run with `npm test`.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attributePurchases,
  clickAtOrBefore,
  salesByEmail,
  stampMs,
} from '../src/lib/email/attribution-rules.ts';
import { normalizeTopic, topicOf, EMAIL_TOPICS } from '../src/lib/email/topics.ts';

const H = 3_600_000;
const D = 24 * H;
const T0 = Date.parse('2026-11-27T09:00:00Z');

const click = (email, emailType, firstMs, lastMs = firstMs) => ({ email, emailType, firstMs, lastMs });
const buy = (key, email, atMs, valueEurMinor = 10_000) => ({ key, email, atMs, valueEurMinor, label: 'x' });

test('the click that counts is the last one at or before the purchase', () => {
  assert.equal(clickAtOrBefore({ firstMs: T0, lastMs: T0 + H }, T0 + 2 * H), T0 + H);
  // Clicked again after buying: the first click is the one before it.
  assert.equal(clickAtOrBefore({ firstMs: T0, lastMs: T0 + 5 * H }, T0 + 2 * H), T0);
  assert.equal(clickAtOrBefore({ firstMs: T0 + 3 * H, lastMs: T0 + 5 * H }, T0 + 2 * H), null);
});

test('a purchase goes to the email clicked last before it, inside the window', () => {
  const clicks = [
    click('a@x', 'broadcast_1', T0),
    click('a@x', 'broadcast_2', T0 + 2 * D),
    click('b@x', 'broadcast_1', T0),
  ];
  const purchases = [
    buy('C-1', 'a@x', T0 + 3 * D), // both clicked before: broadcast_2 is later
    buy('C-2', 'b@x', T0 + 8 * D), // outside 7 days: not credited
    buy('C-3', 'c@x', T0 + D), // never clicked
    buy('C-4', 'b@x', T0 - H), // bought before clicking
  ];
  const out = attributePurchases(clicks, purchases, 7);
  assert.deepEqual(out.map((p) => [p.key, p.emailType]), [['C-1', 'broadcast_2']]);
  // A wider window reaches C-2.
  const wide = attributePurchases(clicks, purchases, 14);
  assert.deepEqual(wide.map((p) => [p.key, p.emailType]).sort(), [['C-1', 'broadcast_2'], ['C-2', 'broadcast_1']]);
});

test('per email: clickers, buyers and value, each purchase counted once', () => {
  const clicks = [
    click('a@x', 'broadcast_1', T0),
    click('b@x', 'broadcast_1', T0),
    click('c@x', 'broadcast_1', T0),
    click('a@x', 'broadcast_2', T0 + H),
  ];
  const attributed = attributePurchases(
    clicks,
    [buy('C-1', 'a@x', T0 + 2 * H, 50_000), buy('W-1', 'b@x', T0 + 2 * H, 2_000), buy('W-2', 'b@x', T0 + 3 * H, 2_000)],
    7,
  );
  const rows = salesByEmail(clicks, attributed);
  assert.deepEqual(rows, [
    { emailType: 'broadcast_2', clickers: 1, buyers: 1, purchases: 1, valueEurMinor: 50_000 },
    { emailType: 'broadcast_1', clickers: 3, buyers: 1, purchases: 2, valueEurMinor: 4_000 },
  ]);
  const total = rows.reduce((s, r) => s + r.valueEurMinor, 0);
  assert.equal(total, 54_000);
});

test('stamps from SQLite and from Resend read alike', () => {
  assert.equal(stampMs('2026-11-27 09:00:00'), T0);
  assert.equal(stampMs('2026-11-27T09:00:00.000Z'), T0);
  assert.ok(Number.isNaN(stampMs(null)));
});

test('topics: only a key from the list is stored or honoured', () => {
  assert.equal(normalizeTopic('Forgiveness-Course'), 'forgiveness-course');
  assert.equal(normalizeTopic(''), null);
  assert.equal(normalizeTopic(null), null);
  assert.equal(normalizeTopic('forgiveness'), undefined);
  assert.equal(topicOf('nope'), null);
  assert.equal(topicOf('workshops')?.label, 'workshops and masterclasses');
  assert.equal(new Set(EMAIL_TOPICS.map((t) => t.key)).size, EMAIL_TOPICS.length);
});
