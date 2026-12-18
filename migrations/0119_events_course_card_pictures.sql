-- Events grid: new main pictures for the two course cards (Jacob, 18 Dec 2026).
--
--   1. 12-Week Course: the old picture (a woman sounding in lantern light,
--      one of the "svhgpt" set) reads as AI-made. Replaced by a pencil and
--      watercolour drawing of the same moment, in the style of the landing
--      pages' new pictures (the "Masterclass ad visual references" board).
--   2. Certification Course: its picture was a photo of a retreat hall, which
--      reads as an in-person event on an online training. Replaced by a
--      drawing of two people, one sounding and one holding space.
--
-- Both files ship with the site (public/images/sound-art/); an image_key that
-- starts with "/" is served as that path (src/lib/events/db.ts).
--
-- The 12-Week Course card also gets a summary that says what the practice is
-- (Jacob, the same evening: "it doesn't say anything what the practice is.
-- 12-week course of what?"). It read "Twelve weeks to learn the practice
-- properly, in your own time, with live Q&A."
--
-- Idempotent UPDATE by id on the GRID rows only (table `calendar_events`),
-- safe to re-run like the event-grid migrations before it.

UPDATE calendar_events
   SET image_key = '/images/sound-art/course-12-week-1600.webp', updated_at = datetime('now')
 WHERE id = 'svh-12-week';

UPDATE calendar_events
   SET image_key = '/images/sound-art/course-certification-1600.webp', updated_at = datetime('now')
 WHERE id = 'certification-course';

UPDATE calendar_events
   SET summary = 'Learn Somatic Vocal Healing: giving voice to what you feel with one honest tone, not singing, to meet what words don''t reach. Twelve weeks, in your own time, with live Q&A.',
       updated_at = datetime('now')
 WHERE id = 'svh-12-week';
