// The Songdeck marketing-list webhook (src/lib/songdeck/webhook.ts), run
// against an in-memory SQLite that stands in for D1.

import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handleSongdeckWebhook } from '../src/lib/songdeck/webhook.ts';

const SECRET = 'test-secret-123';
const AUTH = `Bearer ${SECRET}`;
const ADDR = 'Person@Example.com';
const addr = 'person@example.com';

// The few D1 calls the module makes: prepare → bind → first / run, and batch.
function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT,
      timezone TEXT, country TEXT, tags TEXT, custom TEXT, source TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE contact_tags (email TEXT NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (email, tag));
    CREATE TABLE email_suppressions (
      email TEXT PRIMARY KEY, reason TEXT NOT NULL DEFAULT 'unsubscribe', source TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
  `);
  const stmt = (query, params = []) => ({
    bind: (...p) => stmt(query, p),
    run: async () => {
      const r = sql.prepare(query).run(...params);
      return { meta: { changes: Number(r.changes) } };
    },
    first: async () => sql.prepare(query).get(...params) ?? null,
  });
  return {
    sql,
    prepare: (q) => stmt(q),
    batch: async (stmts) => {
      sql.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        sql.exec('COMMIT');
        return out;
      } catch (e) {
        sql.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

const body = (over = {}) =>
  JSON.stringify({
    event: 'subscribed',
    email: ADDR,
    name: 'Voornaam',
    country: 'be',
    language: 'nl',
    source: 'songdeck',
    occurred_at: '2026-12-02T10:24:00Z',
    ...over,
  });

const call = (db, rawBody, authorization = AUTH) =>
  handleSongdeckWebhook({ db, secret: SECRET, authorization, rawBody });

const contact = (db) => db.sql.prepare('SELECT * FROM contacts WHERE email = ?').get(addr);
const suppressed = (db) => db.sql.prepare('SELECT * FROM email_suppressions WHERE email = ?').get(addr);
const tags = (db) =>
  db.sql.prepare('SELECT tag FROM contact_tags WHERE email = ? ORDER BY tag').all(addr).map((r) => r.tag);

test('a wrong or missing key is 401 and writes nothing', async () => {
  const db = fakeD1();
  assert.equal((await call(db, body(), 'Bearer nope')).status, 401);
  assert.equal((await call(db, body(), null)).status, 401);
  assert.equal((await call(db, body(), SECRET)).status, 401); // no "Bearer"
  assert.equal(contact(db), undefined);
});

test('no secret configured on the site: 503, nothing written', async () => {
  const db = fakeD1();
  const r = await handleSongdeckWebhook({ db, secret: undefined, authorization: AUTH, rawBody: body() });
  assert.equal(r.status, 503);
  assert.equal(contact(db), undefined);
});

test('bad content is 400', async () => {
  const db = fakeD1();
  assert.equal((await call(db, 'not json')).status, 400);
  assert.equal((await call(db, body({ event: 'maybe' }))).status, 400);
  assert.equal((await call(db, body({ email: 'not-an-address' }))).status, 400);
  assert.equal((await call(db, body({ email: '' }))).status, 400);
  assert.equal((await call(db, body({ occurred_at: 'yesterday' }))).status, 400);
  assert.equal(contact(db), undefined);
});

test('subscribe: on the list, tagged, consent time kept, empty fields filled', async () => {
  const db = fakeD1();
  const r = await call(db, body({ email: '  Person@Example.com ' }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(r.result, 'applied');
  const c = contact(db);
  assert.equal(c.name, 'Voornaam');
  assert.equal(c.country, 'BE');
  assert.equal(c.source, 'songdeck');
  const custom = JSON.parse(c.custom);
  assert.equal(custom.songdeck_consent_at, '2026-12-02T10:24:00.000Z');
  assert.equal(custom.language, 'nl');
  assert.deepEqual(tags(db), ['songdeck']);
  assert.equal(c.tags, 'songdeck');
  assert.equal(suppressed(db), undefined);
});

test('subscribe never overwrites what the site already holds', async () => {
  const db = fakeD1();
  db.sql
    .prepare(`INSERT INTO contacts (email, name, country, source, custom) VALUES (?, 'Marie', 'NL', 'import', ?)`)
    .run(addr, JSON.stringify({ language: 'en', other: 'kept' }));
  db.sql.prepare(`INSERT INTO contact_tags (email, tag) VALUES (?, 'newsletter')`).run(addr);
  await call(db, body());
  const c = contact(db);
  assert.equal(c.name, 'Marie');
  assert.equal(c.country, 'NL');
  assert.equal(c.source, 'import');
  const custom = JSON.parse(c.custom);
  assert.equal(custom.language, 'en');
  assert.equal(custom.other, 'kept');
  assert.deepEqual(tags(db), ['newsletter', 'songdeck']);
});

test('unsubscribe: off the marketing list everywhere, the person stays', async () => {
  const db = fakeD1();
  await call(db, body());
  const r = await call(db, body({ event: 'unsubscribed', occurred_at: '2026-12-03T08:00:00Z' }));
  assert.equal(r.status, 200);
  assert.equal(r.result, 'applied');
  const s = suppressed(db);
  assert.equal(s.reason, 'unsubscribe');
  assert.equal(s.source, 'songdeck');
  assert.ok(contact(db), 'contact row kept');
});

test('unsubscribe of an unknown address still suppresses it', async () => {
  const db = fakeD1();
  const r = await call(db, body({ event: 'unsubscribed', name: '' }));
  assert.equal(r.status, 200);
  assert.ok(suppressed(db));
});

test('the same message twice: one change, both 200', async () => {
  const db = fakeD1();
  const first = await call(db, body({ event: 'unsubscribed' }));
  const again = await call(db, body({ event: 'unsubscribed' }));
  assert.equal(first.status, 200);
  assert.equal(again.status, 200);
  assert.equal(first.result, 'applied');
  assert.equal(again.result, 'duplicate');
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM email_suppressions').get().n, 1);
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM contacts').get().n, 1);
});

test('an older message than the last one handled is ignored', async () => {
  const db = fakeD1();
  await call(db, body({ event: 'unsubscribed', occurred_at: '2026-12-02T12:00:00Z' }));
  const late = await call(db, body({ event: 'subscribed', occurred_at: '2026-12-02T09:00:00Z' }));
  assert.equal(late.status, 200);
  assert.equal(late.result, 'stale');
  assert.ok(suppressed(db), 'still unsubscribed');
  assert.deepEqual(tags(db), []);
});

test('a later subscribe lifts an ordinary unsubscribe, never a bounce', async () => {
  const db = fakeD1();
  db.sql.prepare(`INSERT INTO email_suppressions (email, reason, source) VALUES (?, 'unsubscribe', 'link')`).run(addr);
  await call(db, body());
  assert.equal(suppressed(db), undefined);

  const db2 = fakeD1();
  db2.sql.prepare(`INSERT INTO email_suppressions (email, reason, source) VALUES (?, 'bounced', 'resend')`).run(addr);
  await call(db2, body());
  assert.equal(suppressed(db2).reason, 'bounced');
});
