// The free moments of a "Boekingen" window (src/lib/sessions/slots.ts).

import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSlots } from '../src/lib/sessions/slots.ts';

// Tue 15 Dec 2026, Brussels = UTC+1.
const at = (hm) => Date.parse(`2026-12-15T${hm}:00+01:00`);
const brussels = (iso) =>
  new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit' });
const base = {
  windows: [{ start: at('14:00'), end: at('16:00'), eventId: 'w', joinUrl: null, passcode: null }],
  durationMin: 50,
  bufferMin: 10,
  minNoticeHours: 24,
  horizonDays: 60,
  now: Date.parse('2026-12-11T12:00:00Z'),
};
const starts = (busy) => computeSlots({ ...base, busy }).map((s) => brussels(s.startUtc));

test('a meeting ending where the window starts does not push it back', () => {
  // Vendana 13:00–14:00 before, the workshop 16:00–17:15 after.
  assert.deepEqual(starts([{ start: at('13:00'), end: at('14:00') }, { start: at('16:00'), end: at('17:15') }]), ['14:00', '15:00']);
});

test('an appointment inside the window still blocks, buffer included', () => {
  assert.deepEqual(starts([{ start: at('14:00'), end: at('14:20') }]), ['14:30']);
});

test('an appointment overlapping the window start blocks with its buffer', () => {
  assert.deepEqual(starts([{ start: at('13:30'), end: at('14:05') }]), ['14:15']);
});
