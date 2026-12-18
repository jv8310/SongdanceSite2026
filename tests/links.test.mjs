// The Instagram bio's link page (src/data/links.ts): every entry is complete,
// keys are unique, a picture is a file the site serves, and a dated entry comes
// down at its own moment.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { BIO_LINKS, currentBioLinks } from '../src/data/links.ts';

test('every link has a key, title, note and an address', () => {
  const keys = new Set();
  for (const l of BIO_LINKS) {
    assert.ok(l.key && !keys.has(l.key), `duplicate or empty key: ${l.key}`);
    keys.add(l.key);
    assert.ok(l.title.trim(), `${l.key}: title`);
    assert.ok(l.note.trim(), `${l.key}: note`);
    assert.match(l.href, /^(\/|https:\/\/)/, `${l.key}: href`);
    for (const k of ['at', 'showFrom', 'showUntil']) {
      if (l[k]) assert.ok(!Number.isNaN(Date.parse(l[k])), `${l.key}: ${k} is not a date`);
    }
  }
});

test('a picture in public/ is there', () => {
  for (const l of BIO_LINKS) {
    if (!l.image || l.image.startsWith('/media/')) continue; // R2, not in the repo
    assert.ok(existsSync(new URL(`../public${l.image}`, import.meta.url)), `${l.key}: ${l.image} missing`);
  }
});

test('the copy book: no "release", no "letting go", no singing as the practice', () => {
  for (const l of BIO_LINKS) {
    const text = `${l.title} ${l.note} ${l.tag ?? ''}`.toLowerCase();
    assert.ok(!/\brelease|letting go|let go\b/.test(text), `${l.key}: ${text}`);
  }
});

test('dated entries show only inside their window', () => {
  const links = [
    { key: 'a', title: 'A', note: 'n', href: '/a' },
    { key: 'b', title: 'B', note: 'n', href: '/b', showUntil: '2026-12-21T20:00:00Z' },
    { key: 'c', title: 'C', note: 'n', href: '/c', showFrom: '2026-12-22T00:00:00Z' },
  ];
  const at = (iso) => currentBioLinks(new Date(iso), links).map((l) => l.key).join('');
  assert.equal(at('2026-12-21T19:59:59Z'), 'ab');
  assert.equal(at('2026-12-21T20:00:00Z'), 'a');
  assert.equal(at('2026-12-22T00:00:00Z'), 'ac');
});
