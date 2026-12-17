// Google address suggestions under the Songdeck gift's street field (Jacob,
// 17 Dec 2026). The mapping from Google's answer to our fields is pure and
// tested here; the network calls are not. Run with `npm test`.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  addressFromPlace,
  suggestionsFromResponse,
  cleanSessionToken,
  cleanLanguage,
  cleanRegion,
  cleanPlaceId,
  placesKey,
  placeSuggestions,
} from '../src/lib/address/google-places.ts';

const c = (types, longText, shortText = longText) => ({ types, longText, shortText });

test('a Belgian address keeps the street before the number', () => {
  const a = addressFromPlace({
    formattedAddress: 'Kerkstraat 12, 9000 Gent, Belgium',
    addressComponents: [
      c(['street_number'], '12'),
      c(['route'], 'Kerkstraat'),
      c(['locality', 'political'], 'Gent'),
      c(['administrative_area_level_1', 'political'], 'Vlaams Gewest', 'Vlaams Gewest'),
      c(['postal_code'], '9000'),
      c(['country', 'political'], 'Belgium', 'BE'),
    ],
  });
  assert.deepEqual(a, {
    line1: 'Kerkstraat 12',
    line2: '',
    city: 'Gent',
    region: 'Vlaams Gewest',
    postal_code: '9000',
    country: 'BE',
  });
});

test('a US address: number first, short state, apartment on line two', () => {
  const a = addressFromPlace({
    formattedAddress: '350 5th Ave #3401, New York, NY 10118, USA',
    addressComponents: [
      c(['subpremise'], '3401'),
      c(['street_number'], '350'),
      c(['route'], '5th Avenue', '5th Ave'),
      c(['locality', 'political'], 'New York'),
      c(['administrative_area_level_1', 'political'], 'New York', 'NY'),
      c(['postal_code'], '10118'),
      c(['country', 'political'], 'United States', 'US'),
    ],
  });
  assert.equal(a.line1, '350 5th Ave #3401');
  assert.equal(a.line2, ''); // already on line one
  assert.equal(a.region, 'NY');
  assert.equal(a.country, 'US');
});

test('a UK address takes the postal town as the city', () => {
  const a = addressFromPlace({
    formattedAddress: '10 Downing St, London SW1A 2AA, UK',
    addressComponents: [
      c(['street_number'], '10'),
      c(['route'], 'Downing Street', 'Downing St'),
      c(['postal_town'], 'London'),
      c(['administrative_area_level_1', 'political'], 'England'),
      c(['postal_code'], 'SW1A 2AA'),
      c(['country', 'political'], 'United Kingdom', 'GB'),
    ],
  });
  assert.equal(a.line1, '10 Downing St');
  assert.equal(a.city, 'London');
  assert.equal(a.postal_code, 'SW1A 2AA');
});

test('without a usable formatted address the street is put together', () => {
  const nl = addressFromPlace({
    addressComponents: [
      c(['street_number'], '3'),
      c(['route'], 'Prinsengracht'),
      c(['locality'], 'Amsterdam'),
      c(['country'], 'Netherlands', 'NL'),
    ],
  });
  assert.equal(nl.line1, 'Prinsengracht 3');
  const fr = addressFromPlace({
    addressComponents: [
      c(['street_number'], '12'),
      c(['route'], 'Rue de Rivoli'),
      c(['locality'], 'Paris'),
      c(['country'], 'France', 'FR'),
    ],
  });
  assert.equal(fr.line1, '12 Rue de Rivoli');
});

test('no country, no address', () => {
  assert.equal(addressFromPlace({ addressComponents: [c(['route'], 'X')] }), null);
});

test("Google's list becomes at most five suggestions", () => {
  const body = {
    suggestions: Array.from({ length: 7 }, (_, i) => ({
      placePrediction: {
        placeId: `id${i}`,
        text: { text: `Street ${i}, Town` },
        structuredFormat: { mainText: { text: `Street ${i}` }, secondaryText: { text: 'Town' } },
      },
    })).concat([{ queryPrediction: { text: { text: 'x' } } }]),
  };
  const s = suggestionsFromResponse(body);
  assert.equal(s.length, 5);
  assert.deepEqual(s[0], { id: 'id0', main: 'Street 0', secondary: 'Town' });
});

test('what the browser sends is cut down first', () => {
  assert.equal(cleanSessionToken('ab-12_<script>'), 'ab-12_script');
  assert.equal(cleanSessionToken('x'.repeat(60)).length, 36);
  assert.equal(cleanLanguage('nl-BE'), 'nl-BE');
  assert.equal(cleanLanguage('en;q=0.9'), '');
  assert.equal(cleanRegion('BE'), 'be');
  assert.equal(cleanRegion('bel'), '');
  assert.equal(cleanPlaceId('ChIJN1t_tDeuEmsRUsoyG83frY4'), 'ChIJN1t_tDeuEmsRUsoyG83frY4');
  assert.equal(cleanPlaceId('../admin'), '');
});

test('the key: its own, else the address check key, else nothing asked', async () => {
  assert.equal(placesKey({ GOOGLE_PLACES_KEY: ' a ', GOOGLE_ADDRESS_VALIDATION_KEY: 'b' }), 'a');
  assert.equal(placesKey({ GOOGLE_ADDRESS_VALIDATION_KEY: 'b' }), 'b');
  assert.deepEqual(await placeSuggestions({}, { input: 'Kerkstraat' }), { configured: false });
});

test('nothing found in the billing country: asked once more without it', async () => {
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const found = body.includedRegionCodes
      ? []
      : [{ placePrediction: { placeId: 'p1', structuredFormat: { mainText: { text: 'Main St 1' } } } }];
    return new Response(JSON.stringify({ suggestions: found }), { status: 200 });
  };
  try {
    const r = await placeSuggestions({ GOOGLE_PLACES_KEY: 'k' }, { input: 'Main St 1', region: 'be' });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].includedRegionCodes, ['be']);
    assert.equal(calls[1].includedRegionCodes, undefined);
    assert.equal(r.ok && r.suggestions[0].id, 'p1');
  } finally {
    globalThis.fetch = orig;
  }
});

test('both checkouts wire the suggestions to the gift fields', () => {
  for (const f of [
    'src/components/svh-twelve-week/TWRegister.astro',
    'src/components/certification-course/CCRegister.astro',
  ]) {
    const src = readFileSync(f, 'utf8');
    assert.match(src, /wireAddressAutocomplete\(root,/, f);
  }
  const client = readFileSync('src/lib/client/address-autocomplete.ts', 'utf8');
  assert.match(client, /Google Maps/); // Google's attribution, in the list
});
