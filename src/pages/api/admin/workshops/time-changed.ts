import type { APIRoute } from 'astro';
import { readCookie, verifySession } from '../../../../lib/registrations/auth';
import { getWorkshopById } from '../../../../lib/workshops/db';
import { sendTimeChangedNotice } from '../../../../lib/workshops/cron';

export const prerender = false;

// Admin action: email everyone with a seat on this session that it starts at
// another time, with their own link to move to another date. One email per
// person per new time (see lib/workshops/time-change.ts), so a second press is
// harmless.
export const POST: APIRoute = async ({ request, locals }) => {
  const env = locals.runtime.env;
  if (!(await verifySession(env.ADMIN_SESSION_SECRET, readCookie(request)))) {
    return new Response('Unauthorized', { status: 401 });
  }
  const form = await request.formData();
  const id = parseInt(String(form.get('workshop_id') ?? ''), 10);
  if (!Number.isFinite(id)) return new Response('Bad request', { status: 400 });
  const workshop = await getWorkshopById(env.DB, id);
  if (!workshop) return new Response('Not found', { status: 404 });

  // The page shows the time the email will name. Changed since it was opened →
  // send nothing, so nobody is told a time the admin did not see.
  const seen = String(form.get('starts_at_utc') ?? '');
  const result = seen === workshop.starts_at_utc
    ? await sendTimeChangedNotice(env, id)
    : { ok: false, sent: 0, failed: 0 };
  const flash = result.ok ? `time_sent_${result.sent}_${result.failed}` : 'time_error';
  return new Response(null, { status: 302, headers: { Location: `/admin/workshops/${id}?flash=${flash}` } });
};
