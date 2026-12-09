// A live pass is its months (9 December 2026): the period the site writes onto
// an order (src/lib/courses/live-pass.ts) and the days the pass page names
// (src/lib/courses/live-pass-plan.ts), from the member app where it answers.

import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./support/ts-resolve.mjs', import.meta.url);

const { livePassPeriod, livePassContents, livePassMonthsLabel } = await import('../src/lib/courses/live-pass.ts');
const { loadLiveAccess, describeLiveAccess } = await import('../src/lib/courses/live-pass-plan.ts');

test('a pass runs for its months, to the day before the same day N months on', () => {
  assert.deepEqual(livePassPeriod({ today: '2026-12-09', months: 1, busyUntil: [] }), {
    startsOn: '2026-12-09',
    runsFrom: '2026-12-09',
    endsOn: '2027-01-08',
  });
  // A month that has no such day ends on its last.
  assert.equal(livePassPeriod({ today: '2027-01-31', months: 1, busyUntil: [] }).endsOn, '2027-02-27');
  assert.equal(livePassPeriod({ today: '2026-12-09', months: 12, busyUntil: [] }).endsOn, '2027-12-08');
});

test('a course still giving the live sessions holds the start back; an earlier pass only the months', () => {
  const p = livePassPeriod({ today: '2026-12-09', months: 3, busyUntil: ['2026-12-31'], passesUntil: ['2027-03-31'] });
  // startsOn is what the member app reads (it queues the passes itself).
  assert.equal(p.startsOn, '2027-01-01');
  assert.equal(p.runsFrom, '2027-04-01');
  assert.equal(p.endsOn, '2027-06-30');
  // A pass long over moves nothing.
  const q = livePassPeriod({ today: '2026-12-09', months: 1, busyUntil: [], passesUntil: ['2026-06-30'] });
  assert.equal(q.runsFrom, '2026-12-09');
});

test('a pass is named by its months, never by a number of sessions', () => {
  assert.equal(livePassMonthsLabel(1), '1 month');
  assert.equal(livePassMonthsLabel(6), '6 months');
  assert.equal(livePassContents(3), '3 months of live sessions');
});

const pass = (id, months, startsOn, endsOn) => ({ id, email: 'a@example.test', months, certExtension: false, startsOn, endsOn, paidOn: startsOn });
const plan = (passes) => ({ liveUntil: null, monthlyUntil: null, monthlyRenews: false, passes });
const appWith = (courses) => ({ APP_ADMIN: { member: async () => ({ ok: true, data: { courses } }) } });
const appPass = (id, state, from, until) => ({
  product: 'live-pass',
  label: 'Live pass',
  state,
  sourceRef: `course_registrations:${id}`,
  // The app's `liveUntil` is the pass's last second, `pass.until` the moment after.
  liveUntil: new Date(Date.parse(until) - 1000).toISOString(),
  pass: { qa: 4, deepening: 1, qaToCome: 0, deepeningToCome: 0, from, until },
});

test('the app\'s months decide the day: two passes run to the last day of the second', async () => {
  const passes = [pass(11, 1, '2027-01-01', '2027-01-31'), pass(12, 3, '2027-01-01', '2027-04-30')];
  const env = appWith([
    appPass(11, 'active', '2026-12-31T23:00:00.000Z', '2027-01-31T23:00:00.000Z'),
    appPass(12, 'starts-later', '2027-01-31T23:00:00.000Z', '2027-04-30T22:00:00.000Z'),
  ]);
  const access = await loadLiveAccess(env, 'a@example.test', plan(passes), '2027-01-10');
  assert.equal(access.until, '2027-04-30');
  assert.equal(access.approx, false);
  assert.deepEqual(access.passes.map((p) => [p.id, p.from, p.until]), [
    [11, '2027-01-01', '2027-01-31'],
    [12, '2027-02-01', '2027-04-30'],
  ]);
  const said = describeLiveAccess(access, plan(passes), false, '2027-01-10');
  assert.equal(said.headline, 'Your live access is until 30 April 2027.');
  assert.match(said.note, /You hold 2 live passes/);
  assert.deepEqual(said.items.map((i) => i.detail), ['Until 31 January 2027', 'From 1 February 2027 until 30 April 2027']);
});

test('a pass sold as a count that ends with its last Q&A is read on that day', async () => {
  const passes = [pass(21, 1, '2026-11-23', '2026-12-22')];
  // Its fourth Q&A ends on 29 December at 19:00 Brussels, past its month.
  const env = appWith([appPass(21, 'active', '2026-11-22T23:00:00.000Z', '2026-12-29T18:00:00.000Z')]);
  const access = await loadLiveAccess(env, 'a@example.test', plan(passes), '2026-12-09');
  assert.equal(access.until, '2026-12-29');
  assert.equal(access.passes[0].until, '2026-12-29');
});

test('an app that still counts sessions: the months, said as an estimate', async () => {
  const passes = [pass(31, 3, '2026-12-09', '2027-03-08')];
  const env = appWith([{ product: 'live-pass', label: 'Live pass', state: 'active', sourceRef: 'course_registrations:31', liveUntil: null, pass: { qa: 12, deepening: 3, qaToCome: 10, deepeningToCome: 3 } }]);
  const access = await loadLiveAccess(env, 'a@example.test', plan(passes), '2026-12-20');
  assert.equal(access.until, '2027-03-08');
  assert.equal(access.approx, true);
  assert.equal(access.passes[0].until, '2027-03-08');
  assert.equal(describeLiveAccess(access, plan(passes), false, '2026-12-20').headline, 'Your live access is until around 8 March 2027.');
});

test('the app silent: the site\'s own months, stacked, and no "around"', async () => {
  const passes = [pass(41, 1, '2026-12-09', '2027-01-08'), pass(42, 1, '2026-12-09', '2027-02-08')];
  const access = await loadLiveAccess({}, 'a@example.test', plan(passes), '2026-12-20');
  assert.equal(access.until, '2027-02-08');
  assert.equal(access.approx, false);
  const said = describeLiveAccess(access, plan(passes), false, '2026-12-20');
  assert.equal(said.headline, 'Your live access is until 8 February 2027.');
  assert.deepEqual(said.items.map((i) => i.detail), ['Until 8 January 2027', 'Until 8 February 2027']);
});
