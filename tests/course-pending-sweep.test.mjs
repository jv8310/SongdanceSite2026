// expireStaleCoursePendings (src/lib/courses/db.ts): an abandoned checkout is
// swept to 'expired' after 15 minutes, but a payment plan whose checkout went
// through (subscription attached, a SEPA debit still clearing) stays pending.

import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { expireStaleCoursePendings } from '../src/lib/courses/db.ts';

function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE course_registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      installments_total INTEGER NOT NULL DEFAULT 1,
      installments_paid INTEGER NOT NULL DEFAULT 0,
      access_starts_at TEXT, subscription_status TEXT, stripe_subscription_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
  `);
  const stmt = (query, params = []) => ({
    bind: (...p) => stmt(query, p),
    run: async () => ({ meta: { changes: Number(sql.prepare(query).run(...params).changes) } }),
    first: async () => sql.prepare(query).get(...params) ?? null,
  });
  return { sql, prepare: (q) => stmt(q) };
}

const add = (db, row) =>
  db.sql
    .prepare(
      `INSERT INTO course_registrations
         (email, status, installments_total, installments_paid, access_starts_at,
          subscription_status, stripe_subscription_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', ?))`,
    )
    .run(
      row.email, row.status ?? 'pending', row.total ?? 1, row.paid ?? 0,
      row.startsAt ?? null, row.subStatus ?? null, row.subId ?? null, row.age ?? '-1 hour',
    );

const statusOf = (db, email) =>
  db.sql.prepare('SELECT status FROM course_registrations WHERE email = ?').get(email).status;

test('an abandoned checkout older than 15 minutes expires', async () => {
  const db = fakeD1();
  add(db, { email: 'gone@example.com', total: 6 });
  await expireStaleCoursePendings(db);
  assert.equal(statusOf(db, 'gone@example.com'), 'expired');
});

test('a fresh checkout is left alone', async () => {
  const db = fakeD1();
  add(db, { email: 'fresh@example.com', age: '-5 minutes' });
  await expireStaleCoursePendings(db);
  assert.equal(statusOf(db, 'fresh@example.com'), 'pending');
});

test('a plan with its subscription attached (SEPA clearing) stays pending', async () => {
  const db = fakeD1();
  add(db, { email: 'sepa@example.com', total: 6, subId: 'sub_test', subStatus: 'incomplete', age: '-9 days' });
  await expireStaleCoursePendings(db);
  assert.equal(statusOf(db, 'sepa@example.com'), 'pending');
});

test('a scheduled monthly live pass still stays pending', async () => {
  const db = fakeD1();
  add(db, { email: 'monthly@example.com', total: 0, startsAt: '2026-12-20', subStatus: 'trialing' });
  await expireStaleCoursePendings(db);
  assert.equal(statusOf(db, 'monthly@example.com'), 'pending');
});

test('paid rows are never touched', async () => {
  const db = fakeD1();
  add(db, { email: 'paid@example.com', status: 'paid' });
  await expireStaleCoursePendings(db);
  assert.equal(statusOf(db, 'paid@example.com'), 'paid');
});
