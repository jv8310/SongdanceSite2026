import type { APIRoute } from 'astro';
import { readCookie, verifySession } from '../../../lib/registrations/auth';
import {
  createIntakeForProduct,
  saveIntakeFlow,
  setIntakeActive,
} from '../../../lib/intake/flows-db';

export const prerender = false;

// The actions of /admin/intakes/flows: give a product an intake, switch one
// off ("no intake"), save which questions it asks and its own questions, or
// put back the default. Back to the page with a flash.
export const POST: APIRoute = async ({ request, locals }) => {
  const env = locals.runtime.env;
  if (!(await verifySession(env.ADMIN_SESSION_SECRET, readCookie(request)))) {
    return new Response('Unauthorized', { status: 401 });
  }
  const form = await request.formData();
  const action = String(form.get('action') ?? '');
  const slug = String(form.get('slug') ?? '').trim();
  const back = (flash: string, tone: 'ok' | 'warn' = 'ok', anchor = slug) =>
    new Response(null, {
      status: 302,
      headers: {
        Location: `/admin/intakes/flows?flash=${encodeURIComponent(flash)}&tone=${tone}${anchor ? `#flow-${encodeURIComponent(anchor)}` : ''}`,
      },
    });

  if (action === 'create') {
    const r = await createIntakeForProduct(env.DB, Number(form.get('product_id')));
    return r.ok ? back('Intake created with the default questions.', 'ok', r.slug) : back('That product was not found.', 'warn');
  }
  if (action === 'off' || action === 'on') {
    const done = await setIntakeActive(env.DB, slug, action === 'on');
    return back(done ? (action === 'on' ? 'Intake switched on.' : 'No intake: switched off. Its intakes are kept.') : 'Not found.', done ? 'ok' : 'warn');
  }
  if (action === 'default') {
    const r = await saveIntakeFlow(env.DB, slug, null);
    return back(r.ok ? 'Back to the default questions.' : 'Not found.', r.ok ? 'ok' : 'warn');
  }
  if (action === 'save') {
    const steps = form.getAll('steps').map(String);
    const extraRaw = String(form.get('extra') ?? '').trim();
    let extra: unknown = null;
    if (extraRaw) {
      try {
        extra = JSON.parse(extraRaw);
      } catch {
        return back('Own questions: that is not valid JSON.', 'warn');
      }
    }
    const onlyNew = form.get('onlyNew') === '1';
    const r = await saveIntakeFlow(env.DB, slug, { steps, extra, onlyNew });
    if (!r.ok) return back(r.errors?.join(' ') ?? 'Not saved.', 'warn');
    return back('Questions saved.');
  }
  return back('Unknown action.', 'warn');
};
