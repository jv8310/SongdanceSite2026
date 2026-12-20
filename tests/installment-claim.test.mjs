// One Stripe invoice is one installment, once (src/lib/courses/installment-claim.ts),
// and a plan already counted twice is put back (decideCountRepair /
// decideReopenStop in src/lib/payments/installment-schedule.ts). Checked
// against C-662: 3 × €156, first charge 19 Nov 2026 09:42:06 UTC, second
// 19 Dec 2026, read 3 of 3 after the second because checkout.session.completed
// and invoice.paid both counted the first.

import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'node:module';

register('./support/ts-resolve.mjs', import.meta.url);
const {
  bumpInstallmentWithinPlan,
  claimInstallmentInvoice,
  markInvoiceNotCounted,
  releaseInstallmentInvoice,
  COUNTED_INVOICES_SQL,
} = await import('../src/lib/courses/installment-claim.ts');
const { decideCountRepair, decideReopenStop } = await import(
  '../src/lib/payments/installment-schedule.ts'
);
const { addMonthsUnix } = await import('../src/lib/registrations/stripe.ts');

const unix = (iso) => Math.floor(Date.parse(iso) / 1000);

// The D1 calls these functions make, over SQLite. Each call yields to the
// event loop first, as a D1 round trip does, so two "deliveries" run with
// Promise.all really interleave.
function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, registration_id INTEGER,
      kind TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'system', external_id TEXT,
      payload_json TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE UNIQUE INDEX idx_events_external_id ON events(external_id) WHERE external_id IS NOT NULL;
    CREATE TABLE course_registrations (
      id INTEGER PRIMARY KEY, provider TEXT, status TEXT, installments_total INTEGER,
      installments_paid INTEGER, stripe_payment_intent TEXT, paid_at TEXT, paid_through TEXT);
  `);
  const tick = () => new Promise((r) => setImmediate(r));
  const stmt = (query, params = []) => ({
    bind: (...p) => stmt(query, p),
    run: async () => {
      await tick();
      const r = sql.prepare(query).run(...params);
      return { meta: { changes: Number(r.changes) } };
    },
    first: async () => {
      await tick();
      return sql.prepare(query).get(...params) ?? null;
    },
  });
  return { sql, prepare: (q) => stmt(q) };
}

const addPlan = (db, id, total, paid = 0, status = 'pending') =>
  db.sql
    .prepare(
      `INSERT INTO course_registrations (id, provider, status, installments_total, installments_paid)
       VALUES (?, 'stripe', ?, ?, ?)`,
    )
    .run(id, status, total, paid);
const paidOf = (db, id) =>
  db.sql.prepare('SELECT installments_paid AS n FROM course_registrations WHERE id = ?').get(id).n;

// What recordCourseInvoiceIfNew does with the database: claim, then bump.
async function record(db, regId, invoiceId) {
  const payload = { course_registration_id: regId, invoice_id: invoiceId };
  if (!(await claimInstallmentInvoice(db, invoiceId, payload))) return 'duplicate';
  const bumped = await bumpInstallmentWithinPlan(db, regId, 'pi_1');
  if (!bumped) await markInvoiceNotCounted(db, invoiceId, payload);
  return bumped ? 'counted' : 'beyond_plan';
}

// The recorder as it was: check, bump, then write the event.
async function recordOld(db, regId, invoiceId) {
  const already = await db
    .prepare(`SELECT 1 FROM events WHERE kind = 'course.installment.recorded' AND external_id = ?`)
    .bind(invoiceId)
    .first();
  if (already) return 'duplicate';
  await db
    .prepare('UPDATE course_registrations SET installments_paid = installments_paid + 1 WHERE id = ?')
    .bind(regId)
    .run();
  try {
    await db
      .prepare(
        `INSERT INTO events (registration_id, kind, source, external_id, payload_json)
         VALUES (NULL, 'course.installment.recorded', 'system', ?, ?)`,
      )
      .bind(invoiceId, JSON.stringify({ course_registration_id: regId }))
      .run();
  } catch {
    return 'threw after bump';
  }
  return 'counted';
}

test('the old check-then-write recorder counts one invoice twice when two deliveries race (C-662)', async () => {
  const db = fakeD1();
  addPlan(db, 662, 3);
  await Promise.all([recordOld(db, 662, 'in_first'), recordOld(db, 662, 'in_first')]);
  assert.equal(paidOf(db, 662), 2);
});

test('two deliveries of the first invoice at the same moment count it once', async () => {
  const db = fakeD1();
  addPlan(db, 662, 3);
  const out = await Promise.all([record(db, 662, 'in_first'), record(db, 662, 'in_first')]);
  assert.deepEqual(out.sort(), ['counted', 'duplicate']);
  assert.equal(paidOf(db, 662), 1);
  assert.equal(db.sql.prepare('SELECT status FROM course_registrations WHERE id = 662').get().status, 'paid');
  // The second invoice still counts.
  assert.equal(await record(db, 662, 'in_second'), 'counted');
  assert.equal(paidOf(db, 662), 2);
  // And a redelivery of it does not.
  assert.equal(await record(db, 662, 'in_second'), 'duplicate');
  assert.equal(paidOf(db, 662), 2);
});

test('the bump never passes the plan, even when two different invoices race at its end', async () => {
  const db = fakeD1();
  addPlan(db, 316, 3, 2, 'paid');
  const out = await Promise.all([record(db, 316, 'in_third'), record(db, 316, 'in_remainder')]);
  assert.deepEqual(out.sort(), ['beyond_plan', 'counted']);
  assert.equal(paidOf(db, 316), 3);
  const notCounted = db.sql
    .prepare(`SELECT payload_json FROM events WHERE external_id IN ('in_third', 'in_remainder')`)
    .all()
    .map((r) => JSON.parse(r.payload_json))
    .filter((p) => p.counted === false);
  assert.equal(notCounted.length, 1);
});

test('an open-ended monthly counts every charge', async () => {
  const db = fakeD1();
  addPlan(db, 900, 0, 14, 'paid');
  assert.equal(await record(db, 900, 'in_m15'), 'counted');
  assert.equal(paidOf(db, 900), 15);
});

test('a released claim lets the next delivery record the invoice', async () => {
  const db = fakeD1();
  addPlan(db, 5, 3);
  assert.equal(await claimInstallmentInvoice(db, 'in_x', {}), true);
  await releaseInstallmentInvoice(db, 'in_x');
  assert.equal(await record(db, 5, 'in_x'), 'counted');
  assert.equal(paidOf(db, 5), 1);
});

test('the reconcile finds a row counted more often than its claims, and nothing else', async () => {
  const db = fakeD1();
  // C-662 as it stands: two claims written, three counted.
  addPlan(db, 662, 3, 3, 'paid');
  for (const inv of ['in_first', 'in_second']) {
    await claimInstallmentInvoice(db, inv, { course_registration_id: 662 });
  }
  // A healthy plan, and one with a remainder invoice not counted.
  addPlan(db, 10, 3, 2, 'paid');
  await claimInstallmentInvoice(db, 'in_a', { course_registration_id: 10 });
  await claimInstallmentInvoice(db, 'in_b', { course_registration_id: 10 });
  addPlan(db, 316, 3, 3, 'paid');
  for (const inv of ['in_1', 'in_2', 'in_3']) {
    await claimInstallmentInvoice(db, inv, { course_registration_id: 316 });
  }
  await claimInstallmentInvoice(db, 'in_4', { course_registration_id: 316 });
  await markInvoiceNotCounted(db, 'in_4', { course_registration_id: 316 });
  const ids = db.sql
    .prepare(`SELECT cr.id FROM course_registrations cr WHERE cr.installments_paid > ${COUNTED_INVOICES_SQL}`)
    .all()
    .map((r) => r.id);
  assert.deepEqual(ids, [662]);
});

const C662 = {
  installmentsPaid: 3,
  installmentsTotal: 3,
  subStatus: 'active',
  paidInvoiceAmounts: [15600, 15600],
  paidOff: false,
};

test('C-662 goes back to 2 of 3, what Stripe charged', () => {
  assert.deepEqual(decideCountRepair(C662), { action: 'lower', to: 2 });
});

test('a count Stripe agrees with is left alone', () => {
  assert.equal(decideCountRepair({ ...C662, installmentsPaid: 2 }).action, 'ok');
  // A short final period and its remainder are two invoices for one installment.
  assert.equal(
    decideCountRepair({ ...C662, paidInvoiceAmounts: [16750, 16750, 7258, 9492] }).action,
    'ok',
  );
  // A €0 invoice is no charge.
  assert.deepEqual(decideCountRepair({ ...C662, paidInvoiceAmounts: [0, 15600, 15600] }), {
    action: 'lower',
    to: 2,
  });
});

test('a paid-off plan, an ended subscription or no paid invoice is never lowered', () => {
  assert.equal(decideCountRepair({ ...C662, paidOff: true }).action, 'ok');
  assert.equal(decideCountRepair({ ...C662, subStatus: 'canceled' }).action, 'leave');
  assert.equal(decideCountRepair({ ...C662, paidInvoiceAmounts: [] }).action, 'leave');
  assert.equal(decideCountRepair({ ...C662, installmentsTotal: 1 }).action, 'ok');
});

const C662_ANCHOR = unix('2026-11-19T09:42:06Z');
const reopenBase = (over = {}) => ({
  subStatus: 'active',
  cancelAtPeriodEnd: true,
  anchorUnix: C662_ANCHOR,
  installmentsPaid: 2,
  effectiveTotal: 3,
  stoppedByRecorder: true,
  nowUnix: unix('2026-12-21T08:00:00Z'),
  ...over,
});

test("C-662's stop moves from the period's end (19 Jan) to after the third charge (19 Feb)", () => {
  const d = decideReopenStop(reopenBase());
  assert.equal(d.action, 'reopen');
  assert.equal(d.at, addMonthsUnix(C662_ANCHOR, 3));
  assert.equal(new Date(d.at * 1000).toISOString().slice(0, 10), '2027-02-19');
});

test('a period-end stop someone set by hand, or a plan really complete, is not touched', () => {
  assert.equal(decideReopenStop(reopenBase({ stoppedByRecorder: false })).action, 'leave');
  assert.equal(decideReopenStop(reopenBase({ installmentsPaid: 3 })).action, 'none');
  assert.equal(decideReopenStop(reopenBase({ cancelAtPeriodEnd: false })).action, 'none');
  assert.equal(decideReopenStop(reopenBase({ subStatus: 'canceled' })).action, 'none');
  // An admin early stop after two charges: the period-end stop is right.
  assert.equal(decideReopenStop(reopenBase({ effectiveTotal: 2 })).action, 'none');
  // Too late: the boundary is behind us.
  assert.equal(
    decideReopenStop(reopenBase({ nowUnix: unix('2027-03-01T00:00:00Z') })).action,
    'none',
  );
});
