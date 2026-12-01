-- The Songdeck ships from this site (December 2026): one row per parcel to
-- post. Filled by a Songdeck order (written at checkout as
-- 'awaiting_payment', made 'to_ship' when the payment lands), by the free
-- Songdeck that comes with a course in its gift hour (on payment, or when the
-- buyer sends the address from their claim link) and by hand on
-- /admin/songdeck. The address is kept in PostNL's own pieces (street, house
-- number, addition apart) so the PostNL import is a straight copy.
-- src/lib/songdeck/.
CREATE TABLE IF NOT EXISTS songdeck_shipments (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  -- The order it belongs to (a 'songdeck' order, or the course order that
  -- carries the gift). NULL for a parcel added by hand. One parcel per order.
  course_registration_id  INTEGER UNIQUE,
  kind                    TEXT NOT NULL,            -- 'order' | 'gift' | 'manual'
  status                  TEXT NOT NULL,            -- 'awaiting_payment' | 'to_ship' | 'shipped' | 'cancelled'
  quantity                INTEGER NOT NULL DEFAULT 1,
  first_name              TEXT NOT NULL DEFAULT '',
  last_name               TEXT NOT NULL DEFAULT '',
  company                 TEXT NOT NULL DEFAULT '',
  email                   TEXT NOT NULL DEFAULT '',
  phone                   TEXT NOT NULL DEFAULT '',
  country                 TEXT NOT NULL,            -- ISO-2
  postal_code             TEXT NOT NULL DEFAULT '',
  house_number            TEXT NOT NULL DEFAULT '',
  addition                TEXT NOT NULL DEFAULT '',
  street                  TEXT NOT NULL DEFAULT '',
  city                    TEXT NOT NULL DEFAULT '',
  region                  TEXT NOT NULL DEFAULT '',
  -- Customs value of the boxes, euro cents (what was paid for them; €44 a box
  -- for a gift).
  value_cents             INTEGER NOT NULL DEFAULT 0,
  shipping_method         TEXT,
  note                    TEXT,
  created_at              TEXT NOT NULL DEFAULT (datetime('now')),
  ready_at                TEXT,                     -- became 'to_ship'
  exported_at             TEXT,                     -- last put in a PostNL file
  shipped_at              TEXT,
  shipped_by              TEXT,
  shipped_email_at        TEXT,
  -- PostNL: the barcode its label carries (no track and trace on a letterbox
  -- parcel, but it names the parcel), the product it went as, when the label
  -- was made. A US parcel never gets one: those go by hand, as gifts, from the
  -- CSV.
  tracking_code           TEXT,
  label_product_code      TEXT,
  label_at                TEXT,
  label_error             TEXT
);

-- The label(s) PostNL returned, kept so they can be printed again: the
-- address label, and outside the EU its customs form. Here and not in the
-- public media bucket: a label carries the address.
CREATE TABLE IF NOT EXISTS songdeck_labels (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id   INTEGER NOT NULL,
  seq           INTEGER NOT NULL DEFAULT 0,
  label_type    TEXT,                     -- PostNL's Labeltype: Label, BusPakjeExtra, CN23, …
  content_type  TEXT NOT NULL,            -- image/jpeg
  data_base64   TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_songdeck_labels_shipment ON songdeck_labels (shipment_id, seq);
