// The pure rules of the certification bridge (src/lib/app-bridge/certification.ts),
// kept apart so `npm test` can run them without a database: the words Jacob
// confirms a response or a certification with, and what counts as the same
// call made twice.
//
// A response and a certification both reach a student (their certification
// page in the member app, and their inbox when the email goes), so neither
// happens on a tool call alone: the call carries a typed confirmation that
// names the submission, the address it belongs to and whether the email is
// sent. It is worked out here from the row as it stands; any other words change
// nothing and the answer names the right ones.

export type CertBridgeAction = 'respond' | 'certify';

const VERB: Record<CertBridgeAction, string> = { respond: 'RESPOND', certify: 'CERTIFY' };

/** "RESPOND 12 maria@example.com WITH EMAIL" / "CERTIFY 12 maria@example.com NO EMAIL". */
export function certConfirmPhrase(action: CertBridgeAction, id: number, email: string, sendEmail: boolean): string {
  return `${VERB[action]} ${id} ${email.trim().toLowerCase()} ${sendEmail ? 'WITH EMAIL' : 'NO EMAIL'}`;
}

/** Typed as given: case and runs of spaces forgiven, nothing else. */
export function certConfirmMatches(given: unknown, expected: string): boolean {
  const tidy = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase();
  return typeof given === 'string' && tidy(given) === tidy(expected);
}

/** Jacob's words as they are stored: line ends made one kind, the tail trimmed. */
export function tidyCertWords(raw: unknown): string {
  return String(raw ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
}

/** How long the same write, sent again, is answered from what the first one did. */
export const CERT_REPEAT_MINUTES = 3;

type RepeatRow = { status: string; response?: string | null; reviewed_at: string | null; outcome_email_at: string | null };

const recent = (iso: string | null, now: number) => {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(at) && now - at < CERT_REPEAT_MINUTES * 60_000;
};

/**
 * True when this very response was saved moments ago (and, when the email is
 * asked for, went out then too): a call whose answer was lost and is sent
 * again must not mail the student twice. A first call without the email
 * followed by one with it is not a repeat: the email has not gone yet.
 */
export function isRepeatedResponse(row: RepeatRow, words: string, sendEmail: boolean, now = Date.now()): boolean {
  if (row.status !== 'response' || (row.response ?? '') !== words) return false;
  if (!recent(row.reviewed_at, now)) return false;
  return !sendEmail || recent(row.outcome_email_at, now);
}

/** The same for a certification made moments ago on this submission. */
export function isRepeatedCertification(row: RepeatRow, sendEmail: boolean, now = Date.now()): boolean {
  if (row.status !== 'certified' || !recent(row.reviewed_at, now)) return false;
  return !sendEmail || recent(row.outcome_email_at, now);
}

/** A certificate's first bytes: a PDF, a JPEG or a PNG (the app checks again). */
export function looksLikeCertificate(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  const pdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  return pdf || jpeg || png;
}
