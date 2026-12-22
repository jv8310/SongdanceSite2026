// A session that moves to another time (src/lib/workshops/time-change.ts), run
// against an in-memory SQLite that stands in for D1; Resend is a stub.

import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

register('./support/ts-resolve.mjs', import.meta.url);
const { findTimeChange, followCalendarTime, listTimeChangeRecipients, recordTimeChange } =
  await import('../src/lib/workshops/time-change.ts');
const { sendTimeChangedNotice } = await import('../src/lib/workshops/cron.ts');

const day = (n, h = 15) => {
  const d = new Date(Date.now() + n * 86_400_000);
  d.setUTCHours(h, 0, 0, 0);
  return d.toISOString();
};
const OLD = day(8);
const NEW = day(8, 19);
const NEW_END = day(8, 21);

function fakeD1(start = OLD) {
  const sql = new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE workshops (id INTEGER PRIMARY KEY, title TEXT, slug TEXT, google_event_id TEXT, starts_at_utc TEXT,
      ends_at_utc TEXT, display_tz TEXT DEFAULT 'Europe/Brussels', status TEXT DEFAULT 'published',
      deleted INTEGER DEFAULT 0, is_replay INTEGER DEFAULT 0, updated_at TEXT);
    CREATE TABLE workshop_registrations (id INTEGER PRIMARY KEY, workshop_id INTEGER, email TEXT, name TEXT, timezone TEXT,
      access_token TEXT, payment_status TEXT, created_at TEXT);
    CREATE TABLE workshop_sent_notifications (id INTEGER PRIMARY KEY, registration_id INTEGER, type TEXT, emailed INTEGER,
      UNIQUE(registration_id, type));
    CREATE TABLE events (id INTEGER PRIMARY KEY, registration_id INTEGER, kind TEXT, source TEXT, external_id TEXT UNIQUE,
      payload_json TEXT, created_at TEXT DEFAULT (datetime('now')));
  `);
  sql.prepare('INSERT INTO workshops (id, title, google_event_id, starts_at_utc) VALUES (1, ?, ?, ?)').run('SVH Masterclass', 'ev1', start);
  const reg = sql.prepare('INSERT INTO workshop_registrations VALUES (?, 1, ?, ?, ?, ?, ?, ?)');
  reg.run(1, 'a@example.com', 'ann', 'America/New_York', 'tok-a', 'paid', '2026-01-01 00:00:00');
  reg.run(2, 'b@example.com', 'Bo', null, 'tok-b', 'coupon', '2026-01-01 00:00:00');
  reg.run(3, 'c@example.com', 'Cy', null, 'tok-c', 'prepared', '2026-01-01 00:00:00');
  reg.run(4, 'late@example.com', 'Di', null, 'tok-d', 'paid', '2999-01-01 00:00:00');
  const stmt = (query, params = []) => ({
    bind: (...p) => stmt(query, p),
    run: async () => ({ meta: { changes: Number(sql.prepare(query).run(...params).changes) } }),
    first: async () => sql.prepare(query).get(...params) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...params) }),
  });
  return { sql, prepare: (q) => stmt(q), batch: async (s) => Promise.all(s.map((x) => x.run())) };
}
const session = (db) => db.sql.prepare('SELECT * FROM workshops WHERE id = 1').get();
const move = (db, startUtc = NEW) => followCalendarTime(db, { googleEventId: 'ev1', startUtc, endUtc: NEW_END });

test('the session follows its calendar event to a new time, once', async () => {
  const db = fakeD1(OLD.replace('.000Z', 'Z'));
  assert.equal(await move(db, OLD), null, 'the same instant written another way is no move');
  assert.deepEqual(await move(db), { id: 1, title: 'SVH Masterclass', from: OLD.replace('.000Z', 'Z'), to: NEW });
  assert.equal(session(db).starts_at_utc, NEW);
  assert.equal(session(db).ends_at_utc, NEW_END);
  assert.equal(await move(db), null);
  assert.equal((await findTimeChange(db, session(db))).to, NEW);
});

test('a session that has begun, or is cancelled, never moves', async () => {
  const past = fakeD1(day(-1));
  assert.equal(await move(past), null);
  const off = fakeD1();
  off.sql.exec("UPDATE workshops SET status = 'cancelled'");
  assert.equal(await move(off), null);
  assert.equal(session(off).starts_at_utc, OLD);
});

test('a noted move that is not the start the session has now is not used', async () => {
  const db = fakeD1();
  await recordTimeChange(db, { workshopId: 1, from: day(7), to: day(9), via: 'admin' });
  assert.equal(await findTimeChange(db, session(db)), null);
});

test('the notice goes once to each seat that knew the old time, with its own link', async () => {
  const db = fakeD1();
  await move(db);
  const mails = [];
  const realFetch = globalThis.fetch;
  let refuse = true;
  globalThis.fetch = async (_url, init) => {
    if (refuse) return new Response('no', { status: 422 });
    const batch = JSON.parse(init.body);
    mails.push(...batch);
    return new Response(JSON.stringify({ data: batch.map((_, i) => ({ id: `m${i}` })) }), { status: 200 });
  };
  try {
    const env = { DB: db, RESEND_API_KEY: 'x', PUBLIC_BASE_URL: 'https://songdance.co' };
    assert.deepEqual(await sendTimeChangedNotice(env, 1), { ok: true, sent: 0, failed: 2 });
    refuse = false;
    assert.deepEqual(await sendTimeChangedNotice(env, 1), { ok: true, sent: 2, failed: 0 });
    assert.deepEqual(await sendTimeChangedNotice(env, 1), { ok: true, sent: 0, failed: 0 });
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(mails.map((m) => [m.to].flat()[0]), ['a@example.com', 'b@example.com']);
  assert.match(mails[0].html, /New York time/);
  assert.match(mails[0].html, /success\?t=tok-a#ws-change/);
  assert.match(mails[1].html, /Brussels time/);
  assert.doesNotMatch(mails[1].html, /tok-a/);
  assert.equal((await listTimeChangeRecipients(db, session(db), await findTimeChange(db, session(db)))).length, 0);
});
