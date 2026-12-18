// /vandana: Vandana Sharma's own view of the Sacred Remembrance revenue share,
// behind one shared password (src/lib/registrations/partner-dashboard.ts).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PARTNER_DASHBOARDS,
  PARTNER_SESSION_MAX_AGE_SECONDS,
  checkPartnerPassword,
  guestShortName,
  partnerCookieHeader,
  partnerDashboard,
  partnerPassword,
  readPartnerCookie,
  signPartnerSession,
  verifyPartnerSession,
} from '../src/lib/registrations/partner-dashboard.ts';
import { revenueShareFor } from '../src/lib/registrations/revenue-share-rules.ts';

const vandana = partnerDashboard('vandana');

test('one partner page, for the retreat that has a revenue share', () => {
  assert.deepEqual(Object.keys(PARTNER_DASHBOARDS), ['vandana']);
  assert.equal(vandana.productSlug, 'sacred-remembrance-2027');
  assert.ok(revenueShareFor(vandana.productSlug), 'the page needs a share rule to show');
  assert.equal(partnerDashboard('toString'), null);
  assert.equal(partnerDashboard('jacob'), null);
});

test('the password is Jacob’s word until a secret replaces it', () => {
  assert.equal(partnerPassword(vandana, {}), 'mantra');
  assert.equal(checkPartnerPassword(vandana, {}, 'mantra'), true);
  assert.equal(checkPartnerPassword(vandana, {}, ' Mantra '), true, 'typed on a phone');
  assert.equal(checkPartnerPassword(vandana, {}, 'mantras'), false);
  assert.equal(checkPartnerPassword(vandana, {}, ''), false);

  const env = { VANDANA_DASHBOARD_PASSWORD: 'a longer one' };
  assert.equal(checkPartnerPassword(vandana, env, 'a longer one'), true);
  assert.equal(checkPartnerPassword(vandana, env, 'mantra'), false);
  assert.equal(partnerPassword(vandana, { VANDANA_DASHBOARD_PASSWORD: '  ' }), 'mantra');
});

test('a session opens this page only, for thirty days', async () => {
  const now = 1_800_000_000;
  const token = await signPartnerSession('secret-a', vandana, now);
  assert.equal(await verifyPartnerSession('secret-a', vandana, token, now + 60), true);
  assert.equal(
    await verifyPartnerSession('secret-a', vandana, token, now + PARTNER_SESSION_MAX_AGE_SECONDS + 1),
    false,
    'over after thirty days',
  );
  assert.equal(await verifyPartnerSession('secret-b', vandana, token, now), false, 'another secret');
  assert.equal(await verifyPartnerSession('', vandana, token, now), false);
  assert.equal(await verifyPartnerSession('secret-a', vandana, null, now), false);

  // A later expiry typed over the token does not pass.
  const [sub, key, exp, mac] = token.split('.');
  const stretched = [sub, key, String(Number(exp) + 86400), mac].join('.');
  assert.equal(await verifyPartnerSession('secret-a', vandana, stretched, now), false);

  // Another partner's token, even signed with the same secret, is not this one's.
  const other = { ...vandana, key: 'someone' };
  const theirs = await signPartnerSession('secret-a', other, now);
  assert.equal(await verifyPartnerSession('secret-a', vandana, theirs, now), false);
  // Nor is an admin or ads cookie shaped like one.
  assert.equal(await verifyPartnerSession('secret-a', vandana, `ads.${now + 99}.abc`, now), false);
});

test('the cookie travels to /vandana only', async () => {
  const token = await signPartnerSession('s', vandana);
  const header = partnerCookieHeader(vandana, token);
  assert.match(header, /^sd_partner_vandana=/);
  assert.match(header, /Path=\/vandana;/);
  assert.match(header, /HttpOnly/);
  assert.match(header, /Secure/);
  const req = new Request('https://songdance.co/vandana', {
    headers: { Cookie: `sd_admin=x; sd_partner_vandana=${token}; other=1` },
  });
  assert.equal(readPartnerCookie(vandana, req), token);
  assert.equal(readPartnerCookie(vandana, new Request('https://songdance.co/vandana')), null);
});

test('a guest is a first name and an initial on the partner’s page', () => {
  assert.equal(guestShortName('Maria Voss'), 'Maria V.');
  assert.equal(guestShortName('  maria   de vries '), 'Maria V.');
  assert.equal(guestShortName('MARY-JANE O’BRIEN'), 'Mary-Jane O.');
  assert.equal(guestShortName('Amara'), 'Amara');
  assert.equal(guestShortName('McKenna Élodie'), 'McKenna É.');
  assert.equal(guestShortName(''), 'Guest');
  assert.equal(guestShortName(null), 'Guest');
});

// 18 Dec 2026: the page carried <meta name="referrer" content="no-referrer">. With that a
// browser sends "Origin: null" on a form post, and Astro's origin check answers every
// sign-in with "Cross-site POST form submissions are forbidden". The local dev server
// does not run that check, so only this test and the live site show it.
test('the page that posts its own password form never asks for no-referrer', () => {
  const page = readFileSync(new URL('../src/pages/vandana.astro', import.meta.url), 'utf8');
  assert.match(page, /<form method="post"/);
  const metas = page.match(/<meta name="referrer"[^>]*>/g) ?? [];
  for (const meta of metas) assert.doesNotMatch(meta, /content="no-referrer"/);
  assert.doesNotMatch(page, /Referrer-Policy['"],\s*['"]no-referrer['"]/);
});
