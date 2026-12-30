// A live session that starts at another time than its registrants were told.
//
// The start can move in two places: the calendar sync (the Google event was
// dragged to another hour) and the Details form on /admin/workshops/<id>. Both
// note the move here, so the session's page can offer "Tell everyone about the
// new time" with the old time filled in and leave out whoever registered after
// it (they were only ever shown the new one). Nothing is mailed by a move
// itself: the send is a button (sendTimeChangedNotice in ./cron.ts).

import { logEventSafe } from '../registrations/db';

// Same instant? Stamps reach us as "…:00Z" (admin form) and "…:00.000Z" (Google).
export function sameInstant(a: string, b: string): boolean {
  return new Date(a).getTime() === new Date(b).getTime();
}

const keyPrefix = (workshopId: number) => `workshop-time-${workshopId}-`;

export async function recordTimeChange(
  db: D1Database,
  change: { workshopId: number; from: string; to: string; via: 'calendar' | 'admin' },
): Promise<void> {
  if (sameInstant(change.from, change.to)) return;
  await logEventSafe(db, {
    registration_id: null,
    kind: 'workshop.time_changed',
    external_id: `${keyPrefix(change.workshopId)}${Date.now()}`,
    payload: { workshop_id: change.workshopId, from: change.from, to: change.to, via: change.via },
  });
}

export type TimeChange = { from: string; to: string; at: string };

// The newest move that ended on the start the session has now; null when none
// was noted (never moved, or moved before moves were noted).
export async function findTimeChange(
  db: D1Database,
  workshop: { id: number; starts_at_utc: string },
): Promise<TimeChange | null> {
  const prefix = keyPrefix(workshop.id);
  const row = await db
    .prepare(
      `SELECT payload_json, created_at FROM events
        WHERE external_id >= ? AND external_id < ? ORDER BY id DESC LIMIT 1`,
    )
    .bind(prefix, `${prefix}~`)
    .first<{ payload_json: string | null; created_at: string }>();
  if (!row?.payload_json) return null;
  try {
    const p = JSON.parse(row.payload_json) as { from?: string; to?: string };
    if (!p.from || !p.to || !sameInstant(p.to, workshop.starts_at_utc)) return null;
    return { from: p.from, to: p.to, at: row.created_at };
  } catch {
    return null;
  }
}

// One notice per person per new start: a second press reaches only whoever has
// not had it, and a later move to yet another time is a new notice.
export function timeChangeNoticeType(startsAtUtc: string): string {
  return `time_changed:${new Date(startsAtUtc).toISOString().slice(0, 16)}`;
}

// The seats the notice is for: secured, not told yet, and registered before the
// move when we know when that was.
export async function listTimeChangeRecipients<T = { id: number }>(
  db: D1Database,
  workshop: { id: number; starts_at_utc: string },
  change: TimeChange | null,
): Promise<T[]> {
  const res = await db
    .prepare(
      `SELECT r.* FROM workshop_registrations r
        WHERE r.workshop_id = ? AND r.payment_status IN ('paid','coupon')
          AND (? IS NULL OR r.created_at <= ?)
          AND NOT EXISTS (SELECT 1 FROM workshop_sent_notifications n
                           WHERE n.registration_id = r.id AND n.type = ?)
        ORDER BY r.id`,
    )
    .bind(workshop.id, change?.at ?? null, change?.at ?? null, timeChangeNoticeType(workshop.starts_at_utc))
    .all<T>();
  return res.results ?? [];
}

// A calendar event the site already has: does its session follow the event to
// another time? Only a live session still ahead, onto a start still ahead.
export async function followCalendarTime(
  db: D1Database,
  ev: { googleEventId: string; startUtc: string; endUtc: string },
  now = Date.now(),
): Promise<{ id: number; title: string; from: string; to: string } | null> {
  const w = await db
    .prepare(
      `SELECT id, title, starts_at_utc FROM workshops
        WHERE google_event_id = ? AND deleted = 0 AND is_replay = 0 AND status != 'cancelled'`,
    )
    .bind(ev.googleEventId)
    .first<{ id: number; title: string; starts_at_utc: string }>();
  if (!w || sameInstant(w.starts_at_utc, ev.startUtc)) return null;
  if (new Date(w.starts_at_utc).getTime() <= now || new Date(ev.startUtc).getTime() <= now) return null;
  await db
    .prepare(`UPDATE workshops SET starts_at_utc = ?, ends_at_utc = ?, updated_at = datetime('now') WHERE id = ?`)
    .bind(ev.startUtc, ev.endUtc, w.id)
    .run();
  await recordTimeChange(db, { workshopId: w.id, from: w.starts_at_utc, to: ev.startUtc, via: 'calendar' });
  return { id: w.id, title: w.title, from: w.starts_at_utc, to: ev.startUtc };
}
