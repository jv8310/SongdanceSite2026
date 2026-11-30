// The pure rules behind the "Live, replay or not at all" panel on
// /admin/workshops/performance (src/lib/workshops/attendance-conversion-rules.ts).
// Run with `npm test`.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAttendanceConversion,
  seatOutcome,
  median,
} from '../src/lib/workshops/attendance-conversion-rules.ts';

const H = 3_600_000;
const D = 24 * H;
const T0 = Date.parse('2026-10-01T18:00:00Z');
const NOW = Date.parse('2026-11-30T12:00:00Z');

const workshop = { id: 1, startMs: T0, endMs: T0 + 70 * 60_000, isReplay: false, isMasterclass: false };
const masterclass = { id: 2, startMs: T0 + 7 * D, endMs: null, isReplay: false, isMasterclass: true };
const replaySession = { id: 3, startMs: null, endMs: null, isReplay: true, isMasterclass: false };
const upcoming = { id: 4, startMs: NOW + 3 * D, endMs: NOW + 3 * D + H, isReplay: false, isMasterclass: false };
const sessions = [workshop, masterclass, replaySession, upcoming];

const seat = (workshopId, email, attendance, joinedMs = null, registeredMs = T0 - 5 * D) =>
  ({ workshopId, email, attendance, joinedMs, registeredMs });

test('a seat: live, replay or never, and from when', () => {
  assert.deepEqual(seatOutcome(seat(1, 'a', 'attended', T0 + 5 * 60_000), workshop), { group: 'live', atMs: T0 + 5 * 60_000 });
  // After the live slot ended = a replay view.
  assert.deepEqual(seatOutcome(seat(1, 'a', 'attended', T0 + 2 * H), workshop), { group: 'replay', atMs: T0 + 2 * H });
  // Marked attended by hand, no join time: live from the start.
  assert.deepEqual(seatOutcome(seat(1, 'a', 'attended'), workshop), { group: 'live', atMs: T0 });
  // Never joined: from the end of the live slot (an hour after the start when it has no end).
  assert.deepEqual(seatOutcome(seat(1, 'a', 'no_show'), workshop), { group: 'never', atMs: workshop.endMs });
  assert.deepEqual(seatOutcome(seat(2, 'a', 'registered'), masterclass), { group: 'never', atMs: masterclass.startMs + H });
  // An always-on replay session is always a replay.
  assert.deepEqual(seatOutcome(seat(3, 'a', 'attended', T0), replaySession), { group: 'replay', atMs: T0 });
  assert.deepEqual(seatOutcome(seat(3, 'a', 'registered', null, T0), replaySession), { group: 'never', atMs: T0 });
});

test('people are grouped once, live winning, and only later purchases count', () => {
  const seats = [
    seat(1, 'live@x', 'attended', T0 + 60_000),
    seat(1, 'replay@x', 'attended', T0 + 3 * H),
    // Missed the workshop, came to the masterclass live: live.
    seat(1, 'both@x', 'no_show'),
    seat(2, 'both@x', 'attended', masterclass.startMs + 60_000),
    seat(1, 'never@x', 'registered'),
    seat(1, 'early@x', 'attended', T0 + 4 * H),
    seat(1, 'certified@x', 'attended', T0 + 60_000),
    seat(4, 'future@x', 'registered'),
  ];
  const purchases = [
    { email: 'Live@X', kind: 'cert', paidMs: T0 + 2 * D, free: false },
    { email: 'replay@x', kind: 'twelve-week', paidMs: T0 + 3 * H + 10 * D, free: false },
    { email: 'replay@x', kind: 'cert', paidMs: T0 + 40 * D, free: false },
    // Bought before the session (the workshop checkout add-on): not a conversion.
    { email: 'early@x', kind: 'twelve-week', paidMs: T0 - 5 * D, free: false },
    { email: 'certified@x', kind: 'cert', paidMs: T0 - 30 * D, free: false },
    // A complimentary place is not a sale.
    { email: 'never@x', kind: 'twelve-week', paidMs: T0 + D, free: true },
  ];
  const r = computeAttendanceConversion({ sessions, seats, purchases, nowMs: NOW });
  assert.equal(r.upcomingSeats, 1);
  const all = r.scopes.find((s) => s.scope === 'all');
  assert.equal(all.alreadyCertified, 1);
  assert.equal(all.groups.live.people, 2); // live@x, both@x
  assert.equal(all.groups.live.buyers, 1);
  assert.equal(all.groups.live.cert, 1);
  assert.equal(all.groups.live.conversionPct, 50);
  assert.equal(all.groups.replay.people, 2); // replay@x, early@x
  assert.equal(all.groups.replay.buyers, 1);
  assert.equal(all.groups.replay.twelveWeek, 1);
  assert.equal(all.groups.replay.cert, 1);
  assert.deepEqual(all.groups.replay.daysToBuy, [10]);
  assert.equal(all.groups.never.people, 1);
  assert.equal(all.groups.never.buyers, 0);

  // Per product: in the workshops alone both@x missed the session.
  const ws = r.scopes.find((s) => s.scope === 'workshop');
  assert.equal(ws.groups.never.people, 2);
  const mc = r.scopes.find((s) => s.scope === 'masterclass');
  assert.equal(mc.groups.live.people, 1);
  assert.equal(mc.groups.replay.people, 0);
});

test('holding the 12-week before still leaves the certification to buy', () => {
  const r = computeAttendanceConversion({
    sessions,
    seats: [seat(1, 'tw@x', 'attended', T0 + 3 * H)],
    purchases: [
      { email: 'tw@x', kind: 'twelve-week', paidMs: T0 - 60 * D, free: false },
      { email: 'tw@x', kind: 'twelve-week', paidMs: T0 + D, free: false },
      { email: 'tw@x', kind: 'cert', paidMs: T0 + 5 * D, free: false },
    ],
    nowMs: NOW,
  });
  const g = r.scopes[0].groups.replay;
  assert.equal(g.people, 1);
  assert.equal(g.twelveWeek, 0);
  assert.equal(g.cert, 1);
});

test('median', () => {
  assert.equal(median([]), null);
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});
