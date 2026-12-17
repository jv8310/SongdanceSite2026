// Google Places address suggestions for the Songdeck gift's shipping address
// (17 Dec 2026, Jacob: "let's add the autocomplete from google"). The buyer types
// the start of their street, the checkout shows Google's addresses under the
// field, and a pick fills street, city, postal code, region and country at once.
//
// Places API (New), called from the server so the key never reaches a page:
//   POST https://places.googleapis.com/v1/places:autocomplete   (the list)
//   GET  https://places.googleapis.com/v1/places/{id}           (the pick)
// Both carry the same session token, so Google bills a typed-and-picked address
// as one session rather than per keystroke.
//
// Setup: enable "Places API (New)" on the Google Cloud project. The key is
// GOOGLE_PLACES_KEY, else the address check's GOOGLE_ADDRESS_VALIDATION_KEY (when
// that key is restricted to some APIs, add Places API (New) to its list). No key,
// a refusal or a timeout → no suggestions, and the fields work as before: this
// is a convenience, never a gate.
//
// No imports on purpose: `npm test` loads this file under plain node.

const AUTOCOMPLETE_URL = 'https://places.googleapis.com/v1/places:autocomplete';
const PLACE_URL = 'https://places.googleapis.com/v1/places/';

// The buyer is typing; an answer later than this is no use to them.
export const PLACES_TIMEOUT_MS = 3000;

// Addresses, not shops or towns. If Google ever refuses these types, the call
// is made again without them (see placeSuggestions).
const ADDRESS_TYPES = ['street_address', 'premise', 'subpremise', 'route'];

export type PlacesEnv = {
  GOOGLE_PLACES_KEY?: string;
  GOOGLE_ADDRESS_VALIDATION_KEY?: string;
};

export function placesKey(env: PlacesEnv): string {
  return (env.GOOGLE_PLACES_KEY ?? '').trim() || (env.GOOGLE_ADDRESS_VALIDATION_KEY ?? '').trim();
}

export type PlaceSuggestion = {
  id: string;
  main: string;
  secondary: string;
};

export type SuggestResult =
  | { configured: false }
  | { configured: true; ok: false; status: number }
  | { configured: true; ok: true; suggestions: PlaceSuggestion[] };

export type PickedAddress = {
  line1: string;
  line2: string;
  city: string;
  region: string;
  postal_code: string;
  country: string; // ISO-2, upper case
};

export type PlaceResult =
  | { configured: false }
  | { configured: true; ok: false; status: number }
  | { configured: true; ok: true; address: PickedAddress };

// What the browser may send. Anything else is cut down before Google sees it.
export function cleanSessionToken(raw: unknown): string {
  return String(raw ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 36);
}

export function cleanLanguage(raw: unknown): string {
  const s = String(raw ?? '').trim();
  return /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(s) ? s : '';
}

export function cleanRegion(raw: unknown): string {
  const s = String(raw ?? '').trim().toLowerCase();
  return /^[a-z]{2}$/.test(s) ? s : '';
}

export function cleanPlaceId(raw: unknown): string {
  const s = String(raw ?? '').trim();
  return /^[A-Za-z0-9_-]{10,300}$/.test(s) ? s : '';
}

type AutocompleteResponse = {
  suggestions?: Array<{
    placePrediction?: {
      placeId?: string;
      text?: { text?: string };
      structuredFormat?: {
        mainText?: { text?: string };
        secondaryText?: { text?: string };
      };
    };
  }>;
};

// Google's answer → the list the page shows. Pure, tested.
export function suggestionsFromResponse(body: AutocompleteResponse): PlaceSuggestion[] {
  const out: PlaceSuggestion[] = [];
  for (const s of body.suggestions ?? []) {
    const p = s.placePrediction;
    if (!p?.placeId) continue;
    const main = p.structuredFormat?.mainText?.text ?? p.text?.text ?? '';
    if (!main) continue;
    out.push({ id: p.placeId, main, secondary: p.structuredFormat?.secondaryText?.text ?? '' });
  }
  return out.slice(0, 5);
}

type Component = { longText?: string; shortText?: string; types?: string[] };

// Where the house number goes before the street, written that way on an envelope.
const NUMBER_FIRST = new Set([
  'US', 'CA', 'GB', 'IE', 'AU', 'NZ', 'FR', 'MC', 'LU', 'ZA', 'IN', 'SG', 'MY', 'PH', 'HK', 'IL',
]);
// Where a state is written short ("CA", "ON", "NSW").
const SHORT_REGION = new Set(['US', 'CA', 'AU']);

// Google's address components (and its formatted address) → our fields. Pure,
// tested. The street line is the first part of Google's own formatted address
// when that part holds the street, since Google writes it the country's way
// ("Kerkstraat 12", "12 Rue de Rivoli", "1600 Amphitheatre Pkwy"); else it is
// put together from the pieces.
export function addressFromPlace(place: {
  addressComponents?: Component[];
  formattedAddress?: string;
}): PickedAddress | null {
  const comps = place.addressComponents ?? [];
  const find = (type: string) => comps.find((c) => (c.types ?? []).includes(type));
  const long = (type: string) => (find(type)?.longText ?? '').trim();
  const short = (type: string) => (find(type)?.shortText ?? '').trim();

  const country = short('country').toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return null;

  const number = long('street_number');
  const routeLong = long('route');
  const routeShort = short('route');
  const sub = long('subpremise');

  let line1 = '';
  const first = (place.formattedAddress ?? '').split(',')[0]?.trim() ?? '';
  const hasRoute = !!routeLong && (first.includes(routeLong) || (!!routeShort && first.includes(routeShort)));
  if (first && hasRoute && (!number || first.includes(number))) {
    line1 = first;
  } else if (routeLong) {
    line1 = number
      ? NUMBER_FIRST.has(country) ? `${number} ${routeLong}` : `${routeLong} ${number}`
      : routeLong;
  } else {
    line1 = long('premise') || first;
  }

  const line2 = sub && !line1.includes(sub) ? sub : '';
  const city =
    long('locality') ||
    long('postal_town') ||
    long('sublocality_level_1') ||
    long('sublocality') ||
    long('administrative_area_level_3') ||
    long('administrative_area_level_2');
  const region = SHORT_REGION.has(country)
    ? short('administrative_area_level_1') || long('administrative_area_level_1')
    : long('administrative_area_level_1');

  if (!line1) return null;
  return { line1, line2, city, region, postal_code: long('postal_code'), country };
}

async function call(url: string, init: RequestInit): Promise<Response | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PLACES_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function placeSuggestions(
  env: PlacesEnv,
  opts: { input: string; region?: string; language?: string; session?: string },
): Promise<SuggestResult> {
  const key = placesKey(env);
  if (!key) return { configured: false };

  const send = (types: boolean, region: string | undefined) => {
    const body: Record<string, unknown> = { input: opts.input };
    if (types) body.includedPrimaryTypes = ADDRESS_TYPES;
    if (region) body.includedRegionCodes = [region];
    if (opts.language) body.languageCode = opts.language;
    if (opts.session) body.sessionToken = opts.session;
    return call(AUTOCOMPLETE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask':
          'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat',
      },
      body: JSON.stringify(body),
    });
  };

  const once = async (region: string | undefined): Promise<SuggestResult> => {
    let res = await send(true, region);
    if (res && res.status === 400) res = await send(false, region);
    if (!res) return { configured: true, ok: false, status: 0 };
    if (!res.ok) return { configured: true, ok: false, status: res.status };
    try {
      return { configured: true, ok: true, suggestions: suggestionsFromResponse(await res.json()) };
    } catch {
      return { configured: true, ok: false, status: 0 };
    }
  };
  // The country field is filled from the billing country, and a gift may go
  // abroad: nothing found there → ask once without the country.
  const first = await once(opts.region);
  if (opts.region && first.configured && first.ok && first.suggestions.length === 0) {
    return once(undefined);
  }
  return first;
}

export async function placeAddress(
  env: PlacesEnv,
  opts: { id: string; language?: string; session?: string },
): Promise<PlaceResult> {
  const key = placesKey(env);
  if (!key) return { configured: false };
  const qs = new URLSearchParams();
  if (opts.session) qs.set('sessionToken', opts.session);
  if (opts.language) qs.set('languageCode', opts.language);
  const res = await call(`${PLACE_URL}${encodeURIComponent(opts.id)}?${qs}`, {
    headers: {
      'X-Goog-Api-Key': key,
      'X-Goog-FieldMask': 'addressComponents,formattedAddress',
    },
  });
  if (!res) return { configured: true, ok: false, status: 0 };
  if (!res.ok) return { configured: true, ok: false, status: res.status };
  try {
    const address = addressFromPlace(await res.json());
    return address ? { configured: true, ok: true, address } : { configured: true, ok: false, status: 0 };
  } catch {
    return { configured: true, ok: false, status: 0 };
  }
}
