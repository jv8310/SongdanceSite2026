-- The Forgiveness Course card on the /events grid: self-paced since the live
-- run of 6–16 December 2026 ended (Jacob, 30 December 2026: "€119, course only").
-- No dates any more (the grid then says "Start anytime" and the card never
-- counts as past), and a summary that says the practice first, the format second.
--
-- Matches the card by its page as well as its seeded id, as 0094 did. Idempotent;
-- hide it again from /admin/events at any time.

UPDATE calendar_events
   SET start_date = NULL,
       end_date   = NULL,
       ongoing    = 0,
       location   = 'Online, self-paced',
       price      = '€119',
       status     = 'open',
       summary    = 'Give a sound to the hurt, the anger or the guilt you carry, and meet it where words don''t reach. Four recorded classes with Daniela Hess & Jacob, in your own time.',
       published  = 1,
       updated_at = datetime('now')
 WHERE href = '/courses/forgiveness' OR id = 'forgiveness-course';
