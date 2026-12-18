// Sacred Remembrance (India, 23 February – 1 March 2027): the facts the page
// prints (src/lib/registrations/sacred-remembrance.ts) against what migration
// 0118 puts in the database, which is what the checkout charges. The migration
// runs on an in-memory SQLite after every migration before it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  SR_BOOK_BY_LABEL,
  SR_DEPOSIT_PERCENT,
  SR_HOUSE_PHOTOS,
  SR_MAX_GUESTS,
  SR_PHOTO_BASE,
  SR_PRODUCT_SLUG,
  SR_ROOMS,
  SR_TIER_SLUGS,
  srBookingOpen,
  srDepositCents,
  srDepositOpen,
  srUsd,
} from '../src/lib/registrations/sacred-remembrance.ts';

function migrated() {
  const dir = new URL('../migrations/', import.meta.url);
  const sql = new DatabaseSync(':memory:');
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sql.exec(readFileSync(new URL(name, dir), 'utf8'));
  }
  return sql;
}

test('the deposit is 15% of the room price', () => {
  assert.equal(SR_DEPOSIT_PERCENT, 15);
  assert.equal(srDepositCents(222200), 33330);
  assert.equal(srDepositCents(244400), 36660);
  assert.equal(srDepositCents(266600), 39990);
});

test('the deposit is offered until the balance date, not after it', () => {
  assert.equal(srDepositOpen(Date.parse('2026-12-17T12:00:00Z')), true);
  assert.equal(srDepositOpen(Date.parse('2027-01-11T23:00:00Z')), true);
  assert.equal(srDepositOpen(Date.parse('2027-01-12T12:00:00Z')), false);
});

test('dollars are printed with a thousands comma', () => {
  assert.equal(srUsd(2222), '$2,222');
});

test('the page prints the prices and names the database charges', () => {
  const sql = migrated();
  const product = sql
    .prepare('SELECT id, currency, vat_rate, starts_at, ends_at FROM products WHERE slug = ?')
    .get(SR_PRODUCT_SLUG);
  assert.ok(product, 'the product exists');
  assert.equal(product.currency, 'USD');
  assert.equal(product.vat_rate, 0);
  assert.equal(product.starts_at, '2027-02-23');
  assert.equal(product.ends_at, '2027-03-01');

  const tiers = sql
    .prepare('SELECT slug, name, price_cents FROM tiers WHERE product_id = ? ORDER BY sort_order')
    .all(product.id);
  assert.deepEqual(tiers.map((t) => t.slug), [...SR_TIER_SLUGS]);
  for (const room of SR_ROOMS) {
    const tier = tiers.find((t) => t.slug === room.slug);
    assert.equal(tier.price_cents, room.priceUsd * 100, `${room.slug} price`);
    assert.equal(tier.name, room.label, `${room.slug} name`);
  }
});

test('fourteen places are on sale, two to a room, and the team room is not', () => {
  const sql = migrated();
  const rooms = sql
    .prepare(
      `SELECT iu.name, iu.capacity, iu.status, iu.solo_tier_id, t.slug
         FROM inventory_units iu
         JOIN tiers t ON t.id = iu.shared_tier_id
         JOIN products p ON p.id = t.product_id
        WHERE p.slug = ?`,
    )
    .all(SR_PRODUCT_SLUG);
  const onSale = rooms.filter((r) => r.status === 'available');
  assert.equal(onSale.length, 7);
  assert.ok(onSale.every((r) => r.capacity === 2 && r.solo_tier_id === null), 'no private room');
  assert.equal(onSale.reduce((n, r) => n + r.capacity, 0), SR_MAX_GUESTS);
  for (const room of SR_ROOMS) {
    const places = onSale.filter((r) => r.slug === room.slug).reduce((n, r) => n + r.capacity, 0);
    assert.equal(places, room.places, `${room.slug} places`);
  }
  const team = rooms.filter((r) => r.status !== 'available');
  assert.equal(team.length, 1);
  assert.match(team[0].name, /Buddha/);
  assert.equal(team[0].status, 'reserved');
});

test('every room on sale has its photograph, and every listed picture is in the site', () => {
  const files = [
    ...SR_HOUSE_PHOTOS.map((p) => p.file),
    ...SR_ROOMS.flatMap((r) => r.photos.map((p) => p.file)),
  ];
  for (const file of files) {
    assert.ok(existsSync(new URL(`../public${SR_PHOTO_BASE}${file}`, import.meta.url)), file);
  }
  for (const room of SR_ROOMS) {
    // One picture per room, named as the tier names its rooms.
    assert.deepEqual(room.photos.map((p) => p.room), room.rooms.split(' · '), room.slug);
  }
  assert.equal(SR_ROOMS.reduce((n, r) => n + r.photos.length, 0), 7);
});

test('the deadline to book is 11 January 2027, and booking closes when that day is over everywhere', () => {
  assert.equal(SR_BOOK_BY_LABEL, '11 January 2027');
  assert.equal(srBookingOpen(Date.parse('2026-12-18T14:00:00Z')), true);
  // Still 11 January in Florida and on the US west coast.
  assert.equal(srBookingOpen(Date.parse('2027-01-12T07:00:00Z')), true);
  assert.equal(srBookingOpen(Date.parse('2027-01-12T12:00:00Z')), false);
  // The deposit's balance date comes after it, so a deposit is on offer for as long as booking is.
  assert.equal(srDepositOpen(Date.parse('2027-01-12T11:59:00Z')), true);
});
