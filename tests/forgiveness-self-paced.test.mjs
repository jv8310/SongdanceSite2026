// The Forgiveness Course is self-paced since 30 December 2026: €119, always
// open, and nothing a visitor or a buyer reads promises a live session.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// Comments may tell the history; the words on the page may not.
const words = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('the course costs €119 wherever its price is written by hand', () => {
  assert.match(read('src/lib/courses/forgiveness.ts'), /EUR: 119,/);
  assert.match(read('src/data/nav.ts'), /Forgiveness Course — €119/);
  assert.match(read('src/pages/admin/orders/new.astro'), /'forgiveness-course': \{ EUR: 119,/);
});

test('the checkout has no closing date', () => {
  const src = words(read('src/pages/api/courses/forgiveness-checkout.ts'));
  assert.doesNotMatch(src, /closed|LiveRunOpen/);
});

test('no page, card or email of the course still sells the December sessions', () => {
  const dir = 'src/components/forgiveness';
  const files = [
    ...readdirSync(new URL(`../${dir}`, import.meta.url)).map((f) => `${dir}/${f}`),
    'src/pages/courses/forgiveness.astro',
    'src/pages/courses/forgiveness/thanks.astro',
  ];
  for (const f of files) {
    const src = words(read(f));
    assert.doesNotMatch(src, /zoom|replays|four (live )?sessions|6–16|Coming in/i, f);
  }
  const mail = read('src/lib/courses/emails/confirmation-emails.ts');
  const body = mail.slice(mail.indexOf('function forgiveness('), mail.indexOf('// ── The Authentic Singing Journey'));
  assert.doesNotMatch(body, /zoom|replay|live sessions/i);
});
