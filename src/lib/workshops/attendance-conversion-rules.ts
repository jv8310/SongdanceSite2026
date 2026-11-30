// "Who buys a course after a session — and does it matter whether they were
// there live?" The pure half of the "Live, replay or not at all" panel on
// /admin/workshops/performance (AttendanceConversion.astro); the database half
// is attendance-conversion.ts. No imports, so `npm test` reads it directly.
//
// The unit is a PERSON (an address), not a seat. Everyone with a paid or
// coupon seat on a session that has run is put in exactly one group:
//
//   live         joined at least one session live (a Join before the live slot
//                ended, or attendance marked by hand with no join time)
//   replay       never live, but opened a replay (a join after the live slot
//                ended, or an always-on replay session)
//   never        registered, never joined and never opened the replay
//
// The same rule the session cards use for live · replay · no-show
// (computeWorkshopPerformance), applied across all of a person's seats with
// live winning over replay over never.
//
// A person's ANCHOR is the moment their group starts: their first live join,
// their first replay view, or (never joined) the end of their first session.
// A course counts only when it was bought AFTER the anchor and the person did
// not already hold that course before it — a 12-week bought at the workshop
// checkout, before the session, is not a conversion of the session. Someone who
// already held the certification course (path included) before their anchor
// has nothing left to buy here and is set aside, and counted.
//
// Purchases are read through to today, whatever the period: the period picks
// the people (by when they registered), not the end of their story.

export type ConversionGroup = 'live' | 'replay' | 'never';
export type ConversionScope = 'all' | 'workshop' | 'masterclass';
export type CourseKind = 'twelve-week' | 'cert';

export type ConversionSession = {
  id: number;
  startMs: number | null;
  // The live slot's end; null = start + 1 hour, as on the session cards.
  endMs: number | null;
  isReplay: boolean;
  isMasterclass: boolean;
};

export type ConversionSeat = {
  workshopId: number;
  email: string;
  attendance: string; // registered | attended | no_show
  joinedMs: number | null;
  registeredMs: number | null;
};

export type ConversionPurchase = {
  email: string;
  kind: CourseKind;
  paidMs: number;
  // A €0 order (a complimentary place, a Sandbox Apple test): it holds the
  // course but nobody bought it, so it never counts as a sale.
  free: boolean;
};

export type GroupStats = {
  people: number;
  twelveWeek: number;
  cert: number;
  // Distinct people who bought either (or both).
  buyers: number;
  conversionPct: number | null;
  // Days from the anchor to their first course bought after it, for each buyer.
  daysToBuy: number[];
  medianDaysToBuy: number | null;
};

export type ScopeStats = {
  scope: ConversionScope;
  groups: Record<ConversionGroup, GroupStats>;
  // Held the certification course before their anchor: left out of the groups.
  alreadyCertified: number;
};

export type AttendanceConversion = {
  scopes: ScopeStats[];
  // Seats left out because their session hasn't run yet.
  upcomingSeats: number;
};

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
export const GROUPS: ConversionGroup[] = ['live', 'replay', 'never'];

/** The end of a session's live slot: its own end, else an hour after it starts. */
export function liveSlotEndMs(s: ConversionSession): number | null {
  return s.endMs ?? (s.startMs != null ? s.startMs + HOUR_MS : null);
}

/** A session still ahead (a replay is never ahead: it is on demand). */
export function isUpcomingSession(s: ConversionSession, nowMs: number): boolean {
  if (s.isReplay) return false;
  const end = s.endMs ?? s.startMs;
  return end != null && end > nowMs;
}

/**
 * Where one seat puts its person, and from when. Null when the seat says
 * nothing usable (a session with no time at all).
 */
export function seatOutcome(
  seat: ConversionSeat,
  session: ConversionSession,
): { group: ConversionGroup; atMs: number } | null {
  const end = liveSlotEndMs(session);
  if (seat.attendance === 'attended') {
    if (session.isReplay) {
      const at = seat.joinedMs ?? seat.registeredMs;
      return at != null ? { group: 'replay', atMs: at } : null;
    }
    if (seat.joinedMs == null) {
      // Marked attended by hand: live, from the session's start.
      const at = session.startMs ?? end;
      return at != null ? { group: 'live', atMs: at } : null;
    }
    const replay = end != null && seat.joinedMs > end;
    return { group: replay ? 'replay' : 'live', atMs: seat.joinedMs };
  }
  // Registered or no-show: the session went by without them.
  const at = session.isReplay ? seat.registeredMs : end;
  return at != null ? { group: 'never', atMs: at } : null;
}

const RANK: Record<ConversionGroup, number> = { live: 0, replay: 1, never: 2 };

function emptyGroup(): GroupStats {
  return { people: 0, twelveWeek: 0, cert: 0, buyers: 0, conversionPct: null, daysToBuy: [], medianDaysToBuy: null };
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const v = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

const inScope = (scope: ConversionScope, s: ConversionSession) =>
  scope === 'all' || (scope === 'masterclass') === s.isMasterclass;

export function computeAttendanceConversion(input: {
  sessions: ConversionSession[];
  seats: ConversionSeat[];
  purchases: ConversionPurchase[];
  nowMs: number;
}): AttendanceConversion {
  const sessions = new Map(input.sessions.map((s) => [s.id, s]));
  const purchasesByEmail = new Map<string, ConversionPurchase[]>();
  for (const p of input.purchases) {
    const email = p.email.trim().toLowerCase();
    const list = purchasesByEmail.get(email) ?? [];
    list.push(p);
    purchasesByEmail.set(email, list);
  }

  let upcomingSeats = 0;
  const held: { seat: ConversionSeat; session: ConversionSession; email: string }[] = [];
  for (const seat of input.seats) {
    const session = sessions.get(seat.workshopId);
    if (!session) continue;
    if (isUpcomingSession(session, input.nowMs)) {
      upcomingSeats += 1;
      continue;
    }
    held.push({ seat, session, email: seat.email.trim().toLowerCase() });
  }

  const scopes: ScopeStats[] = (['all', 'workshop', 'masterclass'] as const).map((scope) => {
    // Each person's best group in this scope, and the earliest moment of it.
    const best = new Map<string, { group: ConversionGroup; atMs: number }>();
    for (const { seat, session, email } of held) {
      if (!inScope(scope, session)) continue;
      const o = seatOutcome(seat, session);
      if (!o) continue;
      const cur = best.get(email);
      if (
        !cur ||
        RANK[o.group] < RANK[cur.group] ||
        (o.group === cur.group && o.atMs < cur.atMs)
      ) {
        best.set(email, o);
      }
    }

    const groups: Record<ConversionGroup, GroupStats> = {
      live: emptyGroup(), replay: emptyGroup(), never: emptyGroup(),
    };
    let alreadyCertified = 0;
    for (const [email, { group, atMs }] of best) {
      const mine = purchasesByEmail.get(email) ?? [];
      const heldBefore = (kind: CourseKind) => mine.some((p) => p.kind === kind && p.paidMs <= atMs);
      if (heldBefore('cert')) {
        alreadyCertified += 1;
        continue;
      }
      const g = groups[group];
      g.people += 1;
      const twBefore = heldBefore('twelve-week');
      const bought = mine.filter(
        (p) => !p.free && p.paidMs > atMs && !(p.kind === 'twelve-week' && twBefore),
      );
      if (bought.length === 0) continue;
      if (bought.some((p) => p.kind === 'twelve-week')) g.twelveWeek += 1;
      if (bought.some((p) => p.kind === 'cert')) g.cert += 1;
      g.buyers += 1;
      const first = Math.min(...bought.map((p) => p.paidMs));
      g.daysToBuy.push((first - atMs) / DAY_MS);
    }
    for (const g of Object.values(groups)) {
      g.conversionPct = g.people > 0 ? (g.buyers / g.people) * 100 : null;
      g.medianDaysToBuy = median(g.daysToBuy);
    }
    return { scope, groups, alreadyCertified };
  });

  return { scopes, upcomingSeats };
}
