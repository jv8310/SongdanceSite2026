// The short and old addresses (src/data/moved-urls.ts): the worker redirects
// them, and the "Find out more" cards use `pagePath` to tell that two links are
// one page, so the same offer is not shown twice (December 2026: the workshop
// stood twice under the India retreat page).

import test from 'node:test';
import assert from 'node:assert/strict';
import { MOVED_URLS, pagePath } from '../src/data/moved-urls.ts';

test('a short address and its page are the same page', () => {
  assert.equal(pagePath('/masterclass'), '/courses/masterclass');
  assert.equal(pagePath('/masterclass/'), '/courses/masterclass');
  assert.equal(pagePath('/certification-course'), pagePath('/courses/certification'));
  assert.equal(pagePath('/india'), '/retreats/sacred-remembrance');
});

test('an address that never moved is itself, without slash, query or anchor', () => {
  assert.equal(pagePath('/workshop'), '/workshop');
  assert.equal(pagePath('/workshop/'), '/workshop');
  assert.equal(pagePath('/courses/12-week?email=a%40b.c#register'), '/courses/12-week');
  assert.equal(pagePath(undefined), '');
  assert.equal(pagePath(null), '');
});

test('no address moves twice, and none leads to itself', () => {
  for (const [from, to] of Object.entries(MOVED_URLS)) {
    assert.notEqual(from, to);
    assert.equal(MOVED_URLS[to], undefined, `${from} leads to ${to}, which moves again`);
    assert.equal(from, from.replace(/\/+$/, ''), `${from} must have no trailing slash`);
  }
});
