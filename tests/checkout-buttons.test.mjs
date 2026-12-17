// The 12-week and certification pay buttons must always answer (December 2026).
// On 15 Dec 2026, after a live workshop, a buyer on /courses/12-week pressed
// "Continue to payment" and "Pay with PayPal" and nothing happened; no order was
// made. The Songdeck gift was showing (its hour after a workshop), she had typed
// a shipping address, and Google had tidied it: the "use this?" box appeared
// inside the gift panel, ~1,500 px above the buttons, and every press only put
// it back there. The address check also had no time limit. Run with `npm test`.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  resolveShipping,
  SUGGESTION_PENDING_MESSAGE,
} from '../src/lib/client/deck-gift-shipping.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

// Just enough of the DOM for the helper: inputs by name, attributes on the
// root, the suggestion slot with its two buttons.
function fakeRoot(values, { withSlot = true } = {}) {
  const attrs = new Map();
  const inputs = {};
  for (const [name, value] of Object.entries(values)) inputs[name] = { value };
  const buttons = {};
  const slot = {
    scrolled: 0,
    _html: '',
    set innerHTML(v) {
      this._html = v;
      for (const k of Object.keys(buttons)) delete buttons[k];
      for (const m of v.matchAll(/data-dg="(\w+)"/g)) {
        const listeners = [];
        buttons[m[1]] = { listeners, addEventListener: (_t, fn) => listeners.push(fn), click: () => listeners.forEach((f) => f()) };
      }
    },
    get innerHTML() { return this._html; },
    querySelector(sel) {
      const m = sel.match(/data-dg="(\w+)"/);
      return m ? buttons[m[1]] ?? null : null;
    },
    scrollIntoView() { this.scrolled++; },
  };
  const root = {
    slot,
    buttons,
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    removeAttribute: (k) => attrs.delete(k),
    querySelector(sel) {
      if (sel === '[data-slot="gift-verify"]') return withSlot ? slot : null;
      const m = sel.match(/^\[name="([^"]+)"\]$/);
      return m ? inputs[m[1]] ?? null : null;
    },
    querySelectorAll: () => [],
  };
  return root;
}

const ADDRESS = {
  shipping_name: 'Ann Lee',
  shipping_line1: '12 main street',
  shipping_line2: '',
  shipping_city: 'springfield',
  shipping_region: '',
  shipping_postal_code: '',
  shipping_country: 'US',
};

const SUGGESTION = {
  configured: true,
  ok: true,
  needsConfirmation: true,
  suggestion: { line1: '12 Main St', city: 'Springfield', region: 'IL', postal_code: '62701', country: 'US' },
};

function withFetch(impl, fn) {
  const saved = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (...args) => { calls++; return impl(...args); };
  return Promise.resolve(fn(() => calls)).finally(() => { globalThis.fetch = saved; });
}

const opts = (extra = {}) => ({ billingCountry: 'US', first: 'Ann', last: 'Lee', resubmit: () => {}, ...extra });

test('a tidied address is shown in view, with a message for beside the buttons', () =>
  withFetch(async () => ({ json: async () => SUGGESTION }), async () => {
    const root = fakeRoot(ADDRESS);
    const r = await resolveShipping(root, opts());
    assert.equal(r.status, 'pending');
    assert.equal(r.message, SUGGESTION_PENDING_MESSAGE);
    assert.ok(r.message.length > 0, 'the caller has something to say by the button');
    assert.ok(root.slot.innerHTML.includes('Use this address'));
    assert.equal(root.slot.scrolled, 1, 'the box is brought into view');
  }));

test('pressing pay again with the box still open goes on with what was typed', () =>
  withFetch(async () => ({ json: async () => SUGGESTION }), async (calls) => {
    const root = fakeRoot(ADDRESS);
    assert.equal((await resolveShipping(root, opts())).status, 'pending');
    const second = await resolveShipping(root, opts());
    assert.equal(second.status, 'ok');
    assert.equal(second.payload.shipping_line1, '12 main street');
    assert.equal(second.payload.shipping_verified, false);
    assert.equal(calls(), 1, 'no second address check, no second box');
    assert.equal(root.slot.innerHTML, '');
    // And the press after that, too.
    assert.equal((await resolveShipping(root, opts())).status, 'ok');
  }));

test('"Use this address" fills it in and goes on through the same checkout', () =>
  withFetch(async () => ({ json: async () => SUGGESTION }), async () => {
    const root = fakeRoot(ADDRESS);
    let resubmits = 0;
    await resolveShipping(root, opts({ resubmit: () => resubmits++ }));
    root.buttons.use.click();
    assert.equal(resubmits, 1);
    const r = await resolveShipping(root, opts());
    assert.equal(r.status, 'ok');
    assert.equal(r.payload.shipping_line1, '12 Main St');
    assert.equal(r.payload.shipping_verified, true);
  }));

test('an address check that never answers does not hold the checkout', () =>
  withFetch(() => new Promise(() => {}), async () => {
    const root = fakeRoot(ADDRESS);
    const started = Date.now();
    const r = await resolveShipping(root, opts({ timeoutMs: 50 }));
    assert.equal(r.status, 'ok');
    assert.equal(r.payload.shipping_verified, false);
    assert.ok(Date.now() - started < 1000);
  }));

test('an address check that fails, or answers nonsense, ships what was typed', async () => {
  for (const impl of [
    async () => { throw new TypeError('Load failed'); },
    async () => ({ json: async () => { throw new SyntaxError('bad json'); } }),
    async () => ({ json: async () => null }),
  ]) {
    await withFetch(impl, async () => {
      const r = await resolveShipping(fakeRoot(ADDRESS), opts());
      assert.equal(r.status, 'ok');
      assert.equal(r.payload.shipping_line1, '12 main street');
    });
  }
});

test('with nowhere to show a suggestion, the checkout goes on at once', () =>
  withFetch(async () => ({ json: async () => SUGGESTION }), async () => {
    let resubmits = 0;
    const r = await resolveShipping(fakeRoot(ADDRESS, { withSlot: false }), opts({ resubmit: () => resubmits++ }));
    assert.equal(r.status, 'ok');
    assert.equal(resubmits, 0, 'no re-entrant call into a checkout that is still running');
  }));

test('no address skips the gift, half an address says what is missing', async () => {
  assert.equal((await resolveShipping(fakeRoot({ ...ADDRESS, shipping_line1: '' }), opts())).status, 'skip');
  const r = await resolveShipping(fakeRoot({ ...ADDRESS, shipping_city: '' }), opts());
  assert.equal(r.status, 'error');
  assert.match(r.message, /city/);
});

test('the 12-week buttons: busy while working, always restored, a pending press says so', () => {
  const src = read('src/components/svh-twelve-week/TWRegister.astro');
  const checkout = src.slice(src.indexOf('// ---- Checkout'));
  assert.match(checkout, /setBusy\('Checking your address…'\)/);
  assert.match(checkout, /if \(busy\) return;/);
  // A pending result answers beside the button, never a bare `return;`.
  assert.doesNotMatch(checkout, /status === 'pending'\) return;/);
  assert.match(checkout, /status === 'pending'\) return say\(ship\.message\)/);
  // A failure in the page's own code restores the buttons and is reported.
  assert.match(checkout, /\.catch\(\(\) => \{[\s\S]*?restore\(\);[\s\S]*?reportCheckoutProblem\(/);
  // Both buttons start the checkout themselves, each with its own gateway.
  assert.match(checkout, /cta\.addEventListener\('click', \(\) => startCheckout\('stripe'\)\)/);
  assert.match(checkout, /paypalBtn\?\.addEventListener\('click', \(\) => startCheckout\('paypal'\)\)/);
  assert.doesNotMatch(checkout, /cta\.click\(\)/);
  // A country autofilled in another language is read, as on the Forgiveness form.
  assert.match(src, /findCountryByName\(countrySearch\.value\)/);
});

test('the certification buttons say why a press stopped at the address', () => {
  const src = read('src/components/certification-course/CCRegister.astro');
  assert.doesNotMatch(src, /status === 'pending'\) return;/);
  assert.match(src, /Checking your address…/);
});

test('the server gives Google a time limit', () => {
  const src = read('src/lib/address/google-validate.ts');
  assert.match(src, /signal: controller\.signal/);
  assert.match(src, /setTimeout\(\(\) => controller\.abort\(\), GOOGLE_VALIDATE_TIMEOUT_MS\)/);
});

// 16 Dec 2026: the gift's address fields shifted while typing (they were lined
// up along the bottom, so whatever autofill adds under an input pushed it up),
// and the browser did not offer the saved address for them.
test('the gift address fields sit at the top of their row', () => {
  const css = read('src/styles/course-checkout.css');
  assert.match(css, /\.tw-reg-gift-ship \.tw-reg-fields \{ align-items: start; \}/);
  assert.doesNotMatch(css, /gift-ship \.tw-reg-fields \{ align-items: end; \}/);
});

test('the gift address fields ask the browser for a shipping address', () => {
  for (const f of [
    'src/components/svh-twelve-week/TWRegister.astro',
    'src/components/certification-course/CCRegister.astro',
  ]) {
    const src = read(f);
    for (const tok of ['name', 'address-line1', 'address-line2', 'address-level2', 'postal-code', 'address-level1', 'country']) {
      assert.match(src, new RegExp(`autocomplete="section-gift shipping ${tok}"`), `${f} ${tok}`);
    }
  }
});
