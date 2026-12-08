// The site's half of the member app's MCP tools for intake questions
// (8 Dec 2026, Jacob: Claude reads and changes which questions each course or
// retreat asks, and which has none). Reached only through the AppBridge
// entrypoint (src/worker-entrypoint.ts), never over HTTP.
//
// Questions only. No method here reads, returns or counts an intake's
// answers: those are health data and stay on the site's /admin/intakes.

import {
  createIntakeForProduct,
  listFlowOverview,
  saveIntakeFlow,
  setIntakeActive,
  type FlowOverviewRow,
} from '../intake/flows-db';
import { ASKABLE_STEPS } from '../intake/steps';
import { STEP_COPY } from '../intake/copy';
import { ALWAYS_ASKED } from '../intake/flows';

type FlowsEnv = { DB: D1Database };
type Log = (payload: Record<string, unknown>) => Promise<unknown>;

export type IntakeFlowsAnswer =
  | {
      ok: true;
      programs: FlowOverviewRow[];
      questions: { key: string; title: string; scope: 'core' | 'retreat'; follows?: string; always: boolean }[];
    }
  | { ok: false; error: string; message: string };

// Every course and retreat with its questions or "no intake", and the list of
// built-in questions a flow may choose from.
export async function intakeFlowsForApp(env: FlowsEnv): Promise<IntakeFlowsAnswer> {
  try {
    const programs = await listFlowOverview(env.DB);
    const always = new Set<string>(ALWAYS_ASKED);
    const questions = ASKABLE_STEPS.filter((s) => s.type !== 'intro' && s.type !== 'pause').map((s) => ({
      key: s.key,
      title: STEP_COPY.en[s.key]?.title ?? s.key,
      scope: (s.scope === 'retreat' ? 'retreat' : 'core') as 'core' | 'retreat',
      ...(s.showIf ? { follows: s.showIf.stepKey } : {}),
      always: always.has(s.key),
    }));
    return { ok: true, programs, questions };
  } catch {
    return { ok: false, error: 'not-ready', message: 'The site has no intake questions yet (migration 0115 is not applied).' };
  }
}

export type SaveIntakeFlowInput = {
  actor: string;
  // One of: set the questions of a program, put back its default, switch it
  // off ("no intake") or on, or give a product an intake.
  action: 'save' | 'default' | 'off' | 'on' | 'create';
  slug?: string; // the program (intake) slug, for every action but create
  productSlug?: string; // for create
  flow?: { steps: string[]; extra?: unknown }; // for save
};

export async function saveIntakeFlowForApp(
  env: FlowsEnv,
  input: SaveIntakeFlowInput,
  log: Log,
): Promise<{ ok: true; slug: string; message: string } | { ok: false; error: string; message: string; errors?: string[] }> {
  const done = async (slug: string, message: string) => {
    await log({ actor: input.actor, action: input.action, slug });
    return { ok: true as const, slug, message };
  };
  if (input.action === 'create') {
    const product = input.productSlug
      ? await env.DB.prepare(`SELECT id FROM products WHERE slug = ?`).bind(input.productSlug).first<{ id: number }>()
      : null;
    if (!product) return { ok: false, error: 'not-found', message: `No course or retreat with slug ${input.productSlug ?? '(none)'}.` };
    const r = await createIntakeForProduct(env.DB, product.id);
    return r.ok ? done(r.slug, 'Intake created with the default questions. A course\'s intake starts switched off: switch it on (action "on") once its questions are right; from then on new students see the card in the app.') : { ok: false, error: r.error, message: 'Not a course or retreat.' };
  }
  const slug = (input.slug ?? '').trim();
  if (!slug) return { ok: false, error: 'missing-slug', message: 'Name the intake by its slug.' };
  if (input.action === 'off' || input.action === 'on') {
    const ok = await setIntakeActive(env.DB, slug, input.action === 'on');
    return ok
      ? done(slug, input.action === 'on' ? 'Intake switched on.' : 'No intake: switched off. Its intakes are kept.')
      : { ok: false, error: 'not-found', message: `No intake ${slug}.` };
  }
  if (input.action === 'save' && !input.flow) {
    return { ok: false, error: 'missing-flow', message: 'Give the flow: { steps: [...], extra? }.' };
  }
  if (input.action === 'default' || input.action === 'save') {
    const r = await saveIntakeFlow(env.DB, slug, input.action === 'default' ? null : (input.flow ?? null));
    if (!r.ok) {
      return {
        ok: false,
        error: r.error,
        message: r.error === 'not-found' ? `No intake ${slug}.` : 'The questions were not saved.',
        ...(r.errors ? { errors: r.errors } : {}),
      };
    }
    return done(slug, input.action === 'default' ? 'Back to the default questions.' : 'Questions saved.');
  }
  return { ok: false, error: 'bad-action', message: 'Unknown action.' };
}
