// Custom Cloudflare worker entrypoint.
//
// Astro's Cloudflare adapter normally uses its own
// `@astrojs/cloudflare/entrypoints/server.js`, which exports a worker
// with only a `fetch` handler. We wrap it so the generated worker also
// exposes a `scheduled` handler — that's what the hourly Cron trigger
// (see `triggers.crons` in wrangler.jsonc) invokes to assess any intake
// submissions that never got classified.
//
// Wired up via `adapter: cloudflare({ workerEntryPoint: { path } })` in
// astro.config.mjs. The adapter calls `createExports(manifest)` at
// worker init and uses the `default` export as the worker object.

import { intakeCardsFor } from './lib/intake/course-card';
import { WorkerEntrypoint } from 'cloudflare:workers';
import { createExports as baseCreateExports } from '@astrojs/cloudflare/entrypoints/server.js';
import { ordersForApp, refundFromApp } from './lib/app-bridge/refund';
import { unsubscribeFromApp } from './lib/app-bridge/unsubscribe';
import { deleteContactForApp } from './lib/app-bridge/delete-contact';
import { grantLivePassFromApp } from './lib/app-bridge/live-pass';
import { appleOrderFromApp, appleRefundFromApp } from './lib/app-bridge/apple';
import { cardLinkForApp } from './lib/app-bridge/card-link';
import { buyersForApp } from './lib/app-bridge/buyers';
import {
  certCertifyFromApp,
  certEmailPreviewForApp,
  certNoteFromApp,
  certRespondFromApp,
  certSetStatusFromApp,
  certSubmissionForApp,
  certSubmissionsForApp,
} from './lib/app-bridge/certification';
import { logEventSafe } from './lib/registrations/db';
import {
  broadcastAudienceForApp,
  broadcastForApp,
  broadcastsForApp,
  broadcastTagsForApp,
  holdBroadcastFromApp,
  previewBroadcastForApp,
  saveBroadcastFromApp,
  sendBroadcastFromApp,
  testBroadcastFromApp,
  type SaveBroadcastInput,
} from './lib/app-bridge/broadcasts';
import { assessPendingSubmissions } from './lib/intake/sweep';
import { sendWeeklyIntakeReport } from './lib/intake/weekly-report';
import {
  intakeFlowsForApp,
  saveIntakeFlowForApp,
  type SaveIntakeFlowInput,
} from './lib/app-bridge/intake-flows';
import { syncStaleTransportSheets } from './lib/intake/transport-sheet';
import { runWorkshopCron } from './lib/workshops/cron';
import { runBroadcasts } from './lib/broadcasts/cron';
import { runSessionCron } from './lib/sessions/cron';
import { syncAppTags } from './lib/broadcasts/app-tags';
import { retryCertAppSync } from './lib/certification/app-sync';
import { syncCertTags } from './lib/broadcasts/cert-tags';
import { runDripContactSyncCron } from './lib/contacts/drip-sync';
import { dripConfig } from './lib/orders/drip-order';
import { syncBfcmTagsOnSchedule } from './lib/broadcasts/bfcm-tags';
import { runDripOrderBackfill } from './lib/orders/drip-backfill';
import { runContactTagBackfill } from './lib/contacts/tag-backfill';
import { runMasterclassSeatMove } from './lib/workshops/masterclass-move';
import { runMantraPackBackfill } from './lib/workshops/mantra-pack';
import { runReports } from './lib/workshops/reports';
import { reconcileOrderNotifications } from './lib/orders/reconcile';
import { reconcilePaypalCourseOrders } from './lib/payments/paypal-reconcile';
import { reconcileStripeCourseOrders } from './lib/payments/stripe-reconcile';
import { runCourseDunning } from './lib/courses/dunning';
import { reconcileCourseWelcomes } from './lib/courses/emails/confirmation';
import { runCourseSequences } from './lib/courses/emails/sequences';
import { runDripTakeover } from './lib/courses/emails/drip-takeover';
import { runCertAccessDripSync } from './lib/courses/cert-access-drip';
import { expireLapsedOffers } from './lib/registrations/waitlist';
import { fxRatesStale, refreshFxRates } from './lib/admin/fx';
import { runMetaAdSpendSync } from './lib/ads/meta-insights';

const WORKSHOP_CRON = '*/5 * * * *';

// Permanent (301) redirects from the old, inconsistent URLs to the tidied
// structure (June 2026): every online programme lives under /courses/, every
// retreat under /retreats/, and the German workshop under /workshop/. Keeps old
// links, bookmarks, and ad destinations working.
//
// Handled here rather than via Astro's `redirects` config: that config collapses
// the trailing slash and, for redirects whose destination is a prerendered page,
// only emits an exact slashless _redirects rule — so /old/ (the directory-format
// form most inbound links use) would fall through to the worker and 404. Matching
// here covers both /old and /old/ in one place.
const MOVED_URLS: Record<string, string> = {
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
};

// Canonical host for the site (June 2026 move off the site.* subdomain). The
// app now lives at the apex songdance.co; the old app host and the www. host
// redirect to it, preserving the full path + query so every old deep link,
// bookmark, and ad destination keeps working. Only fires for those exact hosts
// — the apex itself, *.workers.dev preview URLs, and localhost fall straight
// through.
//
// 308 (not 301) so the method AND body survive the hop: a form POST from a
// stale tab still open on the old host (e.g. the certification email check)
// replays intact to the apex instead of being downgraded to a bodyless GET,
// which previously surfaced as a spurious "server error" on the page.
const CANONICAL_HOST = 'songdance.co';
const LEGACY_HOSTS = new Set(['site.songdance.co', 'www.songdance.co']);

// Paths that must be served on the legacy host rather than redirected to the
// apex. A *prerendered* page (e.g. /access, the retreat landing pages) is served
// straight from Cloudflare's static-asset layer WITHOUT invoking this worker, so
// on www./site. it loads without ever getting the host redirect. Its in-page
// fetch()/XHR calls to /api/* then DO reach the worker (they aren't static
// assets) — and a 308 to the apex turns that same-origin call into a cross-origin
// one, which the browser's CORS/preflight rules block. That surfaces as
// "That didn't go through" on /access and dead checkout buttons on the retreat
// pages. Serving these on the legacy host (same worker, same D1/R2) lets the call
// succeed same-origin; checkout success/cancel URLs are built from
// PUBLIC_BASE_URL, so the visitor still lands back on the apex afterwards. Page
// navigations keep redirecting to the apex below. (The complete fix is a
// zone-level redirect rule that never serves the legacy host at all; this keeps
// every form working until then, and is a harmless belt-and-suspenders after.)
const HOST_REDIRECT_EXEMPT = ['/api/', '/media/'];

function hostRedirect(request: Request): Response | null {
  const url = new URL(request.url);
  if (!LEGACY_HOSTS.has(url.hostname)) return null;
  if (HOST_REDIRECT_EXEMPT.some((p) => url.pathname.startsWith(p))) return null;
  url.hostname = CANONICAL_HOST;
  return Response.redirect(url.toString(), 308);
}

// Addresses people type by hand and that a phone may capitalise ("/Vandana"):
// a route only matches in lower case, so any other spelling is sent there.
const ANY_CASE_PATHS = ['/vandana'];

function anyCaseHome(path: string): string | undefined {
  const lower = path.toLowerCase();
  return lower !== path && ANY_CASE_PATHS.includes(lower) ? lower : undefined;
}

// If the request path is a moved URL (with or without a trailing slash), return
// a redirect to its new home, preserving any query string. Otherwise null.
//
// A destination may be absolute (an offer that lives on another host), and that
// changes two things. Its own query string is part of the destination — a
// campaign link carries a token — so it is kept and the incoming params are only
// added where they don't collide, instead of the wholesale `search` overwrite an
// internal move wants. And it answers 302, not 301: an off-site offer URL can be
// reissued (a new token, a new plan), and a 301 is cached by browsers
// indefinitely — the people who followed the old link could never be moved.
function movedRedirect(request: Request): Response | null {
  const url = new URL(request.url);
  // Normalise a trailing slash for lookup, but never the bare root.
  const path =
    url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
  const destination = MOVED_URLS[path] ?? anyCaseHome(path);
  if (!destination) return null;
  const external = /^https?:\/\//i.test(destination);
  const target = new URL(destination, url.origin);
  if (external) {
    for (const [key, value] of url.searchParams) {
      if (!target.searchParams.has(key)) target.searchParams.append(key, value);
    }
  } else {
    target.search = url.search;
  }
  return Response.redirect(target.toString(), external ? 302 : 301);
}

// RPC for the member app (songdance-app, Worker `songdance-app-api`), the
// mirror of the app's own SiteAdmin entrypoint that this site calls. A named
// entrypoint is not routed by fetch: only a Worker on this Cloudflare account
// with a service binding to `songdance-site` + entrypoint `AppBridge` can call
// it — the app's binding SITE. The binding is the credential, no secret.
// Exported through `namedExports` in astro.config.mjs.
export class AppBridge extends WorkerEntrypoint<Env> {
  // Unsubscribe an address from marketing, as the admin's Unsubscribe button
  // does (src/lib/app-bridge/unsubscribe.ts). `actor` is who asked in the app.
  unsubscribe(input: { email: string; actor: string }) {
    return unsubscribeFromApp(this.env, input);
  }

  // Delete someone from the contact list, for a person who asked to be
  // deleted (src/lib/app-bridge/delete-contact.ts): the contact, its tags and
  // its unsent broadcast places go, the address stays on email_suppressions.
  // Without `confirm` it changes nothing and says what it would do.
  deleteContact(input: { email: string; confirm?: string; note?: string; actor: string }) {
    return deleteContactForApp(this.env.DB, input, (payload) =>
      logEventSafe(this.env.DB, { registration_id: null, kind: 'app.contact.deleted', source: 'app', payload }),
    );
  }

  // A person's orders (their linked emails), with what each can still give
  // back, charge by charge (src/lib/app-bridge/refund.ts).
  orders(input: { emails: string[] }) {
    return ordersForApp(this.env, input);
  }

  // Refund one charge of one order, in full or in part, as the Refund forms on
  // /admin/orders do: the same code (lib/admin/refund.ts), behind a typed
  // confirmation that must name the order, installment, amount and currency.
  refund(input: {
    orderNo: string;
    installment?: number | null;
    amount: 'full' | number;
    confirm: string;
    note: string;
    actor: string;
  }) {
    return refundFromApp(this.env, input);
  }

  // The durable "update your card" link of a Stripe course installment plan,
  // the one "Copy card link" on /admin/courses/future-revenue copies
  // (src/lib/app-bridge/card-link.ts). Read-only: no Stripe object is made
  // until the buyer clicks. PayPal plans, one-off orders and closed plans are
  // refused { ok: false, error, message }.
  cardLink(input: { orderNo: string; actor: string }) {
    return cardLinkForApp(this.env, input);
  }

  // Intake questions per course and retreat (src/lib/app-bridge/intake-flows.ts),
  // for the app's MCP tools: which questions each asks, which has none, and
  // changing that. Questions only, never an intake's answers.
  intakeFlows(_input: { actor: string }) {
    return intakeFlowsForApp(this.env);
  }

  saveIntakeFlow(input: SaveIntakeFlowInput) {
    return saveIntakeFlowForApp(this.env, input, (payload) =>
      logEventSafe(this.env.DB, { registration_id: null, kind: 'app.intake_flow', source: 'app', payload }),
    );
  }

  // The intake card in the member app (src/lib/intake/course-card.ts): which
  // course intakes a member still owes, each with their own link. Only "due"
  // and the link cross: never an answer or an outcome.
  async intakeCards(input: { emails: string[] }) {
    try {
      const emails = Array.isArray(input?.emails) ? input.emails.filter((e) => typeof e === 'string') : [];
      return { ok: true as const, cards: await intakeCardsFor(this.env.DB, emails) };
    } catch (err) {
      return { ok: false as const, error: 'failed', message: String((err as Error)?.message ?? err) };
    }
  }

  // Who bought a course, by first and last name, one line per address
  // (src/lib/app-bridge/buyers.ts), for the app's MCP tool list_course_buyers.
  // Read-only; an order refunded in full is left out unless includeRefunded.
  courseBuyers(input: { slug: string; includeRefunded?: boolean; actor: string }) {
    return buyersForApp(this.env, input, (payload) =>
      logEventSafe(this.env.DB, { registration_id: null, kind: 'app.course_buyers', source: 'app', payload }),
    );
  }

  // Certification submissions (src/lib/app-bridge/certification.ts): what
  // /admin/certification holds and does, for the app's cert_* tools. The list
  // (waiting ones oldest first), one submission with its answers and earlier
  // attempts, Jacob's own note, the outcome email as it will arrive, and the
  // three changes: a response, a certification (with the certificate's bytes
  // when one is given) and a quiet set-aside. A response and a certification
  // take a typed confirmation naming the submission, its address and whether
  // the email goes; any other words change nothing.
  certSubmissions(input: { status?: string; query?: string; limit?: number }) {
    return certSubmissionsForApp(this.env, input);
  }

  certSubmission(input: { id: number }) {
    return certSubmissionForApp(this.env, input);
  }

  certEmailPreview(input: { id: number; outcome: 'response' | 'certified'; words?: string; certificate?: boolean }) {
    return certEmailPreviewForApp(this.env, input);
  }

  certNote(input: { id: number; note: string; actor: string }) {
    return certNoteFromApp(this.env, input);
  }

  certRespond(input: { id: number; response: string; sendEmail: boolean; confirm: string; actor: string }) {
    return certRespondFromApp(this.env, input);
  }

  certCertify(input: {
    id: number;
    on?: string;
    feedback?: string;
    note?: string;
    certificate?: { filename: string; bytes: ArrayBuffer } | null;
    sendEmail: boolean;
    confirm: string;
    actor: string;
  }) {
    return certCertifyFromApp(this.env, input);
  }

  certSetStatus(input: { id: number; status: 'submitted' | 'archived'; actor: string }) {
    return certSetStatusFromApp(this.env, input);
  }

  // Give a free live pass (1, 3, 6 or 12 months), with or without the
  // certification-window extension, as "Give a free live pass" on the People
  // page does (src/lib/courses/live-pass-grant.ts). A refusal answers
  // { ok: false, error, message }; the same grant twice within two minutes
  // answers the first one again (repeated: true).
  grantLivePass(input: { email: string; months: 1 | 3 | 6 | 12; extend: boolean; note: string; actor: string; notify?: boolean }) {
    return grantLivePassFromApp(this.env, input);
  }

  // A course or a live pass bought in the iPhone app through Apple In-App
  // Purchase, recorded as an ordinary paid order (src/lib/courses/apple-order.ts)
  // so Drip, the buyer's mail, the SD-ORDER, a pass's dates, the certification
  // window and the reports follow by themselves. The app has verified the
  // transaction with Apple before it calls. One order per transaction, ever: a
  // repeat answers the first one (repeated: true). A Sandbox purchase is an
  // order at 0. A refusal answers { ok: false, error, message }.
  appleOrder(input: {
    email: string;
    firstName?: string | null;
    lastName?: string | null;
    country?: string | null;
    timezone?: string | null;
    slug: string;
    amountCents: number;
    currency: string;
    transactionId: string;
    originalTransactionId: string;
    environment: 'Production' | 'Sandbox';
    purchasedAt: string;
  }) {
    return appleOrderFromApp(this.env, input);
  }

  // Apple refunded that purchase: the order is marked refunded in full, found
  // by its transaction. An unknown transaction answers error 'not-found'.
  appleRefund(input: { transactionId: string; refundedAt: string; reason?: string | null }) {
    return appleRefundFromApp(this.env, input);
  }

  // Broadcasts (src/lib/app-bridge/broadcasts.ts): what /admin/broadcasts does,
  // for the app's broadcast tools. The tags with their counts (the app's own
  // `app:` tags first), how many an audience reaches, the broadcasts and one of
  // them, the email as it will arrive, a draft written or changed, a test.
  broadcastTags(input: { query?: string; limit?: number; refresh?: boolean }) {
    return broadcastTagsForApp(this.env, input);
  }

  broadcastAudience(input: { includeTags?: string[] | string; excludeTags?: string[] | string; field?: string; fieldValue?: string; engagedDays?: number | null; topic?: string | null; refresh?: boolean }) {
    return broadcastAudienceForApp(this.env, input);
  }

  broadcasts(input: { limit?: number; status?: string }) {
    return broadcastsForApp(this.env, input);
  }

  broadcast(input: { id: number }) {
    return broadcastForApp(this.env, input);
  }

  previewBroadcast(input: { id: number; as?: string }) {
    return previewBroadcastForApp(this.env, input);
  }

  saveBroadcast(input: SaveBroadcastInput) {
    return saveBroadcastFromApp(this.env, input);
  }

  testBroadcast(input: { id: number; to: string; actor: string }) {
    return testBroadcastFromApp(this.env, input);
  }

  // Launch now, schedule (`at`), or resume a paused one, behind a typed
  // confirmation naming the broadcast and who it reaches at this moment.
  sendBroadcast(input: { id: number; at?: string; confirm: string; actor: string }) {
    return sendBroadcastFromApp(this.env, input);
  }

  // Pause a sending broadcast, or cancel a scheduled launch.
  holdBroadcast(input: { id: number; actor: string }) {
    return holdBroadcastFromApp(this.env, input);
  }
}

export function createExports(manifest: unknown) {
  const base = baseCreateExports(manifest as never) as unknown as {
    default: { fetch: ExportedHandlerFetchHandler };
  };

  const scheduled: ExportedHandlerScheduledHandler<Env> = (event, env, ctx) => {
    // Dispatch by cron string (see wrangler.jsonc triggers). The 5-minute
    // trigger drives the workshop reminder cadence + post-workshop emails;
    // the hourly trigger keeps sweeping unassessed intake submissions.
    if (event.cron === WORKSHOP_CRON) {
      ctx.waitUntil(
        runWorkshopCron(env)
          .then((r) => {
            console.log(
              `[workshops/cron] reminders=${r.remindersSent} abandoned=${r.abandonedSent} course_abandoned=${r.courseAbandonedSent} post=${r.postSent} no_shows=${r.noShowsMarked} briefings=${r.briefingsSent}`,
            );
          })
          .catch((err) => {
            console.error('[workshops/cron] run failed', err);
          }),
      );
      // Drain any in-flight marketing broadcast on the same tick — paced, held
      // to each recipient's local window, auto-paused on bounce/complaint spikes.
      ctx.waitUntil(
        runBroadcasts(env)
          .then((r) => {
            if (r.sent || r.paused || r.done || r.launched) {
              console.log(
                `[broadcasts/cron] sent=${r.sent} paused=${r.paused} done=${r.done} launched=${r.launched}`,
              );
            }
          })
          .catch((err) => {
            console.error('[broadcasts/cron] run failed', err);
          }),
      );
      // Private sessions: reminders (a day and an hour before), the safety
      // net for a paid booking still only held, refunded orders' sessions
      // cancelled, lapsed holds freed (src/lib/sessions/cron.ts).
      ctx.waitUntil(
        runSessionCron(env)
          .then((r) => {
            if (r.confirmed || r.reminders || r.cancelled || r.expired) {
              console.log(
                `[sessions/cron] confirmed=${r.confirmed} reminders=${r.reminders} cancelled=${r.cancelled} expired=${r.expired}`,
              );
            }
          })
          .catch((err) => {
            console.error('[sessions/cron] run failed', err);
          }),
      );
      // One-shot historical Drip order backfill (gated by DRIP_BACKFILL_ENABLED).
      // No-ops entirely until the owner turns it on; self-stops when drained.
      ctx.waitUntil(
        runDripOrderBackfill(env)
          .then((r) => {
            if (!r.skipped && (r.sent || r.failed)) {
              console.log(`[drip/backfill] sent=${r.sent} failed=${r.failed} remaining=${r.remaining}`);
            }
          })
          .catch((err) => {
            console.error('[drip/backfill] run failed', err);
          }),
      );
      // One-shot historical backfill of order → contact tags (migration 0068).
      // Mirrors every past paid order's Drip tags onto the local People/contacts
      // list so they're searchable/targetable there, not just in Drip. Local
      // writes only, so ungated; self-stops once the seeded queue is drained.
      ctx.waitUntil(
        runContactTagBackfill(env)
          .then((r) => {
            if (r.done || r.failed) {
              console.log(`[contacts/tag-backfill] done=${r.done} failed=${r.failed} remaining=${r.remaining}`);
            }
          })
          .catch((err) => {
            console.error('[contacts/tag-backfill] run failed', err);
          }),
      );
      // One-shot masterclass seat move (gated by MASTERCLASS_MOVE_ENABLED):
      // move secured seats from masterclass-4 onto masterclass-5 and email each
      // person their seat has moved. No-ops entirely until enabled; self-stops
      // once the seeded queue (migration 0059) is drained.
      ctx.waitUntil(
        runMasterclassSeatMove(env)
          .then((r) => {
            if (!r.skipped && (r.moved || r.failed || r.noop)) {
              console.log(
                `[masterclass/move] moved=${r.moved} noop=${r.noop} failed=${r.failed} remaining=${r.remaining}`,
              );
            }
          })
          .catch((err) => {
            console.error('[masterclass/move] run failed', err);
          }),
      );
      // "Empowering You" mantra-pack delivery — catch-up sweep for every paid
      // bump buyer who never got the player link (the bump only ever applied
      // its Drip tag), and the safety net for a live send that failed. Paced +
      // idempotent; a drained list makes every later tick a single query.
      ctx.waitUntil(
        runMantraPackBackfill(env)
          .then((r) => {
            if (!r.skipped && (r.sent || r.deduped || r.failed)) {
              console.log(
                `[mantra-pack] sent=${r.sent} deduped=${r.deduped} failed=${r.failed} remaining=${r.remaining}`,
              );
            }
          })
          .catch((err) => {
            console.error('[mantra-pack] run failed', err);
          }),
      );
      return;
    }

    ctx.waitUntil(
      assessPendingSubmissions({
        db: env.DB,
        apiKey: env.ANTHROPIC_API_KEY,
        resendKey: env.RESEND_API_KEY,
        from: env.RESEND_FROM,
      })
        .then((r) => {
          console.log(
            `[intake/sweep] cron run — found ${r.found}, assessed ${r.assessed}, failed ${r.failed}, skipped ${r.skipped}, emailed ${r.emailed}`,
          );
        })
        .catch((err) => {
          console.error('[intake/sweep] cron run failed', err);
        }),
    );

    // The weekly intake report to Jacob: Mondays from 08:00 Brussels, once a
    // week (weekly-report.ts). Names, programs and outcomes, never answers.
    ctx.waitUntil(
      sendWeeklyIntakeReport({ db: env.DB, resendKey: env.RESEND_API_KEY, from: env.RESEND_FROM })
        .then((r) => {
          if (r === 'sent' || r === 'failed') console.log(`[intake/weekly] ${r}`);
        })
        .catch((err) => console.error('[intake/weekly] run failed', err)),
    );

    // Retreat travel answers → each retreat's Google Sheet. Every answer is
    // pushed as it arrives; this catches up any push that didn't land (a
    // torn-down waitUntil, a Google blip). Steady state: one query, no pushes.
    ctx.waitUntil(
      syncStaleTransportSheets(env.DB)
        .then((r) => {
          if (r.synced || r.failed) {
            console.log(`[intake/transport-sheet] synced=${r.synced} failed=${r.failed}`);
          }
        })
        .catch((err) => {
          console.error('[intake/transport-sheet] sweep failed', err);
        }),
    );

    // The member app's `app:` tags on the contact list (app:member,
    // app:course:<key>, …), so a broadcast can be aimed at everyone with an app
    // account. Asked of the app through APP_ADMIN; steady state writes nothing,
    // and a broadcast naming an app: tag asks again at launch.
    ctx.waitUntil(
      syncAppTags(env)
        .then((r) => {
          if (!r.ok) console.log(`[broadcasts/app-tags] not synced: ${r.error}`);
          else if (r.added || r.removed || r.created) {
            console.log(`[broadcasts/app-tags] members=${r.members} added=${r.added} removed=${r.removed} created=${r.created}`);
          }
        })
        .catch((err) => {
          console.error('[broadcasts/app-tags] sync failed', err);
        }),
    );

    // Certification submissions whose status the member app has not taken yet
    // (it did not answer when the form came in or the review was saved): told
    // again, each from its own rows (src/lib/certification/app-sync.ts).
    ctx.waitUntil(
      retryCertAppSync(env)
        .then((r) => {
          if (r.tried) console.log(`[certification/app-sync] tried=${r.tried} ok=${r.ok}`);
        })
        .catch((err) => {
          console.error('[certification/app-sync] retry failed', err);
        }),
    );

    // Drip → the contact list: everyone Drip holds is a contact here, and
    // Drip's unsubscribes are do-not-mail here (contacts/drip-sync.ts). A few
    // pages per tick; a new run starts once the last finished a day ago.
    ctx.waitUntil(
      runDripContactSyncCron(env.DB, dripConfig(env))
        .then((r) => {
          if (r && !r.ok) console.log(`[contacts/drip-sync] ${r.message}`);
          else if (r && r.done && r.state.last) {
            console.log(`[contacts/drip-sync] done: active=${r.state.last.activeSeen} created=${r.state.last.created} suppressed+=${r.state.last.suppressionsAdded}`);
          }
        })
        .catch((err) => {
          console.error('[contacts/drip-sync] failed', err);
        }),
    );

    // The certification course's `cert:` tags on the contact list (cert:holder,
    // cert:ends-2026, cert:ends-later, cert:no-certification), so a broadcast
    // can reach the students whose window to apply closes on 31 December.
    // Steady state writes nothing; a broadcast naming one recomputes at launch.
    ctx.waitUntil(
      syncCertTags(env.DB)
        .then((r) => {
          if (!r.ok) console.log(`[broadcasts/cert-tags] not synced: ${r.error}`);
          else if (r.added || r.removed || r.created) {
            console.log(`[broadcasts/cert-tags] holders=${r.holders} added=${r.added} removed=${r.removed} created=${r.created}`);
          }
        })
        .catch((err) => {
          console.error('[broadcasts/cert-tags] sync failed', err);
        }),
    );

    // The Black Friday 2026 sale's `bfcm:` tags on the contact list (who gets
    // which of its broadcasts, and who bought since it opened). Stops by itself
    // a week after the sale; a broadcast naming one recomputes at launch.
    ctx.waitUntil(
      syncBfcmTagsOnSchedule(env.DB)
        .then((r) => {
          if (!r) return;
          if (!r.ok) console.log(`[broadcasts/bfcm-tags] not synced: ${r.error}`);
          else if (r.added || r.removed) {
            console.log(`[broadcasts/bfcm-tags] known=${r.known} added=${r.added} removed=${r.removed}`);
          }
        })
        .catch((err) => {
          console.error('[broadcasts/bfcm-tags] sync failed', err);
        }),
    );

    // Retreat waiting list: an offered place is held for the person it was
    // offered to, and only until its window closes. This lets the lapsed ones
    // go — the place goes back on sale and the entry reads `expired` in the
    // admin list, ready to be offered to the next person. Steady state: 0.
    ctx.waitUntil(
      expireLapsedOffers(env.DB)
        .then((n) => {
          if (n > 0) console.log(`[waitlist] ${n} offer(s) lapsed`);
        })
        .catch((err) => {
          console.error('[waitlist] expiry sweep failed', err);
        }),
    );

    // Daily FX refresh for the order overview's EUR net column. Riding the
    // hourly trigger and guarded by staleness, so it actually hits the ECB
    // (via frankfurter.app) about once a day.
    ctx.waitUntil(
      fxRatesStale(env.DB)
        .then((stale) =>
          stale
            ? refreshFxRates(env.DB).then((r) =>
                console.log(`[fx] refreshed ${r.updated} rates`),
              )
            : undefined,
        )
        .catch((err) => {
          console.error('[fx] refresh failed', err);
        }),
    );

    // Pull Meta ad spend straight from the Marketing API into workshop_ad_spend,
    // so /ads + /admin/stats ROAS need no manual CSV import. Rides the
    // hourly trigger, self-gates to the first tick at/after 06:00 Brussels (at
    // most once a day), re-syncs a rolling 14-day window (to absorb Meta's
    // retroactive spend revisions), and no-ops entirely until META_AD_ACCOUNT_ID
    // + an ads_read token are set.
    ctx.waitUntil(
      runMetaAdSpendSync(env)
        .then((r) => {
          if (!r.skipped) {
            console.log(
              `[ads/meta] synced ${r.days} day(s) ${r.from}→${r.to} in ${r.currency}${r.fxMissing ? ' (no EUR rate)' : ''}`,
            );
          }
        })
        .catch((err) => {
          console.error('[ads/meta] sync failed', err);
        }),
    );

    // Internal "SD-REPORT" digests: a daily registrations/sales/bumps snapshot
    // every morning, plus a weekly one on Tuesdays. Rides the hourly trigger and
    // self-gates to the first tick at/after 08:00 Brussels; idempotent per day.
    ctx.waitUntil(
      runReports(env)
        .then((r) => {
          if (r.daily || r.weekly) {
            console.log(`[reports] daily=${r.daily} weekly=${r.weekly}`);
          }
        })
        .catch((err) => {
          console.error('[reports] run failed', err);
        }),
    );

    // Safety net: re-send any internal SD-ORDER notification (course/retreat)
    // that never went out in the last week. Bounded + idempotent, so a steady
    // state finds nothing; catches a webhook/Resend blip that dropped one.
    ctx.waitUntil(
      reconcileOrderNotifications(env)
        .then((r) => {
          if (r.course || r.retreat || r.deckGift) {
            console.log(
              `[orders/reconcile] resent course=${r.course} retreat=${r.retreat} deckGift=${r.deckGift}`,
            );
          }
        })
        .catch((err) => {
          console.error('[orders/reconcile] run failed', err);
        }),
    );

    // Certification end dates → Drip (cert_ends_2026 / cert_ends_later +
    // cert_end_date). Pushes each student once per end date, a paced batch per
    // tick — on the first deploy this is the backfill of everyone who already
    // holds the course. Idempotent; no-ops until Drip is configured.
    ctx.waitUntil(
      runCertAccessDripSync(env)
        .then((r) => {
          if (r.sent || r.failed) {
            console.log(`[cert-access] drip sent=${r.sent} failed=${r.failed} remaining=${r.remaining}`);
          }
        })
        .catch((err) => {
          console.error('[cert-access] drip sync failed', err);
        }),
    );

    // Safety net: recover PayPal course orders a dropped/unverified webhook left
    // stuck at PENDING (or EXPIRED — a stranded pending row is auto-expired after
    // 15 min). An installment subscription's cycles are recorded only by the
    // PAYMENT.SALE.COMPLETED webhook (the return handler skips them), so a missed
    // webhook = money charged but order never recorded. This polls PayPal for
    // stranded PayPal course rows and records what already settled. Bounded +
    // idempotent (same events-log guard as the webhook), so steady state is a
    // no-op; no-ops entirely until the PayPal secrets are set.
    ctx.waitUntil(
      reconcilePaypalCourseOrders(env)
        .then((r) => {
          if (r.subscriptions || r.installments || r.oneOffs) {
            console.log(
              `[paypal/reconcile] subs=${r.subscriptions} installments=${r.installments} oneoffs=${r.oneOffs}`,
            );
          }
        })
        .catch((err) => {
          console.error('[paypal/reconcile] run failed', err);
        }),
    );

    // Safety net: recover Stripe course installment plans a dropped/undelivered
    // invoice.paid webhook left stuck at 0/N — "ACTIVE" in Stripe, "Not started"
    // for us — while Stripe keeps charging monthly. Polls Stripe for stranded
    // pending/expired course subscription rows and records what already settled,
    // through the same idempotent path (invoice-id guard) as the webhook, so
    // steady state is a no-op; no-ops entirely until STRIPE_SECRET_KEY is set.
    ctx.waitUntil(
      reconcileStripeCourseOrders(env)
        .then((r) => {
          if (r.subscriptions || r.installments) {
            console.log(
              `[stripe/reconcile] subs=${r.subscriptions} installments=${r.installments}`,
            );
          }
        })
        .catch((err) => {
          console.error('[stripe/reconcile] run failed', err);
        }),
    );

    // Failed installment payments: three reminders to the buyer (each with
    // their durable card-update link), then an internal SD-PAYMENT hand-off
    // to support@ if it's still unpaid. Opens a run for any live Stripe plan
    // marked past_due/unpaid, asks Stripe before every send whether the
    // installment is still owed, and holds customer mail to their local
    // 08:00–21:00. Idempotent per step; no-ops until Stripe + Resend are set.
    ctx.waitUntil(
      runCourseDunning(env)
        .then((r) => {
          if (r.opened || r.reminders || r.handoffs || r.resolved || r.failed) {
            console.log(
              `[dunning] opened=${r.opened} reminders=${r.reminders} handoffs=${r.handoffs} resolved=${r.resolved} failed=${r.failed}`,
            );
          }
        })
        .catch((err) => {
          console.error('[dunning] run failed', err);
        }),
    );

    // Course emails sent by the site instead of Drip (src/lib/courses/emails/):
    // first the safety net for confirmations a payment path dropped, then
    // every sequence step that has fallen due (weekly Authentic Singing Journey
    // sessions, 12-week + certification onboarding), each in the buyer's own
    // 08:00–21:00. Both no-op until a course is switched over on
    // /admin/emails/courses.
    ctx.waitUntil(
      reconcileCourseWelcomes(env)
        // People already on Drip's ASJ / Dutch weekly series move to the site's,
        // a batch per tick, once that takeover is switched on (drip-takeover.ts).
        .then(() =>
          runDripTakeover(env).then(
            (rs) => {
              for (const t of rs) {
                if (t.moved || t.failed) console.log(`[drip-takeover] ${t.key} moved=${t.moved} failed=${t.failed} inDrip=${t.inDrip}`);
              }
            },
            (err) => console.error('[drip-takeover] failed', err),
          ),
        )
        .then(() => runCourseSequences(env))
        .then((r) => {
          if (r.sent || r.stopped || r.failed) {
            console.log(`[course-emails] due=${r.due} sent=${r.sent} stopped=${r.stopped} failed=${r.failed}`);
          }
        })
        .catch((err) => {
          console.error('[course-emails] run failed', err);
        }),
    );
  };

  const fetch: ExportedHandlerFetchHandler<Env> = (request, env, ctx) => {
    // Canonicalise the host first (old site.* / www. → apex), then the old
    // per-path redirects, then hand off to the Astro-generated worker.
    const hostRedir = hostRedirect(request as Request);
    if (hostRedir) return hostRedir;
    const redirect = movedRedirect(request as Request);
    if (redirect) return redirect;
    return base.default.fetch(request, env, ctx);
  };

  return {
    default: {
      fetch,
      scheduled,
    },
    AppBridge,
  };
}
