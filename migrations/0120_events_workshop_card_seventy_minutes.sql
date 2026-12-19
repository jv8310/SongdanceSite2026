-- Events grid: the workshop's card said "One hour, live, online" (18 Dec 2026).
--
-- The workshop is seventy minutes (the homepage, the workshop page and the
-- checkout all say so; the calendar's card was written when it was an hour).
-- Only the first words change.
--
-- Idempotent UPDATE by id on the GRID row only (table `calendar_events`), and
-- only while the summary is still the old one, so a card edited by hand in
-- the admin is left alone.

UPDATE calendar_events
   SET summary = 'Seventy minutes, live, online. You don''t watch — you sound. The simplest way to feel what this is.',
       updated_at = datetime('now')
 WHERE id = 'vocal-healing-session'
   AND summary LIKE 'One hour, live, online.%';
