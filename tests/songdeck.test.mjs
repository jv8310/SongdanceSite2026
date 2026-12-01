// The Songdeck's pure rules (src/lib/songdeck/rules.ts): the bundle prices
// taken over from songdeck.shop, the postage, the PostNL files.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  POSTNL_COLUMNS,
  postnlCsv,
  postnlGroupFor,
  songdeckQuote,
  splitStreetLine,
  streetLine,
  clampQuantity,
  customsValueCents,
} from '../src/lib/songdeck/rules.ts';

test('the bundle reads what the shop read', () => {
  assert.equal(songdeckQuote(1, 'NL').goodsCents, 4400);
  assert.equal(songdeckQuote(2, 'NL').goodsCents, 7040);
  assert.equal(songdeckQuote(3, 'NL').goodsCents, 9900);
  assert.equal(songdeckQuote(5, 'NL').goodsCents, 15400);
  assert.equal(songdeckQuote(10, 'NL').goodsCents, 26400);
  // between two tiers: the lower one
  assert.equal(songdeckQuote(4, 'NL').percent, 25);
  assert.equal(songdeckQuote(9, 'NL').percent, 30);
  assert.equal(songdeckQuote(20, 'NL').percent, 40);
});

test('postage: one box pays the zone rate, two or more ship free', () => {
  assert.deepEqual([songdeckQuote(1, 'NL').shippingCents, songdeckQuote(1, 'BE').shippingCents], [500, 900]);
  assert.equal(songdeckQuote(1, 'DE').shippingCents, 1000);
  assert.equal(songdeckQuote(1, 'GB').shippingCents, 1100);
  assert.equal(songdeckQuote(1, 'CH').shippingCents, 1200);
  assert.equal(songdeckQuote(1, 'US').shippingCents, 1300);
  assert.equal(songdeckQuote(1, 'US').totalCents, 5700);
  assert.equal(songdeckQuote(2, 'US').shippingCents, 0);
  assert.equal(songdeckQuote(2, 'US').shippingMethod, 'World Letterbox');
});

test('quantity is clamped', () => {
  assert.equal(clampQuantity('0'), 1);
  assert.equal(clampQuantity('abc'), 1);
  assert.equal(clampQuantity(99), 20);
  assert.equal(clampQuantity('3'), 3);
});

test('PostNL groups', () => {
  assert.equal(postnlGroupFor('nl'), 'eu');
  assert.equal(postnlGroupFor('FR'), 'eu');
  assert.equal(postnlGroupFor('CH'), 'non-eu');
  assert.equal(postnlGroupFor('GB'), 'non-eu');
  assert.equal(postnlGroupFor('US'), 'us');
});

const ship = {
  reference: 'C-1462', firstName: 'Yvette', lastName: 'Merzbacher', company: '', email: 'y@example.com',
  phone: '', country: 'CH', postalCode: '8702', houseNumber: '18', addition: '', street: 'Unter Allmend',
  city: 'Zollikon', region: '', quantity: 1, valueCents: 4400,
};

test('the PostNL file has the template\'s header, byte for byte', () => {
  const dir = new URL('./fixtures/', import.meta.url);
  const tpl = readFileSync(new URL('postnl-template-header.csv', dir), 'utf8');
  const out = postnlCsv([], { handInDate: '2026-10-22', group: 'eu' });
  assert.equal(out, tpl);
  assert.equal(POSTNL_COLUMNS.length, 77);
});

test('outside the EU carries the customs form like the template', () => {
  const out = postnlCsv([ship], { handInDate: '2026-10-22', group: 'non-eu' });
  const line = out.split('\n')[1];
  assert.equal(
    line,
    'C-1462;Yvette;Merzbacher;;y@example.com;;CH;8702;18;;Unter Allmend;Zollikon;;;;;;;Brievenbuspakje;;1;22-10-2026;;;;;;;;;;;;;;;;;;Commercial sample;;;;;;C-1462;Card deck;1;200;44.00;950440;NL;EUR;;;;;;;;;;;;;;;;;;;;;;;;',
  );
  const eu = postnlCsv([{ ...ship, country: 'FR' }], { handInDate: '2026-10-22', group: 'eu' }).split('\n')[1];
  assert.equal(eu.split(';').length, 77);
  assert.ok(!eu.includes('Card deck'));
});

test('a value with a semicolon is quoted', () => {
  const out = postnlCsv([{ ...ship, company: 'A; B' }], { handInDate: '2026-10-22', group: 'eu' });
  assert.ok(out.includes(';"A; B";'));
});

test('one-line streets split into PostNL pieces', () => {
  assert.deepEqual(splitStreetLine('Robert Stolzhof 16'), { street: 'Robert Stolzhof', houseNumber: '16', addition: '' });
  assert.deepEqual(splitStreetLine('Ob Ljubljanici 18a'), { street: 'Ob Ljubljanici', houseNumber: '18', addition: 'a' });
  assert.deepEqual(splitStreetLine('Panoramaweg 27-269'), { street: 'Panoramaweg', houseNumber: '27', addition: '269' });
  assert.deepEqual(splitStreetLine('33 rue Scaliero'), { street: 'rue Scaliero', houseNumber: '33', addition: '' });
  assert.deepEqual(splitStreetLine('Schoolstraat 15 bus 3'), { street: 'Schoolstraat', houseNumber: '15', addition: '3' });
  assert.deepEqual(splitStreetLine('Ödegarden-Hallersbyn'), { street: 'Ödegarden-Hallersbyn', houseNumber: '', addition: '' });
  assert.equal(streetLine('NL', 'Panoramaweg', '27', '269'), 'Panoramaweg 27-269');
  assert.equal(streetLine('US', 'Main Street', '12', ''), '12 Main Street');
});

test('customs never reads less than €44 a box', () => {
  assert.equal(customsValueCents(1, 0), 4400);
  assert.equal(customsValueCents(3, 0), 13200);
  assert.equal(customsValueCents(1, 4400), 4400);
  // a paid bundle below €44 a box still declares €44 a box
  assert.equal(customsValueCents(3, 9900), 13200);
  const zero = postnlCsv([{ ...ship, valueCents: 0 }], { handInDate: '2026-10-22', group: 'us' }).split('\n')[1];
  assert.ok(zero.includes(';Card deck;1;200;44.00;950440;NL;EUR;'));
  assert.ok(zero.includes(';Gift;'), 'the US file sends them as gifts');
});

import { buildLabelRequest, parseLabelResponse, beneluxNumber, POSTNL_DEFAULTS } from '../src/lib/songdeck/postnl-request.ts';

const settings = {
  ...POSTNL_DEFAULTS,
  customerCode: 'ABCD',
  customerNumber: '11223344',
  sender: { ...POSTNL_DEFAULTS.sender, street: 'Siriusdreef', houseNr: '42', zipcode: '2132 WT', city: 'Hoofddorp' },
};
const parcel = (over) => ({
  reference: 'C-12', firstName: 'Anna', lastName: 'de Vries', company: '', email: 'anna@example.com', phone: '',
  country: 'NL', postalCode: '1017 GC', houseNumber: '12a', addition: '', street: 'Kerkstraat', city: 'Amsterdam',
  region: '', quantity: 1, valueCents: 0, ...over,
});
const at = { messageId: '7', now: new Date('2026-12-01T13:31:21Z'), handInDay: '2026-12-02' };

test('a Dutch parcel: letterbox product, numeric house number, no customs', () => {
  const r = buildLabelRequest(settings, parcel({}), at);
  const s = r.Shipments[0];
  assert.equal(s.ProductCodeDelivery, '2948');
  assert.equal(s.Addresses[0].HouseNr, '12');
  assert.equal(s.Addresses[0].HouseNrExt, 'a');
  assert.equal(s.Addresses[0].Zipcode, '1017GC');
  assert.equal(s.Customs, undefined);
  assert.equal(s.Barcode, undefined, 'PostNL makes the barcode');
  assert.equal(s.DeliveryDate, '02-12-2026 00:00:00');
  assert.equal(r.Message.MessageTimeStamp, '01-12-2026 14:31:21');
  assert.equal(r.Customer.Address.AddressType, '02');
  assert.deepEqual(s.Contacts, [{ ContactType: '01', Email: 'anna@example.com' }]);
});

test('inside the EU: untracked letterbox item, no customs', () => {
  const s = buildLabelRequest(settings, parcel({ country: 'FR', houseNumber: '33', postalCode: '06300' }), at).Shipments[0];
  assert.equal(s.ProductCodeDelivery, '6440');
  assert.equal(s.Customs, undefined);
});

test('outside the EU: customs at €44 a box even for a €0 parcel', () => {
  const s = buildLabelRequest(settings, parcel({ country: 'CH', houseNumber: '18', quantity: 2, valueCents: 0 }), at).Shipments[0];
  assert.equal(s.ProductCodeDelivery, '6440');
  assert.equal(s.Customs.ShipmentType, 'Commercial Sample');
  assert.equal(s.Customs.Invoice, true);
  assert.equal(s.Customs.InvoiceNr, 'C-12');
  assert.equal(s.Customs.HandleAsNonDeliverable, false);
  assert.deepEqual(s.Customs.Content[0], {
    Description: 'Card deck', Quantity: 2, Weight: 400, Value: '88.00', HSTariffNr: '950440', CountryOfOrigin: 'NL',
  });
  const gift = buildLabelRequest({ ...settings, customsType: 'Gift' }, parcel({ country: 'GB' }), at).Shipments[0];
  assert.equal(gift.Customs.Invoice, undefined);
});

test('Benelux numbers split, others untouched', () => {
  assert.deepEqual(beneluxNumber('BE', '15 bus 3', ''), { nr: '15', ext: 'bus 3' });
  assert.deepEqual(beneluxNumber('DE', '15a', ''), { nr: '15a', ext: '' });
});

test('PostNL answers are read', () => {
  const ok = parseLabelResponse(200, { ResponseShipments: [{ Barcode: '3SABCD123', ProductCodeDelivery: '2948', Labels: [{ Content: 'AAA', Labeltype: 'BusPakjeExtra', OutputType: 'JPG' }] }] });
  assert.equal(ok.ok, true);
  assert.equal(ok.barcode, '3SABCD123');
  const bad = parseLabelResponse(400, { Errors: [{ Code: '13', Description: 'Invalid zipcode' }] });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Invalid zipcode/);
  assert.equal(parseLabelResponse(401, {}).ok, false);
});
