// Deleting a contact for an erasure request (src/lib/app-bridge/delete-contact.ts),
// run against an in-memory SQLite that stands in for D1.

import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { deleteContactForApp } from '../src/lib/app-bridge/delete-contact.ts';

const addr = 'person@example.com';

function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE contacts (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT,
      timezone TEXT, country TEXT, tags TEXT, custom TEXT, source TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE contact_tags (email TEXT NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (email, tag));
    CREATE TABLE email_suppressions (email TEXT PRIMARY KEY, reason TEXT NOT NULL DEFAULT 'unsubscribe', source TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE email_topic_suppressions (email TEXT NOT NULL, topic TEXT NOT NULL, source TEXT, PRIMARY KEY (email, topic));
    CREATE TABLE broadcast_recipients (id INTEGER PRIMARY KEY AUTOINCREMENT, broadcast_id INTEGER NOT NULL,
      email TEXT NOT NULL, name TEXT, status TEXT NOT NULL DEFAULT 'pending');
    CREATE TABLE course_registrations (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL);
  `);
  const stmt = (query, params = []) => ({
    bind: (...p) => stmt(query, p),
    run: async () => ({ meta: { changes: Number(sql.prepare(query).run(...params).changes) } }),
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

function seed(db) {
  db.sql.exec(`
    INSERT INTO contacts (email, name, tags, source) VALUES ('${addr}', 'Pat Person', 'newsletter,workshop', 'import');
    INSERT INTO contact_tags VALUES ('${addr}', 'newsletter'), ('${addr}', 'workshop'), ('other@example.com', 'newsletter');
    INSERT INTO broadcast_recipients (broadcast_id, email, status) VALUES (1, '${addr}', 'pending'), (2, '${addr}', 'sent'), (1, 'other@example.com', 'pending');
    INSERT INTO email_topic_suppressions VALUES ('${addr}', 'workshops', 'link');
    INSERT INTO course_registrations (email) VALUES ('${addr}');
  `);
}

test('without confirm nothing changes and the answer names the confirmation', async () => {
  const db = fakeD1();
  seed(db);
  const a = await deleteContactForApp(db, { email: ' Person@Example.com ', actor: 'claude' });
  assert.equal(a.ok, true);
  assert.equal(a.applied, false);
  assert.deepEqual(a.removed, { contact: 1, tags: 2, queuedBroadcasts: 1, topicOptOuts: 1 });
  assert.deepEqual(a.kept, { courseOrders: 1 });
  assert.equal(a.toApply.confirm, `DELETE CONTACT ${addr}`);
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM contacts').get().n, 1);
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM email_suppressions').get().n, 0);
});

test('a wrong confirmation deletes nothing', async () => {
  const db = fakeD1();
  seed(db);
  const a = await deleteContactForApp(db, { email: addr, confirm: 'DELETE', actor: 'claude' });
  assert.equal(a.ok, false);
  assert.equal(a.error, 'confirm-mismatch');
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM contacts').get().n, 1);
});

test('confirmed: the contact goes, the address stays do-not-mail, others untouched', async () => {
  const db = fakeD1();
  seed(db);
  const logged = [];
  const a = await deleteContactForApp(
    db,
    { email: addr, confirm: `delete contact ${addr}`, actor: 'claude', note: 'asked by email' },
    async (p) => logged.push(p),
  );
  assert.equal(a.ok, true);
  assert.equal(a.applied, true);
  assert.equal(a.doNotMail, true);
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM contacts').get().n, 0);
  assert.equal(db.sql.prepare(`SELECT COUNT(*) AS n FROM contact_tags WHERE email = '${addr}'`).get().n, 0);
  assert.equal(db.sql.prepare(`SELECT COUNT(*) AS n FROM contact_tags`).get().n, 1);
  assert.deepEqual(
    db.sql.prepare(`SELECT broadcast_id, status FROM broadcast_recipients WHERE email = '${addr}'`).all().map((r) => ({ ...r })),
    [{ broadcast_id: 2, status: 'sent' }],
  );
  assert.equal(db.sql.prepare(`SELECT COUNT(*) AS n FROM broadcast_recipients WHERE email = 'other@example.com'`).get().n, 1);
  assert.equal(db.sql.prepare(`SELECT reason FROM email_suppressions WHERE email = '${addr}'`).get().reason, 'deleted');
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM email_topic_suppressions').get().n, 0);
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM course_registrations').get().n, 1);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].note, 'asked by email');
});

test('an address with no contact still goes on the do-not-mail list; an earlier reason is kept', async () => {
  const db = fakeD1();
  db.sql.exec(`INSERT INTO email_suppressions (email, reason) VALUES ('${addr}', 'bounced')`);
  const a = await deleteContactForApp(db, { email: addr, confirm: `DELETE CONTACT ${addr}`, actor: 'claude' });
  assert.equal(a.ok, true);
  assert.equal(a.contact, null);
  assert.equal(a.alreadyDoNotMail, true);
  assert.equal(db.sql.prepare(`SELECT reason FROM email_suppressions WHERE email = '${addr}'`).get().reason, 'bounced');
});

test('an address that is not one is refused', async () => {
  const a = await deleteContactForApp(fakeD1(), { email: 'nope', actor: 'claude' });
  assert.equal(a.ok, false);
  assert.equal(a.error, 'invalid-email');
});
