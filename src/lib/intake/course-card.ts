// The intake card in the member app (8 Dec 2026, Jacob: "no separate email,
// just a card in the app", "only for new students, not existing ones").
//
// A course with an intake switched on asks it of every student who got the
// course from then on (`intake_retreats.active_since`, migration 0116): a paid
// course registration on the program's product, paid at or after that
// moment, from someone who has not sent this program's intake. The app asks
// through AppBridge `intakeCards` with the member's addresses and shows a card
// on the course until the intake is in. The card's link is the student's own
// invitation (made here on first ask, never emailed), so a returning student
// reviews or carries over what they answered before.
//
// Only whether an intake is due and its link cross to the app: never an answer
// or an outcome.

import { genToken, genUuid } from './invitations';

export interface IntakeCard {
  productSlug: string; // the course bought (svh-12week, cc-cert, cc-bundle, …)
  program: string; // the intake's slug
  name: string; // the intake's name, as the admin set it
  link: string; // the student's own form
}

interface DueRow {
  product_slug: string;
  email: string;
  program: string;
  name: string;
  invite_locale: string | null;
  first_name: string | null;
  last_name: string | null;
}

const MAX_EMAILS = 10;

export async function intakeCardsFor(
  db: D1Database,
  emailsIn: string[],
  baseUrl = 'https://songdance.co',
): Promise<IntakeCard[]> {
  const emails = [...new Set(emailsIn.map((e) => e.trim().toLowerCase()).filter((e) => e.includes('@')))].slice(0, MAX_EMAILS);
  if (emails.length === 0) return [];
  const marks = emails.map(() => '?').join(', ');
  let rows: DueRow[] = [];
  try {
    rows =
      (
        await db
          .prepare(
            `SELECT cr.product_slug, lower(cr.email) AS email, ir.slug AS program, ir.name, ir.invite_locale,
                    cr.first_name, cr.last_name
               FROM course_registrations cr
               JOIN products p ON p.slug = cr.product_slug
               JOIN intake_retreats ir ON ir.product_id = p.id
              WHERE lower(cr.email) IN (${marks})
                AND cr.status = 'paid'
                AND ir.active = 1
                AND ir.kind = 'course'
                AND ir.active_since IS NOT NULL
                AND COALESCE(cr.paid_at, cr.created_at) >= ir.active_since
                AND NOT EXISTS (
                  SELECT 1 FROM intake_submissions s
                   WHERE s.event_code = ir.slug AND lower(s.email) = lower(cr.email)
                )
              ORDER BY COALESCE(cr.paid_at, cr.created_at) ASC`,
          )
          .bind(...emails)
          .all<DueRow>()
      ).results ?? [];
  } catch {
    // Before migration 0116 (or 0115): no course asks an intake yet.
    return [];
  }
  const cards: IntakeCard[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.program)) continue; // one card per intake, under whichever address bought first
    seen.add(r.program);
    const token = await invitationToken(db, r);
    const lang = r.invite_locale === 'nl' ? 'nl' : 'en';
    cards.push({
      productSlug: r.product_slug,
      program: r.program,
      name: r.name,
      link: `${baseUrl.replace(/\/+$/, '')}/intake?inv=${encodeURIComponent(token)}&taal=${lang}`,
    });
  }
  return cards;
}

// The student's own invitation for this intake: the one there is, else a new
// one (never emailed: invitation_sent_at stays empty).
async function invitationToken(db: D1Database, r: DueRow): Promise<string> {
  const existing = await db
    .prepare(`SELECT token FROM intake_invitations WHERE retreat_slug = ? AND lower(email) = ?`)
    .bind(r.program, r.email)
    .first<{ token: string }>();
  if (existing) return existing.token;
  const token = genToken();
  const fullName = [r.first_name, r.last_name].filter(Boolean).join(' ').trim() || null;
  try {
    await db
      .prepare(
        `INSERT INTO intake_invitations (id, token, retreat_slug, first_name, email, full_name)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(genUuid(), token, r.program, r.first_name, r.email, fullName)
      .run();
  } catch {
    // A parallel ask made it first, or a database without full_name.
    const again = await db
      .prepare(`SELECT token FROM intake_invitations WHERE retreat_slug = ? AND lower(email) = ?`)
      .bind(r.program, r.email)
      .first<{ token: string }>();
    if (again) return again.token;
    await db
      .prepare(`INSERT INTO intake_invitations (id, token, retreat_slug, first_name, email) VALUES (?, ?, ?, ?, ?)`)
      .bind(genUuid(), token, r.program, r.first_name, r.email)
      .run();
  }
  return token;
}
