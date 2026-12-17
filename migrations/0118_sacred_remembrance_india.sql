-- Sacred Remembrance — a pilgrimage and ashram immersion in Rishikesh, India,
-- 23 February – 1 March 2027. Offered by Songdance, held by Vandana Sharma and
-- Selestine Overholser. Landing page /retreats/sacred-remembrance, checkout
-- /api/registrations/sacred-remembrance-checkout.
--
-- Jacob, 17 December 2026:
--   • base price US$2,222, charged in USD, a 15% deposit to reserve;
--   • NO VAT (vat_rate 0.0: the event is held in India, like the boat in Egypt);
--   • room prices step up by US$222 per category (his choice on the card);
--   • 14 guests: the seven double rooms of Sri Bhagvatam are sold, the eighth
--     (Royal Suite Buddha, sleeps three) is the team's and is not for sale.
--
-- Rooms follow the hotel's own categories. Each double room is an
-- inventory_unit of two places sold bed by bed (shared_tier_id), every guest
-- sharing with one other. There is NO private room: with 14 places for the
-- group there is no capacity for one (Jacob, 17 December 2026).
--
--   Deluxe, mountain view (Rama, Kalki)             $2,222 per person
--   Super Deluxe, Ganga view (Parshurama, Vamana)   $2,444 per person
--   Suites, Ganga view (Matsya, Kurma, Krishna)     $2,666 per person
--
-- The three ashram nights (Swami Rama Sadhaka Grama) are part of every price;
-- they carry no inventory of their own.
--
-- INSERT OR IGNORE / WHERE NOT EXISTS keep this migration safe to re-run.

INSERT OR IGNORE INTO products (slug, type, name, description, currency, vat_rate, starts_at, ends_at, drip_tag)
VALUES (
  'sacred-remembrance-2027',
  'retreat',
  'Sacred Remembrance · India',
  'A pilgrimage and ashram immersion on the banks of the Ganga in Rishikesh, India. 23 February – 1 March 2027, with Vandana Sharma and Selestine Overholser.',
  'USD',
  0.0,
  '2027-02-23',
  '2027-03-01',
  'ev_2027-02_India'
);

-- ─── Tiers ───────────────────────────────────────────────────────────────
INSERT OR IGNORE INTO tiers (product_id, slug, name, description, price_cents, capacity, sort_order)
VALUES ((SELECT id FROM products WHERE slug = 'sacred-remembrance-2027'), 'deluxe', 'Deluxe room, mountain view', 'A place in a Deluxe room with mountain view at Sri Bhagvatam, two sharing, then your room at the ashram. Price is per person for the whole journey.', 222200, 4, 1);
INSERT OR IGNORE INTO tiers (product_id, slug, name, description, price_cents, capacity, sort_order)
VALUES ((SELECT id FROM products WHERE slug = 'sacred-remembrance-2027'), 'super-deluxe', 'Super Deluxe room, Ganga view', 'A place in a Super Deluxe room looking onto the Ganga at Sri Bhagvatam, two sharing, then your room at the ashram. Price is per person for the whole journey.', 244400, 4, 2);
INSERT OR IGNORE INTO tiers (product_id, slug, name, description, price_cents, capacity, sort_order)
VALUES ((SELECT id FROM products WHERE slug = 'sacred-remembrance-2027'), 'suite', 'Suite, Ganga view', 'A place in one of the suites looking onto the Ganga at Sri Bhagvatam, two sharing, then your room at the ashram. Price is per person for the whole journey.', 266600, 6, 3);
-- ─── Rooms at Sri Bhagvatam (inventory_units) ────────────────────────────
-- Capacity 2 each, sold by the place (shared_tier_id), no whole-room tier.
INSERT INTO inventory_units (tier_id, name, capacity, notes, status, sort_order, solo_tier_id, shared_tier_id)
SELECT t.id, 'Sri Bhagvatam · Rama (Deluxe, mountain view)', 2, 'Deluxe, mountain view. Two places, sold one by one (two guests sharing).', 'available', 101, NULL, t.id
  FROM tiers t
 WHERE t.product_id = (SELECT id FROM products WHERE slug = 'sacred-remembrance-2027') AND t.slug = 'deluxe'
   AND NOT EXISTS (SELECT 1 FROM inventory_units iu WHERE iu.name = 'Sri Bhagvatam · Rama (Deluxe, mountain view)');
INSERT INTO inventory_units (tier_id, name, capacity, notes, status, sort_order, solo_tier_id, shared_tier_id)
SELECT t.id, 'Sri Bhagvatam · Kalki (Deluxe, mountain view)', 2, 'Deluxe, mountain view. Two places, sold one by one (two guests sharing).', 'available', 102, NULL, t.id
  FROM tiers t
 WHERE t.product_id = (SELECT id FROM products WHERE slug = 'sacred-remembrance-2027') AND t.slug = 'deluxe'
   AND NOT EXISTS (SELECT 1 FROM inventory_units iu WHERE iu.name = 'Sri Bhagvatam · Kalki (Deluxe, mountain view)');
INSERT INTO inventory_units (tier_id, name, capacity, notes, status, sort_order, solo_tier_id, shared_tier_id)
SELECT t.id, 'Sri Bhagvatam · Parshurama (Super Deluxe, Ganga view)', 2, 'Super Deluxe, Ganga view. Two places, sold one by one (two guests sharing).', 'available', 201, NULL, t.id
  FROM tiers t
 WHERE t.product_id = (SELECT id FROM products WHERE slug = 'sacred-remembrance-2027') AND t.slug = 'super-deluxe'
   AND NOT EXISTS (SELECT 1 FROM inventory_units iu WHERE iu.name = 'Sri Bhagvatam · Parshurama (Super Deluxe, Ganga view)');
INSERT INTO inventory_units (tier_id, name, capacity, notes, status, sort_order, solo_tier_id, shared_tier_id)
SELECT t.id, 'Sri Bhagvatam · Vamana (Super Deluxe, Ganga view)', 2, 'Super Deluxe, Ganga view. Two places, sold one by one (two guests sharing).', 'available', 202, NULL, t.id
  FROM tiers t
 WHERE t.product_id = (SELECT id FROM products WHERE slug = 'sacred-remembrance-2027') AND t.slug = 'super-deluxe'
   AND NOT EXISTS (SELECT 1 FROM inventory_units iu WHERE iu.name = 'Sri Bhagvatam · Vamana (Super Deluxe, Ganga view)');
INSERT INTO inventory_units (tier_id, name, capacity, notes, status, sort_order, solo_tier_id, shared_tier_id)
SELECT t.id, 'Sri Bhagvatam · Matsya (Presidential Suite, Ganga view)', 2, 'Presidential Suite, Ganga view. Two places, sold one by one (two guests sharing).', 'available', 301, NULL, t.id
  FROM tiers t
 WHERE t.product_id = (SELECT id FROM products WHERE slug = 'sacred-remembrance-2027') AND t.slug = 'suite'
   AND NOT EXISTS (SELECT 1 FROM inventory_units iu WHERE iu.name = 'Sri Bhagvatam · Matsya (Presidential Suite, Ganga view)');
INSERT INTO inventory_units (tier_id, name, capacity, notes, status, sort_order, solo_tier_id, shared_tier_id)
SELECT t.id, 'Sri Bhagvatam · Kurma (Presidential Suite, Ganga view)', 2, 'Presidential Suite, Ganga view. Two places, sold one by one (two guests sharing).', 'available', 302, NULL, t.id
  FROM tiers t
 WHERE t.product_id = (SELECT id FROM products WHERE slug = 'sacred-remembrance-2027') AND t.slug = 'suite'
   AND NOT EXISTS (SELECT 1 FROM inventory_units iu WHERE iu.name = 'Sri Bhagvatam · Kurma (Presidential Suite, Ganga view)');
INSERT INTO inventory_units (tier_id, name, capacity, notes, status, sort_order, solo_tier_id, shared_tier_id)
SELECT t.id, 'Sri Bhagvatam · Krishna (Luxury Suite, Ganga view)', 2, 'Luxury Suite, Ganga view. Two places, sold one by one (two guests sharing).', 'available', 303, NULL, t.id
  FROM tiers t
 WHERE t.product_id = (SELECT id FROM products WHERE slug = 'sacred-remembrance-2027') AND t.slug = 'suite'
   AND NOT EXISTS (SELECT 1 FROM inventory_units iu WHERE iu.name = 'Sri Bhagvatam · Krishna (Luxury Suite, Ganga view)');

-- The eighth room: the Royal Suite Buddha (sleeps three) is the team's.
-- Reserved, never sold. To sell it after all, set its status to 'available'
-- on /admin/retreats/sacred-remembrance-2027 (three places on the suite tier).
INSERT INTO inventory_units (tier_id, name, capacity, notes, status, sort_order, solo_tier_id, shared_tier_id)
SELECT t.id, 'Sri Bhagvatam · Buddha (Royal Suite, Ganga view)', 3, 'RESERVED for the team (Vandana, Selestine). Royal Suite, Ganga view, sleeps three. Not sold.', 'reserved', 401, NULL, t.id
  FROM tiers t
 WHERE t.product_id = (SELECT id FROM products WHERE slug = 'sacred-remembrance-2027') AND t.slug = 'suite'
   AND NOT EXISTS (SELECT 1 FROM inventory_units iu WHERE iu.name = 'Sri Bhagvatam · Buddha (Royal Suite, Ganga view)');

-- ─── The /events card ────────────────────────────────────────────────────
INSERT OR IGNORE INTO calendar_events
  (id, title, category, language, facilitators, start_date, end_date, location, capacity, price, status, summary, href, product_slug, image_key)
VALUES
  ('sacred-remembrance-2027-02', 'Sacred Remembrance · India', 'retreat', 'en',
   '["Vandana Sharma","Selestine Overholser"]', '2027-02-23', '2027-03-01', 'Rishikesh, India', 14, 'from $2,222', 'open',
   'A pilgrimage and ashram immersion on the banks of the Ganga: mantra, sounding and the old rituals of the river, in the motherland of sound.',
   '/retreats/sacred-remembrance', 'sacred-remembrance-2027', '/images/sacred-remembrance/ganga-dusk.webp');
