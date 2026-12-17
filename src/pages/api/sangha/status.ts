import type { APIRoute } from 'astro';
import { edgeTimezone } from '../../../lib/geo';
import { sanghaTicketSlug } from '../../../lib/sangha/rules';
import { cleanEmail, hasPaidSanghaTicket, loadSanghaSessions, sanghaWhen } from '../../../lib/sangha/sessions';

export const prerender = false;

// What /sangha repaints once it knows more than the server did at render time:
// the reader's own timezone (the browser's, where it differs from the edge's
// guess) and, with an address, which dates are already theirs and whether they
// pay the students' half. The same answer the page was rendered from
// (src/lib/sangha/sessions.ts), so the two cannot disagree.
//
// POST { email?, tz? }, so the address stays out of URLs and logs. No secret: the address is the credential here, as on the live pass page's own
// status call and on /access. It says "yours already" and "current student", never why.
export const POST: APIRoute = async ({ request, locals }) => {
  const env = locals.runtime.env;
  let body: { email?: string; tz?: string };
  try {
    body = (await request.json()) as { email?: string; tz?: string };
  } catch {
    body = {};
  }
  const email = cleanEmail(body.email);
  const tz = validTz(body.tz ?? null) ?? edgeTimezone(locals) ?? 'Europe/Brussels';

  const listing = await loadSanghaSessions(env, email || null);
  const sessions = await Promise.all(
    listing.sessions.map(async (s) => {
      const paid = email && !s.open ? await hasPaidSanghaTicket(env.DB, email, sanghaTicketSlug(s.id)) : false;
      return {
        id: s.id,
        when: sanghaWhen(s, tz),
        open: s.open === true || paid,
        ticket: s.ticket === true || paid,
      };
    }),
  );

  return new Response(JSON.stringify({ answered: listing.answered, student: listing.student, sessions }), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
};

function validTz(raw: string | null): string | null {
  const tz = (raw ?? '').trim().slice(0, 64);
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}
