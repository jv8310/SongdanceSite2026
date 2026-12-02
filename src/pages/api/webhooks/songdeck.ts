// Songdeck app → the site's marketing list. The logic and the rules are in
// src/lib/songdeck/webhook.ts; this file only wires the request to it and logs.
//
//   POST https://songdance.co/api/webhooks/songdeck
//   Authorization: Bearer <SONGDECK_WEBHOOK_SECRET>   (wrangler secret put SONGDECK_WEBHOOK_SECRET)
//
// Every call is logged (console + an `events` row, kind `songdeck.webhook`)
// with the address, the event and the result — never the Authorization header.
// A call with a wrong key is logged to the console only, so nobody without the
// key can write rows.

import type { APIRoute } from 'astro';
import { handleSongdeckWebhook } from '../../../lib/songdeck/webhook';
import { logEventSafe } from '../../../lib/registrations/db';

export const prerender = false;

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const POST: APIRoute = async ({ request, locals }) => {
  const runtime = (
    locals as {
      runtime?: {
        env?: { DB?: D1Database; SONGDECK_WEBHOOK_SECRET?: string };
        ctx?: { waitUntil?: (p: Promise<unknown>) => void };
      };
    }
  ).runtime;
  const db = runtime?.env?.DB;
  if (!db) return json(500, { ok: false, error: 'no-db' });

  const rawBody = (await request.text()).slice(0, 16_384);

  let outcome;
  try {
    outcome = await handleSongdeckWebhook({
      db,
      secret: runtime?.env?.SONGDECK_WEBHOOK_SECRET,
      authorization: request.headers.get('authorization'),
      rawBody,
    });
  } catch (err) {
    // A database error: 500, so Songdeck tries again later.
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[songdeck-webhook] error: ${msg}`);
    const write = logEventSafe(db, {
      registration_id: null,
      kind: 'songdeck.webhook',
      source: 'songdeck',
      payload: { result: 'error', error: msg.slice(0, 300) },
    });
    if (runtime?.ctx?.waitUntil) runtime.ctx.waitUntil(write);
    else await write;
    return json(500, { ok: false, error: 'server' });
  }

  const line = {
    email: outcome.email ?? null,
    event: outcome.event ?? null,
    result: outcome.result,
    status: outcome.status,
    ...(outcome.error ? { error: outcome.error } : {}),
  };
  console.log(`[songdeck-webhook] ${JSON.stringify(line)}`);

  if (outcome.result !== 'unauthorized' && outcome.result !== 'not-configured') {
    const write = logEventSafe(db, {
      registration_id: null,
      kind: 'songdeck.webhook',
      source: 'songdeck',
      payload: line,
    });
    if (runtime?.ctx?.waitUntil) runtime.ctx.waitUntil(write);
    else await write;
  }

  return json(outcome.status, outcome.body);
};
