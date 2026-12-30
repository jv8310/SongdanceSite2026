// Sample renders of every lifecycle + transactional workshop email — plus the
// retreat balance email, which an admin sends by hand — with fixed example
// data. Drives the /admin/emails preview page and the "send me a test"
// endpoint, so the words can be reviewed exactly as a recipient would see
// them. Timing/audience strings here are documentation — the real cadence
// lives in cron.ts.

import {
  abandonedEmail1,
  abandonedEmail2,
  courseAbandonedEmail1,
  courseAbandonedEmail2,
  attendedEmail1,
  attendedEmail2,
  attendedEmail3,
  attendedProEmail1,
  attendedProEmail2,
  attendedProEmail3,
  confirmationEmail,
  dateChangedEmail,
  timeChangedEmail,
  downsellEmail1,
  downsellEmail2,
  downsellEmail3,
  noShowEmail1,
  noShowEmail2,
  noShowEmail3,
  reminderEmail,
  verificationEmail,
  deckGiftClaimEmail,
  deckGiftConfirmedEmail,
  livePassConfirmedEmail,
  sanghaTicketEmail,
  livePassMonthlyConfirmedEmail,
  livePassMonthlyScheduledEmail,
  livePassMonthlyStoppedEmail,
  livePassManageLinkEmail,
  mantraPackEmail,
  albumPurchaseEmail,
  type EmailContent,
} from './emails';
import { songdeckOrderEmail, songdeckShippedEmail } from '../songdeck/emails';
import { DOWNSELL_OFFERS, DOWNSELL_ORDER } from './downsell-offers';
import { LAUNCH_PROMO_PERCENT, LAUNCH_PROMO_END_LABEL } from '../promo';
import { buildOrderNotificationEmail } from '../orders/notification';
import {
  buildDailyReportEmail,
  buildWeeklyReportEmail,
  sampleDailyReportData,
  sampleWeeklyReportData,
} from './reports';
import { buildBriefingEmail, sampleBriefingData } from './briefing';
import { formatInTz } from './time';
import { circleCourseUrl } from '../courses/circle';
import {
  balancePaymentReference,
  buildBalanceEmail,
} from '../registrations/balance-email';
import { sacredRemembranceConfirmationEmail } from '../registrations/sacred-remembrance-email';
import {
  sessionCancelledEmail,
  sessionConfirmedEmail,
  sessionConflictEmail,
  sessionMovedEmail,
  sessionReminderEmail,
  type SessionEmailCtx,
} from '../sessions/emails';
import { certCertifiedEmail, certInternalEmail, certReceivedEmail, certResponseEmail } from '../certification/emails';
import {
  dunningEscalationEmail,
  dunningReminderEmail,
  type DunningReminderCtx,
} from '../courses/dunning-emails';

export type EmailSample = {
  id: string;
  group: string;
  label: string;
  timing: string;
  audience: string;
  content: EmailContent;
};

// Shared preview data for the two album-delivery emails. The player link here
// carries `?email=` exactly as the real sends do, so the preview shows the
// one-click button the buyer actually gets.
function sampleAlbum(b: string) {
  const email = 'maria@example.com';
  return {
    name: 'Maria Voss',
    loginEmail: email,
    albumTitle: 'Empowering You',
    albumUrl: `${b}/music/empowering-you?email=${encodeURIComponent(email)}`,
    coverUrl: 'https://songdance.co/media/music-covers/empowering-you-1784623795605.png',
    trackTitles: [
      'I Can Speak My Truth',
      "There's A Joy In My Voice",
      'Everything Will Be Alright',
      'This Is My Voice',
      "Let's keep going",
    ],
  };
}

function sessionSamples(b: string, name: string): EmailSample[] {
  const ctx: SessionEmailCtx = {
    name,
    whenLocal: formatInTz('2026-11-19T09:00:00Z', 'Europe/Brussels'),
    durationMin: 60,
    joinUrl: 'https://us06web.zoom.us/j/81234567890?pwd=sample',
    passcode: '482913',
    manageUrl: `${b}/sessions/booking?t=sample`,
    icsUrl: `${b}/api/sessions/ics?t=sample`,
    googleCalUrl: 'https://calendar.google.com/calendar/render?action=TEMPLATE',
    moveUntilLabel: formatInTz('2026-11-18T09:00:00Z', 'Europe/Brussels'),
  };
  const group = 'Private sessions (transactional)';
  const audience = 'Whoever books an private session on /sessions';
  return [
    { id: 'session_confirmed', group, label: 'Booked — confirmation', timing: 'On payment (every fulfilment path + the 5-minute safety net)', audience, content: sessionConfirmedEmail(ctx) },
    { id: 'session_reminder_24h', group, label: 'Reminder — the day before', timing: '24 hours before (skipped when booked less than a day ahead)', audience, content: sessionReminderEmail('24h', ctx) },
    { id: 'session_reminder_1h', group, label: 'Reminder — an hour before', timing: '1 hour before', audience, content: sessionReminderEmail('1h', { ...ctx, moveUntilLabel: null }) },
    { id: 'session_moved', group, label: 'Moved to another moment', timing: 'When the client moves it from their booking page', audience, content: sessionMovedEmail({ ...ctx, previousLocal: formatInTz('2026-11-17T15:00:00Z', 'Europe/Brussels') }) },
    { id: 'session_cancelled', group, label: 'Cancelled (by you)', timing: 'When you cancel on /admin/sessions with "email the client" ticked', audience, content: sessionCancelledEmail({ name, whenLocal: ctx.whenLocal, message: 'Your refund is on its way — I hope we find another moment soon.' }) },
    { id: 'session_conflict', group, label: 'Paid, but the moment was taken', timing: 'Rare: a payment that arrived after the hold lapsed and someone else took the moment', audience, content: sessionConflictEmail({ name, whenLocal: ctx.whenLocal }) },
  ];
}

export function buildEmailSamples(base: string): EmailSample[] {
  const b = base.replace(/\/$/, '');
  const name = 'Maria Voss';
  const workshopTitle = 'Somatic Vocal Healing Workshop';
  // Formatted the way a real send is, so the preview shows the timezone exactly
  // as the recipient reads it ("… 20:00 Brussels time", never "GMT+2").
  const whenLocal = formatInTz('2026-06-15T18:00:00Z', 'Europe/Brussels');
  const discountEndsLocal = formatInTz('2026-06-17T19:00:00Z', 'Europe/Brussels');
  const resumeUrl = `${b}/workshop?resume=sample0123456789abcdef0123456789ab#register`;
  const joinUrl = `${b}/workshop/success?t=sample0123456789abcdef0123456789ab`;
  // Personalized: the course page reads ?email= and shows that person's
  // price (and any live discount) without them typing anything.
  const courseUrl = `${b}/courses/12-week?email=maria%40example.com`;
  const certUrl = `${b}/courses/certification?email=maria%40example.com`;
  const calendarUrl = `${b}/workshop`;
  const unsubscribeUrl = `${b}/unsubscribe?e=maria%40example.com&t=preview`;
  const lc = { name, workshopTitle, unsubscribeUrl };
  // Last-chance countdown points at a ~5h-ahead deadline so the preview clock
  // shows real time remaining.
  const countdownGifUrl = `${b}/api/countdown.gif?ends=${Date.now() + 5 * 60 * 60 * 1000}`;
  // A sample downsell with everything eligible (owns nothing) — shows the
  // feature card, the "also" mini-cards, and the bundle mention.
  const sampleOffers = DOWNSELL_ORDER.map((k) => DOWNSELL_OFFERS[k]);
  const downsellCtx = {
    ...lc,
    base: b,
    courseUrl,
    calendarUrl,
    offers: sampleOffers,
    bundleEligible: true,
  };

  return [
    // ── Abandoned checkout ──────────────────────────────────────────────
    {
      id: 'abandoned_1',
      group: 'Abandoned checkout',
      label: 'Nudge 1 — the open door',
      timing: '~45–60 min after checkout was left',
      audience: "Started checkout, didn't pay (and holds no paid seat anywhere)",
      content: abandonedEmail1({ ...lc, whenLocal, resumeUrl }),
    },
    {
      id: 'abandoned_2',
      group: 'Abandoned checkout',
      label: 'Nudge 2 — honest small print',
      timing: '~20h after, only while the date is still ahead',
      audience: 'Same — second and last touch',
      content: abandonedEmail2({ ...lc, whenLocal, resumeUrl }),
    },

    // ── Abandoned course checkout (12-week / certification / grief) ──────
    {
      id: 'course_abandoned_1',
      group: 'Abandoned checkout (courses)',
      label: 'Nudge 1 — the open door',
      timing: '~45 min after checkout was left',
      audience: "Started a course checkout, didn't pay (and hasn't bought since)",
      content: courseAbandonedEmail1({
        name,
        courseName: 'the 12-Week Somatic Vocal Healing Course',
        resumeUrl: courseUrl,
        unsubscribeUrl,
      }),
    },
    {
      id: 'course_abandoned_2',
      group: 'Abandoned checkout (courses)',
      label: 'Nudge 2 — honest small print',
      timing: '~20h after (up to 36h)',
      audience: 'Same — second and last touch',
      content: courseAbandonedEmail2({
        name,
        courseName: 'the 12-Week Somatic Vocal Healing Course',
        resumeUrl: courseUrl,
        unsubscribeUrl,
      }),
    },

    // ── Song Deck gift claim (transactional) ─────────────────────────────
    {
      id: 'deck_gift_claim',
      group: 'Registration & reminders (transactional)',
      label: 'Songdeck gift — where shall we send it?',
      timing: 'On course fulfilment, when the purchase carries the post-workshop gift and no address was given',
      audience: 'Course buyers who joined within the hour after their live workshop',
      content: deckGiftClaimEmail({
        name,
        claimUrl: 'https://songdance.co/music/songdeck/claim?t=123.sample',
      }),
    },

    // ── Song Deck gift confirmed — on the shipping list (transactional) ──
    {
      id: 'deck_gift_confirmed',
      group: 'Registration & reminders (transactional)',
      label: 'Songdeck gift — order placed, shipping soon',
      timing: 'On course fulfilment (or the claim form), when the gift joins the shipping list with an address',
      audience: 'Course buyers who gave a shipping address within the hour after their live workshop',
      content: deckGiftConfirmedEmail({
        name,
        addressLines: [
          `${name} Example`,
          '1600 Amphitheatre Parkway',
          '94043 Mountain View',
          'CA',
          'US',
        ],
      }),
    },

    // ── The Songdeck, sold and shipped from the site (src/lib/songdeck/) ──
    {
      id: 'songdeck_order',
      group: 'Songdeck',
      label: 'Songdeck — your order is in',
      timing: 'On payment of a Songdeck order from /music/songdeck',
      audience: 'Songdeck buyers',
      content: songdeckOrderEmail({
        name,
        orderNo: 'C-1234',
        quantity: 2,
        percent: 20,
        goodsCents: 7040,
        shippingCents: 0,
        shippingMethod: 'EU Letterbox',
        totalCents: 7040,
        addressLines: [`${name} Example`, 'Panoramaweg 27-269', '6721 MK Bennekom', 'NL'],
      }),
    },
    {
      id: 'songdeck_shipped',
      group: 'Songdeck',
      label: 'Songdeck — on its way',
      timing: 'When the parcel is marked as shipped on /admin/songdeck (tick "email them")',
      audience: 'Songdeck buyers and course buyers with the free deck',
      content: songdeckShippedEmail({
        name,
        quantity: 1,
        gift: false,
        addressLines: [`${name} Example`, 'Panoramaweg 27-269', '6721 MK Bennekom', 'NL'],
      }),
    },

    // ── Mantra pack order bump — delivery (transactional) ────────────────
    // Preview data only; the real send resolves the album (title, cover,
    // tracks) from the bump's Drip tag at send time — see mantra-pack.ts.
    {
      id: 'mantra_pack',
      group: 'Registration & reminders (transactional)',
      label: 'Mantra pack — your player is ready',
      timing: 'On payment, when the order carries the mantra-pack bump (plus an hourly catch-up sweep)',
      audience: 'Workshop / masterclass buyers who added the "Empowering You" mantra pack',
      content: mantraPackEmail(sampleAlbum(b)),
    },

    // ── Album bought on its own — delivery (transactional) ───────────────
    // Generic over the album: the real send pulls title, description, cover and
    // tracks from the music_albums row — see src/lib/music/delivery.ts.
    {
      id: 'album_delivery',
      group: 'Registration & reminders (transactional)',
      label: 'Album purchase — your album is ready',
      timing: 'On payment for a standalone album (every fulfilment path + the hourly reconcile)',
      audience: 'Anyone who buys a music album on its own from /music/<album>',
      content: albumPurchaseEmail({
        ...sampleAlbum(b),
        albumDescription:
          'Five mantras, recorded live with a choir in South Africa, set to original music. Not songs to listen to — lines to sound with your own voice. Simple enough to carry with you, strong enough to lean on.',
      }),
    },

    // ── The same two, once the album plays in the app ─────────────────────
    // The switch is per album, on /admin/music/<id> ("Plays in the app"); the
    // button then opens the album's course in the CiRCLE — see src/lib/music/in-app.ts.
    {
      id: 'mantra_pack_in_app',
      group: 'Registration & reminders (transactional)',
      label: 'Mantra pack — in the app',
      timing: 'As "Mantra pack — your player is ready", once the album plays in the app',
      audience: 'Workshop / masterclass buyers who added the "Empowering You" mantra pack',
      content: mantraPackEmail({ ...sampleAlbum(b), albumUrl: circleCourseUrl('empowering-you'), inApp: true }),
    },
    {
      id: 'album_delivery_in_app',
      group: 'Registration & reminders (transactional)',
      label: 'Album purchase — in the app',
      timing: 'As "Album purchase — your album is ready", once the album plays in the app',
      audience: 'Anyone who buys an album on its own that plays in the app',
      content: albumPurchaseEmail({
        ...sampleAlbum(b),
        albumUrl: circleCourseUrl('empowering-you'),
        inApp: true,
        albumDescription:
          'Five mantras, recorded live with a choir in South Africa, set to original music. Not songs to listen to — lines to sound with your own voice. Simple enough to carry with you, strong enough to lean on.',
      }),
    },

    // ── Private sessions (transactional) — src/lib/sessions/ ─────────
    // The real sends read the booking: the client's own clock, the Zoom
    // meeting (or fallback link) and their signed booking page.
    ...sessionSamples(b, name),

    // ── Live pass — access confirmed (transactional) ─────────────────────
    // The real send reads the day the pass starts, what holds it back and the
    // certification window from the order — see src/lib/courses/live-pass-email.ts.
    {
      id: 'live_pass_confirmed',
      group: 'Registration & reminders (transactional)',
      label: 'Live pass — access confirmed',
      timing: 'On payment for a live pass (every fulfilment path + the hourly reconcile)',
      audience: 'Anyone who buys a live pass on /courses/live-pass',
      content: livePassConfirmedEmail({
        name,
        loginEmail: 'you@example.com',
        contents: '3 months of live sessions',
        monthsLabel: '3 months',
        startsLabel: '1 January 2027',
        startsToday: false,
        untilLabel: '31 March 2027',
        courseUntilLabel: '31 December 2026',
        certWindowUntilLabel: '31 March 2027',
        eventsUrl: 'https://circle.songdance.co/events',
      }),
    },

    // ── Saturday Sangha — your place (transactional) ─────────────────────
    // The real send asks the member app for the session's hour and prints it
    // on the buyer's own clock — see src/lib/sangha/email.ts.
    {
      id: 'sangha_ticket',
      group: 'Registration & reminders (transactional)',
      label: 'Saturday Sangha — your place',
      timing: 'On payment for a ticket to one Saturday Sangha (every fulfilment path + the hourly reconcile)',
      audience: 'Anyone who buys a ticket on /sangha, or in the iPhone app',
      content: sanghaTicketEmail({
        name,
        loginEmail: 'you@example.com',
        when: 'Sat, 16 Jan 2027, 18:00 to 19:30 Brussels time',
        eventsUrl: 'https://circle.songdance.co/events',
      }),
    },

    // ── Live pass monthly (transactional) ────────────────────────────────
    // src/lib/courses/live-pass-email.ts + live-pass-monthly.ts.
    {
      id: 'live_pass_monthly_confirmed',
      group: 'Registration & reminders (transactional)',
      label: 'Live pass monthly — running',
      timing: 'On the first payment of a monthly live pass (later months send nothing)',
      audience: 'Anyone who starts the monthly on /courses/live-pass',
      content: livePassMonthlyConfirmedEmail({
        name,
        loginEmail: 'you@example.com',
        priceLabel: '€44',
        firstMonthLabel: '€52',
        renewsLabel: '18 November 2026',
        manageUrl: 'https://songdance.co/courses/live-pass/manage?t=123.example',
        eventsUrl: 'https://circle.songdance.co/events',
      }),
    },
    {
      id: 'live_pass_monthly_scheduled',
      group: 'Registration & reminders (transactional)',
      label: 'Live pass monthly — starts later',
      timing: 'When a monthly is taken while the buyer still has the live sessions: nothing is charged until they end',
      audience: 'Anyone who starts the monthly while their course or access still gives them the sessions',
      content: livePassMonthlyScheduledEmail({
        name,
        loginEmail: 'you@example.com',
        startsLabel: '1 January 2027',
        firstMonthLabel: '€52',
        priceLabel: '€44',
        coveredUntilLabel: '31 December 2026',
        manageUrl: 'https://songdance.co/courses/live-pass/manage?t=123.example',
        eventsUrl: 'https://circle.songdance.co/events',
      }),
    },
    {
      id: 'live_pass_monthly_stopped',
      group: 'Registration & reminders (transactional)',
      label: 'Live pass monthly — stopped (renewal failed)',
      timing: "When Stripe gives up on a month's charge (unpaid) or PayPal suspends the subscription",
      audience: 'A monthly holder whose renewal could not be charged',
      content: livePassMonthlyStoppedEmail({
        name,
        passUrl: 'https://songdance.co/courses/live-pass?email=you%40example.com&months=monthly#get',
      }),
    },
    {
      id: 'live_pass_manage_link',
      group: 'Registration & reminders (transactional)',
      label: 'Live pass monthly — manage link',
      timing: 'When someone asks for it under “Manage my monthly pass” on /courses/live-pass',
      audience: 'The address on a monthly order (only ever that inbox)',
      content: livePassManageLinkEmail({
        name,
        manageUrl: 'https://songdance.co/courses/live-pass/manage?t=123.example',
      }),
    },

    // ── Registration + reminders (transactional) ────────────────────────
    {
      id: 'confirmation',
      group: 'Registration & reminders (transactional)',
      label: 'Registration confirmation',
      timing: 'Immediately on payment',
      audience: 'Everyone who secures a seat',
      content: confirmationEmail({
        name,
        workshopTitle,
        whenLocal,
        joinUrl,
        googleCalUrl: '#',
        icsUrl: '#',
      }),
    },
    {
      id: 'date_changed',
      group: 'Registration & reminders (transactional)',
      label: 'Date change — moved to a new date',
      timing: 'When someone switches dates from their countdown page',
      audience: 'Registrants who move their seat to another live date',
      content: dateChangedEmail({
        name,
        workshopTitle,
        whenLocal,
        joinUrl,
        googleCalUrl: '#',
        icsUrl: '#',
      }),
    },
    {
      id: 'time_changed',
      group: 'Registration & reminders (transactional)',
      label: 'New time — we moved the session to another hour',
      timing: 'When you press "Tell everyone about the new time" on the session\'s page',
      audience: 'Everyone with a seat who registered before the change',
      content: timeChangedEmail({
        name,
        workshopTitle,
        whenLocal,
        oldWhenLocal: formatInTz('2026-11-19T06:00:00Z', 'Europe/Brussels'),
        joinUrl,
        changeUrl: joinUrl,
        googleCalUrl: '#',
        icsUrl: '#',
      }),
    },
    {
      id: 'reminder_7d',
      group: 'Registration & reminders (transactional)',
      label: 'Reminder — one week out (spacious heads-up)',
      timing: '7 days before the session',
      audience: 'Everyone registered',
      content: reminderEmail('reminder_7d', { name, workshopTitle, whenLocal, joinUrl }),
    },
    {
      id: 'reminder_2d',
      group: 'Registration & reminders (transactional)',
      label: 'Reminder — two days out (the practical prep list)',
      timing: '2 days before the session',
      audience: 'Everyone registered',
      content: reminderEmail('reminder_2d', { name, workshopTitle, whenLocal, joinUrl }),
    },
    {
      id: 'reminder_1d',
      group: 'Registration & reminders (transactional)',
      label: 'Reminder — tomorrow (the shape of the hour + seed practice)',
      timing: '24h before the session',
      audience: 'Everyone registered',
      content: reminderEmail('reminder_1d', { name, workshopTitle, whenLocal, joinUrl }),
    },
    {
      id: 'reminder_20m',
      group: 'Registration & reminders (transactional)',
      label: 'Reminder — 20 minutes (lean; just the door — also 6h/1h)',
      timing: '20 min before the session',
      audience: 'Everyone registered',
      content: reminderEmail('reminder_20m', { name, workshopTitle, whenLocal, joinUrl }),
    },
    {
      id: 'reminder_5m',
      group: 'Registration & reminders (transactional)',
      label: "Reminder — we're live (the room is open; catches up if a tick is missed)",
      timing: '5 min before the session',
      audience: 'Everyone registered',
      content: reminderEmail('reminder_5m', { name, workshopTitle, whenLocal, joinUrl }),
    },
    {
      id: 'verification',
      group: 'Registration & reminders (transactional)',
      label: 'Email verification code',
      timing: 'During registration',
      audience: 'Everyone registering',
      content: verificationEmail('482913'),
    },

    // ── Attended → 12-week course (48h / 20% window) ────────────────────
    // The `promo: false` samples are the default 20%/48h participant window.
    // The `promo: true` variants below show what actually goes out while the
    // launch promo is live — the promo percent through its calendar deadline.
    {
      id: 'attended_1',
      group: 'Attended → 12-week course',
      label: 'Email 1 — thank you + the window opens',
      timing: 'Right after the session ends',
      audience: 'Attended (non-pro)',
      content: attendedEmail1({ ...lc, courseUrl, discountEndsLocal, hoursRemaining: 47, discountPercent: 20, promo: false }),
    },
    {
      id: 'attended_1_promo',
      group: 'Attended → 12-week course',
      label: `Email 1 — during the launch promo (${LAUNCH_PROMO_PERCENT}% off)`,
      timing: 'Right after the session ends, while the launch promo runs',
      audience: 'Attended (non-pro), promo live',
      content: attendedEmail1({ ...lc, courseUrl, discountEndsLocal: LAUNCH_PROMO_END_LABEL, hoursRemaining: 47, discountPercent: LAUNCH_PROMO_PERCENT, promo: true }),
    },
    {
      id: 'attended_1_bought',
      group: 'Attended → 12-week course',
      label: 'Email 1 — variant for people who already bought',
      timing: 'Right after the session ends',
      audience: 'Attended, already owns the course (no pitch)',
      content: attendedEmail1({ ...lc, courseUrl, discountEndsLocal, hoursRemaining: 47, discountPercent: 20, promo: false, alreadyBoughtCourse: true }),
    },
    {
      id: 'attended_2',
      group: 'Attended → 12-week course',
      label: 'Email 2 — the case for the course',
      timing: '+24h (mid-window)',
      audience: "Attended, hasn't bought",
      content: attendedEmail2({ ...lc, courseUrl, discountEndsLocal, hoursRemaining: 23, discountPercent: 20, promo: false }),
    },
    {
      id: 'attended_2_promo',
      group: 'Attended → 12-week course',
      label: `Email 2 — during the launch promo (${LAUNCH_PROMO_PERCENT}% off)`,
      timing: '+24h, while the launch promo runs',
      audience: "Attended, hasn't bought, promo live",
      content: attendedEmail2({ ...lc, courseUrl, discountEndsLocal: LAUNCH_PROMO_END_LABEL, hoursRemaining: 23, discountPercent: LAUNCH_PROMO_PERCENT, promo: true }),
    },
    {
      id: 'attended_3',
      group: 'Attended → 12-week course',
      label: 'Email 3 — last chance',
      timing: '+42h (~6h before the discount ends)',
      audience: "Attended, hasn't bought",
      content: attendedEmail3({ ...lc, courseUrl, discountEndsLocal, hoursRemaining: 5, countdownGifUrl, discountPercent: 20, promo: false }),
    },
    {
      id: 'attended_3_promo',
      group: 'Attended → 12-week course',
      label: `Email 3 — during the launch promo (${LAUNCH_PROMO_PERCENT}% off)`,
      timing: 'Last touch, while the launch promo runs',
      audience: "Attended, hasn't bought, promo live",
      content: attendedEmail3({ ...lc, courseUrl, discountEndsLocal: LAUNCH_PROMO_END_LABEL, hoursRemaining: 5, countdownGifUrl, discountPercent: LAUNCH_PROMO_PERCENT, promo: true }),
    },

    // ── Attended, PRO → certification path ──────────────────────────────
    {
      id: 'attended_pro_1',
      group: 'Attended PRO → certification path',
      label: 'Email 1 — thank you + the practitioner door',
      timing: 'Right after the session ends',
      audience: 'Masterclass attendees + practitioner-door (audience 3) sign-ups (and is_pro once the column lands)',
      content: attendedProEmail1({ ...lc, certUrl, courseUrl, hoursRemaining: 47, discountEndsLocal, discountPercent: 20, promo: false }),
    },
    {
      id: 'attended_pro_2',
      group: 'Attended PRO → certification path',
      label: 'Email 2 — holding space is a craft',
      timing: '+2 days',
      audience: "PRO, hasn't bought the certification",
      content: attendedProEmail2({ ...lc, certUrl }),
    },
    {
      id: 'attended_pro_3',
      group: 'Attended PRO → certification path',
      label: 'Email 3 — last note, no deadline theatre',
      timing: '+5 days',
      audience: "PRO, hasn't bought the certification",
      content: attendedProEmail3({ ...lc, certUrl }),
    },

    // ── Missed the workshop ──────────────────────────────────────────────
    {
      id: 'no_show_1',
      group: 'Missed the workshop',
      label: 'Email 1 — seat is safe',
      timing: 'Right after the session ends',
      audience: 'Paid but never joined',
      content: noShowEmail1({ ...lc, hubUrl: joinUrl }),
    },
    {
      id: 'no_show_2',
      group: 'Missed the workshop',
      label: 'Email 2 — rebook, with permission for the hesitant',
      timing: '+2 days',
      audience: 'Still a no-show',
      content: noShowEmail2({ ...lc, hubUrl: joinUrl }),
    },
    {
      id: 'no_show_3',
      group: 'Missed the workshop',
      label: 'Email 3 — last note, then quiet',
      timing: '+6 days',
      audience: 'Still a no-show — final touch',
      content: noShowEmail3({ ...lc, hubUrl: joinUrl }),
    },

    // ── Downsell (window closed unbought) — journeys + grief, Drip-aware ──
    {
      id: 'downsell_1',
      group: 'Downsell — after the window',
      label: 'Email 1 — a gentler door (features the top not-owned offer)',
      timing: '+4 days (discount closed at +48h)',
      audience: "Attended (non-pro), didn't buy the course or cert",
      content: downsellEmail1(downsellCtx),
    },
    {
      id: 'downsell_2',
      group: 'Downsell — after the window',
      label: 'Email 2 — in your own room (next offer + the rest as mini-cards)',
      timing: '+8 days',
      audience: 'Same — still no purchase',
      content: downsellEmail2(downsellCtx),
    },
    {
      id: 'downsell_3',
      group: 'Downsell — after the window',
      label: 'Email 3 — three breaths and a tone (free practice + live calendar); series ends',
      timing: '+12 days',
      audience: 'Same — final touch',
      content: downsellEmail3(downsellCtx),
    },
    {
      id: 'downsell_1_owned',
      group: 'Downsell — after the window',
      label: 'Email 1 — variant when they already own every journey + grief (no pitch)',
      timing: '+4 days',
      audience: 'Attended, owns the lot — only this wind-down goes out',
      content: downsellEmail1({ ...downsellCtx, offers: [], bundleEligible: false }),
    },

    // ── Internal order notifications (SD-ORDER, ops only) ────────────────
    {
      id: 'order_course',
      group: 'Order notifications (internal)',
      label: 'SD-ORDER — course purchase',
      timing: 'On payment of a course order',
      audience: 'Team inbox (jacob@ + support@) — not the customer',
      content: buildOrderNotificationEmail(
        {
          orderType: 'course',
          orderId: 128,
          productName: 'SVH Certification Course',
          productSlug: 'cc-cert',
          attendedWorkshop: {
            title: 'Somatic Vocal Healing Workshop',
            startsAtUtc: '2026-06-05T18:00:00Z',
            isReplay: false,
            attendanceStatus: 'attended',
            moreCount: 1,
          },
          firstName: 'Maria',
          customerName: 'Maria Voss',
          email: 'maria@example.com',
          phone: '+32 470 12 34 56',
          country: 'BE',
          companyName: 'Voss Voice Practice',
          vatNumber: 'BE0123456789',
          amountCents: 165000,
          currency: 'EUR',
          paymentPlan: '3x',
          installmentsTotal: 3,
          activateChoice: 'now',
          sourceVariant: 'returning',
          paidAt: '2026-06-12 09:14:00',
          stripePaymentIntent: 'pi_3QExample0001',
          stripeSubscriptionId: 'sub_1QExample0001',
        },
        { quadernoAccount: 'songdance', dripAccountId: '0000000', dripSubscriberId: 'abc123def456' },
      ),
    },
    {
      id: 'order_retreat',
      group: 'Order notifications (internal)',
      label: 'SD-ORDER — retreat purchase',
      timing: 'On payment of a retreat order',
      audience: 'Team inbox (jacob@ + support@) — not the customer',
      content: buildOrderNotificationEmail(
        {
          orderType: 'retreat',
          orderId: 54,
          productName: 'Somatic Vocal Healing Retreat',
          productSlug: 'svh-retreat',
          tierName: 'Shared room',
          firstName: 'Daniel',
          customerName: 'Daniel Mertens',
          email: 'daniel@example.com',
          phone: '+31 6 12 34 56 78',
          country: 'NL',
          amountCents: 145000,
          currency: 'EUR',
          dietary: 'Vegetarian',
          notes: 'Arriving the evening before.',
          paidAt: '2026-06-12 10:02:00',
          stripePaymentIntent: 'pi_3QExample0002',
        },
        { quadernoAccount: 'songdance', dripAccountId: '0000000', dripSubscriberId: 'xyz789ghi012' },
      ),
    },

    // ── Retreat balance (deposit-payers settling the remainder) ──────────
    {
      id: 'retreat_balance',
      group: 'Retreat balance (transactional)',
      label: 'Pay the remaining balance — bank transfer first, card link second',
      timing:
        'Sent by hand from /admin/retreats/<slug> → "Balance due" (one person, or everyone at once)',
      audience:
        'Booked with a 50% deposit and still owes the remainder. Bank transfers come back by reply and are marked paid on that same page; the card link clears itself.',
      content: buildBalanceEmail({
        first_name: 'Maria',
        event_name: 'Dolphin & Sound Retreat',
        amount_label: '€725',
        // The real link is our own /registrations/balance page, which mints a
        // fresh gateway checkout on each click — a gateway URL would be dead
        // within a day of the send (see registrations/balance-link.ts).
        link: 'https://songdance.co/registrations/balance?t=54.0a1b2c3d4e5f60718293',
        reference: balancePaymentReference(54),
      }),
    },

    // ── Sacred Remembrance, India 2027: the guest's confirmation ─────────
    {
      id: 'retreat_confirmation_sacred_remembrance',
      group: 'Retreat balance (transactional)',
      label: 'Sacred Remembrance (India) — your place is reserved',
      timing: 'Sent once, when the deposit or the full amount is paid',
      audience:
        'Everyone who books the India retreat. Says what was paid, what is still to pay and by when, and that the practical note follows.',
      content: sacredRemembranceConfirmationEmail({
        first_name: 'Maria',
        room: 'Super Deluxe room, Ganga view',
        paid_cents: 36660,
        balance_cents: 207740,
        currency: 'USD',
      }),
    },

    // ── Failed installment payments (course plans) ───────────────────────
    ...dunningSamples(b),
    ...certificationSamples(b),

    // ── Internal reports (SD-REPORT, ops only) ───────────────────────────
    {
      id: 'report_daily',
      group: 'Reports (internal)',
      label: 'SD-REPORT — daily digest',
      timing: 'Every morning (first hourly tick at/after 08:00 Brussels)',
      audience: 'Team inbox (REPORTS_TO) — yesterday vs the same weekday last week: sold (payment plans in full) vs cash in, ad economics per product, registrations, the next sessions, course sales, bumps',
      content: buildDailyReportEmail(sampleDailyReportData(), b),
    },
    {
      id: 'report_weekly',
      group: 'Reports (internal)',
      label: 'SD-REPORT — weekly digest',
      timing: 'Every Tuesday morning (the 7 days ending yesterday)',
      audience: 'Team inbox (REPORTS_TO) — the week vs the week before: same sections + the open-plan pipeline and a by-day table (regs, ad spend, sold, cash in)',
      content: buildWeeklyReportEmail(sampleWeeklyReportData(), b),
    },

    // ── Pre-workshop briefing (SD-BRIEFING, ops only) ────────────────────
    {
      id: 'briefing',
      group: 'Reports (internal)',
      label: 'SD-BRIEFING — pre-workshop roster',
      timing: 'About 5 minutes before each live workshop/masterclass',
      audience: 'Jacob (BRIEFING_TO) — registered count, price per registration, the page each seat was taken on, add-on uptake, every country',
      content: buildBriefingEmail(sampleBriefingData(), b),
    },
  ];
}

// Certification (src/lib/certification/): the form on /certification/apply and
// Jacob's review on /admin/certification. The real sends carry the student's
// own name and Jacob's own words.
function certificationSamples(b: string): EmailSample[] {
  const group = 'Certification (transactional)';
  const audience = 'A student who sent the certification form';
  const feedback =
    '**What I saw**\n\nYou took your time with the mandate, and came back to it twice when the session drifted. Your client could feel that the two of you were on the same team.\n\n**What to keep growing**\n\n- Stay with the tone a little longer before you speak.\n- Close with one full breath together.';
  const response =
    'Thank you for this session. Your presence with your client is warm and steady.\n\n**What I would like you to look at**\n\n- The sounds became breath alone for long stretches. Keep it tonal: one soft tone is enough.\n- The session went on after the wave had landed. Close when it lands.\n\nRecord a new session with these two in mind, and send it when you are ready.';
  return [
    { id: 'cert_received', group, label: 'Submission received — waiting for review', timing: 'The moment the form on /certification/apply is sent', audience, content: certReceivedEmail({ name: 'maria voss', videoGiven: true }) },
    { id: 'cert_certified', group, label: 'Certified — congratulations', timing: 'When you certify on /admin/certification with the email ticked', audience, content: certCertifiedEmail({ name: 'maria voss', hasCertificate: true, attached: true, feedback }) },
    { id: 'cert_response', group, label: 'Not certified yet — please see my response', timing: 'When you send a response on /admin/certification with the email ticked', audience, content: certResponseEmail({ name: 'maria voss', response, applyUrl: `${b}/certification/apply?email=maria%40example.com&first_name=Maria&last_name=Voss` }) },
    {
      id: 'cert_internal',
      group: 'Reports (internal)',
      label: 'SD-CERT — new certification submission',
      timing: 'The moment the form is sent, to jacob@songdance.co (CERT_NOTIFICATIONS_TO)',
      audience: 'You',
      content: certInternalEmail({
        name: 'Maria Voss',
        email: 'maria@example.com',
        videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
        videoUploaded: false,
        courseFeedback: 'More time for practice in pairs would have helped me.',
        testimonial: "I've left a testimonial",
        comments: null,
        windowLine: 'open until 2026-12-31',
        adminUrl: `${b}/admin/certification/12`,
      }),
    },
  ];
}

// The failed-installment sequence (src/lib/courses/dunning.ts): three reminders
// with the buyer's card-update link, then the hand-off to support. The link in
// the preview is a sample — the real one is signed per plan
// (src/lib/courses/card-update-link.ts) and never expires.
function dunningSamples(b: string): EmailSample[] {
  const updateUrl = `${b}/courses/update-payment?t=42.0a1b2c3d4e5f60718293a4b5`;
  const ctx: DunningReminderCtx = {
    name: 'maria voss',
    courseName: 'the 12-Week Somatic Vocal Healing Course',
    installmentLabel: '€183.33',
    dueLabel: '23 September',
    outstandingCount: 1,
    outstandingLabel: '€183.33',
    updateUrl,
  };
  const group = 'Failed installment payments';
  const audience =
    "A Stripe installment plan whose monthly charge failed (or that Stripe marks past_due/unpaid). Stripe is asked live before every send — nobody who has paid gets one. Transactional: ignores unsubscribes.";
  return [
    {
      id: 'course_dunning_1',
      group,
      label: 'Reminder 1 — the installment didn\'t go through',
      timing: 'Within the hour of the failed charge (held to the buyer\'s local 08:00–21:00)',
      audience,
      content: dunningReminderEmail(1, ctx),
    },
    {
      id: 'course_dunning_2',
      group,
      label: 'Reminder 2 — still open',
      timing: '5 days after reminder 1 (paused a day after they save a card)',
      audience,
      content: dunningReminderEmail(2, ctx),
    },
    {
      id: 'course_dunning_3',
      group,
      label: 'Reminder 3 — last reminder (two installments behind)',
      timing: '7 days after reminder 2',
      audience: `${audience} This sample shows the wording when a plan has fallen a second month behind.`,
      content: dunningReminderEmail(3, {
        ...ctx,
        outstandingCount: 2,
        outstandingLabel: '€366.66',
      }),
    },
    {
      id: 'course_dunning_handoff',
      group,
      label: 'SD-PAYMENT — hand-off to support (internal)',
      timing: '3 days after reminder 3, if the installment is still unpaid',
      audience:
        'support@songdance.co (DUNNING_ALERTS_TO) — who, what is owed, what was sent, what the buyer tried; their card link; links to stop the plan',
      content: dunningEscalationEmail({
        orderNo: 'C-42',
        name: 'Maria Voss',
        email: 'maria@example.com',
        courseName: 'the 12-Week Somatic Vocal Healing Course',
        plan: '3×',
        installmentsPaid: 1,
        installmentsTotal: 3,
        outstandingCount: 1,
        outstandingLabel: '€183.33',
        invoiceNumber: 'A1B2C3D4-0002',
        dueLabel: '23 September',
        stripeAttempts: 4,
        subscriptionStatus: 'past_due',
        reminders: ['23 Sept', '26 Sept', '30 Sept'],
        cardUpdate: {
          when: '28 Sept',
          outcome: 'declined',
          message: 'Your card has insufficient funds.',
        },
        updateUrl,
        orderUrl: `${b}/admin/orders/C-42`,
        futureRevenueUrl: `${b}/admin/courses/future-revenue`,
        stripeUrl: 'https://dashboard.stripe.com/subscriptions/sub_example',
      }),
    },
  ];
}
