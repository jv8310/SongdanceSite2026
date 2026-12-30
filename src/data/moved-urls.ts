// Permanent (301) redirects from the old, inconsistent URLs to the tidied
// structure (June 2026): every online programme lives under /courses/, every
// retreat under /retreats/, and the German workshop under /workshop/. Keeps old
// links, bookmarks, and ad destinations working.
//
// Handled in the worker (`worker-entrypoint.ts`) rather than via Astro's `redirects` config: that config collapses
// the trailing slash and, for redirects whose destination is a prerendered page,
// only emits an exact slashless _redirects rule — so /old/ (the directory-format
// form most inbound links use) would fall through to the worker and 404. Matching
// there covers both /old and /old/ in one place.
export const MOVED_URLS: Record<string, string> = {
  '/certification-course': '/courses/certification',
  '/certification-course/thanks': '/courses/certification/thanks',
  '/masterclass': '/courses/masterclass',
  // The heal-the-healer door of the same masterclass (Sept 2026 campaign) —
  // a short ad-friendly URL, like /masterclass above.
  '/heal-the-healer': '/courses/heal-the-healer',
  '/forgiveness': '/courses/forgiveness',
  '/svh-german': '/courses/12-week-de',
  '/songdeck': '/music/songdeck',
  // Songdeck used to live under /courses — it's a music product, so it moved
  // to /music alongside the album players (July 2026).
  '/courses/songdeck': '/music/songdeck',
  '/ritual-of-belonging': '/retreats/ritual-of-belonging',
  '/dolphin-retreat': '/retreats/dolphin-and-sound',
  '/sacred-remembrance': '/retreats/sacred-remembrance',
  '/india': '/retreats/sacred-remembrance',
  '/workshop-deutsch': '/workshop/deutsch',
  // The stats dashboard covers the whole business (courses, music, ads), so it
  // moved out of the workshops nest (July 2026). Query string (filters) rides
  // along on the redirect.
  '/admin/workshops/stats': '/admin/stats',
  // The CEEE monthly membership (once a Mighty Networks plan) is replaced by
  // the live pass — the same Q&As and deepening sessions, for 1, 3, 6 or 12
  // months (October 2026). Both spellings of the old link are still out there,
  // in Drip's "Join CEEE Monthly" mail among others.
  '/ceee': '/courses/live-pass',
  '/ceee-2026': '/courses/live-pass',
  // The Instagram bio's link page (src/data/links.ts), under the names people
  // guess (December 2026).
  '/bio': '/links',
  '/link': '/links',
  // Addresses of the old site that the descriptions of the YouTube videos still
  // carry (92 of the channel's 117 videos had a dead link, 22 December 2026).
  // Each leads to the nearest page of today. The community lives in the app.
  '/circle': '/app',
  '/vortex': '/app',
  '/authentic-singing-journey': '/courses/authentic-singing',
  // YouTube cut this one short in six old descriptions, dots and all.
  '/authentic-si...': '/courses/authentic-singing',
  '/year-course-authentic-singing': '/courses/authentic-singing',
  '/finding-your-voice': '/courses/authentic-singing',
  '/magical-movement-journey': '/courses/magical-movement',
  '/mmj-intro-capture': '/courses/magical-movement',
  '/dancing-yes-to-life': '/courses/magical-movement',
  '/inner-child-journey': '/courses/inner-child',
  '/grief-course': '/courses/grief',
  '/soulvow-course': '/courses',
  '/vocal-sound-healing-training': '/courses/certification',
  '/vocal-sound-healing-complete-training': '/courses/certification',
  '/vocal-sound-healing-level-1-certification-course': '/courses/certification',
  '/free-class': '/workshop',
  '/free-session': '/workshop',
  '/healing-wave': '/workshop',
  '/retreats': '/events',
  '/retreat-slovenia': '/events',
  '/golden-you': '/events',
  '/home-is-heart': '/events',
  '/collective-healing-after-a-global-crisis': '/blog',
  '/i-felt-shame-and-ridiculed': '/blog',
  '/yearning-for...': '/blog',
  '/spotify': 'https://open.spotify.com/artist/4cHGmAtI025Fzsmnrc9ehT',
  '/apple-music': '/music',
  // The Dutch site, songdance.be, forwards here with its path (over http).
  '/authentiek-zingen': '/courses/authentic-singing',
  '/zangtraject': '/courses/authentic-singing',
  '/zangmeditatie': '/workshop',
  '/initiatie-retreat': '/events',
  '/miracle-retreat': '/events',
};

// The page an address leads to: its new home when it is one of the old or short
// ones above, itself otherwise, without a trailing slash. Two links are the same
// page when this gives the same answer ("/masterclass" and "/courses/masterclass").
export function pagePath(href: string | null | undefined): string {
  const path = (href ?? '').split(/[?#]/)[0].replace(/\/+$/, '');
  return MOVED_URLS[path] ?? path;
}
