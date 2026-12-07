// One intake system for courses and retreats (migration 0114): the three
// classifications, the course's core questions, the person record and the
// emails sent exactly once. Run with `npm test` (Node reads the TypeScript
// directly, type stripping, Node 22.18 or later).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'node:module';

// The intake modules import their neighbours without an extension.
register('./support/ts-resolve.mjs', import.meta.url);
const { normalizeClassification, parseClassification } = await import('../src/lib/intake/system-prompt.ts');
const { STEPS, stepsForKind } = await import('../src/lib/intake/steps.ts');
const { seedFromEarlier, upsertIntakePerson, latestSubmissionOf } = await import('../src/lib/intake/record.ts');
const { sendIntakeEmails } = await import('../src/lib/intake/notify.ts');
const { buildAssessorUserMessage } = await import('../src/lib/intake/assess.ts');

const migration = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8');

function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(migration('0017_intake_submissions.sql'));
  sql.exec(migration('0018_intake_retreats.sql'));
  const stmt = (query, params = []) => ({
    bind: (...p) => stmt(query, p),
    run: async () => {
      const r = sql.prepare(query).run(...params);
      return { meta: { changes: Number(r.changes) } };
    },
    first: async () => sql.prepare(query).get(...params) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...params) }),
  });
  return { sql, prepare: (q) => stmt(q) };
}

test('three classifications; the old four read as their new one', () => {
  assert.equal(normalizeClassification('SAFE'), 'SAFE');
  assert.equal(normalizeClassification('keep an eye'), 'KEEP AN EYE');
  assert.equal(normalizeClassification('RED FLAG'), 'RED FLAG');
  assert.equal(normalizeClassification('VEILIG'), 'SAFE');
  assert.equal(normalizeClassification('NEEDS A CALL'), 'KEEP AN EYE');
  assert.equal(normalizeClassification('FURTHER INVESTIGATION NEEDED'), 'KEEP AN EYE');
  assert.equal(normalizeClassification('MAYBE'), null);
  assert.equal(normalizeClassification(null), null);
  assert.equal(parseClassification('## Assessment: KEEP AN EYE\n\nrest'), 'KEEP AN EYE');
  assert.equal(parseClassification('## Assessment: NEEDS A CALL'), 'KEEP AN EYE');
  assert.equal(parseClassification('no heading'), null);
});

test('a course asks the shared core; a retreat asks everything', () => {
  const course = stepsForKind('course').map((s) => s.key);
  const retreat = stepsForKind('retreat').map((s) => s.key);
  assert.deepEqual(retreat, STEPS.map((s) => s.key));
  for (const key of ['full_name', 'email', 'phone', 'current_therapy', 'current_therapy_discussed',
    'medication', 'dissociation', 'diagnoses', 'suicidality', 'support_network', 'consent']) {
    assert.ok(course.includes(key), `course asks ${key}`);
  }
  for (const key of ['sleep', 'energy', 'substances', 'trauma_history', 'medication_category',
    'experiential_modalities', 'self_regulation', 'physical_notes']) {
    assert.ok(!course.includes(key), `course leaves ${key} to the retreat`);
    assert.ok(retreat.includes(key));
  }
  // Every follow-up a course asks depends on a question the course asks too.
  for (const s of stepsForKind('course')) {
    if (s.showIf) assert.ok(course.includes(s.showIf.stepKey), `${s.key} follows ${s.showIf.stepKey}`);
  }
});

test('the assessor is told whether it reads a course or a retreat intake', () => {
  const msg = buildAssessorUserMessage({
    event: { code: 'x', kind: 'course', label: { nl: 'De cursus', en: 'The course' }, flavour: 'f' },
    locale: 'en',
    answers: { full_name: 'A', sleep: 'poor' },
  });
  assert.match(msg, /^Soort intake: CURSUS/);
  assert.doesNotMatch(msg, /slaap/i);
});

test('earlier answers come back for review, never the agreements or the address', () => {
  const seed = seedFromEarlier(
    JSON.stringify({
      full_name: 'A', email: 'a@x.test', phone: '+32 1', sleep: 'poor', medication: 'no',
      diagnoses: ['none'], consent: { consent_not_therapy: true }, life_event_detail: '',
    }),
    'course',
  );
  assert.deepEqual(seed, { phone: '+32 1', medication: 'no', diagnoses: ['none'] });
  assert.deepEqual(seedFromEarlier('not json', 'retreat'), {});
});

test('migration 0114: people, versions, classes mapped, nobody mailed again', () => {
  const db = fakeD1();
  const ins = db.sql.prepare(
    `INSERT INTO intake_submissions (id, event_code, locale, email, full_name, payload_json, classification, created_at)
     VALUES (?, 'r1', 'nl', ?, ?, ?, ?, ?)`,
  );
  ins.run('s1', 'Ann@X.test', 'Ann', '{"phone":"+32 1"}', 'VEILIG', '2026-01-01 10:00:00');
  ins.run('s2', 'ann@x.test ', 'Ann B', '{"phone":"+32 2"}', 'NEEDS A CALL', '2026-06-01 10:00:00');
  ins.run('s3', 'bob@x.test', 'Bob', '{}', 'FURTHER INVESTIGATION NEEDED', '2026-03-01 10:00:00');
  ins.run('s4', 'cy@x.test', 'Cy', '{}', null, '2026-03-02 10:00:00');
  db.sql.exec(migration('0114_intake_unified.sql'));

  const people = db.sql.prepare(`SELECT email, full_name, phone FROM intake_people ORDER BY email`).all();
  assert.deepEqual(people.map((p) => ({ ...p })), [
    { email: 'ann@x.test', full_name: 'Ann B', phone: '+32 2' },
    { email: 'bob@x.test', full_name: 'Bob', phone: null },
    { email: 'cy@x.test', full_name: 'Cy', phone: null },
  ]);
  const rows = Object.fromEntries(
    db.sql.prepare(`SELECT * FROM intake_submissions`).all().map((r) => [r.id, r]),
  );
  assert.equal(rows.s1.person_id, rows.s2.person_id);
  assert.equal(rows.s2.previous_id, 's1');
  assert.equal(rows.s1.previous_id, null);
  assert.equal(rows.s1.classification, 'SAFE');
  assert.equal(rows.s2.classification, 'KEEP AN EYE');
  assert.equal(rows.s2.classification_original, 'NEEDS A CALL');
  assert.equal(rows.s3.classification, 'KEEP AN EYE');
  assert.equal(rows.s4.classification, null);
  for (const r of Object.values(rows)) {
    assert.ok(r.assessor_emailed_at && r.confirmation_emailed_at, `${r.id} counts as mailed`);
    assert.equal(r.kind, 'retreat');
  }
  const retreatKind = db.sql.prepare(`SELECT kind FROM intake_retreats LIMIT 1`).all();
  assert.deepEqual(retreatKind, []);
});

test('a returning person is one record with a new version', async () => {
  const db = fakeD1();
  db.sql.exec(migration('0114_intake_unified.sql'));
  const p1 = await upsertIntakePerson(db, { email: 'Dee@X.test', fullName: 'Dee', phone: null, locale: 'en' });
  const p2 = await upsertIntakePerson(db, { email: 'dee@x.test', fullName: null, phone: '+1', locale: 'nl' });
  assert.equal(p1, p2);
  const person = db.sql.prepare(`SELECT * FROM intake_people`).get();
  assert.equal(person.full_name, 'Dee');
  assert.equal(person.phone, '+1');
  assert.equal(await latestSubmissionOf(db, p1), null);
});

function addRow(db, over = {}) {
  const row = {
    id: 'n1', event_code: 'r1', locale: 'en', email: 'eve@x.test', full_name: 'Eve',
    payload_json: '{"full_name":"Eve"}', assessment_md: null, classification: null,
    assessment_error: null, kind: 'course', ...over,
  };
  db.sql.prepare(
    `INSERT INTO intake_submissions (id, event_code, locale, email, full_name, payload_json,
       assessment_md, classification, assessment_error, kind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(row.id, row.event_code, row.locale, row.email, row.full_name, row.payload_json,
    row.assessment_md, row.classification, row.assessment_error, row.kind);
}

test('the emails go once; a failed send is tried again; a later RED FLAG is mailed', async () => {
  const db = fakeD1();
  db.sql.exec(migration('0114_intake_unified.sql'));
  addRow(db, { assessment_error: 'timeout' });
  const sent = [];
  let fail = false;
  const send = async (m) => {
    if (fail) return { ok: false, error: 'down' };
    sent.push(m);
    return { ok: true };
  };
  const go = () => sendIntakeEmails({ db, submissionId: 'n1', resendKey: 'k', send });

  // Assessment failed: Jacob hears without a class, Eve gets "Arrived".
  assert.deepEqual(await go(), { assessor: 'sent', confirmation: 'sent' });
  assert.equal(sent.length, 2);
  assert.match(sent[0].subject, /GEEN ASSESSMENT/);
  assert.match(sent[1].text, /glad you're with us/);

  // Nothing new: nothing sent.
  assert.deepEqual(await go(), { assessor: 'already', confirmation: 'already' });
  assert.equal(sent.length, 2);

  // The catch-up classifies it as a red flag: Jacob hears once more, Eve doesn't.
  db.sql.prepare(`UPDATE intake_submissions SET classification = 'RED FLAG', assessment_md = '## Assessment: RED FLAG' WHERE id = 'n1'`).run();
  fail = true;
  assert.deepEqual(await go(), { assessor: 'failed', confirmation: 'already' });
  fail = false;
  assert.deepEqual(await go(), { assessor: 'sent', confirmation: 'already' });
  assert.equal(sent.length, 3);
  assert.match(sent[2].subject, /\[RED FLAG\]/);
  assert.deepEqual(await go(), { assessor: 'already', confirmation: 'already' });
});

test('without a mail key nothing is claimed', async () => {
  const db = fakeD1();
  db.sql.exec(migration('0114_intake_unified.sql'));
  addRow(db, { classification: 'SAFE' });
  assert.deepEqual(
    await sendIntakeEmails({ db, submissionId: 'n1', resendKey: undefined }),
    { assessor: 'skipped', confirmation: 'skipped' },
  );
  const r = db.sql.prepare(`SELECT assessor_emailed_at, confirmation_emailed_at FROM intake_submissions`).get();
  assert.equal(r.assessor_emailed_at, null);
  assert.equal(r.confirmation_emailed_at, null);
});
