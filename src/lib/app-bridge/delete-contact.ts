// Delete someone from the site's contact list, for a person who asked to be
// deleted (a GDPR erasure request), behind the member app's MCP tool
// `delete_contact` (songdance-app), so Claude can do it instead of Jacob
// removing the record by hand. Reached only through the AppBridge entrypoint
// (src/worker-entrypoint.ts), never over HTTP. Jacob, 12 Dec 2026.
//
// What goes:
//   - the `contacts` row (name, timezone, country, tags, the imported columns),
//   - its `contact_tags`,
//   - its place in every broadcast queue not yet sent to it (pending rows),
//   - its per-topic opt-outs (the do-not-mail row below covers every topic).
//
// What stays, on purpose:
//   - `email_suppressions`: the address goes on it (or stays on it). Without
//     it, the next import, sync or sign-up could put the address back on the
//     list and mail it; keeping one line that says "never mail this" is what
//     the deletion request itself asks for.
//   - orders, workshop seats, retreat bookings, bookings, parcels, intakes and
//     certification submissions: the books and the law keep them. They are
//     counted in the answer so Claude can tell the person what remains and why.
//   - email_sends and broadcast rows already sent: the send history.
//
// A call without `confirm` changes nothing and answers what it would do, with
// the exact confirmation to send: `DELETE CONTACT <email>`. A contact that is
// not there is not an error: the address still goes on the do-not-mail list.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Tables that may hold the address and are kept. A table missing from an
// older database is skipped, never an error.
const KEPT: Array<{ key: string; sql: string }> = [
  { key: 'courseOrders', sql: 'SELECT COUNT(*) AS n FROM course_registrations WHERE lower(email) = ?' },
  { key: 'workshopSeats', sql: 'SELECT COUNT(*) AS n FROM workshop_registrations WHERE lower(email) = ?' },
  { key: 'retreatBookings', sql: 'SELECT COUNT(*) AS n FROM registrations WHERE lower(email) = ?' },
  { key: 'privateSessions', sql: 'SELECT COUNT(*) AS n FROM session_bookings WHERE lower(email) = ?' },
  { key: 'songdeckParcels', sql: 'SELECT COUNT(*) AS n FROM songdeck_shipments WHERE lower(email) = ?' },
  { key: 'intakes', sql: 'SELECT COUNT(*) AS n FROM intake_submissions WHERE lower(email) = ?' },
  { key: 'certSubmissions', sql: 'SELECT COUNT(*) AS n FROM cert_applications WHERE lower(email) = ?' },
  { key: 'retreatWaitlist', sql: 'SELECT COUNT(*) AS n FROM retreat_waitlist WHERE lower(email) = ?' },
  { key: 'emailsSent', sql: 'SELECT COUNT(*) AS n FROM email_sends WHERE lower(to_email) = ?' },
];

export type DeleteContactAnswer =
  | {
      ok: true;
      email: string;
      applied: boolean;
      // What the contact row held (before), or null when there was none.
      contact: { name: string | null; tags: string[]; source: string | null; createdAt: string | null } | null;
      // Rows removed (applied) or that would be (dry run).
      removed: { contact: number; tags: number; queuedBroadcasts: number; topicOptOuts: number };
      // On the do-not-mail list after the call (applied) / already (dry run).
      doNotMail: boolean;
      alreadyDoNotMail: boolean;
      // Rows elsewhere that hold the address and are kept, by kind (only > 0).
      kept: Record<string, number>;
      // Dry run only: the exact confirmation that applies it.
      toApply?: { confirm: string };
    }
  | { ok: false; error: string; message: string };

export function deleteContactConfirmation(email: string): string {
  return `DELETE CONTACT ${email}`;
}

async function count(db: D1Database, sql: string, email: string): Promise<number> {
  try {
    const r = await db.prepare(sql).bind(email).first<{ n: number }>();
    return Number(r?.n ?? 0);
  } catch {
    return 0; // table absent here
  }
}

export async function deleteContactForApp(
  db: D1Database,
  input: { email?: unknown; confirm?: unknown; actor?: unknown; note?: unknown },
  log: (payload: Record<string, unknown>) => Promise<void> = async () => {},
): Promise<DeleteContactAnswer> {
  const email = String(input?.email ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return { ok: false, error: 'invalid-email', message: 'That is not an email address.' };
  }
  const actor = String(input?.actor ?? '').trim().slice(0, 120) || 'unknown';
  const note = String(input?.note ?? '').trim().slice(0, 500);
  const expected = deleteContactConfirmation(email);
  const confirmRaw = input?.confirm;
  const apply = confirmRaw !== undefined && confirmRaw !== null && String(confirmRaw).trim() !== '';
  if (apply && String(confirmRaw).replace(/\s+/g, ' ').trim().toLowerCase() !== expected.toLowerCase()) {
    return { ok: false, error: 'confirm-mismatch', message: `Nothing was deleted. To apply, confirm must be exactly: ${expected}` };
  }

  const row = await db
    .prepare('SELECT name, tags, source, created_at FROM contacts WHERE email = ?')
    .bind(email)
    .first<{ name: string | null; tags: string | null; source: string | null; created_at: string | null }>();
  const tags = await count(db, 'SELECT COUNT(*) AS n FROM contact_tags WHERE email = ?', email);
  const queued = await count(db, "SELECT COUNT(*) AS n FROM broadcast_recipients WHERE email = ? AND status = 'pending'", email);
  const topics = await count(db, 'SELECT COUNT(*) AS n FROM email_topic_suppressions WHERE email = ?', email);
  const alreadyDoNotMail = (await count(db, 'SELECT COUNT(*) AS n FROM email_suppressions WHERE email = ?', email)) > 0;

  const kept: Record<string, number> = {};
  for (const k of KEPT) {
    const n = await count(db, k.sql, email);
    if (n > 0) kept[k.key] = n;
  }

  const contact = row
    ? {
        name: row.name,
        tags: (row.tags ?? '').split(',').map((t) => t.trim()).filter(Boolean),
        source: row.source,
        createdAt: row.created_at,
      }
    : null;
  const removed = { contact: row ? 1 : 0, tags, queuedBroadcasts: queued, topicOptOuts: topics };

  if (!apply) {
    return { ok: true, email, applied: false, contact, removed, doNotMail: alreadyDoNotMail, alreadyDoNotMail, kept, toApply: { confirm: expected } };
  }

  // One batch: the do-not-mail row first, so there is no moment in which the
  // address is gone from the list and not yet barred from it. An existing row
  // keeps its reason (a bounce stays a bounce).
  const stmts = [
    db
      .prepare(
        `INSERT INTO email_suppressions (email, reason, source) VALUES (?, 'deleted', ?)
         ON CONFLICT(email) DO NOTHING`,
      )
      .bind(email, `app:${actor}`),
    db.prepare('DELETE FROM contact_tags WHERE email = ?').bind(email),
    db.prepare('DELETE FROM contacts WHERE email = ?').bind(email),
    db.prepare("DELETE FROM broadcast_recipients WHERE email = ? AND status = 'pending'").bind(email),
  ];
  if (topics > 0) stmts.push(db.prepare('DELETE FROM email_topic_suppressions WHERE email = ?').bind(email));
  await db.batch(stmts);

  const doNotMail = (await count(db, 'SELECT COUNT(*) AS n FROM email_suppressions WHERE email = ?', email)) > 0;
  // The record of the erasure: what was removed, never what the row held.
  await log({ email, actor, note, removed, kept, alreadyDoNotMail });
  return { ok: true, email, applied: true, contact, removed, doNotMail, alreadyDoNotMail, kept };
}
