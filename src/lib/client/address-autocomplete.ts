// Google address suggestions under the Songdeck gift's street field, shared by
// the two course checkouts (CCRegister / TWRegister). Typing three letters or
// more lists up to five of Google's addresses; a pick (mouse, touch, or arrows +
// Enter) fills street, apartment, city, postal code, region and country.
//
// It only answers typing (an InputEvent with an inputType): a browser's own
// autofill fills every field at once and needs no list. When the server has no
// key, or Google refuses, the list stops for the rest of the page and the fields
// work as plain fields. The "Google Maps" line in the list is Google's
// attribution rule for suggestions shown without a map.

type Suggestion = { id: string; main: string; secondary: string };
type Picked = {
  line1: string;
  line2: string;
  city: string;
  region: string;
  postal_code: string;
  country: string;
};

const ENDPOINT = '/api/courses/address-suggest';
const DEBOUNCE_MS = 250;
const MIN_CHARS = 3;

function newSession(): string {
  const c = (window as unknown as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  let s = '';
  for (let i = 0; i < 32; i++) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

function lang(): string {
  return (navigator.language || '').split(',')[0] || '';
}

async function post(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// Google said this key may not use Places: asking again changes nothing.
function refused(r: Record<string, unknown> | null): boolean {
  return !!r && (r.configured === false || r.status === 401 || r.status === 403);
}

export function wireAddressAutocomplete(
  root: HTMLElement,
  opts: { country: () => string },
): void {
  const input = root.querySelector<HTMLInputElement>('[name="shipping_line1"]');
  const holder = input?.parentElement;
  if (!input || !holder) return;

  let off = false;
  let session = newSession();
  let timer: number | undefined;
  let seq = 0;
  let items: Suggestion[] = [];
  let active = -1;

  const listId = `addr-ac-${Math.random().toString(36).slice(2, 8)}`;
  const box = document.createElement('div');
  box.className = 'addr-ac';
  box.hidden = true;
  const list = document.createElement('ul');
  list.id = listId;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Address suggestions');
  const credit = document.createElement('div');
  credit.className = 'addr-ac-credit';
  credit.setAttribute('translate', 'no');
  credit.textContent = 'Google Maps';
  box.appendChild(list);
  box.appendChild(credit);
  holder.classList.add('addr-ac-holder');
  holder.appendChild(box);

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', listId);
  input.setAttribute('aria-expanded', 'false');

  const close = () => {
    box.hidden = true;
    items = [];
    active = -1;
    list.innerHTML = '';
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };

  const mark = (i: number) => {
    active = i;
    Array.prototype.forEach.call(list.children, (li: HTMLElement, n: number) => {
      li.setAttribute('aria-selected', n === i ? 'true' : 'false');
    });
    if (i >= 0) input.setAttribute('aria-activedescendant', `${listId}-${i}`);
    else input.removeAttribute('aria-activedescendant');
  };

  const set = (name: string, value: string) => {
    const el = root.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`);
    if (!el) return;
    if (el instanceof HTMLSelectElement) {
      const has = Array.prototype.some.call(el.options, (o: HTMLOptionElement) => o.value === value);
      if (has) el.value = value;
    } else {
      el.value = value;
    }
  };

  const fill = (a: Picked) => {
    set('shipping_line1', a.line1);
    set('shipping_line2', a.line2);
    set('shipping_city', a.city);
    set('shipping_postal_code', a.postal_code);
    set('shipping_region', a.region);
    if (a.country) set('shipping_country', a.country);
    // An address that changed is checked again at payment (wireShippingReset).
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  const pick = async (i: number) => {
    const s = items[i];
    if (!s) return;
    close();
    input.value = s.main;
    const r = await post({ place: s.id, lang: lang(), session });
    session = newSession();
    const address = r?.address as Picked | null | undefined;
    if (address && address.line1) fill(address);
    else input.dispatchEvent(new Event('change', { bubbles: true }));
    const postal = root.querySelector<HTMLInputElement>('[name="shipping_postal_code"]');
    // Most picks are complete; one without a postal code sends the buyer there.
    if (address && !address.postal_code && postal) postal.focus();
  };

  const render = () => {
    list.innerHTML = '';
    items.forEach((s, i) => {
      const li = document.createElement('li');
      li.id = `${listId}-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      const main = document.createElement('span');
      main.className = 'addr-ac-main';
      main.textContent = s.main;
      li.appendChild(main);
      if (s.secondary) {
        const sec = document.createElement('span');
        sec.className = 'addr-ac-sub';
        sec.textContent = s.secondary;
        li.appendChild(sec);
      }
      // Keep the focus in the field (and the label from re-focusing it).
      li.addEventListener('mousedown', (e) => e.preventDefault());
      li.addEventListener('click', (e) => {
        e.preventDefault();
        void pick(i);
      });
      list.appendChild(li);
    });
    box.hidden = items.length === 0;
    input.setAttribute('aria-expanded', items.length ? 'true' : 'false');
    active = -1;
  };

  const ask = async () => {
    const q = input.value.trim();
    if (off || q.length < MIN_CHARS) return close();
    const mine = ++seq;
    const r = await post({ q, country: opts.country(), lang: lang(), session });
    if (mine !== seq) return; // a newer keystroke is on its way
    if (refused(r)) {
      off = true;
      return close();
    }
    items = ((r?.suggestions as Suggestion[] | undefined) ?? []).slice(0, 5);
    if (document.activeElement !== input) return close();
    render();
  };

  input.addEventListener('input', (e) => {
    if (off) return;
    const typed = typeof (e as InputEvent).inputType === 'string' && (e as InputEvent).inputType !== '';
    if (!typed) return close();
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void ask(), DEBOUNCE_MS);
  });

  input.addEventListener('keydown', (e) => {
    if (box.hidden || !items.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      mark((active + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      mark(active <= 0 ? items.length - 1 : active - 1);
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault(); // never submits the checkout
      void pick(active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });

  input.addEventListener('blur', () => {
    window.setTimeout(close, 150);
  });
}
