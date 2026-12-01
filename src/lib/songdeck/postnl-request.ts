// PostNL's Labelling API (v2, POST /shipment/v2_2/label?confirm=true): the
// request for one Songdeck parcel and the reading of its answer. Pure (no
// imports that run; rules.ts is named with its extension so Node's test run
// can follow it), so tests/songdeck.test.mjs covers it. The call itself is
// in postnl.ts.
//
// From PostNL's own spec and reference pages (developer.postnl.nl, the portal
// bundle of 17 Nov 2026):
//   - one call makes the label and pre-announces the parcel (confirm=true);
//   - no Barcode in the request: PostNL makes it (3S in the Netherlands, UL/UM
//     for untracked international — changelog 10 March 2026);
//   - the Netherlands has no untracked product: the letterbox parcel is 2948
//     (48 hours, the cheaper one) or 2928 (24 hours); everywhere else the
//     untracked letterbox item is 6440 "Boxable Untracked" (max 1 kg,
//     38 × 26.5 × 3.2 cm);
//   - outside the EU the Customs block is mandatory (inside it, not allowed):
//     the type, EUR, HandleAsNonDeliverable false, one line per article with
//     the line's TOTAL value and weight; a Commercial Sample or Commercial
//     Goods needs Invoice true + InvoiceNr;
//   - outside the EU the receiver needs an email or a phone number; one
//     ContactType 01 per parcel;
//   - Benelux house numbers are numeric (letters go in HouseNrExt), max 5.
//   - Norway needs the VOEC number in TrustedShipperID.

import {
  EU_COUNTRIES,
  SONGDECK_HS_CODE,
  SONGDECK_ORIGIN,
  SONGDECK_WEIGHT_GRAMS,
  customsValueCents,
  POSTNL_CUSTOMS_DESCRIPTION,
} from './rules.ts';

export type PostnlSettings = {
  customerCode: string; // e.g. "ABCD"
  customerNumber: string; // e.g. "11223344"
  collectionLocation: string; // 6 digits, optional
  sender: {
    companyName: string;
    street: string;
    houseNr: string;
    houseNrExt: string;
    zipcode: string;
    city: string;
    countrycode: string;
    email: string;
  };
  productNl: string; // 2948 (48 h) or 2928 (24 h)
  productIntl: string; // 6440 Boxable Untracked
  customsType: 'Commercial Sample' | 'Gift' | 'Commercial Goods';
  voecNumber: string; // Norway
  sandbox: boolean;
};

export const POSTNL_DEFAULTS: PostnlSettings = {
  customerCode: '',
  customerNumber: '',
  collectionLocation: '',
  sender: { companyName: 'Songdance BV', street: '', houseNr: '', houseNrExt: '', zipcode: '', city: '', countrycode: 'NL', email: 'songdeck@songdance.co' },
  productNl: '2948',
  productIntl: '6440',
  customsType: 'Commercial Sample',
  voecNumber: '',
  sandbox: false,
};

export const POSTNL_PRODUCT_CHOICES: Record<string, string> = {
  '2948': 'Brievenbuspakje — 48 hours (NL)',
  '2928': 'Brievenbuspakje — 24 hours (NL)',
  '6440': 'Boxable Untracked (international letterbox)',
  '6405': 'Packet Untracked (international, bigger than a letterbox)',
  '6972': 'Boxable Track & Trace (international letterbox, tracked)',
};

// What a parcel needs to go through the API, in PostNL's pieces.
export type PostnlParcel = {
  reference: string;
  firstName: string;
  lastName: string;
  company: string;
  email: string;
  phone: string;
  country: string;
  postalCode: string;
  houseNumber: string;
  addition: string;
  street: string;
  city: string;
  region: string;
  quantity: number;
  valueCents: number;
};

export function postnlSettingsProblems(s: PostnlSettings): string[] {
  const p: string[] = [];
  if (!/^[A-Za-z0-9]{1,6}$/.test(s.customerCode)) p.push('customer code');
  if (!/^\d{1,8}$/.test(s.customerNumber)) p.push('customer number');
  if (s.collectionLocation && !/^\d{6}$/.test(s.collectionLocation)) p.push('collection location (6 digits, or empty)');
  if (!s.sender.street || !s.sender.houseNr || !s.sender.zipcode || !s.sender.city || !s.sender.countrycode) p.push('sender address');
  if (!/^\d{4,5}$/.test(s.productNl)) p.push('product code NL');
  if (!/^\d{4,5}$/.test(s.productIntl)) p.push('product code international');
  return p;
}

export function productFor(s: PostnlSettings, country: string): string {
  return country.toUpperCase() === 'NL' ? s.productNl : s.productIntl;
}

// "01-12-2026 14:31:21"
export function postnlStamp(d: Date, timeZone = 'Europe/Brussels'): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.day}-${parts.month}-${parts.year} ${parts.hour}:${parts.minute}:${parts.second}`;
}

const BENELUX = new Set(['NL', 'BE', 'LU']);

// A Benelux house number must be numeric: "18a" → 18 + "a".
export function beneluxNumber(country: string, nr: string, ext: string): { nr: string; ext: string } {
  if (!BENELUX.has(country.toUpperCase())) return { nr, ext };
  const m = /^(\d{1,5})\s*[-/]?\s*(.*)$/.exec(nr.trim());
  if (!m) return { nr, ext };
  return { nr: m[1], ext: [m[2], ext].filter(Boolean).join(' ').trim() };
}

export function buildLabelRequest(
  s: PostnlSettings,
  p: PostnlParcel,
  opts: { messageId: string; now: Date; handInDay: string },
): Record<string, unknown> {
  const country = p.country.toUpperCase();
  const nonEu = !EU_COUNTRIES.has(country);
  const num = beneluxNumber(country, p.houseNumber, p.addition);
  const [y, m, d] = opts.handInDay.split('-');
  const receiver: Record<string, string> = {
    AddressType: '01',
    FirstName: p.firstName.slice(0, 35),
    Name: (p.lastName || p.company || p.firstName).slice(0, 35),
    Street: p.street.slice(0, 95),
    HouseNr: num.nr.slice(0, 35),
    Zipcode: p.postalCode.replace(/\s+/g, country === 'NL' ? '' : ' ').slice(0, 17),
    City: p.city.slice(0, 35),
    Countrycode: country,
  };
  if (num.ext) receiver.HouseNrExt = num.ext.slice(0, 35);
  if (p.company) receiver.CompanyName = p.company.slice(0, 35);
  if (p.region) receiver.Region = p.region.slice(0, 35);

  const contact: Record<string, string> = { ContactType: '01' };
  if (p.email) contact.Email = p.email;
  if (p.phone) contact.TelNr = p.phone;

  const shipment: Record<string, unknown> = {
    Addresses: [receiver],
    Dimension: { Weight: SONGDECK_WEIGHT_GRAMS * p.quantity },
    ProductCodeDelivery: productFor(s, country),
    Reference: p.reference,
    CustomerOrderNumber: p.reference.slice(0, 35),
    DeliveryDate: `${d}-${m}-${y} 00:00:00`,
  };
  if (contact.Email || contact.TelNr) shipment.Contacts = [contact];
  if (nonEu) {
    const customs: Record<string, unknown> = {
      Currency: 'EUR',
      ShipmentType: s.customsType,
      HandleAsNonDeliverable: false,
      Content: [
        {
          Description: POSTNL_CUSTOMS_DESCRIPTION,
          Quantity: p.quantity,
          Weight: SONGDECK_WEIGHT_GRAMS * p.quantity,
          Value: (customsValueCents(p.quantity, p.valueCents) / 100).toFixed(2),
          HSTariffNr: SONGDECK_HS_CODE,
          CountryOfOrigin: SONGDECK_ORIGIN,
        },
      ],
    };
    if (s.customsType !== 'Gift') {
      customs.Invoice = true;
      customs.InvoiceNr = p.reference;
    }
    if (country === 'NO' && s.voecNumber) customs.TrustedShipperID = s.voecNumber;
    shipment.Customs = customs;
  }

  const sender: Record<string, string> = {
    AddressType: '02',
    CompanyName: s.sender.companyName,
    Street: s.sender.street,
    HouseNr: s.sender.houseNr,
    Zipcode: s.sender.zipcode.replace(/\s+/g, ''),
    City: s.sender.city,
    Countrycode: s.sender.countrycode.toUpperCase(),
  };
  if (s.sender.houseNrExt) sender.HouseNrExt = s.sender.houseNrExt;
  const customer: Record<string, unknown> = {
    CustomerCode: s.customerCode,
    CustomerNumber: s.customerNumber,
    Address: sender,
  };
  if (s.collectionLocation) customer.CollectionLocation = s.collectionLocation;
  if (s.sender.email) customer.Email = s.sender.email;

  return {
    Customer: customer,
    Message: { MessageID: opts.messageId.slice(0, 12), MessageTimeStamp: postnlStamp(opts.now), Printertype: 'GraphicFile|JPG 300 dpi' },
    Shipments: [shipment],
  };
}

export type PostnlLabelResult =
  | { ok: true; barcode: string; productCode: string; labels: { type: string; base64: string; outputType: string }[]; warnings: string[] }
  | { ok: false; error: string };

type Msg = { Code?: string; Description?: string; Error?: string; Message?: string };

function messages(list: unknown): string[] {
  return (Array.isArray(list) ? (list as Msg[]) : [])
    .map((e) => [e.Code, e.Description ?? e.Error ?? e.Message].filter(Boolean).join(' '))
    .filter(Boolean);
}

export function parseLabelResponse(status: number, body: unknown): PostnlLabelResult {
  const b = (body ?? {}) as Record<string, unknown>;
  if (status === 401 || status === 403) return { ok: false, error: 'PostNL refused the API key (401). Check POSTNL_API_KEY, and sandbox vs production.' };
  if (status === 429) return { ok: false, error: 'PostNL says too many requests (429). Try again in a minute.' };
  const top = messages(b.Errors).concat(messages((b as { errors?: unknown }).errors));
  if (status >= 400) {
    const fault = (b as { fault?: { faultstring?: string } }).fault?.faultstring;
    return { ok: false, error: `PostNL ${status}: ${top.join('; ') || fault || 'no reason given'}` };
  }
  const rs = (Array.isArray(b.ResponseShipments) ? b.ResponseShipments : [])[0] as Record<string, unknown> | undefined;
  if (!rs) return { ok: false, error: `PostNL answered without a shipment${top.length ? `: ${top.join('; ')}` : ''}.` };
  const errs = messages(rs.Errors);
  if (errs.length) return { ok: false, error: `PostNL: ${errs.join('; ')}` };
  const labels = (Array.isArray(rs.Labels) ? rs.Labels : [])
    .map((l: Record<string, unknown>) => ({
      type: String(l.Labeltype ?? 'Label'),
      base64: String(l.Content ?? ''),
      outputType: String(l.OutputType ?? 'JPG'),
    }))
    .filter((l) => l.base64);
  const barcode = String(rs.Barcode ?? '');
  if (!barcode || !labels.length) return { ok: false, error: 'PostNL answered without a barcode or a label.' };
  return { ok: true, barcode, productCode: String(rs.ProductCodeDelivery ?? ''), labels, warnings: messages(rs.Warnings) };
}
