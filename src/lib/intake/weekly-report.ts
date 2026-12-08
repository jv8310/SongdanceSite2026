// The weekly intake report to Jacob (8 Dec 2026): every Monday at 08:00
// Brussels time, from the hourly cron. What came in over the past seven days,
// RED FLAGs and KEEP AN EYEs first, and what still needs him: intakes with no
// assessment, and invitations a week old with nothing sent back.
//
// Names, programs, outcomes and links to the admin only. The email never
// carries an answer or an assessment's text (they stay on /admin/intakes).
// Claimed once per week in `events` (`intake-weekly-<Monday>`), released if
// the send fails so the next hour tries again.

import { ASSESSOR_RECIPIENT, DEFAULT_INTAKE_FROM, sendIntakeEmail, type SendIntakeEmail } from './notify';
import { normalizeClassification } from './system-prompt';

const ADMIN = 'https://songdance.co/admin/intakes';

function brussels(now: Date): { weekday: string; hour: number; date: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Brussels',
      weekday: 'short',
      hour: '2-digit',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { weekday: parts.weekday, hour: Number(parts.hour), date: `${parts.year}-${parts.month}-${parts.day}` };
}

// Monday, from 08:00 Brussels time (the first hourly run at or after it).
export function weeklyReportDue(now: Date): { due: boolean; week: string } {
  const b = brussels(now);
  return { due: b.weekday === 'Mon' && b.hour >= 8, week: b.date };
}

export interface WeeklyIntake {
  id: string;
  full_name: string | null;
  email: string;
  program: string;
  kind: string | null;
  classification: string | null;
  assessment_error: string | null;
  created_at: string;
}

export interface WeeklyReport {
  since: string;
  intakes: WeeklyIntake[];
  unassessed: WeeklyIntake[]; // any age, still no classification
  waiting: { program: string; count: number }[]; // invited 7+ days ago, nothing sent
}

const sqlTime = (d: Date) => d.toISOString().replace('T', ' ').slice(0, 19);

export async function buildWeeklyReport(db: D1Database, now: Date): Promise<WeeklyReport> {
  const since = sqlTime(new Date(now.getTime() - 7 * 86_400_000));
  const select = `SELECT s.id, s.full_name, s.email, COALESCE(r.name, s.event_code) AS program,
                         s.kind, s.classification, s.assessment_error, s.created_at
                    FROM intake_submissions s
                    LEFT JOIN intake_retreats r ON r.slug = s.event_code`;
  const intakes =
    (await db.prepare(`${select} WHERE s.created_at >= ? ORDER BY s.created_at`).bind(since).all<WeeklyIntake>())
      .results ?? [];
  const unassessed =
    (await db.prepare(`${select} WHERE s.classification IS NULL ORDER BY s.created_at`).all<WeeklyIntake>())
      .results ?? [];
  const waiting =
    (
      await db
        .prepare(
          `SELECT COALESCE(r.name, i.retreat_slug) AS program, COUNT(*) AS count
             FROM intake_invitations i
             JOIN intake_retreats r ON r.slug = i.retreat_slug AND r.active = 1
            WHERE i.submitted_at IS NULL
              AND (i.invitation_sent_at IS NOT NULL OR r.kind = 'course')
              AND COALESCE(i.invitation_sent_at, i.created_at) <= ?
            GROUP BY program ORDER BY program`,
        )
        .bind(since)
        .all<{ program: string; count: number }>()
    ).results ?? [];
  return { since, intakes, unassessed, waiting };
}

const ORDER = ['RED FLAG', 'KEEP AN EYE', 'SAFE'] as const;

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renderWeeklyReport(report: WeeklyReport): { subject: string; text: string; html: string } {
  const groups = new Map<string, WeeklyIntake[]>();
  for (const i of report.intakes) {
    const c = normalizeClassification(i.classification) ?? 'No assessment yet';
    groups.set(c, [...(groups.get(c) ?? []), i]);
  }
  const red = groups.get('RED FLAG')?.length ?? 0;
  const eye = groups.get('KEEP AN EYE')?.length ?? 0;
  const n = report.intakes.length;
  const subject =
    n === 0
      ? 'Intakes this week: none new'
      : `Intakes this week: ${n} new${red ? `, ${red} RED FLAG` : ''}${eye ? `, ${eye} KEEP AN EYE` : ''}`;

  const line = (i: WeeklyIntake) =>
    `${i.full_name ?? i.email} · ${i.program}${i.kind === 'course' ? ' (course)' : ''} · ${i.created_at.slice(0, 10)}`;
  const text: string[] = [subject, ''];
  const html: string[] = [`<h2 style="font-family:Georgia,serif;font-weight:400">${escapeHtml(subject)}</h2>`];
  const section = (heading: string, items: WeeklyIntake[]) => {
    if (!items.length) return;
    text.push(heading);
    html.push(`<h3 style="font-family:Helvetica,Arial,sans-serif;font-size:13px;letter-spacing:.12em;text-transform:uppercase">${escapeHtml(heading)}</h3><ul>`);
    for (const i of items) {
      text.push(`- ${line(i)}: ${ADMIN}/${i.id}`);
      html.push(`<li><a href="${ADMIN}/${encodeURIComponent(i.id)}">${escapeHtml(line(i))}</a></li>`);
    }
    text.push('');
    html.push('</ul>');
  };
  for (const c of ORDER) section(c, groups.get(c) ?? []);
  section('No assessment yet', groups.get('No assessment yet') ?? []);
  const older = report.unassessed.filter((u) => !report.intakes.some((i) => i.id === u.id));
  section('Older intakes still without an assessment', older);
  if (report.waiting.length) {
    text.push('Asked a week ago or more (by email or the card in the app), no intake yet');
    html.push('<h3 style="font-family:Helvetica,Arial,sans-serif;font-size:13px;letter-spacing:.12em;text-transform:uppercase">Asked a week ago or more (by email or the card in the app), no intake yet</h3><ul>');
    for (const w of report.waiting) {
      text.push(`- ${w.program}: ${w.count}`);
      html.push(`<li>${escapeHtml(w.program)}: ${w.count}</li>`);
    }
    text.push('');
    html.push('</ul>');
  }
  text.push(`All intakes: ${ADMIN}`);
  html.push(`<p><a href="${ADMIN}">All intakes</a> · <a href="${ADMIN}/flows">Questions per course and retreat</a></p>`);
  return {
    subject,
    text: text.join('\n'),
    html: `<!DOCTYPE html><html><body style="font-family:Georgia,serif;color:#2A1B2A;background:#F4ECDF;padding:24px">${html.join('\n')}</body></html>`,
  };
}

// From the hourly cron. Sends at most once a week; `force` (an admin's press)
// sends now and still records the week.
export async function sendWeeklyIntakeReport(args: {
  db: D1Database;
  resendKey: string | undefined;
  from?: string;
  now?: Date;
  force?: boolean;
  send?: SendIntakeEmail; // tests
}): Promise<'sent' | 'not-due' | 'already' | 'failed' | 'no-key'> {
  const now = args.now ?? new Date();
  if (!args.resendKey) return 'no-key';
  const { due, week } = weeklyReportDue(now);
  if (!due && !args.force) return 'not-due';
  const key = `intake-weekly-${week}`;
  const claim = await args.db
    .prepare(`INSERT OR IGNORE INTO events (registration_id, kind, source, external_id) VALUES (NULL, 'intake.weekly_report', 'system', ?)`)
    .bind(key)
    .run();
  if ((claim.meta?.changes ?? 0) === 0 && !args.force) return 'already';
  const email = renderWeeklyReport(await buildWeeklyReport(args.db, now));
  const sent = await (args.send ?? sendIntakeEmail)({
    apiKey: args.resendKey,
    from: args.from || DEFAULT_INTAKE_FROM,
    to: ASSESSOR_RECIPIENT,
    subject: email.subject,
    html: email.html,
    text: email.text,
  }).catch((err) => ({ ok: false as const, error: String(err) }));
  if (sent.ok) return 'sent';
  console.warn('[intake/weekly] send failed:', sent.error);
  if (!args.force) {
    await args.db.prepare(`DELETE FROM events WHERE external_id = ?`).bind(key).run().catch(() => undefined);
  }
  return 'failed';
}
