-- When an intake program was last switched on (8 Dec 2026, Jacob: the card in
-- the member app asks the intake only of NEW students, those who got the
-- course after its intake was switched on). Set by the admin's "switch on" and
-- by Claude's saveIntakeFlow "on"; NULL while off.
ALTER TABLE intake_retreats ADD COLUMN active_since TEXT;

UPDATE intake_retreats SET active_since = datetime('now') WHERE active = 1;
