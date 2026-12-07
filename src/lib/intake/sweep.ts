// Catch-up pass for intake submissions that never got a classification.
//
// The /api/intake/submit endpoint schedules its Claude assessment in
// ctx.waitUntil so the deelnemer gets an instant "Aangekomen". On
// Cloudflare that background task is frequently torn down before the
// 30–90s Claude call (and the follow-up D1 UPDATE) finish, leaving rows
// stuck at classification = NULL ("No assessment").
//
// This runs the same assessment synchronously, one row at a time, for
// every still-unassessed submission. It's invoked from the hourly Cron
// trigger (see the worker entrypoint) and mirrors what the admin
// "Assess pending" button does by hand.
//
// Since 7 Dec 2026 it also sends the emails still owed (notify.ts): until
// then an intake finished here was filed with no email to Jacob, so a RED
// FLAG could sit unseen. Each email is claimed once, so nothing is sent twice.
// Rows from before migration 0114 are marked as already mailed.

import { resolveEventWithDb } from './events';
import { buildAssessorUserMessage, runAssessment } from './assess';
import { sendIntakeEmails } from './notify';
import type { Locale } from './copy';

interface PendingRow {
  id: string;
  event_code: string;
  locale: string;
  payload_json: string;
  kind?: string | null;
}

export interface SweepResult {
  found: number;
  assessed: number;
  failed: number;
  skipped: number;
  emailed: number;
}

export async function assessPendingSubmissions(args: {
  db: D1Database | undefined;
  apiKey: string | undefined;
  // For the emails still owed; without a key none are sent (and none claimed).
  resendKey?: string;
  from?: string;
  // Cap per run so a backlog drains gradually instead of risking the
  // worker's execution budget. At ~30–90s per Claude call this stays
  // comfortably inside the scheduled-worker wall-clock limit.
  limit?: number;
  // Stop starting new assessments once this much wall-clock has elapsed.
  budgetMs?: number;
}): Promise<SweepResult> {
  const { db, apiKey } = args;
  const limit = args.limit ?? 8;
  const budgetMs = args.budgetMs ?? 12 * 60 * 1000;
  const startedAt = Date.now();
  const result: SweepResult = { found: 0, assessed: 0, failed: 0, skipped: 0, emailed: 0 };

  if (!db) return result;

  const rows =
    (
      await db
        .prepare(
          `SELECT *
             FROM intake_submissions
            WHERE classification IS NULL
            ORDER BY created_at ASC
            LIMIT ?`,
        )
        .bind(limit)
        .all<PendingRow>()
    ).results ?? [];

  result.found = rows.length;

  for (const row of rows) {
    if (Date.now() - startedAt > budgetMs) {
      result.skipped++;
      continue;
    }

    let answers: Record<string, unknown> = {};
    try {
      answers = JSON.parse(row.payload_json) as Record<string, unknown>;
    } catch {
      answers = {};
    }

    const locale: Locale = row.locale === 'en' ? 'en' : 'nl';
    // The intake as it was sent: a course asks the core only (migration 0114).
    const event = {
      ...(await resolveEventWithDb(db, row.event_code)),
      kind: row.kind === 'course' ? ('course' as const) : ('retreat' as const),
    };
    const userMessage = buildAssessorUserMessage({ event, locale, answers });

    const assessment = await runAssessment({ apiKey, userMessage });

    try {
      await db
        .prepare(
          `UPDATE intake_submissions
              SET assessment_md = ?, classification = ?, assessment_error = ?
            WHERE id = ?`,
        )
        .bind(
          assessment.markdown || null,
          assessment.classification,
          assessment.error,
          row.id,
        )
        .run();
    } catch (err) {
      console.error('[intake/sweep] D1 update failed', err);
    }

    if (assessment.error) result.failed++;
    else result.assessed++;
  }

  // The emails still owed: rows assessed just now, and any whose send failed
  // or was cut short before. sendIntakeEmails claims each one, so a row that
  // is already done costs one UPDATE that changes nothing.
  if (args.resendKey) {
    let owed: { id: string }[] = [];
    try {
      owed =
        (
          await db
            .prepare(
              `SELECT id FROM intake_submissions
                WHERE confirmation_emailed_at IS NULL
                   OR assessor_emailed_at IS NULL
                   OR (assessor_emailed_class IS NULL AND classification IS NOT NULL)
                ORDER BY created_at ASC
                LIMIT 20`,
            )
            .all<{ id: string }>()
        ).results ?? [];
    } catch {
      owed = []; // before migration 0114
    }
    for (const o of owed) {
      if (Date.now() - startedAt > budgetMs) break;
      try {
        const r = await sendIntakeEmails({
          db,
          submissionId: o.id,
          resendKey: args.resendKey,
          from: args.from,
        });
        if (r.assessor === 'sent' || r.confirmation === 'sent') result.emailed++;
      } catch (err) {
        console.error('[intake/sweep] emails failed', err);
      }
    }
  }

  return result;
}
