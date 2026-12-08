// The question flow of one intake program (course or retreat), chosen per
// program (Jacob, 8 Dec 2026: "decide what questions for which course or
// retreat, and which have none").
//
// A flow is stored on the program (`intake_retreats.flow_json`, migration
// 0115) as:
//   { "steps": ["full_name", "email", …],   // the built-in questions it asks
//     "extra": { title?, why?, questions: [...] },   // its own questions
//     "onlyNew": true }   // a returning person answers only what is new
// No flow = the default for its kind: a course the shared core, a retreat
// every question (steps.ts `stepsForKind`). `extra` has the shape of a
// retreat's travel section (transport.ts) and is checked by the same
// validator; its answers are stored under `extra_<key>` and, unlike the travel
// answers, are read by the assessor.
//
// A product with no program has no intake. The overview at
// /admin/intakes/flows lists every course and retreat with its flow or "No
// intake"; Claude reads and changes flows through the app's connector
// (AppBridge `intakeFlows` / `saveIntakeFlow`), never the answers.

import { ASKABLE_STEPS, STEPS, stepsForKind, type StepDef } from './steps';
import type { IntakeKind } from './events';
import type { Locale, StepCopy } from './copy';
import {
  tr,
  validateTransportSection,
  type TransportQuestion,
  type TransportSection,
} from './transport';

export interface IntakeFlow {
  steps: string[];
  extra: TransportSection | null;
  // Someone who sent an intake in the last year, opening this one from their
  // own invitation, is asked only the questions they have not answered yet;
  // the rest is carried over (the upgrade from the 12 weeks to the
  // certification course: Jacob, 8 Dec 2026, "a small additional intake").
  onlyNew?: boolean;
}

// How recent an earlier intake must be for its answers to be carried over
// rather than shown again for review.
export const CARRY_OVER_DAYS = 365;

// Asked by every flow: who it is, and the agreements (the submit step).
export const ALWAYS_ASKED = ['welcome', 'full_name', 'email', 'consent'] as const;

export const EXTRA_PREFIX = 'extra_';
export const extraStepKey = (q: TransportQuestion | string): string =>
  `${EXTRA_PREFIX}${typeof q === 'string' ? q : q.key}`;

const BUILT_IN_KEYS = new Set(STEPS.map((s) => s.key));
const ASKABLE_KEYS = new Set(ASKABLE_STEPS.map((s) => s.key));

export type FlowCheck = { ok: true; flow: IntakeFlow } | { ok: false; errors: string[] };

// Checks a flow from the admin or from Claude. Unknown keys are refused by
// name; the questions everyone must answer are put back if left out.
export function validateFlow(raw: unknown): FlowCheck {
  const errors: string[] = [];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: ['A flow is an object with "steps" and optionally "extra".'] };
  }
  const r = raw as { steps?: unknown; extra?: unknown; onlyNew?: unknown };
  if (!Array.isArray(r.steps)) {
    return { ok: false, errors: ['"steps" must be a list of question keys.'] };
  }
  const chosen = new Set<string>();
  for (const k of r.steps) {
    if (typeof k !== 'string' || !BUILT_IN_KEYS.has(k)) {
      errors.push(`Unknown question key: ${JSON.stringify(k)}.`);
      continue;
    }
    if (!ASKABLE_KEYS.has(k)) {
      errors.push(`"${k}" is no longer asked (therapy and psychiatric care are now two questions: therapist, psychiatric_care).`);
      continue;
    }
    chosen.add(k);
  }
  for (const k of ALWAYS_ASKED) chosen.add(k);
  // A follow-up needs the question it follows.
  for (const s of STEPS) {
    if (chosen.has(s.key) && s.showIf && !chosen.has(s.showIf.stepKey)) {
      errors.push(`"${s.key}" follows "${s.showIf.stepKey}", which the flow does not ask.`);
    }
  }
  let extra: TransportSection | null = null;
  if (r.extra !== undefined && r.extra !== null) {
    const check = validateTransportSection(r.extra);
    if (check.ok) {
      extra = check.section;
      for (const q of extra.questions) {
        if (BUILT_IN_KEYS.has(q.key)) errors.push(`Own question "${q.key}" uses a built-in key.`);
      }
    } else {
      errors.push(...check.errors.map((e) => `Own questions: ${e}`));
    }
  }
  if (r.onlyNew !== undefined && r.onlyNew !== null && typeof r.onlyNew !== 'boolean') {
    errors.push('"onlyNew" is true or false.');
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    flow: {
      steps: STEPS.filter((s) => chosen.has(s.key)).map((s) => s.key),
      extra,
      ...(r.onlyNew === true ? { onlyNew: true } : {}),
    },
  };
}

export function flowFromJson(json: string | null | undefined): IntakeFlow | null {
  if (!json) return null;
  try {
    const check = validateFlow(JSON.parse(json));
    return check.ok ? check.flow : null; // a stored flow that no longer checks is ignored
  } catch {
    return null;
  }
}

// The built-in questions one program asks.
export function builtInStepsFor(kind: IntakeKind, flow: IntakeFlow | null | undefined): StepDef[] {
  if (!flow) return stepsForKind(kind);
  const keep = new Set(flow.steps);
  return STEPS.filter((s) => keep.has(s.key));
}

// The program's own questions as form steps and copy, keys prefixed.
export function extraSteps(
  extra: TransportSection | null | undefined,
  locale: Locale,
): { steps: StepDef[]; copy: Record<string, StepCopy> } {
  if (!extra || extra.questions.length === 0) return { steps: [], copy: {} };
  const introKey = `${EXTRA_PREFIX}_intro`;
  const steps: StepDef[] = [];
  const copy: Record<string, StepCopy> = {};
  if (extra.title || extra.why) {
    steps.push({ key: introKey, type: 'pause' });
    copy[introKey] = { title: tr(extra.title, locale), body: tr(extra.why, locale) };
  }
  for (const q of extra.questions) {
    const key = extraStepKey(q);
    steps.push({
      key,
      type: q.type,
      required: q.required,
      options: q.options?.map((o) => ({ value: o.value })),
      showIf: q.showIf ? { stepKey: extraStepKey(q.showIf.key), valueIn: q.showIf.valueIn } : undefined,
      maxLength: q.maxLength,
      min: q.min,
      max: q.max,
    });
    copy[key] = {
      title: tr(q.title, locale),
      body: tr(q.body, locale),
      placeholder: tr(q.placeholder, locale),
      options: q.options
        ? Object.fromEntries(q.options.map((o) => [o.value, tr(o.label, locale) ?? o.value]))
        : undefined,
    };
  }
  return { steps, copy };
}

// Every screen of one program's intake, its own questions just before
// "anything else" (or the agreements), and their copy over the base copy.
export function flowSteps(
  kind: IntakeKind,
  flow: IntakeFlow | null | undefined,
  baseCopy: Record<string, StepCopy>,
  locale: Locale,
): { steps: StepDef[]; copy: Record<string, StepCopy> } {
  const base = builtInStepsFor(kind, flow);
  const part = extraSteps(flow?.extra, locale);
  if (part.steps.length === 0) return { steps: base, copy: baseCopy };
  const at = base.findIndex((s) => s.key === 'anything_else');
  const cut = at === -1 ? base.findIndex((s) => s.type === 'consent') : at;
  const steps = cut === -1 ? [...base, ...part.steps] : [...base.slice(0, cut), ...part.steps, ...base.slice(cut)];
  return { steps, copy: { ...baseCopy, ...part.copy } };
}

// The flow as the overview and Claude read it: what is asked, by key and
// title, and whether it is the kind's default.
export function describeFlow(
  kind: IntakeKind,
  flow: IntakeFlow | null | undefined,
  copy: Record<string, StepCopy>,
): {
  isDefault: boolean;
  steps: { key: string; title: string; scope: 'core' | 'retreat' }[];
  extra: TransportSection | null;
  onlyNew: boolean;
} {
  return {
    isDefault: !flow,
    onlyNew: !!flow?.onlyNew,
    steps: builtInStepsFor(kind, flow)
      .filter((s) => s.type !== 'intro' && s.type !== 'pause')
      .map((s) => ({ key: s.key, title: copy[s.key]?.title ?? s.key, scope: s.scope === 'retreat' ? ('retreat' as const) : ('core' as const) })),
    extra: flow?.extra ?? null,
  };
}
