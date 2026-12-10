// The Forgiveness checkout when the page's script does not run, and country
// names typed in another language (December 2026). A Belgian customer on 9 Dec
// 2026 pressed "Continue to payment" from a broadcast link and nothing
// happened: on Safari before 14 the form's first render threw
// (Element.replaceChildren), its submit handler was never attached, and the
// browser's own submit reloaded the page. Run with `npm test`.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isFormPost,
  checkoutBodyFromForm,
  checkoutErrorMessage,
  checkoutFormReturnPath,
  CHECKOUT_ERRORS,
} from '../src/lib/courses/checkout-form.ts';
import { findCountryByName, foldCountryName, findCountry } from '../src/lib/countries.ts';

test('a country typed or autofilled in Dutch, French or German is read', () => {
  for (const typed of ['Belgium', 'belgium ', 'BE', 'be', 'België', 'Belgie', 'Belgique', 'Belgien', 'BELGIË']) {
    assert.equal(findCountryByName(typed)?.code, 'BE', typed);
  }
  assert.equal(findCountryByName('Nederland')?.code, 'NL');
  assert.equal(findCountryByName('Pays-Bas')?.code, 'NL');
  assert.equal(findCountryByName('Deutschland')?.code, 'DE');
  assert.equal(findCountryByName('UK')?.code, 'GB');
  assert.equal(findCountryByName('USA')?.code, 'US');
  assert.equal(findCountryByName('Côte d’Ivoire')?.code ?? findCountryByName("Cote d'Ivoire")?.code, 'CI');
});

test('a half-typed or empty country is not a country', () => {
  for (const typed of ['', '   ', 'Belg', 'xx', null, undefined]) {
    assert.equal(findCountryByName(typed), undefined, String(typed));
  }
});

test('folding drops accents, case and punctuation', () => {
  assert.equal(foldCountryName('  België '), 'belgie');
  assert.equal(foldCountryName('Pays-Bas'), 'pays bas');
  assert.equal(foldCountryName('🇧🇪 Belgium'), 'belgium');
});

test('an older browser without Intl.DisplayNames still reads the local names of our markets', async () => {
  const saved = Intl.DisplayNames;
  try {
    // A fresh copy of the module: its name index is built on first use.
    const fresh = await import('../src/lib/countries.ts?no-display-names');
    delete Intl.DisplayNames;
    for (const [typed, code] of [
      ['België', 'BE'], ['Belgique', 'BE'], ['Nederland', 'NL'], ['Deutschland', 'DE'],
      ['Frankrijk', 'FR'], ['Royaume-Uni', 'GB'], ['Belgium', 'BE'],
    ]) {
      assert.equal(fresh.findCountryByName(typed)?.code, code, typed);
    }
  } finally {
    Intl.DisplayNames = saved;
  }
});

test('only a browser form submit counts as a form post', () => {
  assert.equal(isFormPost('application/x-www-form-urlencoded'), true);
  assert.equal(isFormPost('application/x-www-form-urlencoded; charset=UTF-8'), true);
  assert.equal(isFormPost('multipart/form-data; boundary=x'), true);
  assert.equal(isFormPost('application/json'), false);
  assert.equal(isFormPost(null), false);
});

test('the form fields become the checkout body, accents and add-ons included', () => {
  // Exactly what the browser sent when the script was dead (seen in the repro).
  const form = new URLSearchParams(
    'discount_percent=20&first_name=Ann&last_name=Dupr%C3%A9&email=an.test%40example.be' +
      '&country_search=Belgi%C3%AB&country=BE&company_name=&vat_number=&bump=asj&bump=grief&consent_terms=on',
  );
  assert.deepEqual(checkoutBodyFromForm(form), {
    first_name: 'Ann',
    last_name: 'Dupré',
    email: 'an.test@example.be',
    country: 'BE',
    country_search: 'België',
    company_name: '',
    vat_number: '',
    consent_terms: true,
    discount_percent: '20',
    adiscount_percent: undefined,
    provider: 'stripe',
    bumps: ['asj', 'grief'],
  });
});

test('an unticked consent box and a junk discount are left out', () => {
  const fd = new FormData();
  fd.set('first_name', 'Ann');
  fd.set('discount_percent', '20; drop');
  const body = checkoutBodyFromForm(fd);
  assert.equal(body.consent_terms, false);
  assert.equal(body.discount_percent, undefined);
  assert.deepEqual(body.bumps, []);
});

test('a refused form post goes back to the form, filled in, with a code and never words', () => {
  const path = checkoutFormReturnPath(
    '/courses/forgiveness',
    'consent',
    { email: 'an.test@example.be', first_name: 'Ann', last_name: 'Dupré', discount_percent: '20' },
    'BE',
  );
  const url = new URL(path, 'https://songdance.co');
  assert.equal(url.pathname, '/courses/forgiveness');
  assert.equal(url.hash, '#register');
  assert.equal(url.searchParams.get('checkout_error'), 'consent');
  assert.equal(url.searchParams.get('last_name'), 'Dupré');
  assert.equal(url.searchParams.get('country'), 'BE');
  assert.equal(url.searchParams.get('discount'), '20');
  assert.equal(findCountry(url.searchParams.get('country'))?.name, 'Belgium');
});

test('an error code reads as our own words; anything else as the generic one', () => {
  assert.equal(checkoutErrorMessage('country'), CHECKOUT_ERRORS.country);
  assert.equal(checkoutErrorMessage('Your account is locked, call +1 555'), CHECKOUT_ERRORS.server);
  assert.equal(checkoutErrorMessage(''), '');
  assert.equal(checkoutErrorMessage(null), '');
});

test('the Forgiveness form posts without its script and wires its submit before its set-up', () => {
  const src = readFileSync(new URL('../src/components/forgiveness/FCRegister.astro', import.meta.url), 'utf8');
  assert.match(src, /method="post"\s+action="\/api\/courses\/forgiveness-checkout"/);
  // The code only: comments may name what used to break.
  const script = src.slice(src.indexOf('<script>')).replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  // Missing before Safari 14 / Safari 16: either one left the button dead.
  assert.doesNotMatch(script, /\.replaceChildren\(/);
  assert.doesNotMatch(script, /\.requestSubmit\(/);
  const submit = script.indexOf("form.addEventListener('submit'");
  const setup = script.indexOf('const render =');
  assert.ok(submit > 0 && setup > 0 && submit < setup, 'the submit handler is attached before the first render');
});
