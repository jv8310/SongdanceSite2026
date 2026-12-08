-- "Unsubscribe from emails about this course" (December 2026).
--
-- A broadcast may name one topic (src/lib/email/topics.ts: forgiveness-course,
-- workshops, 12-week, …). Someone who stops the emails about that topic gets a
-- row here and is left out of every later broadcast with the same topic, while
-- the rest of Songdance's email still reaches them. Unsubscribing from all
-- email stays the global email_suppressions list.

ALTER TABLE broadcasts ADD COLUMN topic TEXT;

CREATE TABLE IF NOT EXISTS email_topic_suppressions (
  email      TEXT NOT NULL,              -- lowercased
  topic      TEXT NOT NULL,              -- a key from EMAIL_TOPICS
  source     TEXT,                       -- link | admin | …
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (email, topic)
);

CREATE INDEX IF NOT EXISTS idx_email_topic_suppressions_topic
  ON email_topic_suppressions(topic);

-- The click → purchase report (src/lib/email/attribution.ts) reads every click
-- in a window by its first click as well as its last.
CREATE INDEX IF NOT EXISTS idx_email_sends_first_clicked
  ON email_sends(first_clicked_at) WHERE first_clicked_at IS NOT NULL;
