// The Songdeck app's marketing-list webhook (December 2026).
//
// Songdeck (Benny's PHP app) POSTs here when someone creates an account with or
// without "Stay in the loop about Songdance activities and offerings", toggles
// that box in their profile, or deletes their account (always "unsubscribed").
//
//   POST /api/webhooks/songdeck
//   Authorization: Bearer <SONGDECK_WEBHOOK_SECRET>
//   { "event": "subscribed" | "unsubscribed", "email", "name", "country",
//     "language", "source": "songdeck", "occurred_at": ISO-8601 }
//
// There is no second list: "the marketing list" is the site's `contacts` table
// (what broadcasts go to) and "marketing consent off" is a row on
// `email_suppressions`, the same global do-not-mail list the unsubscribe link,
// bounces and complaints write to.
//
//   subscribed   → the contact is created or updated (name, country and
//                  language only filled when still empty), tagged `songdeck`,
//                  `custom.songdeck_consent_at` = occurred_at; an ordinary
//                  unsubscribe (reason 'unsubscribe', whatever its source) is
//                  lifted, since this is a fresh, explicit opt-in (Jacob,
//                  2 Dec 2026). Bounces, complaints and invalid addresses stay.
//   unsubscribed → the address goes on `email_suppressions` (reason
//                  'unsubscribe', source 'songdeck'): no marketing from anywhere,
//                  exactly like the unsubscribe link (Jacob, 2 Dec 2026: the box
//                  is about Songdance as a whole). The contact row stays.
//
// Order and repeats: the newest `occurred_at` handled per address is kept on
// the contact (`custom.songdeck_event_at` + `custom.songdeck_event`). A message
// older than that is ignored; the same message twice changes nothing. All of it
// is one D1 batch (a transaction), and every effect is guarded on "this message
// is now the newest", so two requests racing for one address converge.
//
// No imports on purpose: `npm test` (node --test) runs this file directly
// against an in-memory SQLite.

export const SONGDECK_TAG = 'songdeck';

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

export type SongdeckEventKind = 'subscribed' | 'unsubscribed';

export type SongdeckPayload = {
  event: SongdeckEventKind;
  email: string;
  name: string | null;
  country: string | null;
  language: string | null;
  occurredAt: string; // normalised ISO (toISOString), so strings sort in time order
};

export type SongdeckResult =
  | 'applied'
  | 'duplicate'
  | 'stale'
  | 'unauthorized'
  | 'bad-request'
  | 'not-configured';

export type SongdeckOutcome = {
  status: number;
  body: Record<string, unknown>;
  result: SongdeckResult;
  email?: string;
  event?: SongdeckEventKind;
  error?: string;
};

// ── Auth ─────────────────────────────────────────────────────────────────

// Constant-time: both sides are hashed first, so neither the content nor the
// length of the secret leaks through timing.
export async function bearerMatches(header: string | null, secret: string): Promise<boolean> {
  const m = /^Bearer\s+(.+)$/i.exec((header ?? '').trim());
  const given = m ? m[1].trim() : '';
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(given)),
    crypto.subtle.digest('SHA-256', enc.encode(secret)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = given.length === 0 ? 1 : 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// ── Payload ──────────────────────────────────────────────────────────────

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().slice(0, max);
  return s || null;
}

export function normaliseEmail(v: unknown): string {
  return typeof v === 'string' ? v.replace(/\s+/g, '').toLowerCase() : '';
}

export function parseSongdeckPayload(
  raw: unknown,
  now: Date = new Date(),
): { ok: true; payload: SongdeckPayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'bad-json' };
  const b = raw as Record<string, unknown>;

  const event = b.event;
  if (event !== 'subscribed' && event !== 'unsubscribed') return { ok: false, error: 'bad-event' };

  const email = normaliseEmail(b.email);
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return { ok: false, error: 'bad-email' };

  // occurred_at orders the messages; one we can't read is refused rather than
  // guessed, since a wrong time could let an old message win.
  let occurredAt: string;
  if (b.occurred_at === undefined || b.occurred_at === null || b.occurred_at === '') {
    occurredAt = now.toISOString();
  } else {
    const t = typeof b.occurred_at === 'string' ? Date.parse(b.occurred_at) : NaN;
    if (!Number.isFinite(t)) return { ok: false, error: 'bad-occurred_at' };
    occurredAt = new Date(t).toISOString();
  }

  const countryRaw = str(b.country, 64);
  const country = countryRaw && /^[a-z]{2}$/i.test(countryRaw) ? countryRaw.toUpperCase() : countryRaw;
  const languageRaw = str(b.language, 16);

  return {
    ok: true,
    payload: {
      event,
      email,
      name: str(b.name, 120),
      country,
      language: languageRaw ? languageRaw.toLowerCase() : null,
      occurredAt,
    },
  };
}

// ── The write ────────────────────────────────────────────────────────────

// `custom` as a JSON object to build on (NULL or anything unreadable → '{}').
const BASE = `(CASE WHEN json_valid(custom) AND json_type(custom) = 'object' THEN custom ELSE '{}' END)`;

export async function applySongdeckEvent(
  db: D1Database,
  p: SongdeckPayload,
): Promise<'applied' | 'duplicate' | 'stale'> {
  const subscribed = p.event === 'subscribed';

  // "This message is now the newest one for the address" — every effect waits on it.
  const guard = `EXISTS (SELECT 1 FROM contacts
                          WHERE email = ?1
                            AND json_extract(custom, '$.songdeck_event_at') = ?2
                            AND json_extract(custom, '$.songdeck_event') = ?3)`;

  const setPairs: string[] = [`'$.songdeck_event_at', ?2`, `'$.songdeck_event', ?3`];
  if (subscribed) {
    setPairs.push(`'$.songdeck_consent_at', ?2`);
    if (p.language) {
      setPairs.push(
        `'$.language', COALESCE(NULLIF(json_extract(${BASE}, '$.language'), ''), ?6)`,
      );
    }
  } else {
    setPairs.push(`'$.songdeck_unsubscribed_at', ?2`);
  }

  const statements: D1PreparedStatement[] = [
    // The contact exists either way: a Songdeck unsubscribe of someone we never
    // had still needs a place to remember its time.
    db
      .prepare(
        `INSERT INTO contacts (email, source) VALUES (?1, 'songdeck')
         ON CONFLICT(email) DO NOTHING`,
      )
      .bind(p.email),

    // The claim: only a message newer than the last one handled (or the same
    // instant carrying the other event) moves the marker. A repeat or an older
    // message changes 0 rows.
    db
      .prepare(
        `UPDATE contacts
            SET custom = json_set(${BASE}, ${setPairs.join(', ')}),
                ${
                  subscribed
                    ? `name = COALESCE(NULLIF(TRIM(name), ''), ?4),
                       country = COALESCE(NULLIF(TRIM(country), ''), ?5),`
                    : ''
                }
                updated_at = datetime('now')
          WHERE email = ?1
            AND (json_extract(${BASE}, '$.songdeck_event_at') IS NULL
                 OR json_extract(${BASE}, '$.songdeck_event_at') < ?2
                 OR (json_extract(${BASE}, '$.songdeck_event_at') = ?2
                     AND COALESCE(json_extract(${BASE}, '$.songdeck_event'), '') <> ?3))`,
      )
      .bind(
        ...(subscribed
          ? p.language
            ? [p.email, p.occurredAt, p.event, p.name, p.country, p.language]
            : [p.email, p.occurredAt, p.event, p.name, p.country]
          : [p.email, p.occurredAt, p.event]),
      ),
  ];

  if (subscribed) {
    statements.push(
      db
        .prepare(`INSERT OR IGNORE INTO contact_tags (email, tag) SELECT ?1, ?4 WHERE ${guard}`)
        .bind(p.email, p.occurredAt, p.event, SONGDECK_TAG),
      db
        .prepare(
          `UPDATE contacts
              SET tags = (SELECT group_concat(tag, ', ')
                            FROM (SELECT tag FROM contact_tags WHERE email = ?1 ORDER BY tag))
            WHERE email = ?1 AND ${guard}`,
        )
        .bind(p.email, p.occurredAt, p.event),
      // A fresh opt-in lifts an ordinary unsubscribe, never a bounce,
      // complaint or invalid address.
      db
        .prepare(`DELETE FROM email_suppressions WHERE email = ?1 AND reason = 'unsubscribe' AND ${guard}`)
        .bind(p.email, p.occurredAt, p.event),
    );
  } else {
    statements.push(
      db
        .prepare(
          `INSERT INTO email_suppressions (email, reason, source)
             SELECT ?1, 'unsubscribe', 'songdeck' WHERE ${guard}
           ON CONFLICT(email) DO NOTHING`,
        )
        .bind(p.email, p.occurredAt, p.event),
    );
  }

  const results = await db.batch(statements);
  const claimed = Number(results[1]?.meta?.changes ?? 0) > 0;
  if (claimed) return 'applied';

  // Not claimed: the same message again, or an older one.
  const row = await db
    .prepare(
      `SELECT json_extract(custom, '$.songdeck_event_at') AS at,
              json_extract(custom, '$.songdeck_event') AS ev
         FROM contacts WHERE email = ?`,
    )
    .bind(p.email)
    .first<{ at: string | null; ev: string | null }>();
  return row?.at === p.occurredAt && row?.ev === p.event ? 'duplicate' : 'stale';
}

// ── The whole request ────────────────────────────────────────────────────

export async function handleSongdeckWebhook(opts: {
  db: D1Database;
  secret: string | undefined;
  authorization: string | null;
  rawBody: string;
  now?: Date;
}): Promise<SongdeckOutcome> {
  if (!opts.secret) {
    return { status: 503, body: { ok: false, error: 'not-configured' }, result: 'not-configured' };
  }
  if (!(await bearerMatches(opts.authorization, opts.secret))) {
    return { status: 401, body: { ok: false, error: 'unauthorized' }, result: 'unauthorized' };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(opts.rawBody);
  } catch {
    return { status: 400, body: { ok: false, error: 'bad-json' }, result: 'bad-request', error: 'bad-json' };
  }
  const parsed = parseSongdeckPayload(raw, opts.now);
  if (!parsed.ok) {
    const email = raw && typeof raw === 'object' ? normaliseEmail((raw as Record<string, unknown>).email) : '';
    return {
      status: 400,
      body: { ok: false, error: parsed.error },
      result: 'bad-request',
      error: parsed.error,
      email: email || undefined,
    };
  }

  const p = parsed.payload;
  const result = await applySongdeckEvent(opts.db, p);
  // A repeat or an older message is still a 200: Songdeck did nothing wrong
  // and must not retry it.
  return { status: 200, body: { ok: true }, result, email: p.email, event: p.event };
}
