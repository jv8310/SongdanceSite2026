// The Song Deck gift's window, pure (no imports), so `npm test` can run it.
// The rules are in deck-promo.ts's header; deck-promo.ts calls this with the
// workshops' default length and is what the endpoints import.

// How long the gift stays claimable after the session ends.
export const DECK_GIFT_AFTER_END_MS = 60 * 60 * 1000;

export type DeckGiftStatus = {
  active: boolean;
  // Epoch ms the gift window closes at (the latest live window when the buyer
  // sits in several). null when inactive.
  ends_at_ms: number | null;
};

export const DECK_GIFT_INACTIVE: DeckGiftStatus = { active: false, ends_at_ms: null };

// `?songdeck=1` reopens the gift (deck-promo.ts's header). The page passes it on to
// the status and checkout endpoints as `songdeck: true`.
export const DECK_GIFT_REOPEN_PARAM = 'songdeck';
export const DECK_GIFT_REOPEN_DAYS = 90;
export const DECK_GIFT_REOPEN_HOLD_MS = 24 * 60 * 60 * 1000;

export type DeckGiftOptions = {
  // The page was opened with ?songdeck=1.
  reopen?: boolean;
};

// Read the `songdeck` flag off a request body (true, "1", "true", "yes").
export function deckGiftReopenRequested(raw: unknown): boolean {
  if (raw === true || raw === 1) return true;
  if (typeof raw !== 'string') return false;
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

// Decide the gift window from a person's secured workshop seats: live from
// each session's start until an hour past its end (end defaults to start + the
// workshops' default length when the workshop carries no explicit end), or,
// reopened by `?songdeck=1`, for a day from now.
export function deckGiftWindow(
  links: Array<{ starts_at_utc: string; ends_at_utc: string | null }>,
  nowMs: number,
  defaultDurationMs: number,
  opts: DeckGiftOptions = {},
): DeckGiftStatus {
  let latest: number | null = null;
  let reopenable = false;
  const reopenFrom = nowMs - DECK_GIFT_REOPEN_DAYS * 24 * 60 * 60 * 1000;
  for (const l of links) {
    const start = Date.parse(l.starts_at_utc);
    if (!Number.isFinite(start)) continue;
    const endRaw = l.ends_at_utc ? Date.parse(l.ends_at_utc) : NaN;
    const end = Number.isFinite(endRaw) ? endRaw : start + defaultDurationMs;
    const windowEnd = end + DECK_GIFT_AFTER_END_MS;
    if (nowMs >= start && nowMs <= windowEnd) {
      if (latest == null || windowEnd > latest) latest = windowEnd;
    }
    if (start <= nowMs && start >= reopenFrom) reopenable = true;
  }
  if (latest != null) return { active: true, ends_at_ms: latest };
  if (opts.reopen && reopenable) {
    return { active: true, ends_at_ms: nowMs + DECK_GIFT_REOPEN_HOLD_MS };
  }
  return DECK_GIFT_INACTIVE;
}
