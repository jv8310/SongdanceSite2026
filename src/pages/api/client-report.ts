// POST { form, page, email } from BrowserFallbacks.astro: a checkout form was
// submitted and its own script never took the submit (an older browser whose
// scripts failed). Logged as `client.checkout.blocked` with the browser, so a
// buyer who says "the button did nothing" can be found, and so can the browser
// that caused it. Always answers 204: nothing on the page waits for it.

import type { APIRoute } from 'astro';
import { logEventSafe } from '../../lib/registrations/db';
import { parseClientReport } from '../../lib/client-report';

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
  try {
    const text = (await request.text()).slice(0, 2000);
    let raw: unknown = null;
    try {
      raw = JSON.parse(text);
    } catch {}
    const report = parseClientReport(raw);
    if (report) {
      await logEventSafe(locals.runtime.env.DB, {
        registration_id: null,
        kind: 'client.checkout.blocked',
        source: 'system',
        payload: {
          ...report,
          user_agent: (request.headers.get('user-agent') ?? '').slice(0, 300),
        },
      });
    }
  } catch {}
  return new Response(null, { status: 204 });
};
