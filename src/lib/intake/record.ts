// One intake record per person, across courses and retreats (migration 0115,
// Jacob 7 Dec 2026).
//
// `intake_people` holds who someone is (address, name, phone, language) and
// nothing about their health. Every intake they send stays its own row in
// `intake_submissions`, pointing at the person (`person_id`) and at the intake
// they sent before it (`previous_id`), so the admin sees each version and what
// changed, and a returning person reviews their earlier answers instead of
// starting from nothing.

import type { StepDef } from './steps';

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
}

// The person behind an address, created on their first intake. Name, phone
// and language follow what they sent last.
export async function upsertIntakePerson(
  db: D1Database,
  args: { email: string; fullName: string | null; phone: string | null; locale: string },
): Promise<string> {
  const email = normaliseEmail(args.email);
  await db
    .prepare(
      `INSERT INTO intake_people (id, email, full_name, phone, locale)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET
         full_name = COALESCE(excluded.full_name, intake_people.full_name),
         phone = COALESCE(excluded.phone, intake_people.phone),
         locale = excluded.locale,
         updated_at = datetime('now')`,
    )
    .bind(newId(), email, args.fullName || null, args.phone || null, args.locale)
    .run();
  const row = await db
    .prepare(`SELECT id FROM intake_people WHERE email = ?`)
    .bind(email)
    .first<{ id: string }>();
  if (!row) throw new Error('intake person not found after upsert');
  return row.id;
}

// The newest intake this person sent, or null.
export async function latestSubmissionOf(
  db: D1Database,
  personId: string,
): Promise<{ id: string; payload_json: string; created_at: string | null } | null> {
  return (
    (await db
      .prepare(
        `SELECT id, payload_json, created_at FROM intake_submissions
          WHERE person_id = ?
          ORDER BY created_at DESC, id DESC
          LIMIT 1`,
      )
      .bind(personId)
      .first<{ id: string; payload_json: string; created_at: string | null }>()) ?? null
  );
}

// Earlier answers to put back in the form for a returning person: only the
// questions this intake asks, never the agreements (they are ticked anew each
// time) and never the address and name (the invitation fills those).
export function seedFromEarlier(
  payloadJson: string,
  steps: StepDef[],
): Record<string, unknown> {
  let earlier: Record<string, unknown> = {};
  try {
    earlier = JSON.parse(payloadJson) as Record<string, unknown>;
  } catch {
    return {};
  }
  const seed: Record<string, unknown> = {};
  for (const step of steps) {
    if (step.type === 'intro' || step.type === 'pause' || step.type === 'consent') continue;
    if (step.key === 'email' || step.key === 'full_name') continue;
    const v = earlier[step.key];
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v) && v.length === 0) continue;
    seed[step.key] = v;
  }
  return seed;
}

// Earlier answers for the person an invitation is for. Only behind a valid
// invitation token: health answers are never shown to whoever types an address.
export async function earlierAnswersForInvitee(
  db: D1Database,
  email: string,
  steps: StepDef[],
): Promise<Record<string, unknown>> {
  return (await earlierIntakeForInvitee(db, email, steps)).seed;
}

// The same, with when that intake was sent (for carrying answers over).
export async function earlierIntakeForInvitee(
  db: D1Database,
  email: string,
  steps: StepDef[],
): Promise<{ seed: Record<string, unknown>; at: string | null }> {
  try {
    const person = await db
      .prepare(`SELECT id FROM intake_people WHERE email = ?`)
      .bind(normaliseEmail(email))
      .first<{ id: string }>();
    if (!person) return { seed: {}, at: null };
    const latest = await latestSubmissionOf(db, person.id);
    return latest ? { seed: seedFromEarlier(latest.payload_json, steps), at: latest.created_at ?? null } : { seed: {}, at: null };
  } catch {
    // Before migration 0115 there is no person record: nothing to review.
    return { seed: {}, at: null };
  }
}

// Which earlier answers this intake carries over instead of asking again: with
// a flow that asks only what is new, every answered question of an intake sent
// within CARRY_OVER_DAYS, except "anything else" (asked anew as "what has
// changed"). Follow-up questions are carried with their answer.
export function carriedKeys(
  seed: Record<string, unknown>,
  at: string | null,
  onlyNew: boolean | undefined,
  carryDays: number,
  now: Date = new Date(),
): string[] {
  if (!onlyNew || !at) return [];
  const sent = new Date(at.includes('T') ? at : `${at.replace(' ', 'T')}Z`);
  if (Number.isNaN(sent.getTime())) return [];
  if (now.getTime() - sent.getTime() > carryDays * 86_400_000) return [];
  return Object.keys(seed).filter((k) => k !== 'anything_else');
}
