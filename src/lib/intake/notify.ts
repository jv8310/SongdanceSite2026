// The two emails after an intake: the assessment to Jacob and "Arrived" to
// the person. Sent from wherever the assessment finishes (the submit's
// background step, or the hourly catch-up in sweep.ts when that step was cut
// short), and each exactly once, claimed on its own column (migration 0115):
//
// - `confirmation_emailed_at`: the person's "Arrived", once ever.
// - `assessor_emailed_at` + `assessor_emailed_class`: Jacob's email, once per
//   classified state. An intake whose assessment failed is mailed without one
//   (as before), and mailed once more when the catch-up later classifies it,
//   so a RED FLAG that the catch-up finds always reaches the inbox.
//
// A claim is taken before the send and given back if the send fails, so the
// next hourly run tries again.
//
// Moved out of /api/intake/submit, where the catch-up could not reach it: until
// 7 Dec 2026 an intake finished by the catch-up was filed with no email at all.

import { buildAssessorUserMessage } from './assess';
import { resolveEventWithDb } from './events';
import { normalizeClassification } from './system-prompt';
import type { Locale } from './copy';

export const ASSESSOR_RECIPIENT = 'jacob@songdance.co';
export const DEFAULT_INTAKE_FROM = 'Songdance <prayer@mail.songdance.co>';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface AssessorEmailArgs {
  classification: string;
  eventLabel: string;
  participantName: string;
  participantEmail: string;
  assessmentMd: string;
  rawAnswersText: string;
}

function classColour(classification: string): string {
  switch (normalizeClassification(classification)) {
    case 'RED FLAG': return '#A14826';
    case 'KEEP AN EYE': return '#C9603A';
    case 'SAFE': return '#3F4A30';
    default: return '#4A3848';
  }
}

export function renderAssessorEmailHtml(args: AssessorEmailArgs): string {
  const colour = classColour(args.classification);
  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8" /><title>Intake assessment</title></head>
<body style="margin:0;padding:0;background:#F4ECDF;font-family:Georgia,serif;color:#2A1B2A;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F4ECDF;">
  <tr><td align="center" style="padding:32px 16px;">
    <table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" style="background:#FAF5EA;border-radius:14px;">
      <tr><td style="padding:28px 32px 8px;">
        <div style="font-family:Helvetica,Arial,sans-serif;font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:#7A6A78;">
          Intake assessment
        </div>
        <h1 style="margin:8px 0 0;font-family:Georgia,serif;font-weight:400;font-size:24px;line-height:1.2;color:#2A1B2A;">
          ${escapeHtml(args.eventLabel)}
        </h1>
        <div style="margin-top:14px;display:inline-block;padding:6px 14px;border-radius:999px;background:${colour};color:#F4ECDF;font-family:Helvetica,Arial,sans-serif;font-size:12px;letter-spacing:.16em;text-transform:uppercase;">
          ${escapeHtml(args.classification)}
        </div>
        <p style="margin:14px 0 0;font-family:Helvetica,Arial,sans-serif;font-size:13px;color:#4A3848;">
          <strong>${escapeHtml(args.participantName)}</strong> &nbsp;·&nbsp; <a href="mailto:${escapeHtml(args.participantEmail)}" style="color:#A14826;">${escapeHtml(args.participantEmail)}</a>
        </p>
      </td></tr>
      <tr><td style="padding:8px 32px 24px;">
        <hr style="border:none;border-top:1px solid rgba(42,27,42,0.14);margin:18px 0;" />
        <div style="font-family:Georgia,serif;font-size:15px;line-height:1.65;color:#2A1B2A;white-space:pre-wrap;">${escapeHtml(args.assessmentMd)}</div>
      </td></tr>
      <tr><td style="padding:8px 32px 32px;">
        <details>
          <summary style="cursor:pointer;font-family:Helvetica,Arial,sans-serif;font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:#7A6A78;">
            Volledige antwoorden
          </summary>
          <pre style="margin:14px 0 0;font-family:ui-monospace,monospace;font-size:12px;line-height:1.55;color:#2A1B2A;white-space:pre-wrap;background:#F4ECDF;padding:14px 16px;border-radius:8px;">${escapeHtml(args.rawAnswersText)}</pre>
        </details>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

export function renderAssessorEmailText(args: AssessorEmailArgs): string {
  return [
    `Intake assessment — ${args.eventLabel}`,
    `Classificatie: ${args.classification}`,
    `Deelnemer: ${args.participantName} <${args.participantEmail}>`,
    '',
    '---',
    '',
    args.assessmentMd,
    '',
    '---',
    'Volledige antwoorden:',
    '',
    args.rawAnswersText,
  ].join('\n');
}

export function renderConfirmationEmail(args: {
  locale: Locale;
  participantName: string;
  eventLabel: string;
  kind?: 'retreat' | 'course';
}): { subject: string; html: string; text: string } {
  const isNl = args.locale === 'nl';
  const isCourse = args.kind === 'course';
  const subject = isNl
    ? `Aangekomen — intake ${args.eventLabel}`
    : `Arrived — intake ${args.eventLabel}`;

  const greeting = isNl
    ? `Beste ${args.participantName},`
    : `Dear ${args.participantName},`;

  const body = isNl
    ? isCourse
      ? `Dank je voor het invullen van de intake voor ${args.eventLabel}.

Fijn dat je erbij bent.

Met warme groet,
Jacob`
      : `Dank je voor het invullen van de intake voor ${args.eventLabel}.

Ik kijk ernaar uit je te ontmoeten tijdens de retreat.

Met warme groet,
Jacob`
    : isCourse
      ? `Thank you for completing the intake for ${args.eventLabel}.

I'm glad you're with us.

With warmth,
Jacob`
      : `Thank you for completing the intake for ${args.eventLabel}.

I'm looking forward to meeting you during the retreat.

With warmth,
Jacob`;

  const text = `${greeting}\n\n${body}`;

  const html = `<!DOCTYPE html>
<html><head><meta charset="UTF-8" /><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#F4ECDF;font-family:Georgia,serif;color:#2A1B2A;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
  <tr><td align="center" style="padding:48px 16px;">
    <table role="presentation" width="520" cellpadding="0" cellspacing="0" border="0">
      <tr><td style="padding:24px 8px;">
        <p style="margin:0;font-family:Georgia,serif;font-size:16px;line-height:1.6;color:#2A1B2A;">${escapeHtml(greeting)}</p>
        <p style="margin:18px 0 0;font-family:Georgia,serif;font-size:16px;line-height:1.7;color:#2A1B2A;white-space:pre-line;">${escapeHtml(body)}</p>
      </td></tr>
      <tr><td align="center" style="padding:32px 8px 0;">
        <p style="margin:0;font-family:Georgia,serif;font-size:11px;color:#B6A8B4;">Songdance · songdance.co</p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;

  return { subject, html, text };
}

export type SendIntakeEmail = (args: {
  apiKey: string;
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
}) => Promise<{ ok: true } | { ok: false; error: string }>;

export const sendIntakeEmail: SendIntakeEmail = async (args) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${args.apiKey}`,
      },
      body: JSON.stringify({
        from: args.from,
        to: [args.to],
        reply_to: args.replyTo,
        subject: args.subject,
        html: args.html,
        text: args.text,
        headers: {
          'Auto-Submitted': 'auto-generated',
          'X-Entity-Ref-ID': `intake-${Date.now()}`,
        },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, error: `resend-${res.status}: ${errText.slice(0, 200)}` };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg.includes('abort') ? 'timeout' : msg.slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
};

interface SubmissionForEmail {
  id: string;
  event_code: string;
  locale: string;
  email: string;
  full_name: string | null;
  payload_json: string;
  assessment_md: string | null;
  classification: string | null;
  assessment_error: string | null;
  kind?: string | null;
  assessor_emailed_at?: string | null;
  assessor_emailed_class?: string | null;
  confirmation_emailed_at?: string | null;
}

export interface IntakeEmailResult {
  assessor: 'sent' | 'already' | 'failed' | 'skipped';
  confirmation: 'sent' | 'already' | 'failed' | 'skipped';
}

// Sends what is still owed for one intake. Safe to call again and again: what
// was sent is never sent twice.
export async function sendIntakeEmails(args: {
  db: D1Database;
  submissionId: string;
  resendKey: string | undefined;
  from?: string;
  send?: SendIntakeEmail; // tests
}): Promise<IntakeEmailResult> {
  const { db, submissionId } = args;
  const send = args.send ?? sendIntakeEmail;
  const from = args.from || DEFAULT_INTAKE_FROM;
  const result: IntakeEmailResult = { assessor: 'skipped', confirmation: 'skipped' };
  if (!args.resendKey) return result;

  const row = await db
    .prepare(`SELECT * FROM intake_submissions WHERE id = ?`)
    .bind(submissionId)
    .first<SubmissionForEmail>();
  if (!row) return result;

  let answers: Record<string, unknown> = {};
  try {
    answers = JSON.parse(row.payload_json) as Record<string, unknown>;
  } catch {
    answers = {};
  }
  const locale: Locale = row.locale === 'en' ? 'en' : 'nl';
  const kind = row.kind === 'course' ? 'course' : 'retreat';
  const event = { ...(await resolveEventWithDb(db, row.event_code)), kind } as const;
  const eventLabel = event.label[locale];
  const fullName = row.full_name || row.email;
  const classification = normalizeClassification(row.classification);

  // --- Jacob's email: once per classified state.
  const claim = await db
    .prepare(
      `UPDATE intake_submissions
          SET assessor_emailed_at = datetime('now'), assessor_emailed_class = ?
        WHERE id = ?
          AND (assessor_emailed_at IS NULL
               OR (assessor_emailed_class IS NULL AND ? IS NOT NULL))`,
    )
    .bind(classification, row.id, classification)
    .run();
  if ((claim.meta?.changes ?? 0) === 0) {
    result.assessor = 'already';
  } else {
    const rawAnswersText = buildAssessorUserMessage({ event, locale, answers });
    const displayClass = classification ?? (row.assessment_error ? 'GEEN ASSESSMENT' : 'ONBEKEND');
    const assessmentMd =
      row.assessment_md ||
      `Geen automatisch assessment beschikbaar (reden: ${row.assessment_error ?? 'onbekend'}).\nLees onderaan de antwoorden zelf.`;
    const emailArgs = {
      classification: displayClass,
      eventLabel,
      participantName: fullName,
      participantEmail: row.email,
      assessmentMd,
      rawAnswersText,
    };
    const sent = await send({
      apiKey: args.resendKey,
      from,
      to: ASSESSOR_RECIPIENT,
      replyTo: row.email,
      subject: `Intake [${displayClass}] — ${eventLabel} — ${fullName}`,
      html: renderAssessorEmailHtml(emailArgs),
      text: renderAssessorEmailText(emailArgs),
    }).catch((err) => ({ ok: false as const, error: String(err) }));
    if (sent.ok) {
      result.assessor = 'sent';
    } else {
      result.assessor = 'failed';
      console.warn('[intake/notify] assessor email failed:', sent.error);
      await db
        .prepare(
          `UPDATE intake_submissions
              SET assessor_emailed_at = ?, assessor_emailed_class = ?
            WHERE id = ?`,
        )
        .bind(row.assessor_emailed_at ?? null, row.assessor_emailed_class ?? null, row.id)
        .run()
        .catch(() => undefined);
    }
  }

  // --- The person's "Arrived": once ever.
  const confClaim = await db
    .prepare(
      `UPDATE intake_submissions
          SET confirmation_emailed_at = datetime('now')
        WHERE id = ? AND confirmation_emailed_at IS NULL`,
    )
    .bind(row.id)
    .run();
  if ((confClaim.meta?.changes ?? 0) === 0) {
    result.confirmation = 'already';
  } else {
    const conf = renderConfirmationEmail({ locale, participantName: fullName, eventLabel, kind });
    const sent = await send({
      apiKey: args.resendKey,
      from,
      to: row.email,
      replyTo: ASSESSOR_RECIPIENT,
      subject: conf.subject,
      html: conf.html,
      text: conf.text,
    }).catch((err) => ({ ok: false as const, error: String(err) }));
    if (sent.ok) {
      result.confirmation = 'sent';
    } else {
      result.confirmation = 'failed';
      console.warn('[intake/notify] confirmation email failed:', sent.error);
      await db
        .prepare(`UPDATE intake_submissions SET confirmation_emailed_at = NULL WHERE id = ?`)
        .bind(row.id)
        .run()
        .catch(() => undefined);
    }
  }

  return result;
}
