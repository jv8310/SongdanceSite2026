import type { APIRoute } from 'astro';
import { currentBioLinks } from '../../data/links';
import { pagePath } from '../../data/moved-urls';
import { listPublicEvents } from '../../lib/events/db';
import { assembleNow, type NowRetreat, type NowSangha, type NowWorkshop } from '../../lib/home/now-rules';
import { loadSanghaSessions } from '../../lib/sangha/sessions';
import { listUpcomingPublishedWorkshops } from '../../lib/workshops/db';

export const prerender = false;

// What is coming at Songdance, nearest first, for the homepage's "What's on"
// (HomeNow.astro) and the line over the hero's headline. The homepage is built
// once and stays static; this is the part of it that is asked for on every
// visit. Read-only and public: it says nothing the site's pages don't.
//
// Four sources, each allowed to fail by itself (the others still answer):
//   - the dated, featured entries of the link page (src/data/links.ts): the
//     open solstice session, a retreat taking bookings. Edit that list and
//     the homepage follows.
//   - the next live workshop and the next masterclass (the workshops table,
//     the same rows /workshop and /masterclass list)
//   - the next Saturday Sangha, asked of the member app
//   - retreats on the calendar (/events) that no link already leads to
//
// Which of them stand, and in which order, is src/lib/home/now-rules.ts.
export const GET: APIRoute = async ({ locals }) => {
  const env = locals.runtime.env;
  const now = new Date();

  const [workshops, sangha, retreats] = await Promise.all([
    listUpcomingPublishedWorkshops(env.DB, now.toISOString())
      .then((rows): NowWorkshop[] =>
        rows.map((w) => ({
          startsAtUtc: w.starts_at_utc,
          endsAtUtc: w.ends_at_utc,
          isReplay: w.is_replay === 1,
          isMasterclass: (w.product_slug ?? '').includes('masterclass'),
        })),
      )
      .catch((err) => {
        console.error('[now] workshops', err);
        return [] as NowWorkshop[];
      }),
    loadSanghaSessions(env, null, now.getTime())
      .then((l): NowSangha[] => l.sessions.map((s) => ({ startsAt: s.startsAt, endsAt: s.endsAt })))
      .catch(() => [] as NowSangha[]),
    listPublicEvents(env.DB, { category: 'retreat', language: 'en', now })
      .then((cards): NowRetreat[] =>
        cards.map((c) => ({
          id: c.id,
          title: c.title,
          summary: c.summary,
          href: c.href,
          imageUrl: c.imageUrl,
          startDate: c.startDate,
          endDate: c.endDate,
          location: c.location,
        })),
      )
      .catch((err) => {
        console.error('[now] retreats', err);
        return [] as NowRetreat[];
      }),
  ]);

  const items = assembleNow({ now, links: currentBioLinks(now), workshops, sangha, retreats, samePage: pagePath });

  return new Response(JSON.stringify({ items, at: now.toISOString() }), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      // Short: a session must not stand here long after it has ended.
      'cache-control': 'public, max-age=120',
    },
  });
};
