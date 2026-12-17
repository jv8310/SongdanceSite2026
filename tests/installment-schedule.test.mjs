// Where a Stripe installment plan's stop must sit, and when a paid invoice is
// an installment (src/lib/payments/installment-schedule.ts), checked against
// the plans that went wrong: C-316 (3 × CAD 167.50, bought 15 Jul 2026, its
// third charge CAD 72.58 and a fourth of CAD 94.92) and a 6× plan of the same
// month whose final charge is still to come. Plus migration 0117.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'node:module';

// installment-schedule.ts imports its neighbour without an extension.
register('./support/ts-resolve.mjs', import.meta.url);
const { countsAsInstallment, decideScheduleRepair, looksLikeLegacyCancelAt } = await import(
  '../src/lib/payments/installment-schedule.ts'
);
const { addMonthsUnix } = await import('../src/lib/registrations/stripe.ts');

const unix = (iso) => Math.floor(Date.parse(iso) / 1000);
const DAY = 86400;

// C-316: the subscription's anchor (its first invoice) and the stop the old
// checkout math gave it: the webhook's clock a few seconds later + (2×30+15) days.
const C316_ANCHOR = unix('2026-07-15T21:14:15Z');
const C316_LEGACY = C316_ANCHOR + 12 + 75 * DAY;

const base = (over = {}) => ({
  subStatus: 'active',
  cancelAt: null,
  cancelAtPeriodEnd: false,
  anchorUnix: C316_ANCHOR,
  installmentsPaid: 2,
  installmentsTotal: 3,
  effectiveTotal: 3,
  paidAtUnix: unix('2026-07-15T21:14:25Z'),
  nowUnix: unix('2026-08-20T12:00:00Z'),
  ...over,
});

test('the old stop sat 13 days into the 30-day final period: 72.58 of 167.50', () => {
  const finalPeriodStart = addMonthsUnix(C316_ANCHOR, 2); // 15 Sep
  const finalPeriodEnd = addMonthsUnix(C316_ANCHOR, 3); // 15 Oct
  const billedDays = Math.round((C316_LEGACY - finalPeriodStart) / DAY);
  const periodDays = Math.round((finalPeriodEnd - finalPeriodStart) / DAY);
  assert.equal(billedDays, 13);
  assert.equal(periodDays, 30);
  assert.equal((16750 * billedDays / periodDays / 100).toFixed(2), '72.58');
  assert.equal((16750 * (periodDays - billedDays) / periodDays / 100).toFixed(2), '94.92');
});

test("C-316's stop is recognised as the old math", () => {
  assert.equal(looksLikeLegacyCancelAt(C316_LEGACY, C316_ANCHOR, null, 3, 3), true);
});

test('a healthy plan with the old stop is moved to the boundary before its last charge', () => {
  const d = decideScheduleRepair(base({ cancelAt: C316_LEGACY }));
  assert.deepEqual(d, { action: 'set', at: unix('2026-10-15T21:14:15Z') });
});

test('a 6× plan bought before the fix is moved before its sixth charge', () => {
  const anchor = unix('2026-07-22T20:25:18Z');
  const d = decideScheduleRepair(
    base({
      anchorUnix: anchor,
      cancelAt: anchor + 30 + (5 * 30 + 15) * DAY,
      installmentsPaid: 5,
      installmentsTotal: 6,
      effectiveTotal: 6,
      paidAtUnix: anchor + 60,
      nowUnix: unix('2026-12-17T08:00:00Z'),
    }),
  );
  // The sixth charge falls on 22 Dec in full; the stop is the seventh's instant.
  assert.deepEqual(d, { action: 'set', at: unix('2027-01-22T20:25:18Z') });
});

test('a stop already on the boundary is left alone', () => {
  const d = decideScheduleRepair(base({ cancelAt: unix('2026-10-15T21:14:15Z') + 30 }));
  assert.equal(d.action, 'ok');
});

test('a stop set by hand is never moved', () => {
  // Someone stopped the plan after two charges in the Stripe dashboard.
  const d = decideScheduleRepair(base({ cancelAt: unix('2026-09-01T00:00:00Z') }));
  assert.deepEqual(d, { action: 'leave', reason: 'unrecognised stop' });
});

test('a plan told to end at the period end is left alone', () => {
  const d = decideScheduleRepair(base({ cancelAt: C316_LEGACY, cancelAtPeriodEnd: true }));
  assert.equal(d.action, 'ok');
});

test('a plan with no stop gets one on the boundary', () => {
  assert.deepEqual(decideScheduleRepair(base()), {
    action: 'set',
    at: unix('2026-10-15T21:14:15Z'),
  });
});

test('a fully charged plan with no stop ends at the period end', () => {
  assert.deepEqual(decideScheduleRepair(base({ installmentsPaid: 3 })), {
    action: 'period_end',
  });
});

test('an ended subscription, or a boundary already behind us, needs nothing', () => {
  assert.equal(decideScheduleRepair(base({ subStatus: 'canceled', cancelAt: C316_LEGACY })).action, 'ok');
  assert.equal(
    decideScheduleRepair(base({ cancelAt: C316_LEGACY, nowUnix: unix('2026-10-16T00:00:00Z') })).action,
    'ok',
  );
});

test('an admin early stop moves the boundary with it', () => {
  // Stop after 2 of 3: the boundary is anchor + 2 months.
  const d = decideScheduleRepair(base({ installmentsPaid: 1, effectiveTotal: 2 }));
  assert.deepEqual(d, { action: 'set', at: unix('2026-09-15T21:14:15Z') });
});

test('an invoice after the last installment is not counted as another', () => {
  assert.equal(countsAsInstallment({ installments_paid: 2, installments_total: 3 }), true);
  assert.equal(countsAsInstallment({ installments_paid: 3, installments_total: 3 }), false);
  assert.equal(countsAsInstallment({ installments_paid: 6, installments_total: 6 }), false);
  assert.equal(countsAsInstallment({ installments_paid: 0, installments_total: 1 }), true);
  // The monthly live pass counts every month.
  assert.equal(countsAsInstallment({ installments_paid: 14, installments_total: 0 }), true);
});

test('migration 0117 brings "4 of 3" back to 3 and leaves a trace', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, registration_id INTEGER,
      kind TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'system', external_id TEXT,
      payload_json TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE UNIQUE INDEX idx_events_external_id ON events(external_id) WHERE external_id IS NOT NULL;
    CREATE TABLE course_registrations (
      id INTEGER PRIMARY KEY, provider TEXT, installments_total INTEGER, installments_paid INTEGER);
    INSERT INTO course_registrations VALUES
      (316, 'stripe', 3, 4), (260, 'stripe', 6, 6), (165, 'paypal', 3, 4), (900, 'stripe', 0, 14);
  `);
  db.exec(readFileSync(new URL('../migrations/0117_installments_paid_cap.sql', import.meta.url), 'utf8'));
  const paid = (id) => db.prepare('SELECT installments_paid AS n FROM course_registrations WHERE id = ?').get(id).n;
  assert.equal(paid(316), 3);
  assert.equal(paid(260), 6);
  assert.equal(paid(165), 4); // PayPal is not this bug
  assert.equal(paid(900), 14); // nor the open-ended monthly
  const ev = db.prepare("SELECT payload_json FROM events WHERE kind = 'course.installment.count_capped'").all();
  assert.equal(ev.length, 1);
  assert.equal(JSON.parse(ev[0].payload_json).installments_paid_was, 4);
});
