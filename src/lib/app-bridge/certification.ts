// The site's half of the member app's MCP tools `cert_*` (December 2026): the
// certification submissions of /admin/certification, read and answered from
// Claude and from Jacob's review page, so a submission no longer has to be
// opened in the admin to be read, noted, answered or certified. Reached only
// through the AppBridge entrypoint (src/worker-entrypoint.ts), never over HTTP.
//
// Nothing here is new behaviour: every change runs the admin page's own
// functions (src/lib/certification/actions.ts), so the row, the member app,
// the email and the log are the same whichever door was used. What this door
// adds:
//
//   - a typed confirmation on the two changes a student sees (a response, a
//     certification): the words name the submission, its address and whether
//     the email goes, are worked out here from the row as it stands, and any
//     other words change nothing (certification-rules.ts);
//   - the email as it will arrive (certEmailPreview), so the yes is given to
//     the very words that go out;
//   - a repeat of the same write within three minutes is answered from what the
//     first one did (`repeated: true`): a lost answer never mails twice.
//
// A refusal answers { ok: false, error, message } in plain words, never a throw.

import { logEventSafe } from '../registrations/db';
import { certWindowForEmail } from '../courses/cert-window';
import { MAX_CERT_FEEDBACK_CHARS, MAX_CERTIFICATE_BYTES } from '../admin/app-access';
import {
  certifyApplication,
  certApplyUrl,
  certWindowLine,
  respondToApplication,
  setApplicationStatus,
  type CertEnv,
} from '../certification/actions';
import {
  CERT_STATUS_LABEL,
  certName,
  certTableReady,
  countCertApplications,
  getCertApplication,
  listCertApplications,
  listCertApplicationsForEmail,
  setCertAdminNote,
  videoLinks,
  type CertApplication,
  type CertStatus,
} from '../certification/db';
import { certCertifiedEmail, certResponseEmail } from '../certification/emails';
import {
  certConfirmMatches,
  certConfirmPhrase,
  isRepeatedCertification,
  isRepeatedResponse,
  looksLikeCertificate,
  tidyCertWords,
} from './certification-rules';

type Refusal = { ok: false; error: string; message: string };
const refuse = (error: string, message: string): Refusal => ({ ok: false, error, message });

const STATUSES: CertStatus[] = ['submitted', 'response', 'certified', 'archived'];
const baseUrlOf = (env: CertEnv) => (env.PUBLIC_BASE_URL ?? 'https://songdance.co').replace(/\/+$/, '');
const actorOf = (input: { actor?: unknown } | null | undefined) => `app:${String(input?.actor ?? '').trim().slice(0, 120) || 'unknown'}`;
const idOf = (raw: unknown): number | null => {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  return Number.isInteger(n) && n > 0 ? n : null;
};

// ── What a submission looks like from the app ───────────────────────────────

export type CertSubmissionLine = {
  id: number;
  name: string;
  firstName: string | null;
  email: string;
  status: CertStatus;
  statusLabel: string;
  submittedAt: string;
  source: string;
  videoLinks: string[];
  videoUploaded: boolean;
  hasNote: boolean;
  reviewedAt: string | null;
  outcomeEmailAt: string | null;
  adminUrl: string;
};

export type CertSubmissionFull = CertSubmissionLine & {
  lastName: string | null;
  classesConfirmed: boolean;
  videoAsTyped: string | null;
  courseFeedback: string | null;
  testimonial: string | null;
  comments: string | null;
  /** Jacob's words to the student on this submission (a response, or the feedback it was certified with). */
  response: string | null;
  reviewedBy: string | null;
  /** Jacob's own note, never shown to the student. */
  adminNote: string | null;
  /** Where the window to apply stands for this address, in words. */
  window: string;
  /** The member app has not confirmed the latest news about this address yet. */
  appSyncPending: boolean;
  /** Their other submissions, newest first: an earlier attempt and what Jacob answered. */
  others: Array<{ id: number; submittedAt: string; status: CertStatus; statusLabel: string; response: string | null; reviewedAt: string | null }>;
  /** The form, filled in for them (what a response email's button opens). */
  applyUrl: string;
};

function line(env: CertEnv, a: CertApplication): CertSubmissionLine {
  return {
    id: a.id,
    name: certName(a),
    firstName: a.first_name,
    email: a.email,
    status: a.status,
    statusLabel: CERT_STATUS_LABEL[a.status] ?? a.status,
    submittedAt: a.submitted_at,
    source: a.source,
    videoLinks: videoLinks(a.video_url),
    videoUploaded: !!a.video_uploaded,
    hasNote: !!a.admin_note?.trim(),
    reviewedAt: a.reviewed_at,
    outcomeEmailAt: a.outcome_email_at,
    adminUrl: `${baseUrlOf(env)}/admin/certification/${a.id}`,
  };
}

async function full(env: CertEnv, a: CertApplication): Promise<CertSubmissionFull> {
  const [window, all] = await Promise.all([
    certWindowForEmail(env.DB, a.email).then(certWindowLine).catch(() => 'not known'),
    listCertApplicationsForEmail(env.DB, a.email).catch(() => [] as CertApplication[]),
  ]);
  return {
    ...line(env, a),
    lastName: a.last_name,
    classesConfirmed: !!a.classes_confirmed,
    videoAsTyped: a.video_url,
    courseFeedback: a.course_feedback,
    testimonial: a.testimonial,
    comments: a.comments,
    response: a.response,
    reviewedBy: a.reviewed_by,
    adminNote: a.admin_note,
    window,
    appSyncPending: !!a.app_sync_pending,
    others: all
      .filter((o) => o.id !== a.id)
      .map((o) => ({ id: o.id, submittedAt: o.submitted_at, status: o.status, statusLabel: CERT_STATUS_LABEL[o.status] ?? o.status, response: o.response, reviewedAt: o.reviewed_at })),
    applyUrl: certApplyUrl(env, a),
  };
}

async function ready(env: CertEnv): Promise<Refusal | null> {
  return (await certTableReady(env.DB)) ? null : refuse('not-ready', 'The site has no certification submissions table yet (migration 0100).');
}

// ── Reading ─────────────────────────────────────────────────────────────────

export type CertSubmissionsAnswer =
  | { ok: true; counts: Record<CertStatus, number> & { all: number }; shown: number; submissions: CertSubmissionLine[] }
  | Refusal;

/** The submissions: waiting ones oldest first (the order they are reviewed in), the rest newest first. */
export async function certSubmissionsForApp(
  env: CertEnv,
  input: { status?: unknown; query?: unknown; limit?: unknown },
): Promise<CertSubmissionsAnswer> {
  const not = await ready(env);
  if (not) return not;
  const raw = String(input?.status ?? 'submitted').trim().toLowerCase();
  if (raw !== 'all' && !STATUSES.includes(raw as CertStatus)) {
    return refuse('invalid-input', 'status is one of: submitted (waiting for review), response, certified, archived (set aside), all.');
  }
  const limit = Math.min(200, Math.max(1, Number(input?.limit) || 50));
  const rows = await listCertApplications(env.DB, { status: raw as CertStatus | 'all', q: String(input?.query ?? '').slice(0, 120) });
  return { ok: true, counts: await countCertApplications(env.DB), shown: Math.min(rows.length, limit), submissions: rows.slice(0, limit).map((a) => line(env, a)) };
}

export type CertSubmissionAnswer = { ok: true; submission: CertSubmissionFull } | Refusal;

export async function certSubmissionForApp(env: CertEnv, input: { id?: unknown }): Promise<CertSubmissionAnswer> {
  const not = await ready(env);
  if (not) return not;
  const id = idOf(input?.id);
  if (!id) return refuse('invalid-input', 'Give the submission id (cert_submissions lists them).');
  const a = await getCertApplication(env.DB, id);
  if (!a) return refuse('not-found', `There is no certification submission ${id}.`);
  return { ok: true, submission: await full(env, a) };
}

// ── The email as it will arrive ─────────────────────────────────────────────

export type CertEmailPreviewAnswer =
  | { ok: true; id: number; to: string; outcome: 'response' | 'certified'; subject: string; text: string; html: string; confirmWithEmail: string; confirmWithoutEmail: string }
  | Refusal;

/**
 * The outcome email for these words, exactly as the student would get it, and
 * the two confirmations the matching change takes. Sends and changes nothing.
 */
export async function certEmailPreviewForApp(
  env: CertEnv,
  input: { id?: unknown; outcome?: unknown; words?: unknown; certificate?: unknown },
): Promise<CertEmailPreviewAnswer> {
  const not = await ready(env);
  if (not) return not;
  const id = idOf(input?.id);
  if (!id) return refuse('invalid-input', 'Give the submission id.');
  const outcome = input?.outcome === 'certified' ? 'certified' : input?.outcome === 'response' ? 'response' : null;
  if (!outcome) return refuse('invalid-input', 'outcome is "response" (not certified yet) or "certified".');
  const a = await getCertApplication(env.DB, id);
  if (!a) return refuse('not-found', `There is no certification submission ${id}.`);
  const words = tidyCertWords(input?.words);
  if (outcome === 'response' && !words.trim()) return refuse('invalid-input', 'A response needs its words: they are what the student reads.');
  const withCertificate = input?.certificate === true;
  const c =
    outcome === 'response'
      ? certResponseEmail({ name: a.first_name, response: words, applyUrl: certApplyUrl(env, a) })
      : certCertifiedEmail({ name: a.first_name, hasCertificate: withCertificate, attached: withCertificate, feedback: words.trim() ? words : null });
  const action = outcome === 'response' ? 'respond' : 'certify';
  return {
    ok: true,
    id,
    to: a.email,
    outcome,
    subject: c.subject,
    text: c.text,
    html: c.html,
    confirmWithEmail: certConfirmPhrase(action, id, a.email, true),
    confirmWithoutEmail: certConfirmPhrase(action, id, a.email, false),
  };
}

// ── Writing ─────────────────────────────────────────────────────────────────

export type CertWriteAnswer = { ok: true; message: string; repeated?: boolean; submission: CertSubmissionFull } | Refusal;

async function answer(env: CertEnv, id: number, message: string, repeated = false): Promise<CertWriteAnswer> {
  const a = await getCertApplication(env.DB, id);
  if (!a) return refuse('not-found', `Submission ${id} is no longer there.`);
  return { ok: true, message, ...(repeated ? { repeated: true } : {}), submission: await full(env, a) };
}

/** Jacob's own note on a submission (never shown to the student). "" clears it. */
export async function certNoteFromApp(env: CertEnv, input: { id?: unknown; note?: unknown; actor?: unknown }): Promise<CertWriteAnswer> {
  const not = await ready(env);
  if (not) return not;
  const id = idOf(input?.id);
  if (!id) return refuse('invalid-input', 'Give the submission id.');
  const a = await getCertApplication(env.DB, id);
  if (!a) return refuse('not-found', `There is no certification submission ${id}.`);
  const note = String(input?.note ?? '');
  if (note.length > 20_000) return refuse('invalid-input', 'A note holds at most 20,000 characters.');
  await setCertAdminNote(env.DB, id, note);
  await logEventSafe(env.DB, { registration_id: null, kind: 'app.cert.note', source: 'app', payload: { id, email: a.email, by: actorOf(input), characters: note.trim().length } });
  return answer(env, id, note.trim() ? 'Note saved. Only you read it.' : 'Note cleared.');
}

/**
 * Answer without certifying: the row becomes "response sent" with these words,
 * the member app shows them with the way to send the form again, and with
 * sendEmail the student gets "Your certification: please see my response".
 */
export async function certRespondFromApp(
  env: CertEnv,
  input: { id?: unknown; response?: unknown; sendEmail?: unknown; confirm?: unknown; actor?: unknown },
): Promise<CertWriteAnswer> {
  const not = await ready(env);
  if (not) return not;
  const id = idOf(input?.id);
  if (!id) return refuse('invalid-input', 'Give the submission id.');
  const a = await getCertApplication(env.DB, id);
  if (!a) return refuse('not-found', `There is no certification submission ${id}.`);
  const words = tidyCertWords(input?.response);
  if (!words.trim()) return refuse('invalid-input', 'Write the response first: it is what they read.');
  if (words.length > MAX_CERT_FEEDBACK_CHARS) return refuse('invalid-input', `A response holds at most ${MAX_CERT_FEEDBACK_CHARS.toLocaleString('en')} characters.`);
  const sendEmail = input?.sendEmail === true;

  if (isRepeatedResponse(a, words, sendEmail)) return answer(env, id, 'This response was saved a moment ago; nothing was sent again.', true);
  if (a.status === 'certified') {
    return refuse('already-certified', `${certName(a)} is certified on this submission. Take the certification back on ${baseUrlOf(env)}/admin/certification/${id} before answering it differently.`);
  }
  const expected = certConfirmPhrase('respond', id, a.email, sendEmail);
  if (!certConfirmMatches(input?.confirm, expected)) {
    return refuse(
      'confirmation',
      `Nothing was changed. This answers ${certName(a)} without certifying them: their certification page in the app shows the response${sendEmail ? ', and it is emailed to ' + a.email : ', and no email is sent'}. To go ahead, confirm with exactly: ${expected}`,
    );
  }

  const r = await respondToApplication(env, id, { response: words, email: sendEmail, actor: actorOf(input) });
  if (!r.ok) return refuse('not-done', r.message);
  return answer(env, id, r.message);
}

/**
 * Certify on this submission: the member app's own certify (the day, Jacob's
 * feedback, the certificate when one is given), the row 'certified', and with
 * sendEmail "Congratulations, you are certified" with the certificate attached.
 */
export async function certCertifyFromApp(
  env: CertEnv,
  input: {
    id?: unknown;
    on?: unknown;
    feedback?: unknown;
    note?: unknown;
    certificate?: { filename?: unknown; bytes?: unknown } | null;
    sendEmail?: unknown;
    confirm?: unknown;
    actor?: unknown;
  },
): Promise<CertWriteAnswer> {
  const not = await ready(env);
  if (not) return not;
  const id = idOf(input?.id);
  if (!id) return refuse('invalid-input', 'Give the submission id.');
  const a = await getCertApplication(env.DB, id);
  if (!a) return refuse('not-found', `There is no certification submission ${id}.`);
  const on = String(input?.on ?? '').trim();
  if (on && !/^\d{4}-\d{2}-\d{2}$/.test(on)) return refuse('invalid-input', 'The day is written YYYY-MM-DD.');
  const feedback = tidyCertWords(input?.feedback);
  if (feedback.length > MAX_CERT_FEEDBACK_CHARS) return refuse('invalid-input', `The feedback holds at most ${MAX_CERT_FEEDBACK_CHARS.toLocaleString('en')} characters.`);
  const sendEmail = input?.sendEmail === true;

  let file: { name: string; bytes: ArrayBuffer } | null = null;
  if (input?.certificate) {
    const raw = input.certificate.bytes;
    const view = raw instanceof ArrayBuffer ? new Uint8Array(raw) : ArrayBuffer.isView(raw) ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) : null;
    if (!view || !looksLikeCertificate(view)) return refuse('invalid-input', 'The certificate is not a PDF, a JPEG or a PNG. Nothing was changed.');
    if (view.byteLength > MAX_CERTIFICATE_BYTES) return refuse('invalid-input', `A certificate may be at most ${MAX_CERTIFICATE_BYTES / 1024 / 1024} MB. Nothing was changed.`);
    const name = String(input.certificate.filename ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 200) || 'certificate.pdf';
    file = { name, bytes: view.slice().buffer as ArrayBuffer };
  }

  if (isRepeatedCertification(a, sendEmail)) return answer(env, id, `${certName(a)} was certified on this submission a moment ago; nothing was sent again.`, true);
  const expected = certConfirmPhrase('certify', id, a.email, sendEmail);
  if (!certConfirmMatches(input?.confirm, expected)) {
    return refuse(
      'confirmation',
      `Nothing was changed. This certifies ${certName(a)}: the app reads "You are certified"${file ? ', with the certificate to download' : ''}${feedback.trim() ? ' and your feedback beside it' : ''}${sendEmail ? ', and "Congratulations, you are certified" is emailed to ' + a.email : ', and no email is sent'}. To go ahead, confirm with exactly: ${expected}`,
    );
  }

  const r = await certifyApplication(env, id, {
    on: on || undefined,
    feedback: feedback.trim() ? feedback : undefined,
    note: String(input?.note ?? '').trim().slice(0, 500) || undefined,
    file,
    email: sendEmail,
    actor: actorOf(input),
  });
  if (!r.ok) return refuse('not-done', r.message);
  return answer(env, id, r.message);
}

/** A quiet change, no email: set a submission aside, or put it back to waiting for review. */
export async function certSetStatusFromApp(env: CertEnv, input: { id?: unknown; status?: unknown; actor?: unknown }): Promise<CertWriteAnswer> {
  const not = await ready(env);
  if (not) return not;
  const id = idOf(input?.id);
  if (!id) return refuse('invalid-input', 'Give the submission id.');
  const status = String(input?.status ?? '').trim().toLowerCase();
  if (status !== 'submitted' && status !== 'archived') {
    return refuse('invalid-input', 'status is "archived" (set aside) or "submitted" (back to waiting for review). A response or a certification has its own tool.');
  }
  const a = await getCertApplication(env.DB, id);
  if (!a) return refuse('not-found', `There is no certification submission ${id}.`);
  if (a.status === 'certified') {
    return refuse('already-certified', `${certName(a)} is certified on this submission; the certification is taken back on ${baseUrlOf(env)}/admin/certification/${id}, with a reason.`);
  }
  const r = await setApplicationStatus(env, id, status as CertStatus, actorOf(input));
  if (!r.ok) return refuse('not-done', r.message);
  return answer(env, id, r.message);
}
