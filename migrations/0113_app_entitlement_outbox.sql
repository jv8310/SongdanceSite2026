-- Change feed for the member app's entitlement sync.
--
-- WHY. The app (app.songdance.co) materialises who may see what from these
-- order rows, and it has to notice a refund, a stopped plan or a cancelled
-- subscription within minutes. course_registrations has no updated_at, so the
-- only alternative is polling every row for every member on a timer — the
-- exact full-scan pattern that put D1 rows-read "into the billions per day"
-- before migration 0081. Instead the database itself records every change that
-- could move an entitlement, as one small row here, and the app's Worker drains
-- `WHERE id > <cursor>` and re-derives only the emails it names (every 5 minutes).
--
-- Triggers rather than code because every path that changes an order — the
-- Stripe webhook, the PayPal webhook and return handler, both hourly
-- reconciles, the admin refund/cancel/mark-paid endpoints, the manual-order
-- flow, a wrangler d1 execute by hand — goes through an UPDATE on these tables,
-- and none of them has to remember to notify anyone.
--
-- What a row means: "something about this source row changed; re-read it". It
-- carries no payload — the app reads the row back through the existing
-- lower(email) index (0081) — so the feed can never disagree with the table.
-- `email` is lowercased here so the drain never has to normalise; the source
-- rows keep the email as the buyer typed it.
--
-- Ordering of this file: it references activated_at (migration 0111), paid_through (0090) and
-- installment_lapse_at (0112) in its column lists, so it must
-- run after both — a trigger on a column that does not exist fails at CREATE.
--
-- The app owns this table (app_ prefix, like every table the app creates) but
-- it lives in the site's migration history because the triggers must be
-- created against the site's tables. The app may prune rows older than its
-- cursor; the site never reads it.

CREATE TABLE IF NOT EXISTS app_entitlement_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  source     TEXT    NOT NULL CHECK (source IN ('course_registrations', 'workshop_registrations')),
  source_id  INTEGER NOT NULL,                       -- id in the source table (may no longer exist: see the DELETE triggers)
  email      TEXT    NOT NULL,                       -- lower(email) of the source row
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- The drain reads by id, and `id` is an INTEGER PRIMARY KEY — SQLite's rowid,
-- i.e. the table's own b-tree — so `WHERE id > ?` is already the fastest
-- possible scan and a second index on it would only add a write per row. The
-- per-email index serves the sign-in resync ("anything new for this address
-- since my cursor?").
CREATE INDEX IF NOT EXISTS idx_app_entitlement_events_email
  ON app_entitlement_events(email, id);

-- ── course_registrations ─────────────────────────────────────────────────────
-- Every column whose change can move an entitlement: the coarse status, the
-- mirrored subscription state, the money timestamps, an admin-scheduled stop,
-- the activation date, the product, the email (a linked-email change re-routes
-- the whole order), the installment counter (a stopped plan restored by a late
-- cycle), the paid period end, and the grace day 0.

CREATE TRIGGER IF NOT EXISTS trg_app_ent_course_insert
AFTER INSERT ON course_registrations
BEGIN
  INSERT INTO app_entitlement_events (source, source_id, email)
  VALUES ('course_registrations', NEW.id, lower(NEW.email));
END;

CREATE TRIGGER IF NOT EXISTS trg_app_ent_course_update
AFTER UPDATE OF status, subscription_status, paid_at, cancelled_at, refunded_at,
                refunded_amount_cents, cancel_after_installment, activated_at,
                product_slug, email, installments_paid, paid_through,
                installment_lapse_at
ON course_registrations
BEGIN
  INSERT INTO app_entitlement_events (source, source_id, email)
  VALUES ('course_registrations', NEW.id, lower(NEW.email));
END;

-- An email change also has to reach the address the order LEFT, or its old
-- entitlements would linger under the previous email. One extra row, only when
-- the address actually changed (a same-case rewrite is not a move).
CREATE TRIGGER IF NOT EXISTS trg_app_ent_course_email_moved
AFTER UPDATE OF email ON course_registrations
WHEN lower(OLD.email) <> lower(NEW.email)
BEGIN
  INSERT INTO app_entitlement_events (source, source_id, email)
  VALUES ('course_registrations', NEW.id, lower(OLD.email));
END;

-- A deleted row (the admin's "Remove" on a never-started plan, dismiss-plan.ts)
-- must reach the app too, so a materialised row can never outlive its source.
-- The drain finds nothing under that id and treats it as revoked.
CREATE TRIGGER IF NOT EXISTS trg_app_ent_course_delete
AFTER DELETE ON course_registrations
BEGIN
  INSERT INTO app_entitlement_events (source, source_id, email)
  VALUES ('course_registrations', OLD.id, lower(OLD.email));
END;

-- ── workshop_registrations ───────────────────────────────────────────────────
-- Courses are also sold through the workshop engine (workshop_purchases joined
-- to this table, product_type = 'course'): a refund or chargeback there flips
-- payment_status, and that is the only column an entitlement hangs on. No
-- INSERT trigger: a fresh registration is 'prepared' and grants nothing until
-- its payment_status changes, which the UPDATE trigger sees.

CREATE TRIGGER IF NOT EXISTS trg_app_ent_workshop_update
AFTER UPDATE OF payment_status, email ON workshop_registrations
BEGIN
  INSERT INTO app_entitlement_events (source, source_id, email)
  VALUES ('workshop_registrations', NEW.id, lower(NEW.email));
END;

CREATE TRIGGER IF NOT EXISTS trg_app_ent_workshop_email_moved
AFTER UPDATE OF email ON workshop_registrations
WHEN lower(OLD.email) <> lower(NEW.email)
BEGIN
  INSERT INTO app_entitlement_events (source, source_id, email)
  VALUES ('workshop_registrations', NEW.id, lower(OLD.email));
END;

CREATE TRIGGER IF NOT EXISTS trg_app_ent_workshop_delete
AFTER DELETE ON workshop_registrations
BEGIN
  INSERT INTO app_entitlement_events (source, source_id, email)
  VALUES ('workshop_registrations', OLD.id, lower(OLD.email));
END;
