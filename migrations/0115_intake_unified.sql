-- One intake system for courses and retreats (Jacob, 7 December 2026).
--
-- 1. An intake program (`intake_retreats`, the table keeps its name) is now a
--    course or a retreat. A course asks the shared core of the questions; a
--    retreat asks the core plus its own, longer part (steps.ts, `scope`).
-- 2. One record per person (`intake_people`), keyed by the lower-cased email
--    address. Every intake a person sends is a new version beside the old
--    ones (`previous_id`), so a returning guest reviews what they said last
--    time and the admin sees what changed.
-- 3. Three classifications, no more: SAFE, KEEP AN EYE, RED FLAG. The old
--    four are mapped (VEILIG -> SAFE; NEEDS A CALL and FURTHER INVESTIGATION
--    NEEDED -> KEEP AN EYE); what was stored before is kept in
--    `classification_original`.
-- 4. The emails after an intake are sent exactly once, from wherever the
--    assessment finishes (the submit or the hourly catch-up). Existing rows
--    are marked as already sent so nobody is mailed again.
--
-- 5. Each program can choose its questions and add its own (`flow_json`).
--
-- Health answers stay in `intake_submissions.payload_json` only. The person
-- record holds name, phone and language, nothing about health.

ALTER TABLE intake_retreats
  ADD COLUMN kind TEXT NOT NULL DEFAULT 'retreat' CHECK (kind IN ('retreat', 'course'));

-- The program's own choice of questions (flows.ts, 8 Dec 2026): JSON
-- { steps: [built-in keys], extra: { why, questions } }. NULL = the kind's
-- default (a course the shared core, a retreat every question).
ALTER TABLE intake_retreats ADD COLUMN flow_json TEXT;
ALTER TABLE intake_retreats ADD COLUMN flow_updated_at TEXT;

CREATE TABLE intake_people (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL UNIQUE,          -- lower-cased, trimmed
  full_name   TEXT,
  phone       TEXT,
  locale      TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE intake_submissions ADD COLUMN person_id TEXT;
ALTER TABLE intake_submissions ADD COLUMN kind TEXT NOT NULL DEFAULT 'retreat';
ALTER TABLE intake_submissions ADD COLUMN previous_id TEXT;
ALTER TABLE intake_submissions ADD COLUMN classification_original TEXT;
ALTER TABLE intake_submissions ADD COLUMN assessor_emailed_at TEXT;
ALTER TABLE intake_submissions ADD COLUMN assessor_emailed_class TEXT;
ALTER TABLE intake_submissions ADD COLUMN confirmation_emailed_at TEXT;

CREATE INDEX idx_intake_submissions_person ON intake_submissions(person_id);

-- People from the intakes already in, with the name and phone of their latest.
INSERT OR IGNORE INTO intake_people (id, email, full_name, phone, locale, created_at)
SELECT lower(hex(randomblob(16))),
       lower(trim(s.email)),
       s.full_name,
       json_extract(s.payload_json, '$.phone'),
       s.locale,
       s.created_at
  FROM intake_submissions s
 WHERE s.id = (
   SELECT s2.id FROM intake_submissions s2
    WHERE lower(trim(s2.email)) = lower(trim(s.email))
    ORDER BY s2.created_at DESC, s2.id DESC
    LIMIT 1
 );

UPDATE intake_submissions
   SET person_id = (SELECT p.id FROM intake_people p WHERE p.email = lower(trim(intake_submissions.email)));

-- Each earlier intake of the same person becomes the previous version.
UPDATE intake_submissions
   SET previous_id = (
     SELECT p.id FROM intake_submissions p
      WHERE p.person_id = intake_submissions.person_id
        AND (p.created_at < intake_submissions.created_at
             OR (p.created_at = intake_submissions.created_at AND p.id < intake_submissions.id))
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT 1
   );

UPDATE intake_submissions
   SET classification_original = classification
 WHERE classification IS NOT NULL;

UPDATE intake_submissions SET classification = 'SAFE' WHERE classification = 'VEILIG';
UPDATE intake_submissions SET classification = 'KEEP AN EYE'
 WHERE classification IN ('NEEDS A CALL', 'FURTHER INVESTIGATION NEEDED');

UPDATE intake_submissions
   SET assessor_emailed_at = created_at,
       assessor_emailed_class = classification,
       confirmation_emailed_at = created_at;
