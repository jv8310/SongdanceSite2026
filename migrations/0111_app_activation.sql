-- The certification's activation date, stored on the order row.
--
-- The member app (app.songdance.co) derives every access window from dates on
-- the site's order rows: the 12-week window runs from `paid_at`; the
-- certification's 9 months run from the moment the certification was ACTIVATED,
-- which is the paid date only when the buyer chose "activate now" at checkout.
-- A buyer who chose "wait" (mid-12-week, or a bundle walked slowly) activates
-- later — and until now that moment lived only in Drip: paid-handler.ts writes
-- `prod_SVH_week = "Ended since <paid day>"` for 'now', and activate-now.ts
-- writes the bare value "12" for 'wait', which carries no date at all. The row
-- itself only ever held `activate_choice` ('now' | 'wait' | NULL).
--
-- From here on the activation is a stored event on the row:
--   • activate_choice = 'now'  → paid-handler.ts stamps activated_at = paid_at
--     at the first payment (idempotent, so a re-fired Drip push never moves it);
--   • activate_choice = 'wait' → /api/courses/activate-now stamps the caller's
--     latest paid cc-cert / cc-bundle row with the moment they pressed the
--     button (it keeps its Drip write, so the current automations still run);
--   • the app's own "Start your 9 months" button, an admin-set date, or the
--     automatic activation 84 days after purchase are written by the app's
--     Worker into this same column (see docs/app-integration.md).
--
-- NULL means "certification not yet activated": materials only, and the app
-- shows the activation card once the buyer's 12 weeks end.
ALTER TABLE course_registrations ADD COLUMN activated_at TEXT;

-- One-shot backfill, 'now' buyers: the certification started at payment. Only
-- rows that actually paid (a pending/expired/refunded row grants nothing, so it
-- gets no activation either).
UPDATE course_registrations
   SET activated_at = paid_at
 WHERE activated_at IS NULL
   AND activate_choice = 'now'
   AND status IN ('paid', 'cancelled')
   AND paid_at IS NOT NULL;

-- One-shot backfill, 'wait' buyers who pressed "activate now" on the site: the
-- events log holds one `course.cert.activated_early` row per press, with the
-- (already lowercased) email in its payload. Take the earliest press at or
-- after the purchase — a press can never precede the row it activates, and a
-- second press for the same person changes nothing.
--
-- json_extract() throws on malformed JSON and SQLite does not promise
-- short-circuit evaluation of AND, so the parse is wrapped in a CASE (which IS
-- lazy) behind json_valid(); every row of this kind was written by
-- JSON.stringify, but a single stray row must not abort the migration.
UPDATE course_registrations
   SET activated_at = (
         SELECT MIN(e.created_at)
           FROM events e
          WHERE e.kind = 'course.cert.activated_early'
            AND lower(CASE WHEN json_valid(e.payload_json)
                           THEN json_extract(e.payload_json, '$.email') END)
                = lower(course_registrations.email)
            AND e.created_at >= COALESCE(course_registrations.paid_at,
                                         course_registrations.created_at)
       )
 WHERE activated_at IS NULL
   AND activate_choice = 'wait'
   AND status IN ('paid', 'cancelled')
   AND EXISTS (
         SELECT 1
           FROM events e
          WHERE e.kind = 'course.cert.activated_early'
            AND lower(CASE WHEN json_valid(e.payload_json)
                           THEN json_extract(e.payload_json, '$.email') END)
                = lower(course_registrations.email)
            AND e.created_at >= COALESCE(course_registrations.paid_at,
                                         course_registrations.created_at)
       );
