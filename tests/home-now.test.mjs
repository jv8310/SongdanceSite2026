// The homepage's "What's on" (src/lib/home/now-rules.ts): which things stand
// there, in which order, when one leaves, and how a moment is said.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assembleNow, dayRange, isLiveNow, nearness, NOW_MAX } from '../src/lib/home/now-rules.ts';
import { BIO_LINKS, currentBioLinks } from '../src/data/links.ts';
import { ALL_VOICES } from '../src/data/voices.ts';

const links = [
  { key: 'solstice', featured: true, tag: 'Free', title: 'Mantra on the solstice', note: 'n', href: 'https://circle.songdance.co/event/x', at: '2026-12-21T18:00:00Z', showUntil: '2026-12-21T20:00:00Z', image: '/a.jpg', thumb: '/a-sq.jpg' },
  { key: 'india', featured: true, tag: 'Book by 11 January', title: 'Sacred Remembrance', note: 'n', href: '/india', showUntil: '2027-01-12T12:00:00Z' },
  { key: 'workshop-row', title: 'Workshop', note: 'n', href: '/workshop' },
];
const workshops = [
  { startsAtUtc: '2026-12-23T18:00:00Z', endsAtUtc: null, isReplay: false, isMasterclass: false },
  { startsAtUtc: '2026-12-20T18:00:00Z', endsAtUtc: null, isReplay: false, isMasterclass: false },
  { startsAtUtc: '2026-01-01T00:00:00Z', endsAtUtc: null, isReplay: true, isMasterclass: false },
  { startsAtUtc: '2027-01-07T18:00:00Z', endsAtUtc: '2027-01-07T19:40:00Z', isReplay: false, isMasterclass: true },
];
const sangha = [{ startsAt: '2027-01-09T17:00:00Z', endsAt: '2027-01-09T18:15:00Z' }];
const retreats = [
  { id: 'india', title: 'Sacred Remembrance', summary: 's', href: '/retreats/sacred-remembrance', imageUrl: '/i.webp', startDate: '2027-02-23', endDate: '2027-03-01', location: 'Rishikesh' },
  { id: 'dolphins', title: 'Dolphin & Sound', summary: 's', href: '/retreats/dolphin-and-sound', imageUrl: '/d.webp', startDate: '2027-10-03', endDate: '2027-10-10', location: 'Red Sea' },
];
// As moved-urls' pagePath does for the one short link used here.
const samePage = (h) => (h === '/india' ? '/retreats/sacred-remembrance' : (h ?? '').replace(/\/+$/, ''));
const at = (iso) => assembleNow({ now: new Date(iso), links, workshops, sangha, retreats, samePage });

test('the nearest hour stands first; things with days follow the things with an hour', () => {
  const items = at('2026-12-19T09:00:00Z');
  assert.deepEqual(items.map((i) => i.key), ['workshop', 'solstice', 'masterclass', 'sangha']);
  assert.equal(items.length, NOW_MAX);
  assert.equal(items[0].startsAt, '2026-12-20T18:00:00.000Z', 'the soonest live workshop, never the replay');
  assert.equal(items[0].endsAt, '2026-12-20T19:10:00.000Z', 'a workshop without an end is seventy minutes');
  assert.equal(items[1].thumb, '/a-sq.jpg');
});

test('a session leaves at its end, and the next workshop takes over', () => {
  assert.equal(at('2026-12-21T19:59:00Z')[0].key, 'solstice');
  const after = at('2026-12-21T20:00:00Z').map((i) => i.key);
  assert.ok(!after.includes('solstice'));
  assert.equal(after[0], 'workshop');
  assert.equal(at('2026-12-21T20:00:00Z')[0].startsAt, '2026-12-23T18:00:00.000Z');
});

test('one page shows once: a retreat a featured link already leads to is left out', () => {
  const items = assembleNow({ now: new Date('2026-12-22T09:00:00Z'), links, workshops: [], sangha: [], retreats, samePage });
  assert.deepEqual(items.map((i) => i.key), ['india', 'retreat-dolphins']);
  assert.equal(items[1].dates, '3–10 Oct 2027');
  // Once booking has closed the link is gone and the calendar's own row stands.
  const later = assembleNow({ now: new Date('2027-01-13T09:00:00Z'), links, workshops: [], sangha: [], retreats, samePage });
  assert.deepEqual(later.map((i) => i.key), ['retreat-india', 'retreat-dolphins']);
});

test('nothing to show is an empty list, never an error', () => {
  assert.deepEqual(assembleNow({ now: new Date(), links: [], workshops: [], sangha: [], retreats: [] }), []);
});

test('how near a moment is, on the reader\'s own calendar', () => {
  const s = { startsAt: '2026-12-21T18:00:00Z', endsAt: '2026-12-21T20:00:00Z' };
  const n = (iso, tz = 'Europe/Brussels') => nearness(s, Date.parse(iso), tz);
  assert.equal(n('2026-12-19T09:00:00Z'), 'In 2 days');
  assert.equal(n('2026-12-20T09:00:00Z'), 'Tomorrow');
  assert.equal(n('2026-12-21T09:00:00Z'), 'Tonight'); // 19:00 in Brussels
  assert.equal(n('2026-12-21T09:00:00Z', 'America/New_York'), 'Today'); // 1 PM there
  assert.equal(n('2026-12-21T17:49:00Z'), 'Tonight');
  assert.equal(n('2026-12-21T17:50:00Z'), 'Live now'); // the doors, ten minutes before
  assert.equal(n('2026-12-21T19:59:00Z'), 'Live now');
  assert.equal(n('2026-12-21T20:00:00Z'), '');
  assert.equal(n('2026-11-01T09:00:00Z'), '', 'past three weeks the date says it');
  // Sydney is already on the 22nd when it starts: two calendar days from the 20th there.
  assert.equal(n('2026-12-19T20:00:00Z', 'Australia/Sydney'), 'In 2 days');
  assert.equal(nearness({ startsAt: null, endsAt: null }, Date.now(), 'Europe/Brussels'), '');
  assert.equal(isLiveNow(s, Date.parse('2026-12-21T18:30:00Z')), true);
});

test('day ranges', () => {
  assert.equal(dayRange('2027-02-23', '2027-03-01'), '23 Feb – 1 Mar 2027');
  assert.equal(dayRange('2027-10-03', '2027-10-10'), '3–10 Oct 2027');
  assert.equal(dayRange('2026-12-30', '2027-01-02'), '30 Dec 2026 – 2 Jan 2027');
  assert.equal(dayRange('2027-10-03', null), '3 Oct 2027');
  assert.equal(dayRange(null, null), null);
});

test('the real link page feeds it: every featured entry standing now, each with a square picture that exists', () => {
  // Read the link page as it stands today, so this test keeps up with its entries.
  const now = new Date();
  const items = assembleNow({ now, links: currentBioLinks(now), workshops: [], sangha: [], retreats: [] });
  for (const l of currentBioLinks(now).filter((x) => x.featured)) {
    const item = items.find((i) => i.key === l.key);
    if (l.at && now.getTime() >= Date.parse(l.showUntil ?? l.at) + 2 * 3600e3) continue; // its hour has passed
    assert.ok(item, `${l.key} is on the homepage`);
    assert.equal(item.kind, l.at ? 'session' : 'feature');
  }
  assert.ok(!items.some((i) => i.key === 'app'), 'the app card stays on the link page');
  for (const l of BIO_LINKS) {
    if (l.thumb) assert.ok(existsSync(new URL(`../public${l.thumb}`, import.meta.url)), `${l.key}: ${l.thumb} missing`);
  }
});

test('the built-in cards\' pictures are files the site serves', () => {
  const items = at('2026-12-19T09:00:00Z');
  for (const i of items) {
    for (const p of [i.image, i.thumb]) {
      if (!p || !p.startsWith('/images/')) continue;
      assert.ok(existsSync(new URL(`../public${p}`, import.meta.url)), `${i.key}: ${p} missing`);
    }
    const text = `${i.title} ${i.note} ${i.tag} ${i.cta}`.toLowerCase();
    assert.ok(!/\brelease|letting go|let go\b/.test(text), `${i.key}: ${text}`);
  }
});

test('voices: every one has its words and its place, and none is doubled', () => {
  const seen = new Set();
  for (const v of ALL_VOICES) {
    assert.ok(v.name.trim() && v.place.trim() && v.quote.trim());
    assert.ok(!seen.has(v.quote));
    seen.add(v.quote);
  }
});
