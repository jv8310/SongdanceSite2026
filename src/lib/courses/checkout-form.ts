// A course checkout that still works when the page's JavaScript does not
// (December 2026). Pure: no value imports, so `npm test` reads it directly.
//
// Why: the Forgiveness form's submit handler was attached at the end of its
// script, after a first render that called `Element.replaceChildren` — which
// Safari only has from 14 (iPhones and iPads that stopped at iOS 12–13 never
// get it). There the render threw, no handler was attached, and "Continue to
// payment" fell back to the browser's own submit: a GET of the same page with
// the fields in the URL. The page reloaded and filled itself in again from
// ?email=, so to the buyer the button "did nothing", and the server never saw
// a checkout (no order row, no event). A customer on 9 Dec 2026 hit exactly
// that.
//
// Now the form carries method="post" and the checkout's own action, so with no
// script — or a script that failed — the browser posts the fields to the
// checkout itself, which answers with a redirect: to the payment page, or back
// to the form with one of the error codes below. With the script working,
// nothing changes: it still posts JSON and redirects itself.

export type FormLike = {
  get(name: string): unknown;
  getAll(name: string): unknown[];
};

export type CheckoutFormBody = {
  first_name: string;
  last_name: string;
  email: string;
  country: string;
  country_search: string;
  company_name: string;
  vat_number: string;
  consent_terms: boolean;
  discount_percent?: string;
  adiscount_percent?: string;
  provider: 'stripe';
  bumps: string[];
};

// A browser's own submit of a <form>: url-encoded, or multipart with
// enctype="multipart/form-data". Anything else (the script's JSON) is not.
export function isFormPost(contentType: string | null | undefined): boolean {
  const ct = String(contentType ?? '').toLowerCase();
  return ct.startsWith('application/x-www-form-urlencoded') || ct.startsWith('multipart/form-data');
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

// The register form's fields as the checkout's JSON body. A ticked checkbox
// arrives as "on"; an unticked one not at all.
export function checkoutBodyFromForm(form: FormLike): CheckoutFormBody {
  const pct = (name: string) => {
    const v = str(form.get(name)).trim();
    return /^\d{1,3}$/.test(v) ? v : undefined;
  };
  return {
    first_name: str(form.get('first_name')),
    last_name: str(form.get('last_name')),
    email: str(form.get('email')),
    country: str(form.get('country')),
    country_search: str(form.get('country_search')),
    company_name: str(form.get('company_name')),
    vat_number: str(form.get('vat_number')),
    consent_terms: str(form.get('consent_terms')) !== '',
    discount_percent: pct('discount_percent'),
    adiscount_percent: pct('adiscount_percent'),
    provider: 'stripe',
    bumps: form.getAll('bump').map(str).filter(Boolean),
  };
}

// Why a checkout was refused, as a code the page turns back into words. The
// form path carries the code in the URL, never the words, so a link cannot put
// text of its own choosing on our page.
export const CHECKOUT_ERRORS = {
  invalid: 'Something went wrong with the form. Please try again.',
  closed: 'Registration for the December sessions has closed. Write to support@songdance.co and we will help.',
  paypal: 'PayPal is not available right now. Please pay by card.',
  name: 'First name, last name and email are required.',
  email: 'Please enter a valid email address.',
  country: 'Please select your country from the list.',
  consent: 'Please agree to the terms to continue.',
  vat_company: 'Please add your company name to use a VAT number.',
  vat_format:
    'That VAT number does not look right. It should start with the two-letter country code (e.g. BE0123456789).',
  server: 'We could not open the payment page. Please try again, or write to support@songdance.co and we will register you.',
} as const;

export type CheckoutErrorCode = keyof typeof CHECKOUT_ERRORS;

export function checkoutErrorMessage(code: string | null | undefined): string {
  if (!code) return '';
  return (CHECKOUT_ERRORS as Record<string, string>)[code] ?? CHECKOUT_ERRORS.server;
}

// Back to the form after a refused form post, with what the buyer typed that
// the page knows how to fill in again (the same ?email= / ?first_name= /
// ?last_name= a broadcast link carries), the country, and the discount.
export function checkoutFormReturnPath(
  pagePath: string,
  code: CheckoutErrorCode,
  body: Partial<CheckoutFormBody>,
  countryCode?: string | null,
): string {
  const q = new URLSearchParams();
  q.set('checkout_error', code);
  const keep = (k: string, v: string | undefined | null) => {
    const t = String(v ?? '').trim().slice(0, 100);
    if (t) q.set(k, t);
  };
  keep('email', body.email);
  keep('first_name', body.first_name);
  keep('last_name', body.last_name);
  keep('country', countryCode);
  keep('discount', body.discount_percent);
  keep('adiscount', body.adiscount_percent);
  return `${pagePath}?${q.toString()}#register`;
}
