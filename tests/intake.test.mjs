// One intake system for courses and retreats (migration 0115): the three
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

test('a course asks the shared core; a retreat asks everything still asked', () => {
  const course = stepsForKind('course').map((s) => s.key);
  const retreat = stepsForKind('retreat').map((s) => s.key);
  assert.deepEqual(retreat, STEPS.filter((s) => s.scope !== 'retired').map((s) => s.key));
  // Therapy and psychiatric care are two questions (8 Dec 2026); the old one is asked by none.
  for (const key of ['current_therapy', 'current_therapy_discipline', 'current_therapy_discussed']) {
    assert.ok(!course.includes(key) && !retreat.includes(key), `${key} is retired`);
  }
  assert.ok(!course.includes('prior_with_jacob') && retreat.includes('prior_with_jacob'));
  for (const key of ['full_name', 'email', 'phone', 'age', 'gender', 'therapist', 'therapist_discussed',
    'psychiatric_care', 'psychiatric_care_discussed', 'medication', 'dissociation', 'diagnoses', 'suicidality', 'support_network', 'consent']) {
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
    stepsForKind('course'),
  );
  assert.deepEqual(seed, { phone: '+32 1', medication: 'no', diagnoses: ['none'] });
  assert.deepEqual(seedFromEarlier('not json', stepsForKind('retreat')), {});
});

test('migration 0115: people, versions, classes mapped, nobody mailed again', () => {
  const db = fakeD1();
  const ins = db.sql.prepare(
    `INSERT INTO intake_submissions (id, event_code, locale, email, full_name, payload_json, classification, created_at)
     VALUES (?, 'r1', 'nl', ?, ?, ?, ?, ?)`,
  );
  ins.run('s1', 'Ann@X.test', 'Ann', '{"phone":"+32 1"}', 'VEILIG', '2026-01-01 10:00:00');
  ins.run('s2', 'ann@x.test ', 'Ann B', '{"phone":"+32 2"}', 'NEEDS A CALL', '2026-06-01 10:00:00');
  ins.run('s3', 'bob@x.test', 'Bob', '{}', 'FURTHER INVESTIGATION NEEDED', '2026-03-01 10:00:00');
  ins.run('s4', 'cy@x.test', 'Cy', '{}', null, '2026-03-02 10:00:00');
  db.sql.exec(migration('0115_intake_unified.sql'));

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
  db.sql.exec(migration('0115_intake_unified.sql'));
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
  db.sql.exec(migration('0115_intake_unified.sql'));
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
  db.sql.exec(migration('0115_intake_unified.sql'));
  addRow(db, { classification: 'SAFE' });
  assert.deepEqual(
    await sendIntakeEmails({ db, submissionId: 'n1', resendKey: undefined }),
    { assessor: 'skipped', confirmation: 'skipped' },
  );
  const r = db.sql.prepare(`SELECT assessor_emailed_at, confirmation_emailed_at FROM intake_submissions`).get();
  assert.equal(r.assessor_emailed_at, null);
  assert.equal(r.confirmation_emailed_at, null);
});

// ---------- Question flows per program, the weekly report (8 Dec 2026) ----------

const { validateFlow, flowSteps, builtInStepsFor, flowFromJson } = await import('../src/lib/intake/flows.ts');
const { weeklyReportDue, sendWeeklyIntakeReport } = await import('../src/lib/intake/weekly-report.ts');
const { intakeFlowsForApp, saveIntakeFlowForApp } = await import('../src/lib/app-bridge/intake-flows.ts');

const OWN = {
  why: 'Two questions for this retreat only.',
  questions: [
    { key: 'pregnant', type: 'radio', title: 'Are you pregnant?', required: true,
      options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] },
    { key: 'weeks', type: 'number', title: 'How many weeks?', showIf: { key: 'pregnant', valueIn: ['yes'] } },
  ],
};

test('a flow names built-in questions; the always-asked come back; follow-ups need their question', () => {
  const ok = validateFlow({ steps: ['phone', 'medication', 'medication_category'], extra: OWN });
  assert.ok(ok.ok);
  assert.deepEqual(ok.flow.steps, ['welcome', 'full_name', 'email', 'phone', 'medication', 'medication_category', 'consent']);
  assert.equal(ok.flow.extra.questions.length, 2);

  const bad = validateFlow({ steps: ['medication_category', 'nonsense'] });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.includes('nonsense')));
  assert.ok(bad.errors.some((e) => e.includes('follows "medication"')));
  assert.equal(validateFlow({ steps: ['phone'], extra: { questions: [] } }).ok, false); // own questions need a why
  assert.equal(flowFromJson('{"steps":["nonsense"]}'), null);
});

test('no flow = the kind default; own questions sit before "anything else"', () => {
  assert.deepEqual(builtInStepsFor('course', null).map((s) => s.key), stepsForKind('course').map((s) => s.key));
  const flow = validateFlow({ steps: ['phone', 'anything_else'], extra: OWN }).flow;
  const { steps, copy } = flowSteps('retreat', flow, {}, 'en');
  assert.deepEqual(steps.map((s) => s.key), [
    'welcome', 'full_name', 'email', 'phone', 'extra__intro', 'extra_pregnant', 'extra_weeks', 'anything_else', 'consent',
  ]);
  assert.equal(copy.extra_pregnant.title, 'Are you pregnant?');
  assert.deepEqual(steps.find((s) => s.key === 'extra_weeks').showIf, { stepKey: 'extra_pregnant', valueIn: ['yes'] });
});

test('the assessor reads the own questions', () => {
  const flow = validateFlow({ steps: ['phone'], extra: OWN }).flow;
  const msg = buildAssessorUserMessage({
    event: { code: 'x', kind: 'retreat', flow, label: { nl: 'R', en: 'R' }, flavour: 'f' },
    locale: 'en',
    answers: { full_name: 'A', extra_pregnant: 'yes', extra_weeks: '12' },
  });
  assert.match(msg, /Q: Are you pregnant\?\nA: Yes/);
  assert.match(msg, /Q: How many weeks\?\nA: 12/);
  assert.doesNotMatch(msg, /Q: .*slaap/i);
});

function flowsDb() {
  const db = fakeD1();
  db.sql.exec(migration('0115_intake_unified.sql'));
  db.sql.exec(migration('0116_intake_active_since.sql'));
  db.sql.exec(`ALTER TABLE intake_retreats ADD COLUMN product_id INTEGER;
    ALTER TABLE intake_retreats ADD COLUMN invite_locale TEXT NOT NULL DEFAULT 'nl';
    CREATE TABLE products (id INTEGER PRIMARY KEY, slug TEXT, name TEXT, type TEXT, active INTEGER DEFAULT 1);
    INSERT INTO products (id, slug, name, type) VALUES (1, 'svh-12week', '12-week course', 'course'),
      (2, 'dolphin-and-sound-2026', 'Dolphin & Sound', 'retreat'), (3, 'asj', 'Authentic Singing Journey', 'course');
    CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, registration_id INTEGER, kind TEXT, source TEXT,
      external_id TEXT, payload_json TEXT, created_at TEXT DEFAULT (datetime('now')));
    CREATE UNIQUE INDEX idx_events_external_id ON events(external_id) WHERE external_id IS NOT NULL;
    CREATE TABLE intake_invitations (id TEXT, token TEXT UNIQUE, retreat_slug TEXT, first_name TEXT, email TEXT,
      full_name TEXT, invitation_sent_at TEXT, submitted_at TEXT, created_at TEXT DEFAULT (datetime('now')),
      UNIQUE (retreat_slug, email));
    CREATE TABLE course_registrations (id INTEGER PRIMARY KEY, email TEXT, first_name TEXT, last_name TEXT,
      product_slug TEXT, status TEXT, created_at TEXT, paid_at TEXT);`);
  return db;
}

test("Claude's tools: every course and retreat, create, choose questions, no intake", async () => {
  const db = flowsDb();
  const logs = [];
  const log = async (p) => logs.push(p);
  let all = await intakeFlowsForApp({ DB: db });
  assert.ok(all.ok);
  assert.equal(all.programs.length, 3);
  assert.ok(all.programs.every((p) => p.flow === null)); // nothing has an intake yet
  assert.ok(all.questions.some((q) => q.key === 'sleep' && q.scope === 'retreat'));

  let r = await saveIntakeFlowForApp({ DB: db }, { actor: 't', action: 'create', productSlug: 'svh-12week' }, log);
  assert.deepEqual([r.ok, r.slug], [true, 'svh-12week']);
  r = await saveIntakeFlowForApp({ DB: db }, { actor: 't', action: 'save', slug: 'svh-12week', flow: { steps: ['nope'] } }, log);
  assert.equal(r.ok, false);
  assert.ok(r.errors[0].includes('nope'));
  r = await saveIntakeFlowForApp({ DB: db }, { actor: 't', action: 'save', slug: 'svh-12week', flow: { steps: ['phone', 'suicidality'], extra: OWN } }, log);
  assert.ok(r.ok);
  all = await intakeFlowsForApp({ DB: db });
  const course = all.programs.find((p) => p.program?.slug === 'svh-12week');
  assert.equal(course.flow.isDefault, false);
  assert.deepEqual(course.flow.steps.map((s) => s.key), ['full_name', 'email', 'phone', 'suicidality', 'consent']);
  assert.equal(course.program.kind, 'course');

  // A course's intake is made switched off, its questions ready to set.
  assert.equal(course.program.active, false);
  r = await saveIntakeFlowForApp({ DB: db }, { actor: 't', action: 'on', slug: 'svh-12week' }, log);
  assert.ok(r.ok);
  all = await intakeFlowsForApp({ DB: db });
  assert.equal(all.programs.find((p) => p.program?.slug === 'svh-12week').program.active, true);
  r = await saveIntakeFlowForApp({ DB: db }, { actor: 't', action: 'off', slug: 'svh-12week' }, log);
  assert.ok(r.ok);
  all = await intakeFlowsForApp({ DB: db });
  const off = all.programs.find((p) => p.program?.slug === 'svh-12week');
  assert.equal(off.program.active, false);
  assert.ok(off.flow); // its questions stay, ready for switching on again
  assert.equal(logs.length, 4); // create, save, on, off; the refused save is not logged
  assert.equal(JSON.stringify(all).includes('payload'), false); // never an answer
});

test('the weekly report: Mondays from 08:00 Brussels, once a week, no answers', async () => {
  assert.equal(weeklyReportDue(new Date('2026-12-14T06:30:00Z')).due, false); // Mon 07:30 Brussels
  assert.equal(weeklyReportDue(new Date('2026-12-14T07:00:00Z')).due, true); // Mon 08:00
  assert.equal(weeklyReportDue(new Date('2026-12-15T07:00:00Z')).due, false); // Tuesday
  assert.equal(weeklyReportDue(new Date('2026-06-15T06:00:00Z')).due, true); // Mon 08:00 summer time

  const db = flowsDb();
  db.sql.exec(`INSERT INTO intake_retreats (slug, name) VALUES ('d', 'Dolphin & Sound')`);
  const ins = db.sql.prepare(
    `INSERT INTO intake_submissions (id, event_code, locale, email, full_name, payload_json, classification, created_at)
     VALUES (?, 'd', 'en', ?, ?, '{"suicidality":"regular","secret":"DO-NOT-MAIL"}', ?, ?)`,
  );
  ins.run('a', 'a@x.test', 'Ann', 'RED FLAG', '2026-12-12 10:00:00');
  ins.run('b', 'b@x.test', 'Bo', 'SAFE', '2026-12-13 10:00:00');
  ins.run('c', 'c@x.test', 'Cy', null, '2026-11-01 10:00:00'); // old, never assessed
  ins.run('z', 'z@x.test', 'Zed', 'KEEP AN EYE', '2026-11-20 10:00:00'); // before the week
  db.sql.exec(`INSERT INTO intake_invitations (id, token, retreat_slug, email, invitation_sent_at, created_at)
    VALUES ('i1', 't1', 'd', 'w@x.test', '2026-12-01 09:00:00', '2026-12-01 09:00:00'),
           ('i2', 't2', 'd', 'v@x.test', NULL, '2026-12-01 09:00:00')`); // i2: pasted, never sent: not counted

  const sent = [];
  const send = async (m) => (sent.push(m), { ok: true });
  const now = new Date('2026-12-14T07:05:00Z');
  assert.equal(await sendWeeklyIntakeReport({ db, resendKey: 'k', now, send }), 'sent');
  assert.equal(await sendWeeklyIntakeReport({ db, resendKey: 'k', now, send }), 'already');
  assert.equal(sent.length, 1);
  const m = sent[0];
  assert.equal(m.subject, 'Intakes this week: 2 new, 1 RED FLAG');
  assert.ok(m.text.indexOf('RED FLAG') < m.text.indexOf('SAFE'));
  assert.match(m.text, /Ann · Dolphin & Sound/);
  assert.match(m.text, /Older intakes still without an assessment\n- Cy/);
  assert.match(m.text, /Dolphin & Sound: 1/);
  assert.doesNotMatch(m.text, /Zed/);
  assert.doesNotMatch(m.text + m.html, /DO-NOT-MAIL|regular/);
});

const { carriedKeys } = await import('../src/lib/intake/record.ts');
const { intakeCardsFor } = await import('../src/lib/intake/course-card.ts');
const { setIntakeActive, createIntakeForProduct } = await import('../src/lib/intake/flows-db.ts');

test('the upgrade asks only what is new: answers of the last year carried over', () => {
  const ok = validateFlow({ steps: ['phone'], onlyNew: true });
  assert.ok(ok.ok && ok.flow.onlyNew === true);
  assert.equal(validateFlow({ steps: ['phone'], onlyNew: 'yes' }).ok, false);
  assert.equal('onlyNew' in validateFlow({ steps: ['phone'] }).flow, false);

  const seed = { phone: '1', medication: 'no', anything_else: 'x' };
  const now = new Date('2026-12-08T10:00:00Z');
  assert.deepEqual(carriedKeys(seed, '2026-09-01 10:00:00', true, 365, now), ['phone', 'medication']);
  assert.deepEqual(carriedKeys(seed, '2025-11-01 10:00:00', true, 365, now), []); // more than a year
  assert.deepEqual(carriedKeys(seed, '2026-09-01 10:00:00', false, 365, now), []); // the flow asks it all
  assert.deepEqual(carriedKeys(seed, null, true, 365, now), []);

  const msg = buildAssessorUserMessage({
    event: { kind: 'course', label: { nl: 'Cert', en: 'Cert' }, flavour: 'x', flow: { steps: ['phone'], extra: null, onlyNew: true } },
    locale: 'en',
    answers: { full_name: 'A', email: 'a@x.test', phone: '1', _carried: ['phone'] },
  });
  assert.match(msg, /\(eerdere intake\)\nA: 1/);
});

test('the card in the app: only new students, one invitation, gone once sent', async () => {
  const db = flowsDb();
  db.sql.exec(`INSERT INTO products (id, slug, name, type) VALUES (4, 'cc-cert', 'Certification course', 'course')`);
  assert.deepEqual(await createIntakeForProduct(db, 4), { ok: true, slug: 'cc-cert' });
  const cr = db.sql.prepare(`INSERT INTO course_registrations (email, first_name, last_name, product_slug, status, created_at, paid_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  cr.run('Old@x.test', 'Old', 'One', 'cc-cert', 'paid', '2026-01-01 10:00:00', '2026-01-01 10:00:00');
  assert.deepEqual(await intakeCardsFor(db, ['old@x.test']), []); // off: nobody

  assert.ok(await setIntakeActive(db, 'cc-cert', true));
  const since = db.sql.prepare(`SELECT active_since FROM intake_retreats WHERE slug = 'cc-cert'`).get().active_since;
  assert.ok(since);
  cr.run('New@x.test', 'New', 'Student', 'cc-cert', 'paid', '2099-01-01 10:00:00', '2099-01-01 10:00:00');
  cr.run('pend@x.test', 'P', null, 'cc-cert', 'pending', '2099-01-01 10:00:00', null);

  assert.deepEqual(await intakeCardsFor(db, ['old@x.test']), []); // had the course before: never a card
  assert.deepEqual(await intakeCardsFor(db, ['pend@x.test']), []); // not paid
  const [card] = await intakeCardsFor(db, ['new@x.test', 'other@x.test']);
  assert.equal(card.productSlug, 'cc-cert');
  assert.match(card.link, /^https:\/\/songdance\.co\/intake\?inv=[^&]+&taal=en$/);
  const again = await intakeCardsFor(db, ['new@x.test']);
  assert.equal(again[0].link, card.link); // the same invitation, never a second
  const inv = db.sql.prepare(`SELECT full_name, invitation_sent_at FROM intake_invitations`).all();
  assert.deepEqual(inv.map((r) => [r.full_name, r.invitation_sent_at]), [['New Student', null]]); // never emailed

  assert.ok(await setIntakeActive(db, 'cc-cert', true)); // switching on again keeps the first moment
  assert.equal(db.sql.prepare(`SELECT active_since FROM intake_retreats WHERE slug = 'cc-cert'`).get().active_since, since);

  db.sql.exec(`INSERT INTO intake_submissions (id, event_code, locale, email, full_name, payload_json) VALUES ('s1', 'cc-cert', 'en', 'new@x.test', 'New', '{}')`);
  assert.deepEqual(await intakeCardsFor(db, ['new@x.test']), []); // sent: the card goes
  assert.ok(await setIntakeActive(db, 'cc-cert', false));
  assert.equal(db.sql.prepare(`SELECT active_since FROM intake_retreats WHERE slug = 'cc-cert'`).get().active_since, null);
});
