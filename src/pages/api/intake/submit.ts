import type { APIRoute } from 'astro';
import {
  resolveEventWithDb,
  isKnownEventWithDb,
} from '../../../lib/intake/events';
import { builtInStepsFor, extraSteps } from '../../../lib/intake/flows';
import type { Locale } from '../../../lib/intake/copy';
import { runAssessment, buildAssessorUserMessage } from '../../../lib/intake/assess';
import {
  findInvitationForSubmission,
  getInvitationByToken,
  markInvitationSubmitted,
} from '../../../lib/intake/invitations';
import {
  missingTransportAnswer,
  saveTransportAnswers,
  transportAnswersFrom,
  type TransportSection,
} from '../../../lib/intake/transport';
import { transportSectionForIntake } from '../../../lib/intake/send';
import { syncTransportSheet } from '../../../lib/intake/transport-sheet';
import { latestSubmissionOf, upsertIntakePerson } from '../../../lib/intake/record';
import {
  ASSESSOR_RECIPIENT,
  DEFAULT_INTAKE_FROM,
  renderAssessorEmailHtml,
  renderAssessorEmailText,
  renderConfirmationEmail,
  sendIntakeEmail,
  sendIntakeEmails,
} from '../../../lib/intake/notify';

export const prerender = false;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface SubmitBody {
  eventCode?: string;
  locale?: string;
  answers?: Record<string, unknown>;
  inviteToken?: string;
  // 'transport' = the travel questions on their own (/intake?…&only=transport):
  // no screening, no assessment — only the transport answers are stored.
  mode?: string;
}

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function genUuid(): string {
  try {
    return crypto.randomUUID();
  } catch {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
}

export const POST: APIRoute = async ({ request, locals, clientAddress }) => {
  let body: SubmitBody;
  try {
    body = (await request.json()) as SubmitBody;
  } catch {
    return json(400, { ok: false, error: 'bad-json' });
  }

  const eventCode = (body.eventCode ?? '').toString().trim();
  const locale: Locale = body.locale === 'en' ? 'en' : 'nl';
  const answers = body.answers ?? {};
  const inviteToken = (body.inviteToken ?? '').toString().trim().slice(0, 80) || null;
  const mode: 'full' | 'transport' = body.mode === 'transport' ? 'transport' : 'full';

  if (!eventCode) {
    return json(400, { ok: false, error: 'unknown-event' });
  }
  if (typeof answers !== 'object' || answers === null) {
    return json(400, { ok: false, error: 'bad-answers' });
  }

  const fullName = (answers.full_name ?? '').toString().trim().slice(0, 120);
  const email = (answers.email ?? '').toString().trim().slice(0, 254);
  if (!fullName) return json(400, { ok: false, error: 'missing-name' });
  if (!EMAIL_RE.test(email)) return json(400, { ok: false, error: 'bad-email' });

  const runtime = (locals as {
    runtime?: {
      env?: Record<string, string | undefined>;
      ctx?: { waitUntil?: (p: Promise<unknown>) => void };
    };
  }).runtime;
  const cfEnv = runtime?.env;

  const db = (cfEnv as unknown as { DB?: D1Database } | undefined)?.DB
    ?? (locals as unknown as { runtime?: { env?: { DB?: D1Database } } }).runtime?.env?.DB;

  if (!(await isKnownEventWithDb(db, eventCode))) {
    return json(400, { ok: false, error: 'unknown-event' });
  }

  const event = await resolveEventWithDb(db, eventCode);
  const eventLabel = event.label[locale];

  // Required steps must be present: the screening this program asks (its flow,
  // else a course the shared core and a retreat everything, plus its own
  // questions when shown). The travel-only form asks none.
  const asked = mode === 'full'
    ? [...builtInStepsFor(event.kind, event.flow), ...extraSteps(event.flow?.extra, locale).steps]
    : [];
  for (const step of asked) {
    if (!step.required) continue;
    if (step.showIf) {
      const dep = answers[step.showIf.stepKey];
      if (typeof dep !== 'string' || !step.showIf.valueIn.includes(dep)) continue;
    }
    const v = answers[step.key];
    if (step.type === 'consent') {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) {
        return json(400, { ok: false, error: `missing-${step.key}` });
      }
      const map = v as Record<string, boolean>;
      if (!(step.consentKeys ?? []).every((k) => map[k] === true)) {
        return json(400, { ok: false, error: 'consent-incomplete' });
      }
    } else if (step.type === 'checkboxes') {
      if (!Array.isArray(v) || v.length === 0) {
        return json(400, { ok: false, error: `missing-${step.key}` });
      }
    } else if (typeof v !== 'string' || v.trim() === '') {
      return json(400, { ok: false, error: `missing-${step.key}` });
    }
  }

  // Which answers were carried over from an earlier intake (a flow that asks
  // only what is new): only behind an invitation, only keys this intake asks.
  {
    const askedKeys = new Set(asked.map((st) => st.key));
    const raw = (answers as Record<string, unknown>)._carried;
    const kept =
      inviteToken && event.flow?.onlyNew && Array.isArray(raw)
        ? raw.filter((k): k is string => typeof k === 'string' && askedKeys.has(k)).slice(0, 80)
        : [];
    if (kept.length > 0) (answers as Record<string, unknown>)._carried = kept;
    else delete (answers as Record<string, unknown>)._carried;
  }

  // The retreat's travel questions, when it has any (transport.ts). Checked
  // server-side like every other required answer.
  const transport: TransportSection | null = db
    ? await transportSectionForIntake(db, eventCode)
    : null;
  if (mode === 'transport' && !transport) {
    return json(400, { ok: false, error: 'no-transport-section' });
  }
  const transportAnswers = transport ? transportAnswersFrom(transport, answers) : null;
  if (transport && transportAnswers) {
    const missing = missingTransportAnswer(transport, transportAnswers);
    if (missing) return json(400, { ok: false, error: `missing-transport_${missing}` });
  }

  // Store the travel answers (both doors write the same row — the latest
  // wins) and push them to the retreat's Google Sheet. The push runs beside
  // the response, apart from the slow assessment below, and the hourly cron
  // catches up any push that doesn't land.
  if (db && transport && transportAnswers) {
    const phone = (answers.phone ?? '').toString().trim().slice(0, 40) || null;
    let saved = false;
    try {
      await saveTransportAnswers(db, {
        eventCode,
        email,
        fullName,
        phone,
        locale,
        answers: transportAnswers,
        source: mode === 'transport' ? 'transport' : 'intake',
      });
      saved = true;
    } catch (err) {
      console.error('[intake/submit] transport save failed', err);
      if (mode === 'transport') return json(500, { ok: false, error: 'save-failed' });
    }
    if (saved) {
      const push = syncTransportSheet(db, eventCode)
        .then((r) => {
          if (!r.ok && r.error !== 'no-sheet') console.warn('[intake/submit] sheet sync:', r.error);
        })
        .catch((err) => console.error('[intake/submit] sheet sync failed', err));
      if (runtime?.ctx?.waitUntil) runtime.ctx.waitUntil(push);
      else await push;
    }
  }
  if (mode === 'transport') {
    return json(200, { ok: true });
  }

  const anthropicKey = cfEnv?.ANTHROPIC_API_KEY ?? import.meta.env.ANTHROPIC_API_KEY;
  const resendKey = cfEnv?.RESEND_API_KEY ?? import.meta.env.RESEND_API_KEY;
  const from = cfEnv?.RESEND_FROM ?? import.meta.env.RESEND_FROM ?? DEFAULT_INTAKE_FROM;

  const id = genUuid();
  const userAgent = request.headers.get('user-agent') ?? '';
  const ip = clientAddress ?? '';

  // Persist the raw submission first — even if Claude or Resend later
  // fail, we don't lose the deelnemer's answers. Each intake is a new version
  // on the person's record (migration 0115); the one they sent before stays.
  let persisted = false;
  if (db) {
    try {
      const phone = (answers.phone ?? '').toString().trim().slice(0, 40) || null;
      const personId = await upsertIntakePerson(db, { email, fullName, phone, locale });
      const previous = await latestSubmissionOf(db, personId);
      await db
        .prepare(
          `INSERT INTO intake_submissions
           (id, event_code, locale, email, full_name, payload_json, ip, user_agent,
            person_id, kind, previous_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          id,
          eventCode,
          locale,
          email,
          fullName,
          JSON.stringify(answers),
          ip,
          userAgent,
          personId,
          event.kind,
          previous?.id ?? null,
        )
        .run();
      persisted = true;
    } catch (err) {
      // Before migration 0115 (a preview shares the live D1): the row as it
      // always was.
      console.warn('[intake/submit] versioned insert failed, plain insert', err);
      try {
        await db
          .prepare(
            `INSERT INTO intake_submissions
             (id, event_code, locale, email, full_name, payload_json, ip, user_agent)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(id, eventCode, locale, email, fullName, JSON.stringify(answers), ip, userAgent)
          .run();
        persisted = true;
      } catch (err2) {
        console.error('[intake/submit] D1 insert failed', err2);
        // Don't bail — we still want Jacob to receive the email.
      }
    }

    // Mark the invitation row (if any) as submitted so the admin stops
    // showing send buttons for this person. We try the URL token first,
    // then fall back to retreat+email so a forwarded link or manually
    // typed URL still closes the loop.
    try {
      const inv = inviteToken
        ? await getInvitationByToken(db, inviteToken)
        : await findInvitationForSubmission(db, eventCode, email);
      if (inv && inv.retreat_slug === eventCode) {
        await markInvitationSubmitted(db, inv.id);
      }
    } catch (err) {
      console.error('[intake/submit] invitation mark failed', err);
    }
  } else {
    console.warn('[intake/submit] D1 binding missing — skipping persistence');
  }

  // ---------- Background work: Claude assessment + emails ----------
  // The deelnemer doesn't need to wait for any of this. We acknowledge
  // the submission as soon as the row is persisted; Claude (which can
  // take 30–90s) and Resend run in the background via ctx.waitUntil.
  // When Cloudflare cuts this short, the hourly catch-up (sweep.ts) finishes
  // the assessment and sends the emails still owed (notify.ts).
  const rawAnswersText = buildAssessorUserMessage({ event, locale, answers });

  const finishInBackground = async () => {
    const assessmentResult = await runAssessment({
      apiKey: anthropicKey,
      userMessage: rawAnswersText,
    });
    const { markdown: assessmentMd, classification, error: assessmentError } = assessmentResult;
    if (assessmentError) {
      console.warn('[intake/submit] claude error:', assessmentError);
    }

    if (db && persisted) {
      try {
        await db
          .prepare(
            `UPDATE intake_submissions
             SET assessment_md = ?, classification = ?, assessment_error = ?
             WHERE id = ?`,
          )
          .bind(assessmentMd || null, classification, assessmentError, id)
          .run();
      } catch (err) {
        console.error('[intake/submit] D1 update failed', err);
      }
      try {
        await sendIntakeEmails({ db, submissionId: id, resendKey, from });
        return;
      } catch (err) {
        // Before migration 0115 the claim columns don't exist: send as before.
        console.warn('[intake/submit] claimed send failed, sending directly', err);
      }
    }

    // No row to claim on (no database, or the insert failed): send directly.
    if (!resendKey) {
      console.warn('[intake/submit] RESEND_API_KEY missing — skipping emails');
      return;
    }
    const displayClass = classification ?? (assessmentError ? 'GEEN ASSESSMENT' : 'ONBEKEND');
    const emailArgs = {
      classification: displayClass,
      eventLabel,
      participantName: fullName,
      participantEmail: email,
      assessmentMd:
        assessmentMd ||
        `Geen automatisch assessment beschikbaar (reden: ${assessmentError ?? 'onbekend'}).\nLees onderaan de antwoorden zelf.`,
      rawAnswersText,
    };
    const conf = renderConfirmationEmail({ locale, participantName: fullName, eventLabel, kind: event.kind });
    await Promise.allSettled([
      sendIntakeEmail({
        apiKey: resendKey,
        from,
        to: ASSESSOR_RECIPIENT,
        replyTo: email,
        subject: `Intake [${displayClass}] — ${eventLabel} — ${fullName}`,
        html: renderAssessorEmailHtml(emailArgs),
        text: renderAssessorEmailText(emailArgs),
      }),
      sendIntakeEmail({
        apiKey: resendKey,
        from,
        to: email,
        replyTo: ASSESSOR_RECIPIENT,
        subject: conf.subject,
        html: conf.html,
        text: conf.text,
      }),
    ]);
  };

  if (runtime?.ctx?.waitUntil) {
    runtime.ctx.waitUntil(finishInBackground());
  } else {
    // Dev / no-worker context: run inline so the work still happens.
    await finishInBackground();
  }

  return json(200, { ok: true, id });
};
