// The live pass under a percent off (src/lib/courses/live-pass-discount.ts):
// a discount link (?discount / ?adiscount) or the site sale, the larger of the
// two, floored to whole units and never down to 0. The clamp is the courses'
// own (src/lib/courses/discount.ts).

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIVE_PASS_LINK_DISCOUNT_MAX,
  livePassDiscountedCents,
  livePassExtensionCents,
  livePassPercentOff,
} from '../src/lib/courses/live-pass-discount.ts';
import { clampCoursePct } from '../src/lib/courses/discount.ts';

// The usual EUR prices: 1 month €52, 3 €132, 6 €234, 12 €436.
const EUR = { 1: 5200, 3: 13200, 6: 23400, 12: 43600 };

test('20% off the 12-month pass, floored to a whole euro, add-on follows', () => {
  const price = livePassDiscountedCents(EUR[12], 20, 100);
  assert.equal(price, 34800); // €436 × 0.8 = €348.80 → €348
  assert.equal(livePassExtensionCents(price, 20, 100), 6900); // €69.60 → €69
});

test('the percent is never under-delivered', () => {
  for (const regular of Object.values(EUR)) {
    for (let pct = 1; pct <= 99; pct++) {
      const price = livePassDiscountedCents(regular, pct, 100);
      if (price > 100) assert.ok(price <= regular * (100 - pct) / 100, `${regular} at ${pct}%`);
      assert.ok(price >= 100, 'never under one unit');
    }
  }
});

test('never 0: 99% off the 1-month pass is one unit, the add-on one unit too', () => {
  assert.equal(livePassDiscountedCents(EUR[1], 99, 100), 100);
  assert.equal(livePassExtensionCents(100, 20, 100), 100);
  // krona family: steps of 5
  assert.equal(livePassDiscountedCents(59500, 99, 500), 500);
  assert.equal(livePassDiscountedCents(59500, 10, 500), 53500);
});

test('no percent leaves the price alone', () => {
  assert.equal(livePassDiscountedCents(EUR[3], 0, 100), EUR[3]);
});

test('a link and the sale never stack: the larger wins, the sale on a tie', () => {
  assert.deepEqual(livePassPercentOff(0, 0), { percent: 0, source: null });
  assert.deepEqual(livePassPercentOff(20, 0), { percent: 20, source: 'sale' });
  assert.deepEqual(livePassPercentOff(0, 20), { percent: 20, source: 'link' });
  assert.deepEqual(livePassPercentOff(20, 30), { percent: 30, source: 'link' });
  assert.deepEqual(livePassPercentOff(20, 10), { percent: 20, source: 'sale' });
  assert.deepEqual(livePassPercentOff(20, 20), { percent: 20, source: 'sale' });
  assert.equal(livePassPercentOff(0, 100).percent, LIVE_PASS_LINK_DISCOUNT_MAX);
});

test('the link is clamped like the courses: 1–99, junk is none', () => {
  assert.equal(clampCoursePct('20', 99), 20);
  assert.equal(clampCoursePct('0', 99), 0);
  assert.equal(clampCoursePct('100', 99), 0);
  assert.equal(clampCoursePct('abc', 99), 0);
  assert.equal(clampCoursePct('-5', 99), 0);
  assert.equal(clampCoursePct(undefined, 99), 0);
});
