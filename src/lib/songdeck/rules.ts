// The Songdeck, sold from this site (December 2026) — the pure rules: the
// price and its bundle discounts, the postage, which PostNL file a parcel goes
// in, and that file itself. No imports that run, so `npm test` reads it
// directly (tests/songdeck.test.mjs) and the page, the checkout and the admin
// all compute the same figures.
//
// Taken over from the Songdeck Shopify store (songdeck.shop) as it stood on
// 1 December 2026:
//   - one box €44, tax included;
//   - its "Quantity deals" bundle (the Revy Unlimited Bundles app): 2 boxes
//     20% off, 3 boxes 25%, 5 boxes 30%, 10 boxes 40%, each with free
//     shipping. A quantity between two tiers gets the lower one (4 → 25%);
//   - postage for a single box, the shop's own letterbox rates: Netherlands €5
//     (Buspakje Nederland), Belgium €9 (Buspakje België), the rest of the EU
//     €10 (EU Letterbox), the UK €11 (UK Letterbox), the rest of Europe €12
//     (Europe Letterbox), everywhere else €13 (World Letterbox).
// Everything is charged in euros: the customs form and the books are in euros,
// and the card or PayPal converts for anyone paying from elsewhere.

export const SONGDECK_PRODUCT_SLUG = 'songdeck' as const;
export const SONGDECK_PRODUCT_LABEL = 'Songdeck — Authentic Singing';
export const SONGDECK_DRIP_TAG = 'prod_Songdeck';
export const SONGDECK_DRIP_EVENT = 'Completed Songdeck purchase';

export const SONGDECK_UNIT_EUR_CENTS = 4400;
export const SONGDECK_MAX_QUANTITY = 20;
// One box, as weighed for the shop (and the PostNL customs form).
export const SONGDECK_WEIGHT_GRAMS = 200;
export const SONGDECK_HS_CODE = '950440'; // playing cards
export const SONGDECK_ORIGIN = 'NL';

export function isSongdeckSlug(slug: string | null | undefined): boolean {
  return slug === SONGDECK_PRODUCT_SLUG;
}

export type SongdeckTier = { quantity: number; percent: number };

export const SONGDECK_TIERS: readonly SongdeckTier[] = [
  { quantity: 2, percent: 20 },
  { quantity: 3, percent: 25 },
  { quantity: 5, percent: 30 },
  { quantity: 10, percent: 40 },
];

// Free shipping from this many boxes (every bundle tier ships free).
export const SONGDECK_FREE_SHIPPING_FROM = 2;

export function clampQuantity(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n)) return 1;
  return Math.min(SONGDECK_MAX_QUANTITY, Math.max(1, Math.floor(n)));
}

export function discountPercentFor(quantity: number): number {
  let p = 0;
  for (const t of SONGDECK_TIERS) if (quantity >= t.quantity) p = t.percent;
  return p;
}

// One box's price at a quantity, in euro cents. Whole cents for every tier
// (44 × 0.8 = 35.20; × 0.75 = 33; × 0.7 = 30.80; × 0.6 = 26.40), so the
// line reads exactly what the shop's bundle read: 2 for €70.40, 3 for €99,
// 5 for €154, 10 for €264.
export function unitPriceCents(quantity: number): number {
  return Math.round((SONGDECK_UNIT_EUR_CENTS * (100 - discountPercentFor(quantity))) / 100);
}

// ── Postage ─────────────────────────────────────────────────────────────────

export const EU_COUNTRIES: ReadonlySet<string> = new Set([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU',
  'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK',
]);

// Europe outside the EU and outside the UK: the shop's "Europe Letterbox".
const EUROPE_NON_EU: ReadonlySet<string> = new Set([
  'AD', 'AL', 'AX', 'BA', 'BY', 'CH', 'FO', 'GG', 'GI', 'IM', 'IS', 'JE', 'LI', 'MC',
  'MD', 'ME', 'MK', 'NO', 'RS', 'SJ', 'SM', 'UA', 'VA', 'XK',
]);

export type ShippingZone = 'nl' | 'be' | 'eu' | 'uk' | 'europe' | 'world';

export const SHIPPING_ZONES: Record<ShippingZone, { method: string; cents: number }> = {
  nl: { method: 'Buspakje Nederland', cents: 500 },
  be: { method: 'Buspakje België', cents: 900 },
  eu: { method: 'EU Letterbox', cents: 1000 },
  uk: { method: 'UK Letterbox', cents: 1100 },
  europe: { method: 'Europe Letterbox', cents: 1200 },
  world: { method: 'World Letterbox', cents: 1300 },
};

export function shippingZoneFor(country: string | null | undefined): ShippingZone {
  const c = (country ?? '').trim().toUpperCase();
  if (c === 'NL') return 'nl';
  if (c === 'BE') return 'be';
  if (EU_COUNTRIES.has(c)) return 'eu';
  if (c === 'GB') return 'uk';
  if (EUROPE_NON_EU.has(c)) return 'europe';
  return 'world';
}

export type SongdeckQuote = {
  quantity: number;
  percent: number;
  unitCents: number;
  listCents: number; // quantity × €44
  goodsCents: number; // what the boxes cost after the bundle discount
  savingCents: number;
  shippingMethod: string;
  shippingCents: number; // 0 from two boxes
  shippingListCents: number; // what one box would pay to post there
  totalCents: number;
};

export function songdeckQuote(rawQuantity: unknown, country: string | null | undefined): SongdeckQuote {
  const quantity = clampQuantity(rawQuantity);
  const percent = discountPercentFor(quantity);
  const unitCents = unitPriceCents(quantity);
  const listCents = SONGDECK_UNIT_EUR_CENTS * quantity;
  const goodsCents = unitCents * quantity;
  const zone = SHIPPING_ZONES[shippingZoneFor(country)];
  const shippingCents = quantity >= SONGDECK_FREE_SHIPPING_FROM ? 0 : zone.cents;
  return {
    quantity,
    percent,
    unitCents,
    listCents,
    goodsCents,
    savingCents: listCents - goodsCents,
    shippingMethod: zone.method,
    shippingCents,
    shippingListCents: zone.cents,
    totalCents: goodsCents + shippingCents,
  };
}

// ── PostNL ──────────────────────────────────────────────────────────────────

// Which PostNL import a parcel goes in: the EU file (no customs form), the
// file for outside the EU (with the customs form), or the United States,
// which needs a file of its own.
export type PostnlGroup = 'eu' | 'non-eu' | 'us';

export function postnlGroupFor(country: string | null | undefined): PostnlGroup {
  const c = (country ?? '').trim().toUpperCase();
  if (EU_COUNTRIES.has(c)) return 'eu';
  if (c === 'US') return 'us';
  return 'non-eu';
}

export const POSTNL_GROUP_LABELS: Record<PostnlGroup, string> = {
  eu: 'EU',
  'non-eu': 'Outside the EU',
  us: 'United States',
};

// What PostNL needs per parcel. The address is in PostNL's own pieces —
// street, house number and addition apart — which is why the order form asks
// for them apart.
export type ShipmentForExport = {
  reference: string;
  firstName: string;
  lastName: string;
  company: string;
  email: string;
  phone: string;
  country: string; // ISO-2
  postalCode: string;
  houseNumber: string;
  addition: string;
  street: string;
  city: string;
  region: string;
  quantity: number;
  valueCents: number; // customs value of the boxes, euros
};

// The 77 columns of PostNL's import, exactly as its template names them.
export const POSTNL_COLUMNS: readonly string[] = [
  'Jouw referentie',
  'Voornaam',
  'Achternaam',
  'Bedrijfsnaam',
  'E-mailadres',
  'Mobiel nummer',
  'Land',
  'Postcode',
  'Huisnummer',
  'Toevoeging',
  'Straatnaam',
  'Plaats',
  'Regio',
  'Gebied',
  'Gebouw',
  'Verdieping',
  'Afdeling',
  'Deurcode',
  'Soort Zending',
  'Bezorging Prioriteit',
  'Aantal',
  'Aanleverdatum',
  'Track en trace',
  'Verzekerd bedrag',
  'Kostenplaats',
  'Alleen huisadres',
  'Handtekening voor Ontvangst',
  'Aangetekend',
  'Aangetekend BTW',
  'Gevaarlijke stoffen',
  'Niet thuis - Terugsturen naar jou',
  'PostNL locatie Bedrijfsnaam',
  'PostNL locatie straatnaam',
  'PostNL locatie huisnummer',
  'PostNL locatie huisnummer toevoeging',
  'PostNL locatie postcode',
  'PostNL locatie stad',
  'PostNL locatie land',
  'PostNL locatie bezorging',
  'Type Douaneformulier',
  'Niet retour als de zending onbezorgbaar is',
  'Trusted Shipper ID Douaneformulier',
  'Importer of ontvanger referentie Douaneformulier',
  'Certificaatnummer Douaneformulier',
  'Licentienummer Douaneformulier',
  'Factuurnummer Douaneformulier',
  'Omschrijving artikel Douaneformulier 1',
  'Aantal artikelen Douaneformulier 1',
  'Gewicht in grammen douaneformulier artikel 1',
  'Waarde artikel Douaneformulier 1',
  'HS code Douaneformulier 1',
  'Land van oorsprong Douaneformulier 1',
  'Valuta Douaneformulier 1',
  'Omschrijving artikel Douaneformulier 2',
  'Aantal artikelen Douaneformulier 2',
  'Gewicht in grammen douaneformulier artikel 2',
  'Waarde artikel Douaneformulier 2',
  'HS code Douaneformulier 2',
  'Land van oorsprong Douaneformulier 2',
  'Omschrijving artikel Douaneformulier 3',
  'Aantal artikelen Douaneformulier 3',
  'Gewicht in grammen douaneformulier artikel 3',
  'Waarde artikel Douaneformulier 3',
  'HS code Douaneformulier 3',
  'Land van oorsprong Douaneformulier 3',
  'Omschrijving artikel Douaneformulier 4',
  'Aantal artikelen Douaneformulier 4',
  'Gewicht in grammen douaneformulier artikel 4',
  'Waarde artikel Douaneformulier 4',
  'HS code Douaneformulier 4',
  'Land van oorsprong Douaneformulier 4',
  'Omschrijving artikel Douaneformulier 5',
  'Aantal artikelen Douaneformulier 5',
  'Gewicht in grammen douaneformulier artikel 5',
  'Waarde artikel Douaneformulier 5',
  'HS code Douaneformulier 5',
  'Land van oorsprong Douaneformulier 5',
];

export const POSTNL_PARCEL_TYPE = 'Brievenbuspakje';
export const POSTNL_CUSTOMS_TYPE = 'Commercial sample';
// The United States: sent by hand as gifts (import rules), so their file says so.
export const POSTNL_CUSTOMS_TYPE_US = 'Gift';
export const POSTNL_CUSTOMS_DESCRIPTION = 'Card deck';

// "22-10-2026", the template's date.
export function postnlDate(isoDay: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDay);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : isoDay;
}

function cell(v: string | number): string {
  const s = String(v ?? '').replace(/[\r\n]+/g, ' ').trim();
  return /[";]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// The value a customs form gives the boxes. Most decks travel free (the
// course gift, a €0 order), and customs outside the EU still needs a real
// value: never less than €44 a box, whatever was paid.
export function customsValueCents(quantity: number, paidCents: number): number {
  return Math.max(paidCents, SONGDECK_UNIT_EUR_CENTS * Math.max(1, quantity));
}

// One row in the template's column order. `customs` fills the customs form
// (every file but the EU one), the way the template for outside the EU does:
// type, invoice number = the reference, one article line "Card deck" with the
// number of boxes, their weight, their value, HS code, origin and currency.
export function postnlRow(
  s: ShipmentForExport,
  opts: { handInDate: string; customs: boolean; customsType?: string },
): string[] {
  const row = new Array<string>(POSTNL_COLUMNS.length).fill('');
  const set = (col: string, v: string | number) => {
    const i = POSTNL_COLUMNS.indexOf(col);
    if (i >= 0) row[i] = String(v);
  };
  set('Jouw referentie', s.reference);
  set('Voornaam', s.firstName);
  set('Achternaam', s.lastName);
  set('Bedrijfsnaam', s.company);
  set('E-mailadres', s.email);
  set('Mobiel nummer', s.phone);
  set('Land', s.country.toUpperCase());
  set('Postcode', s.postalCode);
  set('Huisnummer', s.houseNumber);
  set('Toevoeging', s.addition);
  set('Straatnaam', s.street);
  set('Plaats', s.city);
  set('Regio', s.region);
  set('Soort Zending', POSTNL_PARCEL_TYPE);
  set('Aantal', 1);
  set('Aanleverdatum', postnlDate(opts.handInDate));
  if (opts.customs) {
    set('Type Douaneformulier', opts.customsType ?? POSTNL_CUSTOMS_TYPE);
    set('Factuurnummer Douaneformulier', s.reference.replace(/^#/, ''));
    set('Omschrijving artikel Douaneformulier 1', POSTNL_CUSTOMS_DESCRIPTION);
    set('Aantal artikelen Douaneformulier 1', s.quantity);
    set('Gewicht in grammen douaneformulier artikel 1', SONGDECK_WEIGHT_GRAMS * s.quantity);
    set('Waarde artikel Douaneformulier 1', (customsValueCents(s.quantity, s.valueCents) / 100).toFixed(2));
    set('HS code Douaneformulier 1', SONGDECK_HS_CODE);
    set('Land van oorsprong Douaneformulier 1', SONGDECK_ORIGIN);
    set('Valuta Douaneformulier 1', 'EUR');
  }
  return row;
}

// The file PostNL imports: UTF-8 with a BOM, semicolons, one line per parcel,
// a newline after the last — byte for byte the shape of its templates.
export function postnlCsv(rows: ShipmentForExport[], opts: { handInDate: string; group: PostnlGroup }): string {
  const customs = opts.group !== 'eu';
  const lines = [POSTNL_COLUMNS.map(cell).join(';')];
  const customsType = opts.group === 'us' ? POSTNL_CUSTOMS_TYPE_US : POSTNL_CUSTOMS_TYPE;
  for (const r of rows) lines.push(postnlRow(r, { handInDate: opts.handInDate, customs, customsType }).map(cell).join(';'));
  return '﻿' + lines.join('\n') + '\n';
}

// ── Addresses ───────────────────────────────────────────────────────────────

// A one-line street address ("Robert Stolzhof 16", "33 rue Scaliero",
// "Ob Ljubljanici 18a", "Panoramaweg 27-269") split into PostNL's three
// pieces. Used for the course gift's address, which was asked as one line;
// the order form asks for the pieces apart. When nothing looks like a number,
// it all stays the street and the admin fills in the rest.
export function splitStreetLine(line: string): { street: string; houseNumber: string; addition: string } {
  const s = (line ?? '').replace(/\s+/g, ' ').trim().replace(/,$/, '');
  // Number last: "Street 12", "Street 12a", "Street 12 A", "Street 12-3", "Street 12 bus 3"
  let m = /^(.*?[^\d\s,])[\s,]+(\d+)\s*(?:[-/]\s*|\s+(?:bus|box|apt\.?|app\.?)\s*)?([A-Za-z0-9]{0,6})$/i.exec(s);
  if (m && m[1].trim()) return { street: m[1].trim(), houseNumber: m[2], addition: (m[3] ?? '').trim() };
  // Number first: "12 Main Street", "12a rue X", "12, rue X"
  m = /^(\d+)\s*([A-Za-z]{0,2})[\s,]+(.*\D.*)$/.exec(s);
  if (m && m[3].trim()) return { street: m[3].trim(), houseNumber: m[1], addition: (m[2] ?? '').trim() };
  return { street: s, houseNumber: '', addition: '' };
}

// The address as it is written on a label: number after the street in most of
// Europe, before it in the English-speaking world and France.
const NUMBER_FIRST: ReadonlySet<string> = new Set(['US', 'CA', 'GB', 'IE', 'AU', 'NZ', 'FR', 'LU', 'ZA', 'SG', 'IL']);

export function streetLine(country: string, street: string, houseNumber: string, addition: string): string {
  const num = [houseNumber, addition].filter(Boolean).join(houseNumber && /^\d/.test(addition) ? '-' : '');
  if (!num) return street;
  return NUMBER_FIRST.has((country ?? '').toUpperCase()) ? `${num} ${street}` : `${street} ${num}`;
}
