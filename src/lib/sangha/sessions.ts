// The Saturday Sanghas still to come, asked of the member app.
//
// The app's calendar is the one place a Sangha's date lives (Karen's sessions
// are made there with the `sangha` preset), so the /sangha page, its status
// call and its checkout all ask here, through the `APP_ADMIN` service binding
// (the app's `SiteAdmin.sanghaSessions`). With an address the app also says
// which sessions are already that person's (a live pass, a plan or a ticket)
// and whether they are a current student (their course is running now), who
// pays half.
//
// The site never reads an `app_` table. An app that does not answer (not
// deployed with the method yet, local development) is `answered: false`: the
// page then says the dates are coming and sells nothing.

import { appAdmin } from '../admin/app-access';
import { formatInTz } from '../workshops/time';
import { readSanghaAnswer, sanghaOnSale, type SanghaSession } from './rules';

export type SanghaListing = {
  answered: boolean;
  sessions: SanghaSession[];
  student: boolean;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function cleanEmail(raw: string | null | undefined): string {
  const e = (raw ?? '').trim().toLowerCase().slice(0, 254);
  return EMAIL.test(e) ? e : '';
}

export async function loadSanghaSessions(
  env: { APP_ADMIN?: unknown },
  email?: string | null,
  nowMs: number = Date.now(),
): Promise<SanghaListing> {
  // Everything inside the try: a binding with nothing behind it (local dev)
  // throws on the property itself, not only on the call.
  try {
    const app = appAdmin(env);
    if (!app || typeof app.sanghaSessions !== 'function') return { answered: false, sessions: [], student: false };
    const address = cleanEmail(email);
    const res = await app.sanghaSessions(address ? { email: address } : {});
    if (!res.ok) return { answered: false, sessions: [], student: false };
    const { sessions, student } = readSanghaAnswer(res.data);
    return { answered: true, sessions: sessions.filter((s) => sanghaOnSale(s, nowMs)), student };
  } catch (err) {
    console.error('[sangha] the app did not answer', err);
    return { answered: false, sessions: [], student: false };
  }
}

// "Sat, 9 Jan 2027, 18:00 to 19:30 Brussels time": a session on a reader's
// own clock, ending on the city (formatInTz names it).
export function sanghaWhen(session: Pick<SanghaSession, 'startsAt' | 'endsAt'>, timezone: string): string {
  const start = formatInTz(session.startsAt, timezone);
  const endFull = formatInTz(session.endsAt, timezone, { weekday: undefined, day: undefined, month: undefined, year: undefined });
  // start = "<date>, <time> <place>"; put the end time between the two.
  const comma = start.lastIndexOf(', ');
  if (comma < 0) return start;
  const date = start.slice(0, comma);
  const startRest = start.slice(comma + 2);
  const startTime = firstTime(startRest);
  if (!startTime) return start;
  return `${date}, ${startTime} to ${endFull}`;
}

function firstTime(text: string): string | null {
  const m = text.match(/^\d{1,2}:\d{2}(?:[\s\u00a0\u202f]?[AP]M)?/i);
  return m ? m[0] : null;
}

// Whether this address already holds a paid ticket for the session, by the
// site's own orders: the app learns of a new order within minutes, and in those
// minutes its answer does not yet say "open".
export async function hasPaidSanghaTicket(db: D1Database, email: string, slug: string): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS ok FROM course_registrations
        WHERE lower(email) = ? AND product_slug = ? AND status = 'paid' LIMIT 1`,
    )
    .bind(email.toLowerCase(), slug)
    .first<{ ok: number }>()
    .catch(() => null);
  return !!row;
}
