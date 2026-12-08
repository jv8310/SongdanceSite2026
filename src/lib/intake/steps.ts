// Step definitions for the intake form.
//
// One screen per step. Each step has a `type` driving how it renders,
// a stable `key` used as the answer field name, and optional metadata
// (required, conditional-on, options for selects, etc.).
//
// All user-facing copy lives in copy.ts, indexed by `key`. This keeps
// the structure (step order, types, validation) language-agnostic.

import type { IntakeKind } from './events';

export type StepType =
  | 'intro'        // narrative screen with optional cta only
  | 'pause'        // breathing pause between sections
  | 'text'         // single-line text input
  | 'email'        // email input with format validation
  | 'number'       // numeric input
  | 'textarea'     // multi-line free text
  | 'date'         // calendar day (YYYY-MM-DD) — used by transport sections
  | 'time'         // clock time (HH:MM) — used by transport sections
  | 'radio'        // single-select from a list
  | 'checkboxes'   // multi-select from a list
  | 'consent';     // group of required checkboxes (one screen) — also the submit step

export interface OptionDef {
  value: string;
  // No label here; labels live in copy.ts under `<step>.options.<value>`.
}

export interface StepDef {
  key: string;
  type: StepType;
  // Single-value steps: required for submit. Defaults to false.
  required?: boolean;
  // For radio/checkboxes — values are the canonical answer codes.
  options?: OptionDef[];
  // Conditional visibility: only show this step if the named step's
  // answer matches one of the values. Used for follow-up questions.
  showIf?: { stepKey: string; valueIn: string[] };
  // For text/textarea: hard max length on the client.
  maxLength?: number;
  // For date: the range the picker offers (YYYY-MM-DD).
  min?: string;
  max?: string;
  // For consent: the list of consent keys that must all be checked.
  consentKeys?: string[];
  // Which intakes ask it (migration 0115, Jacob 7 Dec 2026: one intake system,
  // retreats more extensive). 'core' (default): every intake, course and
  // retreat alike. 'retreat': only the retreat intake, which meets the person
  // in a room for days and so asks more.
  // core: every intake by default; retreat: a retreat's by default; retired: no
  // longer asked, kept so older intakes still read with their own question.
  scope?: 'core' | 'retreat' | 'retired';
}

export const STEPS: StepDef[] = [
  // --- Welcome
  { key: 'welcome', type: 'intro' },

  // --- Section 1: who you are
  { key: 'full_name', type: 'text', required: true, maxLength: 120 },
  { key: 'email', type: 'email', required: true, maxLength: 200 },
  { key: 'phone', type: 'text', required: true, maxLength: 40 },
  { key: 'age', type: 'number', required: true },
  {
    key: 'gender',
    type: 'radio',
    required: true,
    options: [{ value: 'woman' }, { value: 'man' }, { value: 'other' }, { value: 'prefer_not' }],
  },

  // --- Pause 1
  { key: 'pause_1', type: 'pause' },

  // --- Section 2: what brings you
  { key: 'why_attracted', type: 'textarea', required: true, maxLength: 2000 },
  { key: 'what_hope', type: 'textarea', required: true, maxLength: 2000 },
  // Context for the assessor; a course does not ask it (Jacob, 8 Dec 2026).
  {
    key: 'prior_with_jacob',
    scope: 'retreat',
    type: 'radio',
    required: true,
    options: [
      { value: 'yes_extensive' },
      { value: 'yes_some' },
      { value: 'no' },
    ],
  },
  {
    key: 'prior_with_jacob_detail',
    scope: 'retreat',
    type: 'textarea',
    maxLength: 1500,
    showIf: { stepKey: 'prior_with_jacob', valueIn: ['yes_extensive', 'yes_some'] },
  },

  // --- Section 3: experiential work
  {
    key: 'experiential_modalities',
    scope: 'retreat',
    type: 'checkboxes',
    options: [
      { value: 'breathwork' },
      { value: 'constellations' },
      { value: 'somatic_experiencing' },
      { value: 'trauma_therapy' },
      { value: 'bodywork' },
      { value: 'ritual_work' },
      { value: 'plant_medicine' },
      { value: 'other' },
      { value: 'none' },
    ],
  },
  { key: 'experiential_how_was_it', scope: 'retreat', type: 'textarea', maxLength: 1500 },
  // Therapy and psychiatric care are two questions (Jacob, 8 Dec 2026); the
  // one that asked both at once is retired.
  {
    key: 'therapist',
    type: 'radio',
    required: true,
    options: [{ value: 'yes' }, { value: 'no' }],
  },
  {
    key: 'therapist_kind',
    type: 'text',
    maxLength: 200,
    showIf: { stepKey: 'therapist', valueIn: ['yes'] },
  },
  {
    key: 'therapist_discussed',
    type: 'radio',
    options: [{ value: 'yes' }, { value: 'no' }, { value: 'not_yet' }],
    showIf: { stepKey: 'therapist', valueIn: ['yes'] },
  },
  {
    key: 'psychiatric_care',
    type: 'radio',
    required: true,
    options: [{ value: 'yes' }, { value: 'no' }],
  },
  {
    key: 'psychiatric_care_discussed',
    type: 'radio',
    options: [{ value: 'yes' }, { value: 'no' }, { value: 'not_yet' }],
    showIf: { stepKey: 'psychiatric_care', valueIn: ['yes'] },
  },
  {
    key: 'current_therapy',
    scope: 'retired',
    type: 'radio',
    options: [{ value: 'yes' }, { value: 'no' }],
  },
  {
    key: 'current_therapy_discipline',
    scope: 'retired',
    type: 'text',
    maxLength: 200,
    showIf: { stepKey: 'current_therapy', valueIn: ['yes'] },
  },
  {
    key: 'current_therapy_discussed',
    scope: 'retired',
    type: 'radio',
    options: [{ value: 'yes' }, { value: 'no' }, { value: 'not_yet' }],
    showIf: { stepKey: 'current_therapy', valueIn: ['yes'] },
  },

  // --- Pause 2 (gentle transition to "how are you really")
  { key: 'pause_2', type: 'pause' },

  // --- Section 4: how are you now
  {
    key: 'sleep',
    scope: 'retreat',
    type: 'radio',
    required: true,
    options: [
      { value: 'poor' },
      { value: 'variable' },
      { value: 'okay' },
      { value: 'good' },
    ],
  },
  {
    key: 'energy',
    scope: 'retreat',
    type: 'radio',
    required: true,
    options: [
      { value: 'exhausted' },
      { value: 'variable' },
      { value: 'manageable' },
      { value: 'good' },
    ],
  },
  {
    key: 'life_event',
    type: 'radio',
    required: true,
    options: [{ value: 'yes' }, { value: 'no' }],
  },
  {
    key: 'life_event_detail',
    type: 'textarea',
    maxLength: 1500,
    showIf: { stepKey: 'life_event', valueIn: ['yes'] },
  },
  { key: 'self_regulation', scope: 'retreat', type: 'textarea', required: true, maxLength: 1500 },
  {
    key: 'medication',
    type: 'radio',
    required: true,
    options: [{ value: 'yes' }, { value: 'no' }],
  },
  {
    key: 'medication_category',
    scope: 'retreat',
    type: 'checkboxes',
    options: [
      { value: 'antidepressant' },
      { value: 'sleep' },
      { value: 'antipsychotic' },
      { value: 'mood_stabilizer' },
      { value: 'other' },
    ],
    showIf: { stepKey: 'medication', valueIn: ['yes'] },
  },
  {
    key: 'substances',
    scope: 'retreat',
    type: 'radio',
    required: true,
    options: [
      { value: 'no' },
      { value: 'sometimes' },
      { value: 'yes' },
    ],
  },

  // --- Section 5: history
  {
    key: 'trauma_history',
    scope: 'retreat',
    type: 'radio',
    required: true,
    options: [
      { value: 'none' },
      { value: 'mild' },
      { value: 'stabilized' },
      { value: 'active' },
    ],
  },
  {
    key: 'dissociation',
    type: 'radio',
    required: true,
    options: [
      { value: 'never' },
      { value: 'past_sometimes' },
      { value: 'recent' },
      { value: 'regular' },
    ],
  },
  {
    key: 'diagnoses',
    type: 'checkboxes',
    options: [
      { value: 'ptsd' },
      { value: 'cptsd' },
      { value: 'dissociative' },
      { value: 'psychosis' },
      { value: 'bipolar' },
      { value: 'borderline' },
      { value: 'severe_depression' },
      { value: 'eating_disorder' },
      { value: 'addiction' },
      { value: 'none' },
      { value: 'prefer_not_to_say' },
    ],
  },
  {
    key: 'suicidality',
    type: 'radio',
    required: true,
    options: [
      { value: 'no' },
      { value: 'transient' },
      { value: 'regular' },
    ],
  },

  // --- Section 6: practical
  {
    key: 'support_network',
    type: 'radio',
    required: true,
    options: [
      { value: 'yes' },
      { value: 'not_really' },
      { value: 'unsure' },
    ],
  },
  { key: 'physical_notes', scope: 'retreat', type: 'textarea', maxLength: 1500 },
  { key: 'anything_else', type: 'textarea', maxLength: 2000 },

  // --- Section 7: consent (submit happens from this step)
  {
    key: 'consent',
    type: 'consent',
    required: true,
    consentKeys: ['consent_not_therapy', 'consent_facilitator_right', 'consent_data'],
  },
];


// The steps one intake asks: a course the shared core, a retreat everything.
// A returning person's answers to the core carry from one intake to the next.
export function stepsForKind(kind: IntakeKind): StepDef[] {
  return kind === 'course'
    ? STEPS.filter((s) => (s.scope ?? 'core') === 'core')
    : STEPS.filter((s) => s.scope !== 'retired');
}

// The questions a flow may choose from (the retired ones are not).
export const ASKABLE_STEPS: StepDef[] = STEPS.filter((s) => s.scope !== 'retired');
