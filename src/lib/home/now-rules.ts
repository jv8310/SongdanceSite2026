// "What's on" on the homepage: which things stand there, in which order, and
// how a moment is said ("Live now", "Tonight", "In 3 days").
//
// Jacob, 19 Dec 2026: the homepage is "always the same, it's always static ...
// It's also more right away displaying what's going on, like the upcoming
// CEEE session or an upcoming event or the workshop". So the page asks
// /api/now.json what is coming and shows the nearest thing first.
//
// Pure on purpose (no database, no clock of its own): /api/now.json gathers
// the facts and hands them here, the browser imports the wording, and
// `npm test` runs both (tests/home-now.test.mjs).

export type NowKind = 'session' | 'workshop' | 'masterclass' | 'sangha' | 'retreat' | 'feature';

export interface NowItem {
  key: string;
  kind: NowKind;
  /** A short label over the title: "Free · open to everyone". */
  tag: string;
  title: string;
  note: string;
  href: string;
  /** What the link says: "Choose a date". */
  cta: string;
  /** A wide picture for the first card. */
  image: string | null;
  imageAlt: string;
  /** The wide picture's own shape as CSS aspect-ratio, when 16:9 would cut it. */
  imageRatio: string | null;
  imagePosition: string | null;
  /** A picture that survives a square crop, for the rows. */
  thumb: string | null;
  /** UTC instants of a live moment, or null for something that has days, not an hour. */
  startsAt: string | null;
  endsAt: string | null;
  /** "23 Feb – 1 Mar 2027" for a thing with days. */
  dates: string | null;
}

/** A dated, featured entry of the link page (src/data/links.ts), as much of it as is read here. */
export interface NowLink {
  key: string;
  title: string;
  note: string;
  href: string;
  image?: string;
  imageAlt?: string;
  imageRatio?: string;
  imagePosition?: string;
  thumb?: string;
  tag?: string;
  featured?: boolean;
  at?: string;
  showFrom?: string;
  showUntil?: string;
}

export interface NowWorkshop {
  startsAtUtc: string;
  endsAtUtc: string | null;
  isReplay: boolean;
  isMasterclass: boolean;
}

export interface NowSangha {
  startsAt: string;
  endsAt: string;
}

export interface NowRetreat {
  id: string;
  title: string;
  summary: string | null;
  href: string | null;
  imageUrl: string | null;
  startDate: string | null;
  endDate: string | null;
  location: string | null;
}

export interface NowInput {
  now: Date;
  /** The link page's entries that stand at this moment (currentBioLinks). */
  links: NowLink[];
  workshops: NowWorkshop[];
  sangha: NowSangha[];
  retreats: NowRetreat[];
  /** Two links are one page when this says so (moved-urls' pagePath). */
  samePage?: (href: string | null | undefined) => string;
}

/** The homepage shows this many: one large card and three rows. */
export const NOW_MAX = 4;

const WORKSHOP_MS = 70 * 60 * 1000;
const MASTERCLASS_MS = 100 * 60 * 1000;
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "23 Feb – 1 Mar 2027" from two YYYY-MM-DD days. */
export function dayRange(start: string | null, end: string | null): string | null {
  const s = (start ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!s) return null;
  const sd = +s[3], sm = MONTHS[+s[2] - 1], sy = +s[1];
  const e = (end ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!e || end === start) return `${sd} ${sm} ${sy}`;
  const ed = +e[3], em = MONTHS[+e[2] - 1], ey = +e[1];
  if (sm === em && sy === ey) return `${sd}–${ed} ${sm} ${sy}`;
  if (sy === ey) return `${sd} ${sm} – ${ed} ${em} ${sy}`;
  return `${sd} ${sm} ${sy} – ${ed} ${em} ${ey}`;
}

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * What stands under "What's on", nearest first.
 *
 * A thing with an hour (a session, the next workshop, masterclass or Sangha)
 * goes by that hour, and leaves when it has ended. A thing with days (a
 * retreat taking bookings) follows them. One page shows once: a retreat on
 * the calendar that a featured link already leads to is left out.
 */
export function assembleNow(input: NowInput): NowItem[] {
  const now = input.now.getTime();
  const page = input.samePage ?? ((h) => (h ?? '').replace(/\/+$/, ''));
  const timed: NowItem[] = [];
  const dated: NowItem[] = [];
  const taken = new Set<string>();

  for (const l of input.links) {
    if (!l.featured) continue;
    if (l.showFrom && now < Date.parse(l.showFrom)) continue;
    if (l.showUntil && now >= Date.parse(l.showUntil)) continue;
    const start = l.at ? Date.parse(l.at) : NaN;
    const hasHour = Number.isFinite(start);
    const end = hasHour ? (l.showUntil ? Date.parse(l.showUntil) : start + TWO_HOURS_MS) : NaN;
    if (hasHour && now >= end) continue;
    const item: NowItem = {
      key: l.key,
      kind: hasHour ? 'session' : 'feature',
      tag: l.tag ?? '',
      title: l.title,
      note: l.note,
      href: l.href,
      cta: hasHour ? 'Take part' : 'Read more',
      image: l.image ?? null,
      imageAlt: l.imageAlt ?? '',
      imageRatio: l.imageRatio ?? null,
      imagePosition: l.imagePosition ?? null,
      thumb: l.thumb ?? l.image ?? null,
      startsAt: hasHour ? iso(start) : null,
      endsAt: hasHour ? iso(end) : null,
      dates: null,
    };
    (hasHour ? timed : dated).push(item);
    taken.add(page(l.href));
  }

  const live = input.workshops
    .filter((w) => !w.isReplay && Number.isFinite(Date.parse(w.startsAtUtc)))
    .map((w) => {
      const start = Date.parse(w.startsAtUtc);
      const end = w.endsAtUtc ? Date.parse(w.endsAtUtc) : start + (w.isMasterclass ? MASTERCLASS_MS : WORKSHOP_MS);
      return { ...w, start, end };
    })
    .filter((w) => now < w.end)
    .sort((a, b) => a.start - b.start);

  const workshop = live.find((w) => !w.isMasterclass);
  if (workshop) {
    timed.push({
      key: 'workshop',
      kind: 'workshop',
      tag: 'Live on Zoom · 70 minutes',
      title: 'Vocal Healing Workshop',
      note: 'Seventy live minutes to meet the practice: one honest tone, and what it opens. You don’t watch. You sound.',
      href: '/workshop',
      cta: 'Choose a date',
      image: '/images/sound-art/glass-tone-1600.webp',
      imageAlt: 'A woman sounding, softly lit behind frosted glass',
      imageRatio: null,
      imagePosition: '78% 40%',
      thumb: '/images/sound-art/glass-tone-800.webp',
      startsAt: iso(workshop.start),
      endsAt: iso(workshop.end),
      dates: null,
    });
  }
  const masterclass = live.find((w) => w.isMasterclass);
  if (masterclass) {
    timed.push({
      key: 'masterclass',
      kind: 'masterclass',
      tag: 'For professionals · 100 minutes',
      title: 'Professional Masterclass',
      note: 'For therapists, coaches and facilitators: Somatic Vocal Healing in your work with clients, live on Zoom.',
      href: '/masterclass',
      cta: 'Choose a date',
      image: '/images/sound-art/glass-two-1600.webp',
      imageAlt: 'Two people seated facing each other, one sounding, one holding space',
      imageRatio: null,
      imagePosition: null,
      thumb: '/images/sound-art/glass-two-800.webp',
      startsAt: iso(masterclass.start),
      endsAt: iso(masterclass.end),
      dates: null,
    });
  }

  const sangha = input.sangha
    .map((s) => ({ start: Date.parse(s.startsAt), end: Date.parse(s.endsAt) }))
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && now < s.end)
    .sort((a, b) => a.start - b.start)[0];
  if (sangha) {
    timed.push({
      key: 'sangha',
      kind: 'sangha',
      tag: 'Once a month · 75 minutes',
      title: 'Saturday Sangha with Karen Evans',
      note: 'A gathering for the Songdance community, live on Zoom. Come as you are.',
      href: '/sangha',
      cta: 'See the Sangha',
      image: '/images/sound-art/sangha-lake-1600.webp',
      imageAlt: 'Seven people sitting together in a circle at the edge of a still, misty lake, drawn in pencil',
      imageRatio: null,
      imagePosition: null,
      thumb: '/images/sound-art/sangha-lake-square-800.webp',
      startsAt: iso(sangha.start),
      endsAt: iso(sangha.end),
      dates: null,
    });
  }

  for (const r of input.retreats) {
    if (!r.href || taken.has(page(r.href))) continue;
    taken.add(page(r.href));
    dated.push({
      key: `retreat-${r.id}`,
      kind: 'retreat',
      tag: r.location ? `Retreat · ${r.location}` : 'Retreat',
      title: r.title,
      note: r.summary ?? '',
      href: r.href,
      cta: 'See the retreat',
      image: r.imageUrl,
      imageAlt: '',
      imageRatio: null,
      imagePosition: null,
      thumb: r.imageUrl,
      startsAt: null,
      endsAt: null,
      dates: dayRange(r.startDate, r.endDate),
    });
  }

  timed.sort((a, b) => Date.parse(a.startsAt as string) - Date.parse(b.startsAt as string));
  return [...timed, ...dated].slice(0, NOW_MAX);
}

// ── How a moment is said ────────────────────────────────────────────────────

/** The calendar day an instant falls on in a timezone, as days since 1970. */
function localDay(ms: number, timezone: string): number {
  try {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date(ms));
    const get = (t: string) => +(p.find((x) => x.type === t)?.value ?? 0);
    return Math.round(Date.UTC(get('year'), get('month') - 1, get('day')) / 86_400_000);
  } catch {
    return Math.floor(ms / 86_400_000);
  }
}

function localHour(ms: number, timezone: string): number {
  try {
    const h = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
    return +h;
  } catch {
    return new Date(ms).getUTCHours();
  }
}

/** The doors of a live session open a few minutes before its hour. */
const LIVE_LEAD_MS = 10 * 60 * 1000;

export function isLiveNow(item: Pick<NowItem, 'startsAt' | 'endsAt'>, nowMs: number): boolean {
  if (!item.startsAt || !item.endsAt) return false;
  return nowMs >= Date.parse(item.startsAt) - LIVE_LEAD_MS && nowMs < Date.parse(item.endsAt);
}

/**
 * How near a moment is, on the reader's own calendar: "Live now", "Today",
 * "Tonight", "Tomorrow", "In 3 days". Empty past three weeks (the date says
 * it) and for a thing without an hour.
 */
export function nearness(item: Pick<NowItem, 'startsAt' | 'endsAt'>, nowMs: number, timezone: string): string {
  if (!item.startsAt) return '';
  if (isLiveNow(item, nowMs)) return 'Live now';
  const start = Date.parse(item.startsAt);
  if (!Number.isFinite(start) || start < nowMs) return '';
  const days = localDay(start, timezone) - localDay(nowMs, timezone);
  if (days <= 0) return localHour(start, timezone) >= 17 ? 'Tonight' : 'Today';
  if (days === 1) return 'Tomorrow';
  if (days <= 21) return `In ${days} days`;
  return '';
}
