// Address suggestions for the Songdeck gift's shipping fields (CCRegister /
// TWRegister, src/lib/client/address-autocomplete.ts). Two shapes:
//   POST { q, country?, lang?, session? }  → { configured, suggestions }
//   POST { place, lang?, session? }        → { configured, address }
// The Google key stays here (src/lib/address/google-places.ts). Fail-open: no
// key, a refusal or a timeout answers configured:false or an empty list, and the
// buyer types the address as before.

import type { APIRoute } from 'astro';
import {
  cleanLanguage,
  cleanPlaceId,
  cleanRegion,
  cleanSessionToken,
  placeAddress,
  placeSuggestions,
} from '../../../lib/address/google-places';

export const prerender = false;

type Body = { q?: string; place?: string; country?: string; lang?: string; session?: string };

export const POST: APIRoute = async ({ request, locals }) => {
  const env = locals.runtime.env;
  let payload: Body;
  try {
    payload = (await request.json()) as Body;
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }
  const language = cleanLanguage(payload.lang);
  const session = cleanSessionToken(payload.session);

  if (payload.place !== undefined) {
    const id = cleanPlaceId(payload.place);
    if (!id) return json({ configured: true, address: null });
    const r = await placeAddress(env, { id, language, session });
    if (!r.configured) return json({ configured: false, address: null });
    return json({ configured: true, address: r.ok ? r.address : null, status: r.ok ? undefined : r.status });
  }

  const q = String(payload.q ?? '').trim().slice(0, 120);
  if (q.length < 3) return json({ configured: true, suggestions: [] });
  const r = await placeSuggestions(env, { input: q, region: cleanRegion(payload.country), language, session });
  if (!r.configured) return json({ configured: false, suggestions: [] });
  return json({ configured: true, suggestions: r.ok ? r.suggestions : [], status: r.ok ? undefined : r.status });
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
