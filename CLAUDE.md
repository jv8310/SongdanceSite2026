# Songdance site — notes for Claude

Astro site deployed to Cloudflare Workers. Media (images) live in an R2 bucket
(`songdance-media`, bound as `MEDIA`) and are served publicly at `/media/<key>`.

## Admin login — email + password, multi-user

`/admin/login` takes an **email + password**; the session is an HMAC-signed
cookie (`sd_admin`, **30 days, sliding**) carrying the signed-in email. Logic in
[`src/lib/registrations/auth.ts`](src/lib/registrations/auth.ts); every admin
page/endpoint gates on `verifySession`. Credentials come from env (no DB, no
hashing — same posture as the rest of the site's secrets), merged from:

- **`ADMIN_PASSWORD`** (+ optional **`ADMIN_EMAIL`**, default `jacob@songdance.co`)
  — the owner login, unchanged.
- **`ADMIN_USERS`** — collaborators. Either one `email:password` per line (or
  `;`-separated), e.g. `collaborator@example.com:theirPassword`, **or** a JSON
  array `[{"email":"…","password":"…"}]`. Set it as a secret:
  `wrangler secret put ADMIN_USERS`. Add/remove an admin = edit that secret.

Email match is case-insensitive; passwords compared timing-safe. Old
`admin.…` sessions stay valid across the deploy (verify checks the signature,
not the subject), so nobody is force-logged-out.

**The session is 30 days and slides on use** (September 2026). It was 12
hours, which meant signing in again most days and separately on every device —
the admin gets used in bursts (orders in the morning, a broadcast at night)
and 12 hours rarely spans two of them. `slideAdminSession` in
[`src/middleware.ts`](src/middleware.ts) re-issues the cookie as the admin is
used, so the window runs from **last use, not login**: use a device at all
within a month and it never asks again. It covers admin **page views and the
`/api/admin/*` calls those pages make** — a lot of admin work (uploading a
track, saving an event, draining a broadcast) is `fetch()` traffic that used
to let the clock run down underneath it. The re-sign is throttled to roughly
once a day per device (`shouldRenewSession`), so it is not a `Set-Cookie` on
every admin response, and `/api/admin/login` is excluded so **sign-out still
ends the session immediately**. Same treatment for the `/ads` gate's own
`sd_ads` cookie (`slideAdsSession`), which was 30 days but fixed from the day
the password was typed.

## App access — the member app, from a person's page

`/admin/people/<email>` → **App access** shows and changes that person's access in the
member app (songdance-app, Worker `songdance-app-api`): their **courses** (add one with a
start/end date and a note, change its dates — the activation date of a certification that
waits — or revoke it with a reason), their **Circle space seats** (only for a space none of
their courses opens), and the spaces they **host**. Every admin login may use it. A whole
address typed into the People search links to that page even when the site has no record
of the person, since the app may still know them.

- **The site never reads or writes an `app_*` table.** It asks the app through a service
  binding (`APP_ADMIN` in `wrangler.jsonc` → the app's `SiteAdmin` entrypoint), reachable
  only from Workers on this Cloudflare account — the binding is the credential, no secret.
  The app runs the same code as its own admin and MCP tools and logs every change as
  `site:<the admin's sign-in email>`. Helper: [`src/lib/admin/app-access.ts`](src/lib/admin/app-access.ts);
  every change posts to [`/api/admin/app-access`](src/pages/api/admin/app-access.ts) with an
  `action` and comes back to the section with a flash.
- **Orders reach the app within minutes: the entitlement outbox** (migrations 0111–0113,
  7 Dec 2026). Triggers on `course_registrations` (insert; a change to status, payment,
  refund, activation, product, email, installments, `paid_through`,
  `installment_lapse_at`; delete) and `workshop_registrations` (payment status, email,
  delete) write one row each to **`app_entitlement_events`** (source, id, lowercased
  email; no payload). The app drains it every 5 minutes and re-reads those orders. It is
  the one `app_` table the site's database writes, and it is the database doing it, never
  site code. Before it existed a new order only reached a member already signed in to the
  app at their next sign-in or the app's 04:00 Brussels reconcile, so buyers on the day of
  the Forgiveness Course's first class could not open it (6 Dec 2026). The same
  migrations add `activated_at` and `installment_lapse_at` (the app's contract; no site
  code writes them yet). A trigger fires inside the statement that fired it, so keep its
  insert unable to fail: both source tables' `email` is NOT NULL.
- **Deploy order: the app first.** Until the app is deployed with its `SiteAdmin`
  entrypoint, and in local `astro dev` (no binding), the section says the app does not
  answer; the rest of the page is untouched. A preview version talks to the **production**
  app, so a change made on a preview link is real.
- **Deploying the app from a session.** The app is not deployed by merging: its **Deploy**
  workflow (songdance-app, `migrations` → `api` → `web`, or `migrations-api-web`) is started by
  Jacob, or by a session when he asks for that deploy in it — the cloud environment carries
  `DEPLOY_GITHUB_TOKEN` for exactly that (fine-grained, songdance-app only, Actions read and
  write; the Claude GitHub App itself cannot start a workflow). How, and the rules: songdance-app
  `docs/DEPLOY.md` A11, "Started from a cloud session". Runs queue, so `migrations` and `api`
  may be started back to back. A site change that needs the app goes in after the app's deploy.
- **Extra time on the 12-week / certification course** (October 2026): those courses'
  materials never end; what runs out is their **live sessions** (12 weeks / 9 months from the
  start). "Ends" can only cut a course short, so the course row's **Change** carries **Give
  extra time (months)** — N calendar months added to the day the live sessions end, or from
  today once they have ended — and a **Live sessions until** date (empty = the course's own
  window). "Add a course" takes **Live sessions for (months)**, counted from its start. All of
  it is the app's `meta.liveUntil` on that row (`extendCourse`, `grantCourse.liveMonths`,
  `setCourseDates.liveUntil`).
- **A refund can close the course too.** A full refund closes it in the app by itself (the
  app's sync revokes a refunded order); a partial one — one installment, part of a payment —
  leaves access alone. Every refund form on a course order (`/admin/orders`, the order page's
  whole-order form and each installment row) carries **Also take away the course in the
  app**; `/api/admin/refund` asks the app (`revokeOrder`, everything that order holds,
  bumps included) only **after** the gateway took the refund, and the flash says what was
  taken away — or, if the app did not answer, that access still stands. Workshop lines are
  not covered.
- **Certification** is no longer managed here: the section only says where the person stands
  (certified, waiting for review, response sent) and links their submissions. Certifying, the
  certificate and the feedback moved to **`/admin/certification`** (November 2026, below).
  `/api/admin/app-access` still carries the certificate / feedback / day actions, which that
  section's review page posts to with `return_to`; **`/api/admin/app-certificate?email=`** still
  shows the file. Claude can do the same through the app's MCP tools (`set_certified`,
  `add_certificate_from_url`, `create_certificate_upload`).
- **The other direction: `AppBridge`** (October 2026). The app reaches the site through its
  own service binding (`SITE` → this Worker's `AppBridge` entrypoint, exported from
  `src/worker-entrypoint.ts` via `namedExports` in `astro.config.mjs`). Three methods:
  - `unsubscribe` ([`src/lib/app-bridge/unsubscribe.ts`](src/lib/app-bridge/unsubscribe.ts)):
    the same as the **Unsubscribe** button on `/admin/people/<email>` — the address onto
    `email_suppressions` (source `app:<actor>`), Drip unsubscribed best-effort, and the answer
    says what Drip did. The app's MCP tool `unsubscribe_email` calls it, so Claude can
    unsubscribe someone who asked by email.
  - `orders` and `refund` ([`src/lib/app-bridge/refund.ts`](src/lib/app-bridge/refund.ts),
    October 2026), behind the app's MCP tools `list_site_orders` and `refund_order`, so Claude
    can refund — in full or in part — what the **Refund** forms on `/admin/orders/<no>` refund.
    Both doors run **one function**, [`src/lib/admin/refund.ts`](src/lib/admin/refund.ts)
    (`resolveRefundTarget` → `issueRefund`): which charge, how much is left, the gateway call
    alone may say "failed", PayPal recorded here, Stripe by its webhook. What the app's door
    adds: a **typed confirmation, always** (Jacob's rule), `REFUND <order> [#<installment>]
    <amount> <currency>`, checked here against the refund this call comes to, so "full" has to
    be confirmed with its figure and anything else moves nothing; that figure is the
    **gateway's** (`readChargeRemaining`: a course row's `amount_cents` leaves out its bumps, a
    retreat row's grows with the balance, which is another charge); **one charge per call**,
    a plan by installment number (a plan with none named is refused); and **a repeat is the
    same refund** — the same request the same Brussels day carries the same key to the gateway
    (`Idempotency-Key` / `PayPal-Request-Id`) and is answered from `events` (`app.refund.done`,
    `external_id` = that key). Orders go by number and installments by theirs, so no payment id
    leaves the site. Logged with source `app` and the connection as `actor`; taking the course
    away in the app is the app's own step after the answer (`takeAwayCourse`).

  - `broadcastTags`, `broadcastAudience`, `broadcasts`, `broadcast`, `previewBroadcast`,
    `saveBroadcast`, `testBroadcast`, `sendBroadcast`, `holdBroadcast`
    ([`src/lib/app-bridge/broadcasts.ts`](src/lib/app-bridge/broadcasts.ts), October 2026),
    behind the app's MCP tools `broadcast_*`, so Claude prepares a broadcast instead of HTML
    being pasted into `/admin/broadcasts`: tags with counts, an audience count, a draft with
    its audience (draft or paused only; a sending one is paused first), the email rendered
    for a reader (`html` for Claude to show), a test, and the send. All of it is the admin
    pages' own code (`broadcasts/db.ts`, `broadcasts/email.ts`). **Sending takes a typed
    confirmation, always**: `SEND <id> <count>` (launch now), `SCHEDULE <id> <count>` (with
    `at`, up to 90 days), `RESUME <id> <pending>` (a paused one), the count worked out here
    at that moment after `refreshBroadcastSegments` (so the app's tags are asked for anew);
    any other figure sends nothing and the answer names the right one, and an audience naming
    `app:` tags is refused when the app does not answer. `holdBroadcast` pauses or
    unschedules, no confirmation. Logged as `app.broadcast.*` with the connection as `actor`.

  - `grantLivePass` ([`src/lib/app-bridge/live-pass.ts`](src/lib/app-bridge/live-pass.ts),
    November 2026): a free live pass, the People page's "Give a free live pass" (see "Live
    pass" below), actor `app:<connection>`; a refusal is `{ ok: false, error, message }`.

  - `cardLink` ([`src/lib/app-bridge/card-link.ts`](src/lib/app-bridge/card-link.ts),
    2 Dec 2026), behind the app's MCP tool `card_update_link`: the durable card-update link
    of a Stripe course installment plan (`C-<id>` or a bare id), the very link "⧉ Copy card
    link" on `/admin/courses/future-revenue` copies (see "Failed installments" below), so
    Claude can put it in a support reply. Same rule for which plans get one as the page
    (`offersCardLink` in `installment-forecast.ts`: a live Stripe plan, row `paid`, charges
    left); PayPal plans, one-off orders, the monthly live pass and closed plans are refused
    in words. **Read-only**: it signs our URL and makes no Stripe object (the page is minted on
    the buyer's click). Logged as `app.card_link` with the connection as `actor`.

  - `courseBuyers` ([`src/lib/app-bridge/buyers.ts`](src/lib/app-bridge/buyers.ts), 6 Dec
    2026), behind the app's MCP tool `list_course_buyers`: who bought a course (a product slug),
    by first and last name as typed at checkout (`tidyName`), with address and order number,
    one line per address, earliest first. Orders of the product itself, not bumps; an order
    refunded in full is left out unless `includeRefunded`. **Read-only**; logged as
    `app.course_buyers` with the connection as `actor`.

  - `appleOrder` and `appleRefund` ([`src/lib/app-bridge/apple.ts`](src/lib/app-bridge/apple.ts),
    30 Nov 2026): a course or a live pass bought **in the iPhone app through Apple In-App
    Purchase**, recorded here as an ordinary paid order. The app's API verifies the transaction
    with Apple before it calls; the site trusts the binding and never talks to Apple. The work
    is [`apple-order.ts`](src/lib/courses/apple-order.ts), modelled on the free live pass: a
    `course_registrations` row with **`provider 'apple'`**, `source_variant 'app-ios'`, full
    payment, no bumps, payment intent **`apple-<transaction id>`**, then the same paid side
    effects (`pushPaidCourseRegistrationToDrip`, `notifyCourseOrder`), so Drip, the buyer's
    mail, the SD-ORDER, a pass's dates, the certification window, the reports and the app's own
    sync follow by themselves. Rules (pure, in
    [`apple-order-rules.ts`](src/lib/courses/apple-order-rules.ts), tested by `npm test`):
    - **Thirteen slugs only** (`APPLE_ORDER_SLUGS`): `svh-12week`, `cc-cert`, `cc-bundle`,
      `grief-course`, `forgiveness-course`, `asj`, `mmj`, `inner-child`, `album-empowering-you`
      and the four `live-pass-<n>m`; plus, from the app's store build 1.0.3, a ticket for one
      Saturday Sangha, `sangha-<the app's session id>` (not a fixed list: one Apple product
      serves every date, see "The Saturday Sangha" below). No extension add-on, no bumps, no
      plans, no monthly.
      `cc-cert` is stored with `activate_choice 'now'` and `cc-bundle` with `'wait'`, the
      values the web form posts for a buyer who chooses nothing; `asj` has no language choice
      (English).
    - **The amount is what the buyer paid Apple**, tax included, in the storefront's currency.
      It holds Apple's commission and the local tax, and the money reports read it like any
      order's amount. **A Sandbox purchase is an order at 0** (`source_variant
      'app-ios-sandbox'`), whatever amount was sent; it still opens the course.
    - **One order per transaction, ever**: the `events` row `apple-order-<transaction id>` is
      claimed first and a repeat answers the first order (`repeated: true`). A failure releases
      the claim; a claim left by a call that died is taken over after two minutes.
    - **Never refundable from the site.** `isRefundable` is false for `provider 'apple'`, so
      neither the admin's Refund forms nor Claude's `refund_order` can touch it, and the order
      page says so where the form would be: Apple refunds its own sales. When Apple has, the
      app calls `appleRefund` with the transaction id, which marks the order refunded in full
      (`markCourseRegistrationRefunded`, claim `apple-refund-<transaction id>`); an unknown
      transaction answers `not-found`. The app then takes the course away by its own sync.
    - Orders list, order page and SD-ORDER read **"Apple (in-app purchase)"**
      (`APPLE_GATEWAY_LABEL` in `payments/provider.ts`). No Quaderno invoice exists for these
      orders and no gateway link; the Stripe and PayPal reconciles filter on their own
      provider and leave them alone.
    - **Deploy order: this site first**, like every `AppBridge` method.

  - `certSubmissions`, `certSubmission`, `certEmailPreview`, `certNote`, `certRespond`,
    `certCertify`, `certSetStatus` ([`src/lib/app-bridge/certification.ts`](src/lib/app-bridge/certification.ts),
    8 Dec 2026), behind the app's MCP tools `cert_*`, so Claude and Jacob's certification
    review page (a private claude.ai artifact: transcript, his notes, a feedback draft, a
    framework that grows per review) read and answer submissions without the admin open.
    Every change is the admin page's own function (`respondToApplication`,
    `certifyApplication`, `setApplicationStatus` in `certification/actions.ts`). What this
    door adds (pure, in [`certification-rules.ts`](src/lib/app-bridge/certification-rules.ts),
    `npm test`): **a typed confirmation on what a student sees**, `RESPOND <id> <address>
    WITH EMAIL | NO EMAIL` and `CERTIFY <id> <address> WITH EMAIL | NO EMAIL`, worked out
    here from the row, any other words change nothing; `certEmailPreview` returns the outcome
    email for the words as it will arrive, with both confirmations; **a repeat within three
    minutes is the same write** (`repeated: true`, nothing mailed again; saved without the
    email and then asked with it is not a repeat). `certCertify` takes the certificate's
    bytes (the page draws the PDF with the site's own maker) and calls the app back through
    `APP_ADMIN` (app → site → app). A submission already certified is refused a response or a
    set-aside: the certification is taken back on the admin page, with a reason. Notes log
    as `app.cert.note`; the rest logs as the admin's own events with actor `app:<connection>`.

  - `deleteContact` ([`src/lib/app-bridge/delete-contact.ts`](src/lib/app-bridge/delete-contact.ts),
    12 Dec 2026), behind the app's MCP tool `delete_contact`, so Claude carries out a "please
    delete me" request instead of Jacob removing the record by hand: the `contacts` row, its
    `contact_tags`, its **unsent** `broadcast_recipients` rows and its topic opt-outs go; the
    address goes on (or stays on) `email_suppressions` with reason **`deleted`** (an earlier
    reason is kept), so no import, sync or sign-up mails it again (the Songdeck opt-in only lifts
    `unsubscribe`). Orders, seats, bookings, parcels, intakes, certification submissions and the
    send history stay (counted in the answer as `kept`). **Without `confirm` it is a dry run**;
    it applies only with `DELETE CONTACT <email>`. Logged as `app.contact.deleted` (what was
    removed, never what the row held). Tested by `npm test` (`tests/delete-contact.test.mjs`).
    **Deploy order: this site first.**

  The app never writes a site table itself, so anything else it should change here goes
  through a method on this entrypoint. **Deploy order: this site first**; the app's binding
  fails until `AppBridge` has the method.
- A revoke is permanent in the app: no order, Drip tag or sync brings that course back —
  adding it again by hand does. Revoking never refunds. Drip tags no longer switch courses
  on or off; the app reads them once, at a member's first sign-in.

## Certification — the form, the review, the emails (November 2026)

The whole certification process is on the site and in the member app; the Google Form and
its sheet are retired. Logic in [`src/lib/certification/`](src/lib/certification/), table
`cert_applications` (migration 0100).

- **The form**: `/certification/apply` ([`apply.astro`](src/pages/certification/apply.astro),
  no JavaScript, posts to itself). The app's "Submit for certification" button opens it with
  `?email=&first_name=&last_name=`. Same questions as the Google Form: name, address, "joined
  all classes", the session video (the Dropbox upload link **or** a YouTube link; one of the
  two is required), course feedback, testimonial, comments. The window is the site's own
  (`certWindowForEmail`): a closed window or the CEEE cohort's "no right" is refused with the
  way to the live pass extension; an address the site does not know is let through and shown
  as such in the admin. A honeypot field; the same address twice in ten minutes is one
  submission.
- **On sending** (`submitCertApplication` in `actions.ts`): the row, **"Your submission is
  in"** to the student, **SD-CERT** to `jacob@songdance.co` (`CERT_NOTIFICATIONS_TO`
  overrides; its reply-to is the student), and the app is told `submitted`.
- **The admin**: **`/admin/certification`** (tabs waiting / response sent / certified / set
  aside / all, search, "Add someone by hand", the import) and **`/admin/certification/<id>`**
  (the video embedded when it is YouTube, the answers, the window, what the app holds, your
  note, and the review). Two outcomes, each with a tick-box for its email:
  **Certify** (day, certificate, feedback: the app's own `certify` + `addCertificate`, then the
  row `certified`, then **"Congratulations, you are certified"**) and **Send a response**
  (the row `response` with Jacob's words, the app told, **"Your certification: please see my
  response"**, which carries the words and the form link filled in). A new attempt is a new
  row. "Without an email": back to waiting, set aside, delete. Everything posts to
  [`/api/admin/certification`](src/pages/api/admin/certification.ts).
- **The certificate is made on the page** ([`src/lib/certificate/`](src/lib/certificate/),
  `CertificateMaker.astro`, November 2026): the Certify form (and "Add / Replace the
  certificate" on someone already certified) offers **Completion**, **Achievement**, **Excellence**,
  "Upload a file" or (when certifying) "None for now". They are the three certificates of the
  Class 6 manual: Completion for walking the path (nothing submitted), **Achievement for a
  certification session that shows they can hold one** (the usual outcome of a review, added
  8 Dec 2026 with Excellence's layout and its own words and seal), Excellence rarely. The
  templates are Jacob's certificate maker redrawn as one SVG ([`svg.ts`](src/lib/certificate/svg.ts): every position measured
  from that maker's layout and compared with it pixel for pixel; fonts, rings, wordmark and
  signature in the generated `assets.ts`); English only. The name, the date on it and the
  class year can be typed over; the preview is the drawing itself, and "Open the PDF"
  shows the file. On submit the browser draws it at 300 dpi and wraps the picture in a
  one-page A4 PDF ([`pdf.ts`](src/lib/certificate/pdf.ts), no library; the page is a picture,
  so its text cannot be selected), puts it in the form's `certificate` field
  ([`certificate-maker.ts`](src/lib/client/certificate-maker.ts)) and the server handles it
  like any chosen file. **It goes two places**: into the app (`addCertificate`) and, when the
  email is ticked, **attached to "Congratulations, you are certified"** (`sendEmail`'s
  `attachments`); "Send the outcome email again" attaches whatever certificate the app holds.
- **Certified stays the app's record** (`app_certified`): the review page reads it live, so a
  certification made by Claude shows here too, and the list names anyone certified in the
  app with no row ("Add a record"). The site never writes an `app_` table.
- **The app follows** ([`app-sync.ts`](src/lib/certification/app-sync.ts)): after every change
  the app is told what the person's newest not-set-aside row says (`APP_ADMIN.certApplication`:
  `submitted` / `response` with the words / `none`), derived from the rows so it converges. A
  call the app did not take marks the rows `app_sync_pending`; the hourly cron retries
  (`retryCertAppSync`) and the page has "Try now". **Deploy order: the app first** (its
  `certApplication` + `certifiedList` and migration `app_0038`); before that the form still
  saves and mails, and the status waits.
- **The Google Sheet** ([`import.ts`](src/lib/certification/import.ts), pure): pasted from
  the sheet or its CSV, columns found by header (Dutch "Tijdstempel" included, times read on
  Brussels' clock), the unnamed first column becomes the admin note, a row without an
  address is left out and named. A row arrives `certified` when the app has the address
  certified, `submitted` when sent in the last 90 days, else `archived` ("outcome not
  recorded"). Never an email; `import_key` makes a second import add nothing.
- **Emails** ([`emails.ts`](src/lib/certification/emails.ts), transactional, previewed on
  `/admin/emails` → "Certification"; tracked as `cert_received` / `cert_certified` /
  `cert_response`). Jacob's words are laid out by `renderFeedback`, the same reader as the
  editor's preview. A failed send never undoes a change: the row says whether the email went
  (`received_email_at` / `outcome_email_at`) and the page offers to send it again.

## Calendar sync — workshops here, Q&As in the app

**Settings → Calendar sync** (and the header "Calendar sync" button, both
`/api/admin/workshops/calendar-sync`) reads the connected Google Calendar.
`SYNC_MAPPINGS` in [`calendar-sync.ts`](src/lib/workshops/calendar-sync.ts) turns
"SVH Workshop" / "SVH Masterclass" events into published workshops here, as
always. Since October 2026 the same press also hands **"SVH Q&A"** events to the
member app (`syncAppSessions`, through `APP_ADMIN` → `calendarSessionTitles` /
`calendarSessions`), which makes each one Jacob's live Q&A there with the Zoom
link the event carries — `meetingOf` in
[`google-calendar.ts`](src/lib/workshops/google-calendar.ts) reads it from Zoom's
Calendar add-on (conferenceData) or a link pasted into the location or the
description, with the passcode. **What an "SVH Q&A" becomes (preset, title, host)
is decided in the app** (`lib/calendar-sessions.ts`); the site asks the app which
titles to look for and never writes an `app_` table. The app keeps one session per
calendar event, follows a time or link changed on the calendar, keeps edits made
in the app, and never cancels on its own: an event deleted from the calendar is
listed after the sync ("no longer on the calendar") for Jacob to cancel in the
app. Read 120 days ahead (`APP_SESSION_HORIZON_DAYS`), so one weekly repeating
event works. Deploy order: the app first (an older app answers "not deployed
yet" and the workshops sync as before).

**A session's time follows its calendar event** (22 Dec 2026, [`time-change.ts`](src/lib/workshops/time-change.ts)):
the sync used to skip every event it knew, so a masterclass moved in Google Calendar kept its
old hour on the site. Now a live session still ahead takes the event's new start and end (nothing
else of it), and the flash names how many moved. **A move emails nobody.** On
`/admin/workshops/<id>`, "Tell everyone about the new time" sends **"A new time for the …"**
(`timeChangedEmail`, transactional, previewed on `/admin/emails`): the new time on each person's
clock, their own link to another date (`/workshop/success?t=…#ws-change`, which opens the list),
and that they get the replay either way. One email per person per new time (claim
`time_changed:<start>`), through the reminders' flush; whoever registered after the move is left
out. A start changed by hand in Details is noted the same way (event `workshop.time_changed`).

## Private sessions — booked from "Boekingen" on the calendar (November 2026)

`/sessions` sells one-to-one sessions with Jacob on Zoom. Logic in
[`src/lib/sessions/`](src/lib/sessions/), table `session_bookings` (migration 0097),
admin on **`/admin/sessions`** (settings, Google/Zoom state, the free moments of the
next 14 days, every booking).

- **Free moments come from Jacob's Google Calendar** (the one connected under Settings →
  Calendar sync): every event titled **"Boekingen"** (the title is a setting) is a window,
  cut into sessions of the set length with a buffer between ([`slots.ts`](src/lib/sessions/slots.ts),
  pure). Overlapping windows merge; any other event that shows him **busy** blocks what it
  touches, buffer included (all-day events only when set to Busy; declined events and our
  own entry for a session being moved don't count); so do bookings held or made on the site
  (the database is the truth for those). A blocked moment resumes on the first quarter hour
  after the blocker. Only what lies **inside** a window blocks it: an appointment that ends
  where the window starts (or starts where it ends) does not reach in through its buffer
  (11 Dec 2026: a meeting 13:00–14:00 before a 14:00–16:00 window offered only 14:15). Minimum notice and horizon are settings. The page shows the moments on
  the visitor's own clock ([`session-picker.ts`](src/lib/client/session-picker.ts), shared
  with the move picker); styles are global in `src/styles/sessions.css` because the picker
  writes its buttons with innerHTML.
- **Closed until a price is set.** Every setting lives in `workshop_config` (`sessions_*`,
  [`config.ts`](src/lib/sessions/config.ts)): price (EUR; 0 = closed, the page says "opens
  soon"), length (60), buffer (15), notice (24h), horizon (60d), the window title, the
  standard Zoom link + passcode, and until how many hours before the client may move it (24).
  Other currencies follow the EUR price with the album ratios ([`price.ts`](src/lib/sessions/price.ts)).
- **One moment, one booking — atomically.** The checkout re-reads the calendar, then
  `createHold` takes the moment in one `INSERT … SELECT … WHERE NOT EXISTS (overlap)` — two
  buyers can't both get it. A hold lasts 35 minutes; the Stripe page closes after 30
  (`expires_at`, a new option on `createCheckoutSession`) and offers only methods that settle
  at once (no SEPA/Sofort). Backing out (`cancel_url` = `/sessions?release=<token>`) frees it
  at once; a second try by the same address releases their own unpaid hold. A payment that
  lands after the hold lapsed (rare, PayPal) still books it when the moment is free, else the
  row goes to **`conflict`**: the buyer is told we'll find another time or refund, Jacob gets an
  SD-SESSION mail.
- **The payment rides the course machinery** as product slug **`individual-session`**
  (`course_registrations`, full payment, Stripe + PayPal), so webhooks, the PayPal return,
  reconciles, admin mark-paid, SD-ORDER, Drip (`prod_Session`, event `Completed individual
  session booking`) and Meta all work unchanged. `courseDripTags` returns its own tag (never
  the cert tags). The member app maps the slug to nothing.
- **On payment** `notifyCourseOrder` runs `confirmSessionBooking` ([`confirm.ts`](src/lib/sessions/confirm.ts))
  before the SD-ORDER (which then lists the session's time, Zoom link and calendar state):
  the moment becomes `booked`; the meeting is **a Zoom meeting of its own** via a Zoom
  Server-to-Server OAuth app ([`zoom.ts`](src/lib/sessions/zoom.ts); secrets `ZOOM_ACCOUNT_ID`,
  `ZOOM_CLIENT_ID`, `ZOOM_CLIENT_SECRET`, optional `ZOOM_USER`), else the Zoom link pasted on
  its "Boekingen" event (saved at checkout), else the standard link; the session is
  **written into the calendar** as "Sessie — <name>" (opaque, tagged with the booking id); the
  client gets the confirmation (claimed once in `events`, `session-confirmed-<id>`).
- **Calendar writing needs `calendar.events`.** `GOOGLE_SCOPE` asks for it since this change;
  a connection made before is read-only until Settings → Calendar sync → Re-connect. Until
  then bookings work and the booking/admin page say "not written" (button: write it again).
  `getAccessToken(cfg, scope)` asks a service account for the scope per token.
- **The client's page** `/sessions/booking?t=<id>.<sig>` ([`link.ts`](src/lib/sessions/link.ts),
  HMAC over `ADMIN_SESSION_SECRET`, domain `sd-session:`) is in every email and is the payment
  return (`?welcome=1` waits and refreshes until the webhook confirmed). It shows the time on
  their clock, the Zoom link, Google/ICS (`/api/sessions/ics`, stable UID) and, until the move
  window closes, a picker to **move** it (`/api/sessions/reschedule` → `moveSession` in
  [`actions.ts`](src/lib/sessions/actions.ts): atomic move, Zoom meeting moved, calendar entry
  patched, "Your session has moved" + SD-SESSION to Jacob).
- **Emails** ([`emails.ts`](src/lib/sessions/emails.ts), transactional, previewed on
  `/admin/emails` → "Private sessions"): booked, the day before (skipped when booked less
  than a day ahead), an hour before (with the Join button), moved, cancelled, conflict.
- **The 5-minute cron** ([`cron.ts`](src/lib/sessions/cron.ts)): confirms a paid booking
  still only held, re-sends a missing confirmation, sends the reminders (CAS on their columns),
  cancels the session of an order **refunded in full** (Zoom + calendar, no mail), expires
  lapsed holds. Exits on one query while the table is empty.
- **Admin** can cancel (frees the moment, deletes the Zoom meeting and the calendar entry,
  optional mail with a line of their own — **never refunds**: that stays on the order page),
  set a Zoom link by hand, and write the calendar entry again.
- **Jacob's settings** (migration 0098, November 2026): **€175, 50 minutes, 10 minutes
  between**, so a window is cut on the hour. Still editable on `/admin/sessions`.
- **The page's words** (17 Nov 2026, Jacob's copy revision): the offer is called **"private
  session"** everywhere a client or the admin reads it (page, emails, booking page, Stripe
  line, order labels); the slug `individual-session`, the Drip tag and the Drip event
  `Completed individual session booking` keep their names. The page has "How fifty minutes
  usually go" (four beats; the number word follows the length setting), "You might come
  with", "With Jacob" and FAQs for no sound / intense / how many sessions. **Recording**
  (Jacob, same day): every session is recorded unless the client would rather not (they say
  so in the note or at the start), and the recording goes to whoever asks for it afterwards —
  so the Zoom meeting is made with `auto_recording: 'cloud'` (an account that refuses it gets
  the meeting with Jacob's own Zoom default, `zoom.ts`), the FAQ says so, and the booking
  email carries one line about it. The Zoom FAQ says the client and Jacob switch on
  "original sound" together at the start. Still left out: a cancellation FAQ (no policy in
  the terms yet) and a testimonial.
- **Discount links** (17 Nov 2026, Jacob): `/sessions?discount=N` (or `?adiscount=N`, which
  wins when both are set), **N from 1 to 100** — unlike the course links, the public
  `?discount` goes all the way to 100 here, as asked. `clampSessionDiscount` /
  `sessionDiscountFrom` / `sessionDiscountedCents` in [`price.ts`](src/lib/sessions/price.ts)
  serve the page and the checkout alike (rounded down to whole units, so the percent is
  never under-delivered: €175 at 50% → €87). The page strikes the list price through and
  says the percent; the checkout re-derives it from the posted percent and records it in
  the Stripe metadata and the checkout events. **100 = complimentary**: no payment page —
  `/api/sessions/checkout` takes the hold, writes the order at 0 (`source_variant
  'free-comp'`, intent `free-100-<id>`), runs Drip and `notifyCourseOrder` (which books it:
  Zoom, calendar, the client's email, SD-ORDER) and sends them to their booking page; a
  step that fails after the order is paid is logged (`session.free.*`) and left to the
  5-minute cron, never undone. Backing out of a payment page keeps the discount on the way
  back (`cancel_url` carries it).
- **Setting up Zoom, Cloudflare and Google from a browser**: the step-by-step brief for a
  Claude in Chrome session is [`docs/sessions-setup-chrome.md`](docs/sessions-setup-chrome.md)
  (Zoom Server-to-Server app with `meeting:write|update|delete:meeting:admin`, the four
  `ZOOM_*` worker secrets as type Secret, `ZOOM_USER = jacob@songdance.co`, Google
  Re-connect). Set `ZOOM_USER`: an account-level app's "me" is not reliably the host.
- **Preview caveat**: migration 0097 runs on merge; before it, `/sessions` renders (holds
  fail) and `/admin/sessions` says the table is missing.

## The Forgiveness Course — self-paced since the live run of December 2026

**Self-paced, €119, the course alone** (Jacob, 30 Dec 2026, on a card that also offered €133
with a month of live pass and €99): `/courses/forgiveness` sells four recorded classes with
Daniela Hess and Jacob, always open, no closing date. One file holds the facts,
[`src/lib/courses/forgiveness.ts`](src/lib/courses/forgiveness.ts): the price per currency
(`FORGIVENESS_PRICE`), the classes with the length of their edited recordings and their music
(`FORGIVENESS_CLASSES`, read by the page's "What you receive" (`FCInside`), the thank-you page
and the welcome email; change a length there when a video is replaced). What each class holds
(`FCClasses`) follows the class notes in the app, as taught. `tests/forgiveness-self-paced.test.mjs`
keeps live wording ("Zoom", "replays", dates) off the page and out of the email. Migration 0121
takes the dates off the `/events` card. The iPhone sells it at Apple's own price step: keep the
two close (songdance-app `docs/store/in-app-purchases.md`).

It was first held live: **Sun 6, Wed 9, Sun 13 and Wed 16 December 2026, 19:00–21:00 Brussels
time**, €147. The dates (`FORGIVENESS_SESSIONS`) are kept for the ads report only. What follows
was written for that run; the checkout, the form and the motion are as they were.

- **Checkout**: `/api/courses/forgiveness-checkout` — the Grief Course's checkout (full
  payment, Stripe + PayPal, company/VAT, `?discount=` / `?adiscount=`) plus the **ASJ and
  Grief order bumps** of `bumps.ts`, charged as their own line items and recorded in the
  row's `bumps` JSON (tags via `courseDripTags`, the app opens them via its
  `BUMP_SLUG_TO_PRODUCT`). `/api/courses/bump-offers` hides a bump the address already owns
  (Drip tags, fails open).
- **Where buyers go: the member app.** A paid row opens the course `forgiveness-course` in
  the CiRCLE: four lessons, each a video with its notes, the notes as a PDF and the music.
- **Confirmation**: Drip never had a welcome for this course, so the site confirms it from
  the first order with no handover switch (`SITE_ONLY_CONFIRMATIONS` in
  `emails/confirmation.ts`, words in `confirmation-emails.ts`, previewed on
  `/admin/emails/courses`); the hourly sweep retries a failed send.
- **Promotion**: a "Now self-paced" ribbon on its `/courses` card and the price in the
  menu (`MarketingProduct` `forgiveness`). The homepage's hero announcement and its
  `ForgivenessBand` left the homepage on 19 Dec 2026, after the last session (see "The
  homepage" below; the band's file is kept, unused). Migrations 0092 + 0094 put the `/events` grid card back with its dates;
  0093 seeds the launch broadcast as a draft (site list minus `in-drip`); its Drip twin is
  `docs/emails/forgiveness-course-launch.drip.html` (Drip draft broadcast 859731837).
  0095 seeds its replacement, **"Forgiveness is a paradox"** (November 2026, subject "You
  can't decide to forgive"; site list minus `in-drip` and `prod_forgiveness`), from
  `docs/emails/forgiveness-paradox.broadcast.html` + `.txt`: three paradoxes, forgiveness
  *with* the body through the voice, Daniela, the four sessions ("sessions", never "evenings": many readers are in the US, where 19:00 Brussels is the afternoon or morning); its checkout links carry
  `{{ subscriber.email | url_encode }}` so the form arrives filled in. Send one of the two
  site drafts, never both. The registration box on the page reads "Whatever you’re carrying,
  you’re welcome here." (28 Nov 2026, Jacob: "Not ready to forgive? Come anyway." read as a
  shrug, not a welcome).
- **Who it is for** (November 2026, Jacob's notes): mostly women of 40–62 carrying a soul
  wound (rejection, abandonment, betrayal, humiliation, injustice; a life she feels trapped in;
  needs never met). The page's **Two doors in** (`FCDoors.astro`, after "Forgiveness is for
  you if…") gives concrete situations, second person: door one = someone hurt you (class two),
  door two = you did something, or didn't (class three). Class 4 is **Living with
  forgiveness** — the page no longer names "forgiving separation" anywhere.
- **The run-up sequence** (six site broadcasts, all excluding `in-drip` and
  `prod_forgiveness`, so buyers drop out of every later one): **#17 "Forgiveness is a
  paradox"** first (its third paradox is "Forgiveness isn't a finish line" since migration
  0096; no separation), then #18 (17 Nov), #19 (22 Nov), #20 (29 Nov), #21 (3 Dec), #22
  (6 Dec, the day it starts). **#18–#22 are designed `html` emails in the paradox email's
  look** (hero, Spectral headline with one Cormorant word in ember, a night band, a plum
  offer box), each on one idea: the conversation you never had ("no rebuttals in a tone") ·
  the one you can't forgive is you (the inner court) · four sentences your body already
  knows (ho'oponopono said → sounded, the schedule) · five good reasons not to come · today
  we begin (the hour in four cities, what to bring). Their source is
  [`docs/emails/forgiveness-runup/build.mjs`](docs/emails/forgiveness-runup/build.mjs): edit
  the words there, run it, and save the generated `.html` + `.txt` into the draft
  (`broadcast_save`, format html, with `bodyText`: the automatic text part of an html
  broadcast would include its `<style>` block). Every link carries `{{prefill}}`. The launch
  draft (#16) is not sent.
- **Motion on the page** (November 2026, [`FCMotion.astro`](src/components/forgiveness/FCMotion.astro)
  + the "Motion" block at the end of `forgiveness.css`): sections fade up as they are
  reached, the hero's lines arrive in turn with a slow ripple around the mark, the mantra
  lights up phrase by phrase over three drifting sine lines, a line draws through the three
  steps, the lyric arrives in two halves, FAQ answers ease open, and the schedule carries a
  server-rendered countdown ("We begin in N days"). The script only marks what is still
  below the fold when it starts, hands each element back to its own styles after it has
  arrived, and does nothing with "reduce motion" on or without JavaScript. A new section
  joins by adding its selector to `TARGETS`; a one-off sequence takes `data-fc-on` and
  styles on `.is-on`.
- Registrants: `/admin/courses/forgiveness-course`.
- **The form works without its script** (10 Dec 2026, after a Belgian buyer's "Continue to
  payment did nothing" on 9 Dec): on Safari before 14 (iPhones and iPads stuck on iOS 12–13) the
  form's first render threw on `Element.replaceChildren`, its submit handler was never attached,
  and the browser's own submit reloaded the page, which refilled itself from `?email=`. No order
  row, no event. Now `FCRegister` attaches its submit handler before any set-up (and no longer
  uses `replaceChildren` or `requestSubmit`), and the form carries `method="post"` to the
  checkout, which also takes a browser form post and answers with a 303: to the payment page, or
  back to `#register` with `?checkout_error=<code>` (a code, never words;
  [`checkout-form.ts`](src/lib/courses/checkout-form.ts)). The country field reads a name typed
  or autofilled in any language (`findCountryByName` in `countries.ts`: "België", "Belgique").
  Every refused checkout is logged as **`course.checkout.refused`** (reason, address, browser);
  before, a 400 left no trace. The other checkout forms are covered site-wide: see "Older
  browsers" below.
- **Its ads, and the Forgiveness box** (17 Nov 2026): a Meta campaign with **"Forgiveness"** in
  its name (`isForgivenessCampaign` in [`campaigns.ts`](src/lib/ads/campaigns.ts)) is the course's.
  Its money stays in **total** ad spend and blended ROAS (the course's sales are in the revenue)
  but is charged to **no** workshop or masterclass seat: it is never prospecting / retargeting /
  `general`, never in a cost per registration or a session's cost (both `computeStats` and
  `computeWorkshopPerformance` set it aside as `forgivenessAdSpendEurMinor` /
  `forgivenessSpendEurMinor`; the headline spend lines say "· €N Forgiveness"). It is measured on
  its own in the **Forgiveness box at the top of `/admin/stats` and `/ads`**
  ([`forgiveness-report.ts`](src/lib/ads/forgiveness-report.ts) +
  [`ForgivenessBox.astro`](src/components/admin/ForgivenessBox.astro)): sales (free places and full
  refunds apart), revenue net of VAT with the bumps, ad spend (prospecting · retargeting), profit,
  ROAS, cost per sale, what it still needs for 2×, today / last 7 days / the page's period, a
  running revenue-vs-spend line, and the campaigns. The main figures are the **whole run**
  whatever period the page shows. ROAS counts every sale of the course, ads or not — no order says
  where its buyer came from. The box showed while the live run was on sale; since then it shows only on a period
  that saw the course sell or spend (its whole-run figures then include the self-paced sales). Keep the word in the campaign name or the spend lands on the workshops.
  **New vs returning customers** (24 Nov 2026, [`course-buyers.ts`](src/lib/ads/course-buyers.ts), shared with the SD-REPORT):
  the box splits the sales, with revenue each, ad spend per new customer and a "New · ret." column
  on the period rows. Returning = before this order the address had a paid order on the site (course,
  pass, album, session, a paid workshop / masterclass seat, a retreat) **or** holds a product tag
  (`prod_…`, `prodG_…`, `client`, `klant`; never a `…_free` one) in Drip or on the contact list that
  none of their own site orders explains (bought before the site took payments). New customers are
  also told apart by whether the email list knew them a day or more before. Drip is asked once per
  order and kept in `events` (`course-buyer-drip-<order id>`); an order Drip did not answer for
  is read on the rest and the box says so. Free seats and free places make nobody a customer.

## Forgiveness prayer lead magnet — offline, kept for later

`/forgiveness-for-you` (five questions → a personalised prayer, emailed, Drip tag
`m26_Forgiveness`) is **offline since October 2026**, with every file kept:
the page, `src/components/forgiveness-magnet/ThreeLayersWalk.jsx`,
`src/lib/forgiveness-prayer.ts`, `/api/forgiveness-prayer` (Claude) and
`/api/forgiveness-deliver` (Resend + Drip). The switch is
`FORGIVENESS_FOR_YOU_ONLINE` in [`src/lib/forgiveness-offline.ts`](src/lib/forgiveness-offline.ts):
while false, a signed-in admin still sees the page (with an "Offline" banner)
and can run it end to end; everyone else gets a 302 to `/courses/forgiveness`
and both APIs answer 404. Set it to true to bring it back.

## Navigation — one menu, three renderings

The site menu has a single source of truth: [`src/data/nav.ts`](src/data/nav.ts)
(the Courses table-of-contents + top-level links + CTA). It feeds three places,
which must stay in sync — edit the data, not the markup:

- **Main header** (`src/components/Nav.astro`, used via `SiteLayout`): desktop
  Courses dropdown + a mobile drawer that renders the full structured menu.
- **Bespoke landing pages** carry their own minimal header (e.g. `WENav`,
  `MCNav`, retreat navs) with no site nav. Each of those navs renders a
  `data-sm-trigger` menu button **and** `<SiteMenu />`
  (`src/components/SiteMenu.astro`) — a slide-in panel with the same menu, on
  desktop and mobile. **Any new landing nav must do the same** so the menu is
  always reachable. `SiteMenu` is placed *after* `</nav>` (outside the nav's
  backdrop-filter, or its `position:fixed` panel would be trapped); the trigger
  uses `color: inherit` so it reads on light and dark headers alike.

Course price labels in the menu carry `data-sd-price` so `PriceSync` localizes
the currency (workshop ticket + masterclass only).

## "Find out more" cards — one offer shows once (December 2026)

[`DiscoverMore.astro`](src/components/DiscoverMore.astro) closes most course and retreat pages
with three cards: one course (server-rendered, the first of its list that is not the page
itself) and up to two events from `/api/events.json`. The calendar also lists the always-on
offers as events ("Somatic Vocal Healing Session" is the workshop, at `/workshop`), so under
the India retreat page, whose own event is first on the calendar, the workshop stood twice
(Jacob, 18 Dec 2026). Now an event that leads to the page of a card already standing there is
left out and the next event takes its slot. Two links are one page by `pagePath`
([`src/data/moved-urls.ts`](src/data/moved-urls.ts), which also holds the worker's
`MOVED_URLS`, so "/masterclass" is "/courses/masterclass"). A calendar row for a page a course
card already covers needs nothing more than its real `href`.

## The Instagram bio's link page — /links (December 2026)

`songdance.co/links` (also `/bio`, `/link`) is the page Songdance's Instagram bio points to
(Jacob, 18 Dec 2026: "a small link page ... And then you can update it yourself"). **The list
in [`src/data/links.ts`](src/data/links.ts) is the page**: edit its entries and nothing else.
`featured` ones are large cards at the top (plum, then night), the rest rows with a square
picture; `showFrom` / `showUntil` (UTC) put a dated offer up and take it down by themselves
(`currentBioLinks`), `at` prints a time on the reader's clock with its city (`formatInTz`),
`imagePosition` / `imageRatio` fix a crop. The page renders per request (5-minute cache).
Its letter form posts to `/api/newsletter` with source `instagram` (tags `Newsletter` +
`Instagram`). Tested by `npm test` (`tests/links.test.mjs`: every entry complete, each
picture in `public/` present, no "release" / "letting go"). No click counting.

**The member app on it, and `songdance.co/app`** (Jacob, 22 Dec 2026: a link to the app that
"depending on the device visiting shows the right link to the right store", to refer to in
posts). An entry with `app: true` is drawn as its own card with the store of the phone in the
hand (App Store on an iPhone, Google Play on Android, both and the web on a computer; the page
sends `Vary: User-Agent`). **`/app`** ([`app.astro`](src/pages/app.astro)) is the short address:
a phone gets a 302 to its store, anything else a small page with both stores and
circle.songdance.co; an iPad that calls itself a Mac is sent on in the browser by its touch
screen. The store addresses and the device rule are one file,
[`src/lib/app-stores.ts`](src/lib/app-stores.ts) (App Store id from the app's `eas.json`
`ascAppId`, Play package `co.songdance.app`).

## The homepage — a little different on each visit, and what's on (December 2026)

Jacob, 19 Dec 2026: "It's always the same, it's always static ... each time people land on the
homepage it's a bit different. It's also more right away displaying what's going on, like the
upcoming CEEE session or an upcoming event or the workshop." The page is still **statically
built**, so all of it happens in the browser.

- **What's on** ([`HomeNow.astro`](src/components/HomeNow.astro), second on the page, and the
  line over the hero's headline): filled from **`/api/now.json`**
  ([`src/pages/api/now.json.ts`](src/pages/api/now.json.ts), 2-minute cache), which gathers
  up to four things and says nothing about how they look. The choice is pure,
  [`src/lib/home/now-rules.ts`](src/lib/home/now-rules.ts) (`assembleNow`, `npm test`):
  the **featured entries of the Instagram link page** ([`src/data/links.ts`](src/data/links.ts);
  one with `at` is a session with an hour, one without is a feature such as the India
  retreat), the **soonest live workshop** and the **soonest masterclass** (D1), the **next
  Saturday Sangha** (the member app), and any **retreat on the calendar** that no link
  already leads to (one page shows once, by `pagePath`). Timed things first, soonest on top;
  the first is the plum card with its picture, the rest are rows. **So a dated thing reaches
  the homepage by adding it to `links.ts` as `featured`** (its `thumb` is the square picture
  of its row), and leaves by itself at `showUntil`. Each source fails on its own: with
  nothing to show, or no JavaScript, the section and the hero line stay hidden.
- **Times are the visitor's** (`formatInTz`, the year left out), and each thing says how near
  it is (`nearness`: Live now, Today, Tonight, Tomorrow, In N days up to three weeks). "Live
  now" runs from ten minutes before the start to the end; the section repaints every minute
  and drops what has ended. The hero line turns to the next of the first three every seven
  seconds on a wide screen, a slow fade; on a phone and with "reduce motion" it stays on the
  first.
- **Per visit** (inline scripts, decided before the first paint, the last choice kept in
  `localStorage` so the same one never comes twice in a row): the **hero's headline** (six,
  each with the italic word under the ember stroke), the **hero's two photographs** (four
  pairs, real photographs of people sounding, `pictures` in `Hero.astro`; the imgs carry no
  `src` until the script sets one, a `<noscript>` holds the default pair), the **two lyric
  lines** (`LyricBreak`'s `pool`, five copy-book lines each) and **one participant's voice**
  ([`HomeVoice.astro`](src/components/HomeVoice.astro), from
  [`src/data/voices.ts`](src/data/voices.ts), which `/reviews` reads too: quotes are never
  reworded, and a new one needs the person's consent). These scripts are ES5 on purpose.
- **Taken out**: the Forgiveness announcement in the hero and `ForgivenessBand` (both hidden
  by script since the course's last session), and the "What's happening next" strip at the
  foot (`Upcoming.astro`, deleted: "What's on" near the top replaces it).
- The page's fixed dark moments stay where they were: the plum feature card among the
  offerings and the night retreat band.

## Countries — one complete list, or people can't register

Every country picker, shipping-country picker and **phone dial-code** selector
on the site reads [`src/lib/countries.ts`](src/lib/countries.ts) — and so does
the server: `findCountry` gates `country` **and** `phone_country` on every
checkout (`registrations/checkout`, `dolphin-checkout`, both course checkouts,
`grief-checkout`, `journey-checkout`, `music/checkout`, `registrations/waitlist`).
A country missing from that file therefore cannot register at all, silently —
the form simply has no row for where they live.

It used to hold **46** entries (Europe plus our biggest markets), which is what
a phone picker offering "+32 … +64" and nothing else looked like. It now holds
the **complete** ISO 3166-1 set (243 rows, the same code set
[`src/lib/workshops/countries.ts`](src/lib/workshops/countries.ts) uses for the
workshop country field). Two rules for anything touching it:

- **`dial` is the country calling code, never a NANP area code** — Jamaica is
  `1`, not `1876`. The field beside the picker takes the *national* number,
  which in those countries already starts with its area code, and the server
  composes `+<dial><national>`.
- **A `<select>` renders two optgroups**, `COUNTRIES_PRIORITY` ("Frequently
  chosen" — Belgium/Netherlands, the rest of Europe, then the biggest
  non-European markets, the order this list has always had) then
  `COUNTRIES_OTHER` ("All countries", alphabetical). `COUNTRIES` is the two
  concatenated, for the datalists (`CCRegister`, `TWRegister`, `GriefRegister`,
  `JourneyRegister`) where typing filters and order doesn't matter. Every
  dial-code option reads **flag · +dial · country name** (`dialLabel`): ~20
  countries share `+1`, and about as many share +44/+47/+61/+590/+599, so
  neither the dial code nor the flag names a country on its own. `TWRegister`'s
  dial field is a searchable input, so `dialLabel` is *also* what its datalist
  inserts, what blur normalises to and what its resolver matches — one spelling
  or a picked country stops resolving.

Currency/VAT need no update per country — `currencyForCountry` falls through to
EUR and Quaderno returns 0% for anywhere we hold no rate.

## Company and VAT number — on every checkout

Every checkout offers an optional **Company** field, and a **VAT number** field
that shows once a company is typed (Jacob, 2 Dec 2026: "all checkouts need
that"). The live pass (one-off and monthly), the album checkout, private
sessions and a direct `/w/<slug>` link were the last without it (the Songdeck order form has
it too: its address's company is the company), and the
workshop forms (`WERegister`, `MCRegister`) only showed it on a masterclass
date; now every seat has it. Those checkouts read both fields through
[`src/lib/payments/business.ts`](src/lib/payments/business.ts)
(`readBusinessFields`: a VAT number needs the company and starts with its
two-letter country code, spaces, dots and dashes dropped; `businessCustomerFields`, `businessMetadata`,
`billedTo`). Both go on the order row (`company_name`, `vat_number`), on the
Stripe Customer (the name reads "Company (First Last)", the VAT number as
`tax_id_data`, from which Quaderno decides reverse charge) and on the line item
("… · Billed to Company"). **A new checkout carries the box too**, through that
helper.

## Older browsers — no checkout button may "do nothing" (December 2026)

After the Forgiveness case above, the audit found twelve checkout forms on `replaceChildren`
(Safari 14) or `requestSubmit` (Safari 16), and 30 of 41 browser bundles carrying `?.` / `??`,
which Safari only parses from 13.1: on an iPhone or iPad stuck on iOS 12–13 those scripts never
ran at all. Three pieces now, all site-wide:

- **Syntax**: `vite.build.target` is `['es2018', 'safari12']` in `astro.config.mjs`, so every
  browser bundle parses on Safari 12.
- **APIs**: [`BrowserFallbacks.astro`](src/components/BrowserFallbacks.astro), first in
  `Layout.astro`'s `<head>`, fills in `replaceChildren`, `requestSubmit` and `queueMicrotask`
  where missing. It is plain **ES5** and `is:inline` on purpose (a test keeps it so). A new
  modern API in a checkout script needs a fill there or a guard where it is used.
- **The net**: a form marked **`data-checkout-form="<name>"`** is only ever submitted by its own
  script, which calls `preventDefault` first. A submit that reaches the document unprevented
  means that script never ran: the page says so to the buyer (another browser, or
  support@songdance.co) instead of reloading, and beacons `/api/client-report`, logged as
  **`client.checkout.blocked`** (form, page, address typed, browser). **Mark every new
  script-only checkout form**; don't mark a form that should submit natively (the Forgiveness
  form, which now posts to its checkout without a script).
- **A pay button always answers** (16 Dec 2026, after a buyer on `/courses/12-week` pressed both
  buttons in the Songdeck gift's hour and nothing happened): Google's "use this address?" box
  sat in the gift panel far above the buttons and every press only showed it again. Now
  `resolveShipping` ([`deck-gift-shipping.ts`](src/lib/client/deck-gift-shipping.ts)) scrolls
  the box into view and returns a message for beside the buttons, a second press keeps what was
  typed, and the check gives up after 6 s (Google's call on the server after 4.5 s), failing
  open. `TWRegister` and `CCRegister` say "Checking your address…" while it runs; the 12-week
  form also restores its buttons on any error in its own script and reports it as
  `client.checkout.blocked` (form `twelve-week-script`). Tests: `tests/checkout-buttons.test.mjs`.

## Drawn sound visuals — the landing pages' shared kit (December 2026)

The workshop, masterclass (both doors), 12-week and certification pages share one
set of drawings, after Jacob's "Masterclass ad visual references" moodboard: the
sound line is the signature, the rest supports it. Everything is **generated SVG
and CSS, no image files**: components in [`src/components/sound/`](src/components/sound/)
(geometry in `art.ts`, seeded, so a drawing is the same on every render), styles in
[`src/styles/sound-art.css`](src/styles/sound-art.css), one small script
([`src/scripts/sound-art.ts`](src/scripts/sound-art.ts)).

- **`SoundLine`** — a hand-drawn ember line that carries a tone: `settle` (a tremor
  that comes to rest), `swell`, `knot` (a tangle that loosens), `meet` (two lines
  becoming one). `onDark` on plum, night or ink. It never widens its column: on a
  phone it is cropped at both ends, or shrinks with `--sd-line-min: 0px`.
- **`.sd-underline`** — the ember stroke under one word of a headline (`--lift` on a
  dark ground; `--view` + `data-sd-art` to draw when scrolled to instead of on load).
- **`SoundCircles`** (talking circles it, sounding enters it), **`SoundRings`** (the
  figure a tone leaves; `lobes` for a cymatic figure), **`InkWash`** (a wash behind
  one lyric line on paper; the section takes `sd-ink-host`), **`SoundHorizon`** (a
  dune or shoulder as the edge into a dark section; `from` / `to` are token names),
  **`SoundGlow`** (two soft colours on a dark ground).
- **`SoundPicture`** (17 Dec 2026) — made pictures after the same moodboard, the
  only image files of the kit: `public/images/sound-art/<name>-800.webp` and
  `-1600.webp` (a watercolour wash, sound circles, figures behind frosted glass,
  pencil drawings with a wash; generated, originals in the project's files). In
  the text as a figure, or `backdrop` behind a section that takes `sd-ink-host`.
  `paper` marks one painted on paper: its paper was lifted to white when the file
  was made and the wrapper multiplies it onto the page, so only the paint stays
  (the blend sits on the wrapper, never the img). A new picture needs its size in
  the component's `SIZES`. No face that performs an emotion; an alt text follows
  the copy book like any string.
- **The courses' main pictures** (18 Dec 2026, Jacob: the 12-week card's picture read
  as AI-made, the certification card's was a retreat hall on an online training):
  `course-12-week-{800,1600}.webp` (a woman in profile, hand on her heart, mouth softly
  open, one fine ember line leaving her mouth across the open paper, a pale wash behind
  her throat and chest) and `course-certification-{800,1600}.webp` (two people sitting
  facing each other: a woman sounding with her hand on her heart, a fine ember line
  rising from her mouth and fading above the space between them, a man holding space in
  clean pencil, a plum wash under them), same folder, full-frame (their paper is
  not lifted). Jacob's notes on the versions before these hold for any picture of the
  practice: **a mouth is sounding, never singing** (loose jaw, softly open, no
  lipstick, no pout, no colour on the lips); **the sound is one fine line from the
  mouth with a little colour, not overdone** (fourth version, 18 Dec, 20:47: the bloom
  of the third version read "a little bit like dots or something strange" from afar, "so
  maybe again with a line coming out of the mouth and a bit of color, but not overdoing
  it"; the third came from "I don't like all of these designs where you have a person
  and then a big wave of sound that becomes big ... like blowing that sound in the face
  of the practitioners"). So: one slender hand-drawn line, never a wave, a fan, a ribbon
  or a cloud, no hot spots of colour at the lips or the heart, a pale wash behind throat
  and chest at most, and the line never reaches or points at the one who holds space
  (it lifts and fades before the middle of the sheet); and **the one who holds space is
  not painted over** (clean pencil, a faint wash behind at most).
  They stand on the `/courses` cards, `DiscoverMore`, the `/events` grid (migration
  0119; an `image_key` starting with "/" is a path of the site), the certification
  page's 12-week panel, and the 12-week hero (`tw-hero-bg--drawn`: a light drawing
  under a deeper veil than the old dark picture needed; on a wide screen the picture is
  laid 114% wide from the right edge, so her profile stands left of the headline). The older "svhgpt" set of nine
  is on its way out: don't place one anew.
- **The 12-week page shows an online course** (Jacob, 23 Dec 2026: three outdoor retreat
  photos under "From the circle" were "confusing as it's not a in person course", and he no
  longer liked "An honest note / This won't be twelve weeks of feeling wonderful"). In their
  place: `TWOrdinary.astro` ("A practice that fits in a kitchen", copy book chapters 9, 39 and
  40, drawing `practice-kitchen`) and `TWOnline.astro` ("Twelve weeks, from your own room":
  watch the class, sound for yourself, join the live Q&A; drawings `online-watch`,
  `online-sound`, `online-live`, the last one the member app's Q&A picture in plum). Paper
  lifted to white, edges feathered, multiplied by the wrapper. Don't put pictures of people
  gathered in one place beside an online course.
- **`/what-is-svh` is drawn in the same hand** (18 Dec 2026, after Jacob's "check the homepage
  and the About Somatic Vocal Healing page"): its eight "svhgpt" pictures made way for seven
  drawings, `public/images/sound-art/svh-*-{800,1600}.webp` (originals and prompts in the
  project's files, `site-images/set-7/`). `svh-hero` (a man, hand on his chest, one ember line)
  stands on a **paper** hero, multiplied onto it at the left, the words in ink on the right;
  `svh-within`, `svh-tone`, `svh-moment`, `svh-body`, `svh-space` are the five chapters. Two
  ideas of the old set stay because Jacob asked for them ("Love this, if we could use this
  concept in the new style"): **the child she was, sounding within the woman's chest**
  (`svh-within`) and **the roots that go down from the seated figure to one ember**
  (`svh-roots`, chalk on dark paper, the pinned "honest part"; its section takes the drawing's
  own ground, `--wsv-ground`, so the sheet has no edge). How a chapter drawing blends: the
  reveal keeps `.wsv-chapter-inner` a layer of its own (`will-change`), so a multiply on the
  figure would find nothing under it; the figure carries the section's paper itself and the
  img multiplies onto that (`isolation: isolate`). Each drawing is framed to its own bounds
  (`ih` in the page's `chapters`), its edges feathered to white when the file was made. The
  closing is night with `SoundGlow` and a `SoundLine`, no picture. `svh-share.jpg` (1200 x 630)
  is the page's share picture and **the site's default** (`Layout.astro`). The page also names
  the two terms in its questions, carries the copy book's one participant quote, and ends on
  "Three ways further in" (workshop, 12-week course, practitioner training).
- **A card for the 12-week course says what the practice is** (Jacob, 18 Dec 2026: "it doesn't
  say anything what the practice is. 12-week course of what? ... it should say what somatic
  vocal healing is ... so it right away is clear why this course is something people want to do
  or need"). "Twelve weeks to learn the practice" alone told a newcomer nothing. Every short
  description of the course (`/courses`, `DiscoverMore`, the homepage's `OfferingsGrid`, the
  certification page's 12-week panel, the `/events` card's summary in migration 0119) now opens
  on what Somatic Vocal Healing is (giving voice to what you feel, one honest tone, not singing,
  the sound of what's there) and what it meets (what words don't reach), then the format. A new
  card or blurb for a course does the same: the practice first, the format second.
- **Placement lives in each page's own stylesheet** (the "Drawn sound visuals"
  block at its end); the kit's file holds only the drawings.
- **Motion**: each draws once when it comes into view and then holds a slow breath
  only while near the screen. With "reduce motion" on, without JavaScript or without
  `IntersectionObserver`, every drawing simply shows finished (the hidden start
  states sit behind `html.sd-art-js`).
- **Sparingly**: one drawing per section at most, never behind a form field, and the
  older sound pieces (`SoundWave`, the four feeling waves, `TWWave`, the module arc)
  stay as they are. The masterclass components are shared with `/courses/heal-the-healer`,
  so a drawing placed there shows on both doors.

## Typography law — inline italics must be sized UP

The display/lyric font **Cormorant Garamond** (`--font-lyric`) optically reads
**noticeably smaller** than the Figtree body (`--font-body`) and the Spectral
display (`--font-display`) it sits inside — same `font-size`, smaller-looking
letters. So **whenever an inline `<em>` (or any element) swaps to the lyric
font inside body or heading text, you MUST size it up — never leave it at
`1em`.** Use roughly **`1.2–1.35em` inside body/sans text** and **`~1.05em`
inside a Spectral display heading**. An un-bumped Cormorant italic word in a
sentence looks shrunken and wrong (e.g. a tiny "*can't dance*"). This applies to
every page and component, not just the journeys — check it on first design.

## Copy book — READ THIS FIRST before any page work

**Before creating or editing any page, email, or post, you MUST consult
[`docs/svh-copy-book.md`](docs/svh-copy-book.md).** It is the single source of
truth for the site's voice, headlines, paragraphs, quotes, and the non-negotiable
rules of the practice (Somatic Vocal Healing). No page should be written or
changed without first pulling language and direction from it.

The copy book is **v3 (17 November 2026, revised 28 November 2026)**. The four guidelines it enforces
(never break these in any string on the site):

1. The sound **of** something, never *for* it (one named exception — chapter 35).
2. **Acknowledgment before release** — release follows acknowledgment by
   itself; it is never the method, and "letting go" is never the instruction.
3. **Sounding**, not singing — and sounds stay tonal: a tone, never humming,
   whispering or breath alone. Humming is not part of the
   practice, and a soft sound counts as a sound, no more: never "soft counts
   double" (Jacob, 28 November 2026).
4. Facilitators **hold space**; the participant heals themselves.

Two terms (v3): *somatic sounding* is the act itself; *Somatic Vocal Healing*
is somatic sounding with a therapeutic framework on top — use the first for the
practice, the second for the method and the trainings. Neither is a therapy in
itself (chapter 47).

Also: no outcome promises, no safety guarantees, no rescue framing, no digs at
therapy or therapists, and **never** the words "Hamer" or "German New Medicine"
anywhere, in any string (v3 keeps those terms out of the copy book itself; this
file is the brief that names them). A participant's words are a blockquote
opening with **Participant:** — anonymised, published only with consent, never
attributed to Jacob — and no blockquote is ever reworded (trim at a sentence end
or leave it). Prices and program structures do not live in the copy book — only
the practice itself. Marketing mechanics (discounts, deadlines, seat counters,
"X places left", and a measure of genuine urgency) are a separate craft from the
copy: allowed in moderation and only when true (real deadlines, real seat
counts, nothing manufactured), not governed by the copy book.

## Course pricing — certification, workshop sale, Song Deck gift (July 2026)

- **The certification course is sold as fully self-paced** (class library +
  written manuals, instant access) with live components through end of 2026:
  weekly Q&As and monthly deepening sessions. The last couple of live classes
  still happen but are deliberately NOT emphasized on the page (they read as
  "joins the library"). The **"mid-cohort discount" is retired**: cert charges
  its normal price (€797 EUR; `full === base` in `variant.ts`, so nothing
  renders struck through), the path/bundle €1347 (= cert €797 + 12-week €550).
- **Workshop sale — one 20% everywhere** (July 2026 reprice): a live workshop
  window (same pre/post-48h rule as always) gives **20% off the whole
  certification path** — both line items (`CERT_PATH_DISCOUNT_PERCENT` in
  `src/lib/courses/path.ts`) — and the standalone 12-week course carries the
  same 20% (`DISCOUNT_PERCENT` in `twelve-week.ts`; €550 → €440), so the
  lifecycle emails quote one number for both. The path's discounted figures
  are floored to the nearest 5 (`pctMajor`), so the sale reads in round
  prices — EUR path €1,347 → **€1,075** (cert €635 + 12-week €440), 3×
  €375/mo, 6× €201/mo — and the advertised percent is never under-delivered.
- **The path's longer plans** (October 2026, `PATH_PREMIUM_PERCENT_6X` /
  `_12X` in `path.ts`): 6 monthly payments cost **12%** more than the path's
  one-off price, 12 monthly payments **13%** more, worked from the path total as
  it stands for that buyer (so a sale or override carries through) and rounded
  to whole units — EUR €1,347 → 6× €251, 12× €127. The 3-month plan stays the
  sum of the two courses' ladders (+6%). The 12-month plan only shows with
  `?installment=12` (`/courses/certification?installment=12&email=…`), like
  the certification alone's; a newcomer is only offered the path, so before
  this that link showed them no 12-month plan at all.
  A `?discount=N` / `?adiscount=N` override still wins outright and, since
  September 2026, takes its percent off the **whole path** — both lines, the
  same shape as the workshop sale (EUR path €1,347 at 50% → **€670**). The
  standalone cert offer is discounted by the same percent as before. `variant.ts` bundle rows must stay = cert + 12-week per
  component (invariant noted in the file).
- **Top-of-funnel + order bumps** (July 2026): workshop ticket **€22** (70-min
  session), masterclass **€44** (100-min). The workshop/masterclass order bump
  is now the **"Empowering You" mantra pack** (€9, product `mantra-empower-bump`,
  Drip tag `prod_MantraEmpower`) — **delivered by us, not by Drip**
  ([`src/lib/workshops/mantra-pack.ts`](src/lib/workshops/mantra-pack.ts), see
  "Mantra pack delivery" below). The **Authentic Singing Journey** moved to a **€99 course
  bump** (struck against its new **€150** standalone) shown on BOTH the 12-week
  and the certification checkouts, alongside the €49 Grief bump
  (`src/lib/courses/bumps.ts`; cert-checkout bump wiring in `checkout.ts` +
  `subscriber-status.ts` + `CCRegister.astro`). Charged workshop/masterclass/
  bump prices live in the DB (**migration 0076**); the static marketing labels
  are in `src/lib/workshops/marketing-prices.ts` and course copy.
- **Post-workshop Song Deck gift** (`src/lib/courses/deck-promo.ts`): anyone
  with a secured workshop/masterclass seat sees, on both course checkouts
  (12-week + certification), a **free Song Deck with free worldwide shipping**
  from their session's start until **1 hour after it ends**. The panel's 1-hour
  countdown replaces the 48h discount countdown while live (the % discount
  itself stays). Server re-derives the window at checkout; when live it records
  a zero-amount `songdeck-gift` row in the registration's `bumps` JSON.
  **Reopened by link** (16 Dec 2026, Jacob): `?songdeck=1` on `/courses/12-week` or
  `/courses/certification` opens the gift again after its hour, for an address with a
  secured seat on a session that started in the last 90 days (no seat, no gift: the link
  can be passed on). While open it reads as a day from now, re-derived on every call; the
  forms send `songdeck` to the status and checkout endpoints, which re-check it. Pure
  window logic in `deck-gift-window.ts`, tested by `tests/songdeck-reopen.test.mjs`.
  **Address suggestions** (17 Dec 2026, Jacob): typing three letters in the gift's street
  field lists Google's addresses under it, and a pick fills street, city, postal code, region
  and country ([`google-places.ts`](src/lib/address/google-places.ts) through
  `/api/courses/address-suggest`, so the key stays on the server; the list is
  [`address-autocomplete.ts`](src/lib/client/address-autocomplete.ts), with the "Google Maps"
  line Google requires). Needs **Places API (New)** on the key (`GOOGLE_PLACES_KEY`, else
  `GOOGLE_ADDRESS_VALIDATION_KEY`); without it no list shows and the fields work as before.
  It searches the country chosen first, then everywhere when that finds nothing.
  **Fulfilment (since December 2026): the site's own Songdeck shipping list**
  — see "The Songdeck — sold and shipped from the site" below. With an address
  the gift joins `/admin/songdeck`; without one the buyer gets a signed claim
  link (`/music/songdeck/claim`) instead of the coupon. A gift already placed
  on Shopify stays Shopify's. What follows is how it worked before, kept for
  the Shopify repair tool. **Fulfilment — direct Shopify API (with the coupon email as fallback)**: while
  the window is live the course checkout also shows a **shipping-address** field
  group (both the 12-week + certification checkouts; markup in `CCRegister.astro`
  / `TWRegister.astro`, shared client logic in
  [`src/lib/client/deck-gift-shipping.ts`](src/lib/client/deck-gift-shipping.ts)).
  The address is **optional** — a free gift never blocks a paid sale. Before
  submit it is verified through **Google's Address Validation API**
  ([`src/lib/address/google-validate.ts`](src/lib/address/google-validate.ts) via
  `/api/courses/verify-address`); if Google tidied it, the buyer sees a "did you
  mean …" suggestion to accept or keep theirs. The chosen address is stored on
  `course_registrations.deck_gift_shipping` (JSON, migration 0075). On payment,
  `fulfilDeckGift` (`src/lib/orders/notification.ts`, on every fulfilment path +
  the hourly reconcile) routes the gift: **Shopify configured + address on file**
  → [`placeDeckGiftShopifyOrder`](src/lib/orders/shopify.ts) creates a draft
  order for the deck variant with a **100% discount** + free shipping line and
  completes it (`draftOrderComplete`, `paymentPending:false`) into a **paid €0
  order** Shopify ships (idempotent on `deck-gift-shopify-<id>`). Its shipping
  line is **the shop's own method for that address** at €0 (Buspakje Nederland,
  EU Letterbox, Europe Letterbox, UK Letterbox, World Letterbox, …), read from
  `draftOrderCalculate`'s rates for the order without the gift discount, the
  cheapest taken by title, never by handle (a handle would charge its price).
  Until October 2026 every gift said "Free worldwide shipping", which the
  warehouse can't map to a service; that title is now only the fallback when
  Shopify offers no rate (logged `deck.gift.shopify.shipping_fallback`). The
  orders placed before that are repaired from `/admin/emails` → **Songdeck gift
  orders — shipping method** (`fixDeckGiftShipping`,
  `/api/admin/courses/deck-gift-shipping-fix`): Check lists each gift order's
  line beside the method its address gets today; Fix swaps the wrong ones at €0
  by order edit, no customer mail, leaving fulfilled / cancelled / TEST orders
  alone. It needs `read_orders` + `write_order_edits` on the Shopify app, which
  placing gifts never did. Then a
  `deckGiftConfirmedEmail` ("on its way to …", tracks as `deck_gift_confirmed`)
  goes out. **Otherwise** (Shopify unset, no address, or the API errored — the
  claim releases so the reconcile retries) → the original transactional
  `deckGiftClaimEmail` with the **`SVH-BONUS`** coupon deep link
  (`/discount/CODE?redirect=…`) so the buyer self-orders at €0. The `SVH-BONUS`
  coupon must exist/stay active in the Shopify admin (it's still the fallback).
  SD-ORDER notes the gift. **Setup (no-ops until set):** `SHOPIFY_STORE_DOMAIN`
  (the `*.myshopify.com` admin domain, NOT songdeck.shop); **auth** — either a
  permanent `SHOPIFY_ADMIN_TOKEN` (Admin API token with `write_draft_orders`) **or**
  `SHOPIFY_CLIENT_ID` + `SHOPIFY_CLIENT_SECRET` (the worker exchanges them for a
  short-lived token via the client-credentials grant per call, for apps that only
  expose an expiring, non-copyable token); `SHOPIFY_DECK_PRODUCT_ID` (the Songdeck
  product id — it's the only product without variants, so its single variant is
  resolved automatically; `SHOPIFY_DECK_VARIANT_ID` optionally pins it), optional
  `SHOPIFY_API_VERSION` (default `2024-10`), and `GOOGLE_ADDRESS_VALIDATION_KEY`
  (Address Validation API enabled).
- **Zoom rejoin fix** (`joinWindowFor` in `src/lib/workshops/time.ts`): a fresh
  join still gates at start+20min, but anyone who already clicked Join can
  REJOIN until the session's real end (70-min default / 100-min masterclass from
  `ends_at_utc`) + 10-min grace — a connectivity drop never locks them out.

## Black Friday to Cyber Monday 2026 — the site sale, its segments, its emails

One sale, **Friday 27 November 00:00 Brussels until Tuesday 1 December 09:00 Brussels**
(= the end of Cyber Monday on the US west coast; every string says "through Monday 30
November"). Jacob, 25 Nov 2026.

- **The switch is [`src/lib/promo.ts`](src/lib/promo.ts)**, the launch sale's module
  re-aimed (its exports still say "launch"; they mean "the site sale that is live now"). It
  now has a **start** as well as an end, so it can be deployed days ahead: the server starts
  and stops discounting by the clock, the SSR sale pages follow, and the statically built
  pages (home, `/courses`) ship the banner and the price data and show them only inside the
  window (`launchPromoRenderable`, `window.__SD_PROMO__.active`).
- **What it covers**: 50% off the workshop and masterclass seat (never the bump), the
  12-week course, the certification course and the path (certification floored to a round 5,
  `certPromoPriceCents`: EUR €797 → **€395**, path €1,347 → **€670**, 12-week **€275**,
  seats **€11 / €22**); **20%** off the live passes of 1, 3, 6 and 12 months
  (`livePassPromoPercent`, in `livePassPriceCents` / `livePassOffer`: €41 / €105 / €187 / €348; the
  add-on follows the pass). **The monthly: €40 the first month instead of €52, then the usual €44**
  (Jacob, 27 Nov 2026; `livePassMonthlyPromo`, `LIVE_PASS_MONTHLY_PROMO_FIRST_RATIO` = 40/52, floored
  to whole units in every currency, with the certification window €47), for a monthly agreed during
  the sale, also one that starts later. Stripe takes the difference off the first charge with a
  fixed-amount coupon (`ensureRepeatingCoupon`, id `sale-monthly-first-<currency>-<off>-<N>m`; a
  coupon's months count from the day it is applied, so a later start gets the whole months until
  its first charge plus one), PayPal bills the first month as a TRIAL cycle of its own. The order
  row is written like any monthly's (€44 a month + the €8 first-month row), so **the money reports
  read such a monthly €12 too high in its first month**. (Until the morning of 27 Nov the sale was
  20% off the first two months, €41.60 then €35.20; a monthly agreed then keeps that.) the sale is on the checkout event (`promo_percent`), which `monthlySaleForOrder`
  reads for the confirmation emails and the manage page. **Not** the Grief Course, the
  Forgiveness Course, the journeys, albums, sessions or retreats
  (`PROMO_INCLUDES_SIDE_COURSES = false`, `sideCoursePromoPercent`, which their checkouts,
  forms, the `/courses` chips and the Meta feed all read). A `?discount` / `?adiscount` link
  still wins on the courses; the share-with-a-friend `?discount=50` still stacks on a seat.
  The after-workshop emails quote the sale instead of the 20% while it runs
  (`postWorkshopEmailOffer`, named by `LAUNCH_PROMO_SALE_NAME`).
- **Who gets which email: [`bfcm-tags.ts`](src/lib/broadcasts/bfcm-tags.ts)** writes `bfcm:`
  tags onto the contact list (hourly until a week after the sale, and at every launch of a
  broadcast naming one). A person's segment is where they stood **when the sale opened**, so
  nobody changes segment mid-sale; whoever buys or registers during it gets `bfcm:bought`,
  which every email excludes. One segment each, first that fits: `bfcm:cert` (holds the
  certification: no email), `bfcm:recent` (a live pass paid in the 30 days before: no email),
  `bfcm:12w-early` (12-week course, week 1 to 6), `bfcm:12w-late` (week 7 to 12),
  `bfcm:12w-ended` (over, or bought before the site so undated: the Drip tag or the app's `app:course:svh-12week`; the app's `app:course:cc-cert` likewise counts as holding the certification), `bfcm:german` (German course
  or workshop only: no email), `bfcm:workshop` (a seat on the site or the Drip years' workshop
  tags, no course). All of them carry `bfcm:known`; the first segment is **the whole list
  minus `bfcm:known`** (so buyers of the other courses only are in it).
- **The emails**: five audiences × three (first notice Fri 27, reminder Sat 28, last chance
  Mon 30; Sunday is left to the Forgiveness run-up), written in
  [`docs/emails/bfcm-2026/build.mjs`](docs/emails/bfcm-2026/build.mjs), which also generates
  **migration 0102** seeding the fifteen as drafts ("BFCM A1 …" to "BFCM E3 …"). A = workshop
  + masterclass; B = 12-week + path; C and D = certification alone + live pass; E =
  certification alone. Links carry `{{prefill}}` and no discount (the price is on the page).
  Each email also carries a section or two taken from the page it leads to (`MORE` in the
  script: the workshop's four beats and its questions, the twelve modules, what the
  certification course holds and teaches, what the live sessions are), the reminders most of
  all, so the three differ; the pass box lists 1, 3, 6 and 12 months and the monthly's two sale
  months. **Migration 0103** wrote that version into the drafts (only those still a draft).
  Sent from the site only (no Drip twin, no `in-drip` exclusion). To change words after the
  drafts exist: edit the script, run it, save the draft again (`broadcast_save`).
- **The seal and the header pictures** (26 Nov 2026): during the sale the hero of the workshop,
  masterclass (both doors), 12-week, certification and live pass pages carries a round discount
  seal (`src/components/promo/PromoSeal.astro`, gated like the banner; the homepage has the
  banner only). Each email opens on a header picture with the seal baked in
  (`public/email/bfcm/<A-E>-<1-3>.jpg`, made by `docs/emails/bfcm-2026/headers/build.cjs`): the
  photo on email 1, the paper one on 2 and 3. **A seal or header says percents and names, never
  a price** (many currencies), and a headline's italic part stands on its own line. Migration
  0104 wrote the headers into the drafts.
- **One header on emails 2 and 3** (28 Nov 2026, Jacob): the paper picture carried an eyebrow
  and a headline of its own over the email's eyebrow and headline, which read as two headers.
  Emails 2 and 3 now open on the sale bar as text, then **the email's own headline with the
  discount seal beside it** (`header` in `build.mjs`; the seals are transparent pictures,
  `public/email/bfcm/seal-<name>.png`, drawn by `headers/seals.cjs`; on a phone the seal sits top
  right and the headline takes the whole width). Email 1 keeps its photo. The paper pictures
  (`<A-E>-2.jpg`, `-3.jpg`) are no longer used. **The first-timers' emails A2 and A3 (#25, #26)
  are about the workshop only**, never the masterclass; A2 is one list of what people say before
  a first time, with two voices from the workshop page. **Migration 0106** wrote the ten drafts
  (#25, #26, #28, #29, #31, #32, #34, #35, #37, #38), each only while its body was still the one
  0105 wrote (a draft edited by hand is left alone). **A header picture must never repeat what
  the email says under it.**
- **The Saturday emails open on a story** (28 Nov 2026, Jacob, from the retreat he was giving
  that day): what a woman told him at lunch, in tears of joy, about finally being able to
  listen to her body; subject "Today at lunch" on all five (#25, #28, #31, #34, #37; `STORY`
  and `WITNESS` in `build.mjs`, **migration 0109**). Then each leads on: a first-timer to the
  workshop ("come and listen to your own body"), someone who sounded once to the 12-week
  course, a 12-week student to the certification course (to hold space and witness this in
  someone else). #25 keeps the three things people say before a first time as its second
  section; the two voices from the workshop page went. The Monday emails are unchanged.
  "Today at lunch" is true on that day only.
- **After the sale** nothing needs switching off. To run another sale: move the two
  timestamps, the label, the tag and the scope in `promo.ts`.

## The Songdeck — sold and shipped from the site (December 2026)

The Songdeck Shopify store (songdeck.shop) is no longer needed: the deck is sold on
**`/music/songdeck`** and every parcel is posted from **`/admin/songdeck`**. Logic in
[`src/lib/songdeck/`](src/lib/songdeck/), tables `songdeck_shipments` + `songdeck_labels`
(migration 0110). Jacob, 1 Dec 2026.

- **Price, taken over from the shop** ([`rules.ts`](src/lib/songdeck/rules.ts), pure,
  `npm test`): €44 a box; the shop's Revy "Quantity deals" bundle — **2 boxes 20% off, 3 25%,
  5 30%, 10 40%**, each with free shipping (a quantity between tiers gets the lower one); one
  box pays the shop's letterbox rate: NL €5, BE €9, EU €10, UK €11, rest of Europe €12, world
  €13. Always euros, up to 20 boxes. The page draws with the same `songdeckQuote` the checkout
  charges.
- **The order** (`/api/music/songdeck-checkout`): rides `course_registrations` as slug
  **`songdeck`** (amount = boxes + postage, Stripe line items "Songdeck × N" + "Shipping —
  <method>", Quaderno `tax_class: 'standard'`, PayPal `PHYSICAL_GOODS`), so webhooks,
  reconciles, refunds, the orders page, SD-ORDER, Drip (`prod_Songdeck`, the tag Shopify's
  sync gave its buyers; event `Completed Songdeck purchase`) and Meta work unchanged. The
  address is asked in **PostNL's pieces** (street, number, addition apart), a company may add
  its **VAT number** (shown once a company name is typed, read by `readBusinessFields` like every
  checkout — see "Company and VAT number" above), and the parcel is
  written at checkout as `awaiting_payment`; `notifyCourseOrder` → `songdeckOrderPaid` moves it
  to `to_ship` and sends "Your Songdeck is ordered" (claim `songdeck-order-email-<id>`).
- **Free decks**: the course gift (`fulfilDeckGift`) joins the list with its checkout
  address (the one-line street split by `splitStreetLine`; what can't be split shows "no
  house number" for the admin to fix), or the buyer gets the claim link. Most decks travel
  free, so **customs never reads less than €44 a box** (`customsValueCents`).
- **Shipping, everywhere but the US: the PostNL API** ([`postnl-request.ts`](src/lib/songdeck/postnl-request.ts)
  pure, [`postnl.ts`](src/lib/songdeck/postnl.ts) the call): Labelling API v2
  `POST /shipment/v2_2/label?confirm=true` (one call = label + pre-announcement, PostNL makes
  the barcode), one parcel per call, JPG 300 dpi kept in D1 (`songdeck_labels`, never the
  public bucket: a label carries the address) and printed from `/admin/songdeck/labels`
  (**A6, one label per page**, by default — Jacob, 2 Dec 2026 — or four on an A4 landscape
  sheet). **Letterbox, untracked**
  (Jacob: cheaper everywhere): **6440 Boxable Untracked** outside the Netherlands; the
  Netherlands has no untracked product, so **2948** (brievenbuspakje 48 h) or 2928 (24 h).
  Outside the EU the Customs block (type from the settings, default Commercial Sample with
  Invoice = the reference, "Card deck", HS 950440, origin NL, 200 g a box). Settings
  (customer code/number, sender, product codes, sandbox) on the page, in `workshop_config`
  `songdeck_postnl`; the key is the Worker secret **`POSTNL_API_KEY`**. Source: PostNL's
  portal bundle of 17 Nov 2026 (see the header of `postnl-request.ts`).
- **The US goes by hand, as gifts** (import rules): the "US file (gifts)" button downloads
  PostNL's CSV import (Jacob's template, 77 columns, BOM, `;`) with the customs type **Gift**;
  the EU / outside-EU CSV files stay behind a fold as the fallback when the API is down.
- **The list**: tabs To ship / Shipped / Waiting for payment / Cancelled; tick rows (or "all",
  per group); Make PostNL labels, Print labels, US file, Packing list
  (`/admin/songdeck/packing`), **Mark as shipped** (+ "on its way" email, letterbox wording,
  no track and trace). A refunded or cancelled order's parcel is flagged and refused by every
  button. Per parcel (`/admin/songdeck/<id>`): fix the address, boxes, note, barcode; make the
  label (again); back to To ship; cancel (never refunds); resend the email. "Add a parcel by
  hand" for replacements and email orders (reference `SD-<id>`; others `C-<order id>`).
- **Images** moved off the Shopify CDN to `public/images/songdeck/`.
- **Before turning off the Shopify store**: gifts already placed there and SVH-BONUS claim
  emails already sent point at it.

## Songdeck app sign-ups — a webhook onto the contact list (December 2026)

The Songdeck app (Benny's PHP) POSTs to **`/api/webhooks/songdeck`** when someone signs up
with or without "Stay in the loop about Songdance activities and offerings", toggles it in
their profile, or deletes their account (`unsubscribed`). `Authorization: Bearer
<SONGDECK_WEBHOOK_SECRET>` (Worker secret; unset → 503), compared in constant time.
Logic in [`src/lib/songdeck/webhook.ts`](src/lib/songdeck/webhook.ts), tested by
`npm test` against an in-memory SQLite. **No second list**: the contact list and
`email_suppressions` are the marketing list.

- **subscribed**: the contact is created or filled (name, country, `custom.language` only
  when empty), tag `songdeck`, `custom.songdeck_consent_at` = `occurred_at`, and an
  ordinary unsubscribe (reason `unsubscribe`, any source) is lifted — a fresh, explicit
  opt-in (Jacob, 2 Dec 2026). Bounces, complaints and invalid addresses stay.
- **unsubscribed**: `email_suppressions` (reason `unsubscribe`, source `songdeck`) — off
  **all** marketing, also for someone who signed up on the site (Jacob, 2 Dec 2026: the box
  is about Songdance as a whole). The contact row stays.
- **Order and repeats**: the newest `occurred_at` per address is kept on the contact
  (`custom.songdeck_event_at` / `songdeck_event`); an older message is ignored (`stale`),
  the same one twice changes nothing (`duplicate`); both answer 200. One D1 batch, every
  effect guarded on the claim.
- Logged as `songdeck.webhook` in `events` (email, event, result; never the key); a call
  with a wrong key only on the console.

## Course checkout card — one look for the certification and the 12-week form

The priced form on `/courses/certification` (`CCRegister`) and `/courses/12-week`
(`TWRegister`) is **one design, styled once** in
[`src/styles/course-checkout.css`](src/styles/course-checkout.css) (November 2026): a warm
paper card on the page's dark close, serif prices, labels in Cormorant italic. It was a dark
glass panel with monospace capitals for every label, which read as a settings screen, and its
discount was a 10px tag with the countdown a line under the total.

- **Paired selectors**: every rule names both forms (`.cc-…` certification, `.tw-reg-…`
  12-week), so a change to one is a change to both. The palette is the `--co-*` block at the
  top of that file; nothing in the card uses a colour outside it. The stylesheet is imported
  by the two components themselves. Only the pay buttons (`.cc-checkout-cta`, `.tw-reg-cta`)
  stay in the page stylesheets, since the thank-you pages use them on the dark ground.
- **The discount band** (`.co-deal`, built by `dealHtml` in
  [`src/lib/client/checkout-deal.ts`](src/lib/client/checkout-deal.ts)): the percent in large
  numerals, what it is ("Your workshop discount"), what it covers and saves, and — for the
  workshop sale's 48 hours — the countdown in three tiles on a line of its own. On the
  certification form it heads the offer card it belongs to; on the 12-week form it heads the
  whole card and follows the option chosen. A complimentary place (`?adiscount=100`) gets no
  band: it has its own banner.
- **One clock, painted by name**: `paintClocks(root, 'deal', msLeft)` writes every
  `data-co-clock="deal"` in the card, so the band and the line above the pay button ("You save
  €272. Your discount ends in 31:12:25.") always read the same; the Songdeck gift's hour is
  `'gift'`, and while it runs the discount's clock is not drawn (the discount stays), as before.
- **The savings line** (`.co-nudge`) follows the offer and the plan: on a monthly plan it is
  the saving over the whole run.
- Offers on the certification form are stacked, never side by side: at half the card's width
  the band and its clock broke over four lines.

## Certification end dates — computed on the site, mirrored to Drip

The certification course runs **9 months**, and when it ends for each student is
decided in one place: [`src/lib/courses/cert-access.ts`](src/lib/courses/cert-access.ts)
(`computeCertEnd`, `listCertAccess`). Nothing is stored — it is derived from the
paid orders (`course_registrations` `cc-cert` / `cc-bundle` / `svh-12week`, plus
the workshop ledger's `cert-course` / `12w-course` lines) on every read, so a new
purchase, a refund or a rule change restates everyone at once.

- **Clock start**: the purchase day (Brussels) — or, for anyone who holds the
  12-week foundation too, the day the 12 weeks end: the **path** (+12 weeks,
  whatever `activate_choice` says — side by side or one after the other is the
  same 12 weeks + 9 months), a **standalone 12-week course** still running at
  the cert purchase or bought within 14 days of it (starts when it ends), or a
  cert bought on the mid-12-week **`B1`** offer (+12 weeks, since we can't see
  when their 12 weeks began).
- **End** = start + 9 calendar months, **never before 31 Dec 2026**
  (`CERT_ACCESS_FLOOR`). Two groups: ends 31 Dec 2026 / ends later.
- **Drip** ([`cert-access-drip.ts`](src/lib/courses/cert-access-drip.ts)): tag
  `cert_ends_2026` or `cert_ends_later` (the other is removed), fields
  `cert_end_date` + `cert_start_date` (YYYY-MM-DD). Pushed once per (email, end
  date), claimed in `events` (`cert.access.drip_synced`, released on failure) —
  by the **hourly cron** (that is the backfill: a paced batch per tick until
  everyone is in), the course **paid-handler** for a new cert/path/12-week buyer,
  and **Push to Drip now** on `/admin/courses/cert-access`, which lists everyone
  with their start, reason and end. A moved end date is a new key, so it re-pushes.
- **Holders with no order on the site** ([`cert-access-legacy.ts`](src/lib/courses/cert-access-legacy.ts),
  table `cert_access_legacy`, migration 0088): everyone Drip tags `prod_SVH_9m`
  (bought before the site took payments) or `prod_CEEE-25` (the CEEE 2025
  cohort, free 2026 access). The roster is copied from Drip twice a day by the
  same hourly sweep (and on every press of the button); they end **31 Dec
  2026**, get `cert_ends_2026` + `cert_end_date` (no start date — nothing to
  start from), and the CEEE cohort also gets **`cert_no_certification`**: the
  course, not the right to apply for certification. A paid order on the site
  always wins over the Drip tags, and pushing a site buyer removes
  `cert_no_certification`. They are listed on the same admin page.
- Not handled: a refund after the push leaves the Drip tags in place.

## The Saturday Sangha — a ticket for one session (December 2026)

Karen Evans' monthly gathering for the Songdance community ("Saturday Sangha: Expressions of
Being"), live on Zoom. Jacob, 17 Dec 2026. Page **`/sangha`**
([`sangha.astro`](src/pages/sangha.astro), `src/styles/sangha.css`, words from Karen's own
text), logic in [`src/lib/sangha/`](src/lib/sangha/). No migration and no table.

- **75 minutes** (Jacob, 18 Dec 2026): the app's `sangha` preset carries the length; the page
  says it in the facts under the hero, in the questions and in its description.
- **The page is softer than the rest of the site** (30 Dec 2026, Jacob, with a slide of Karen's:
  "maybe the landing page can get a bit more in this softer style? Not exactly this but more in the
  direction"): pale peach, powder blue and cream washes and the calm of still water. The hero is a
  painted lake at dawn with the seven people in pencil on its shore, the misty water open at the left
  for the words (`public/images/sound-art/sangha-lake-800/-1600/-2400.webp`, full-bleed, not
  multiplied; `sangha-lake-card.jpg` is the share picture, `sangha-lake-square-800.webp` the square
  for the link page and the homepage's "What's on"); the page closes on still water
  (`still-water-1600/-2400.webp`). The colours are the page's own `--sg-*` (cream, mist, peach,
  blue) in `sangha.css`; the plum band and the night close of the first version became washes with
  ink words, ember stays on the buttons and the underline. Originals, an alternative and the script
  are in the project's files (`site-images/sangha-soft/`). The first hero (18 Dec,
  `gathering-circle-*`, a circle of seven on paper after Jacob found the night heading "abstract,
  rather cold") is still the share picture of `/app` and `/links`.
- **The sessions live in the member app**, never here: Karen's dates are made on the app's
  calendar with its `sangha` preset (from the planning page or `create_event`), and the site
  asks which are coming through `APP_ADMIN.sanghaSessions({ email? })`
  ([`sessions.ts`](src/lib/sangha/sessions.ts)). With an address the app also says which
  sessions are already that person's and whether they are a **current student**. An app that
  does not answer (not deployed with the method, local dev) = the page says the dates are on
  their way and sells nothing. **Deploy order: the app first** for the dates to show; the page
  itself is safe before it.
- **Three ways in**: a **live pass** (any length, the monthly, the older Q&A plans) includes
  every Sangha inside its months, and `/courses/live-pass` says so (hero, the plum card under
  "What the pass opens", each pass card, its FAQ, the pass emails); a **ticket for one
  session**, **€20 / $25** (`SANGHA_PRICE_CENTS` in [`rules.ts`](src/lib/sangha/rules.ts),
  the other currencies by the albums' ratios); **current students pay half** (Jacob: "Only
  current students get the discount": the 12-week or the certification course is running
  now, the app's `isCurrentStudent`; a former student pays the full ticket). A course's own
  live sessions do **not** include the Sangha.
- **The ticket is an ordinary order**: `/api/sangha/checkout` writes `course_registrations`
  with slug **`sangha-<the app's session id>`** (full payment, Stripe + PayPal, company/VAT,
  the form marked `data-checkout-form="sangha"`), re-deriving date, price and the student
  half from the app on the server; it refuses a date the address already holds (the app's
  answer, or a paid row here for the minutes before the app has synced). The outbox carries
  the order to the app, which opens exactly that session. `/api/sangha/status` (POST, so the
  address stays out of URLs) repaints the dates on the visitor's clock and the price.
  Drip/contacts tag `prod_Sangha`, event `Completed Saturday Sangha ticket purchase`; labels
  through `sanghaLabelForSlug`. On payment `notifyCourseOrder` sends **"Your place at the
  Saturday Sangha"** ([`email.ts`](src/lib/sangha/email.ts), claim `sangha-confirmed-<id>`,
  previewed on `/admin/emails`): the session on the buyer's clock and the way in (Events in
  the app; no Zoom link lives on the site).
- **On the iPhone** the app sells the ticket through Apple and records it with
  `AppBridge.appleOrder` under the same slug (`isAppleOrderSlug` accepts the shape; **deploy
  this site first**).
- **On `/events`** (30 Dec 2026, Jacob: "will the sangha show under events on the site?"): a card made
  from the next session the app lists (`sanghaEventCard` in `rules.ts`), not a `calendar_events` row:
  its day on the reader's calendar, its hour on their clock, the full ticket in their currency, the
  lake picture, `/sangha`. It sorts in by date and goes by itself when no Sangha is ahead or the app
  does not answer. Only on that page: `/api/events.json` (the "Find out more" cards) is unchanged.
- Not built: a discount link, a waiting list, a reminder email (the app's own session
  notices cover it), a menu entry (the page is reached from the app, the pass page and links).
  Tested by `npm test` (`tests/sangha.test.mjs`).

## Live pass — a stretch of months, and the certification window

`/courses/live-pass` sells the weekly Q&As and the monthly deepening session to
anyone whose course no longer includes them (or never did). Logic in
[`src/lib/courses/live-pass.ts`](src/lib/courses/live-pass.ts) (October 2026).

- **Prices**: 1 month €52; 3 months = 3 × €52 − 15% → **€132**; 6 months =
  6 × €52 − 25% → **€234**; 12 months (the yearly pass, November 2026) =
  12 × €52 − 30% → **€436**, floored to whole units (5 for the krona family) so
  the advertised percent is never under-delivered. Other currencies scale the
  €52 month with the albums' ratios (`albumPriceCents`). The add-on **Extend my
  certification window** is +20% of the pass, floored: €10 / €26 / €46 / €87 — shown
  only to a 9-month (certification) student, CEEE cohort included.
- **A pass is its months, not a number of sessions** (Jacob, 9 December 2026:
  "Yes let's convert to months instead of counting sessions"). It opens every
  Q&A and deepening session its holder may come to from the day it starts until
  the same day **1, 3, 6 or 12 months** later (`livePassPeriod`: `runsFrom` to
  `endsOn`, Brussels days), so its last day is known before it is paid and the
  page, the confirmation email and the admin name it. From October 2026 until
  then a pass was a count (4 Q&As and 1 deepening session a month) on the member
  app's calendar; with a Q&A per course and one for all students a week can hold
  two Q&As, and a count had to say which one it spends. **The member app goes by
  the same months** and still counts two things: one deepening session for each
  month (one that falls just after the last day is still the holder's), and,
  for a pass it first saw before 15 December 2026, the Q&As it was sold with
  where they reach further. So where the app answers, its day is the one shown
  (`loadLiveAccess`); `livePassContents` now reads "3 months of live sessions".
- **The registration card starts with the email address** (November 2026):
  nothing else of the form shows until the address is known (typed, or from the
  link). Then: **"Your live access is until DATE"** with what gives it — their
  course, their passes (each with its last day, and its first while it waits its turn), a monthly — then a
  toggle **One-time pass / Monthly subscription**, the four passes or the monthly,
  and the rest of the form. One answer for the page and
  `/api/courses/live-pass-status`: `loadLivePassStatus` in `live-pass-plan.ts`
  (the words too: `describeLiveAccess`).
- **Passes are cumulated** (`loadLiveAccess`): two passes are the months of
  both, one after the other, so the access runs to the last day of the last. The
  day is the member app's when it answers (`AppCourse.pass.from` / `.until`,
  instants; `until` is the first moment after the last day, read a second
  earlier), else the site's own: the end of the passes' months, stacked
  (`endsOn`). Each pass card says "Live access until …", its months counted from
  the day after what they have. "Until around" is left only for an app deployed
  before 9 December 2026, which still counts sessions and gives no `pass.until`.
  The same answer holds a new **monthly** back (`planMonthlyStart`). The app
  names each pass's order (`AppCourse.sourceRef`).
- **Rides the course machinery** as `live-pass-1m` / `-3m` / `-6m` / `-12m` on
  `course_registrations` (full payment, Stripe + PayPal); the add-on is a
  `cert-extension` row in `bumps`, so every money report already counts it.
  Drip: `prod_LivePass` (+ `prod_CertExtension`), event `Completed live pass
  purchase`, fields `live_pass_starts` + `live_pass_sessions` ("3 months of live
  sessions"; the field keeps its name).
- **When a pass starts**: the day it is bought — or the day after the buyer's
  course stops giving them the live sessions (the certification course — site
  order or the Drip-only holders — or the 12 weeks of a 12-week course bought on
  the site). **An earlier pass never moves `startsOn`**, only where the months
  begin (`runsFrom`, the day after that pass's last day): the member app queues
  the passes itself, so a pass bought while another runs follows it with no gap,
  also when the app ended the earlier one for a reason the site does not know. A 12-week student (site order,
  workshop line, or the `prod_SVH_12w` tag on the contacts list) is also shown a
  card leading on to the certification course. The page shows "From <day>" per
  length once the email is known (`/api/courses/live-pass-status`); the payment
  fixes the dates **once** (`settleLivePassPeriod`, claimed as
  `live-pass-period-<id>`) and writes them onto the order (migration 0089, UTC
  instants bounding Brussels days): `access_starts_at` is the earliest day the pass
  may begin, **which the member app reads and queues behind the holder's other
  passes** (its `live-pass` entitlement); `access_ends_at` is the end of the
  pass's months, stacked behind earlier passes: the last day the site names and
  the extension below runs to (the app works its own end out from the start). A pass paid before
  the migration falls back to its paid day.
- **The mail**: on payment the buyer gets **"Your live pass is confirmed"**
  ([`live-pass-email.ts`](src/lib/courses/live-pass-email.ts), from
  `notifyCourseOrder`, so every fulfilment path sends it; transactional,
  claimed `live-pass-confirmed-<id>`, previewed on `/admin/emails`): its
  months with their first and last day, why they begin on that day, where the
  sessions are, and the certification window with the add-on. **"Your live pass
  ends soon"** (its last week, with the day) and **"Your live pass has ended"**
  come from the member app, each with the way back to this page filled in. The
  email's days are the site's own: where only the app knows more (extra time an
  admin gave there), the app's day is the one that counts.
- **The extension** keeps the window to apply for certification open for the
  pass's months — from the day it starts, or from the end of an earlier pass's
  months when that is later (`livePassPeriod`'s `endsOn`): `cert-access.ts`
  folds it in (`extendedTo`, `endsOn` = the later date), the Drip-only holders
  too (and it lifts the CEEE cohort's `cert_no_certification`), so the Drip
  push and the admin list follow. It is only sold to someone who holds the
  certification course in some form, and only when it reaches past the window
  they have — the checkout refuses it otherwise, in plain words.
- **The monthly** (October 2026) — beside the three passes, a **monthly** that
  renews until cancelled: **€52 the first month, then €44 a month** (the 1-month
  price, then 15% off — the 3-month pass's rate, so paying ahead stays the better
  deal at every length; `livePassMonthlyFirstCents` / `livePassMonthlyRenewalCents`,
  same currencies), every Q&A and deepening session while it runs — time, not a
  count. The subscription itself is the **renewal** price (`amount_cents` €44);
  the first month's €8 more rides the first charge as a one-off (Stripe: a
  one-time line on invoice 1; PayPal: the plan's setup fee, a second sale the
  same minute) and a **`monthly-first-month`** row in `bumps`, which the money
  helpers count as the pass's own money, never as an order bump
  (`isCourseTopUpSlug`), and which PayPal's sale routing sets aside by its exact
  amount (every other sale on a monthly is a month). Monthlies started before
  this (October 2026) keep their €52 plan: nothing changes them by itself.
  **A monthly starts when the live sessions they already have end** (October
  2026): `planMonthlyStart` ([`live-pass-plan.ts`](src/lib/courses/live-pass-plan.ts))
  takes the latest of the site's own dates (course / 12-week live weeks, a
  cancelled monthly's paid month) and the **member app's** — `member()` through
  `APP_ADMIN`, each open course's `liveUntil`, the "live sessions until" the
  People page prints, so an admin grant like a CEEE year of Q&As counts (a plain
  date is the last day covered, an instant the moment it ends; app silent → site
  dates only). Two or more days off → agreed now, **first charged that day at
  09:00 Brussels**: Stripe Checkout with `subscription_data[trial_end]` and a
  `custom_text` line (no one-time line — it would charge today; the €8 is added
  to the first real invoice by `addSubscriptionInvoiceItem` once Checkout
  completes), PayPal a plan whose first cycle is a €52 `TRIAL` cycle then €44
  `REGULAR`, `start_time` that day, no setup fee. Until then the row is a
  **scheduled monthly** (`SCHEDULED_MONTHLY_SQL` / `isScheduledMonthly` in
  `live-pass-monthly.ts`): `pending` (or `expired`), `installments_paid 0`,
  `access_starts_at` = the day, subscription `trialing` (Stripe) / `active`
  (PayPal). It is not swept to `expired`, counts as their one monthly, shows as
  "Starts …" on the page, the manage page, the order page and Stats → Live pass,
  and cancelling it closes the subscription at once. The moment it is agreed,
  [`live-pass-scheduled.ts`](src/lib/courses/live-pass-scheduled.ts)
  (`noteScheduledMonthly`, from the Stripe webhook's checkout completion, the
  PayPal return page and `BILLING.SUBSCRIPTION.ACTIVATED`) adds the €8, marks it
  and sends **"Your monthly live pass starts on …"** with the manage link. A €0
  invoice on a monthly (the trial's opening) is never recorded as a month
  (`recordCourseInvoiceIfNew`'s `amountPaid`); the first real charge then lands
  like any monthly's. Both reconciles skip a scheduled monthly until its day and
  look at it for 30 days after, however long ago it was agreed. It is the
  site's first **open-ended subscription**, stored the way the member app was
  already built to read it: product slug **`qa-plan-deepening`** (→ the app's
  `qa-extended-deepening`), `payment_plan 'subscription'`, **`installments_total
  0`**, `amount_cents` = **one month**, `installments_paid` = months charged,
  **`paid_through`** = the end of the last month charged (migration 0090,
  `stampPaidThrough`). `isOpenEndedPlan` (`installment-forecast.ts`) is the
  test; `effectiveTotal` returns what it has charged, so every `installments_total
  > 1` path (forecast, dunning, audit, early stop, card update) leaves it out and
  the money helpers count it a month per charge (`cyclesValueMinor`,
  `collectedGrossMinor`, the cash-in schedule, the orders page). Stripe: a
  subscription-mode Checkout with `installment_count 0` (no `cancel_at`); PayPal:
  `total_cycles 0`. One per address (the checkout refuses a second). **The
  certification-window extension goes with it too** (November 2026, Jacob): +20% of
  each month, floored — **€62 the first month, then €52** (`livePassMonthly…Cents(cur,
  true)`). The recurring price carries it (`amount_cents` €52, first-month extra
  €10) and a **€0 `cert-extension` row in `bumps`** marks the order, so the money
  figures need nothing new. It keeps the window open **for as long as the monthly
  is paid**: `loadCertExtensions` reads the last day of the month paid for
  (`paid_through`), so each renewal moves it on, a cancelled monthly keeps it to
  the end of its paid month, and a monthly agreed for later opens it with its
  first charge. Sold only to someone who holds the certification course, and only
  when its first month reaches past the window they have
  (`monthlyExtensionRefusal`; the page greys the tick and says why). Drip:
  `prod_CertExtension` too, `cert_extension` = yes. **Cancelling** is the buyer's, from the signed
  link in its confirmation email (`/courses/live-pass/manage?t=…`,
  [`live-pass-manage-link.ts`](src/lib/courses/live-pass-manage-link.ts),
  `sd-lpm:`), sent again to the inbox on the order from "Manage my monthly pass" on the
  pass page — never shown on screen. That button sits in the personal panel of
  the registration card, only for an address that has a monthly (running, agreed
  for later, or cancelled with its month still to run); the separate box with its
  own email field went in November 2026, since the card asks for the address first. Stripe gets `cancel_at_period_end` (and can
  be taken back while the month runs); PayPal is cancelled at once; either way the
  app keeps the sessions open to `paid_through`. **An admin can do the same for
  them** from the order page (`/admin/orders/C-<id>`, where a plan's Stop control
  sits): it says where the monthly stands (read from the gateway) and offers
  **Cancel the monthly** / **Keep it after all** (`/api/admin/live-pass/monthly`,
  the same `cancelMonthly` / `resumeMonthly`, logged with `by: admin:<email>`;
  no refund, no email to the buyer). **`/admin/stats` → Live pass**
  ([`live-pass-stats.ts`](src/lib/courses/live-pass-stats.ts), D1 only): the
  monthlies renewing / failing / cancelled-but-running with what they bring in a
  month, started / cancelled / stopped / cash in for the window, passes sold by
  length with the extension, and every open monthly by name, linked to its order.
  "Ending" for a Stripe monthly comes from the site's own cancel/resume events
  (its row stays `paid` until the month runs out), so a cancel made in the Stripe
  dashboard only shows when the month ends; `idx_events_kind` (migration 0091)
  keeps that read cheap. A renewal the gateway gives up on
  (Stripe `unpaid`, PayPal `SUSPENDED`) ends the monthly and emails the buyer the
  way back ([`live-pass-monthly.ts`](src/lib/courses/live-pass-monthly.ts)) — not
  the plans' dunning sequence: a monthly owes nothing beyond its month. A pass
  bought while a monthly is paid up starts the day after its paid month
  (`planLivePass`'s `monthlyUntil`). Drip: `prod_LivePass` + `prod_LivePassMonthly`,
  event `Started live pass monthly`. The hourly Stripe reconcile also records a
  missed monthly renewal (pass 2, no age window). Emails (`/admin/emails`):
  monthly running / stopped / manage link.
- **One answer per person** — [`cert-window.ts`](src/lib/courses/cert-window.ts)
  (`certWindowForEmail`): holds the course, may certify, last day, open. The
  pass page reads it, and so does the **SVH app** (app.songdance.co, "Apply for
  Certification") through `GET /api/app/cert-window?email=…`. No secret: email
  is the credential here, as on `/access` and the course gates, and the pass
  page's own status call answers the same. Its `upgrade_url` is this page with
  `?email=…&extend=1`.
- **The same answer is the SVH app's door** (October 2026): app.songdance.co no
  longer keeps a whitelist that Drip filled and emptied by tag. Its login and
  token refresh ask `GET /api/app/cert-window`, and only someone who holds the
  certification course, until `ends_on` (the course's end, or later with the
  certification-window extension), gets in (`app_access`). Everyone else is
  turned away with a button: a 12-week student to `certification_url`
  (`twelve_week`, from `loadTwelveWeek` in `live-pass-plan.ts`), a student whose
  time has run out to `upgrade_url` (the live pass with the extension ticked).
  The CEEE cohort holds the course, so it gets in even while it may not certify.
  The app side is `api/app_access.php` in the Songdance repo.
- **The way on, for a 12-week student** (October 2026): a 12-week holder who is not on the
  9 months sees the certification course **between the sell and the prices** (the page
  sells the pass first — what it opens, with icons — then this card, then the pass options
  and the checkout; under the checkout it was easy to miss — Jacob, October 2026), with
  what it adds
  (library + manuals, nine months of Q&As and deepening sessions with no pass, Practice
  Together, the SVH app with its quizzes, recordings and SVH AI, the path to certification, and that it begins when their 12 weeks are over). The
  member app links 12-week students straight to the certification page
  (`/courses/certification?email=…`) and certification students here with `?extend=1`, from
  the course page in the last week of their live window and after it (web only).
- **The start is said up front.** When their course still gives them the live sessions, a
  callout at the top of the options says until when, and that the pass starts when they end,
  on the day the chosen length would begin (server-rendered from `?email=`, repainted on
  every change). The member app enforces the same rule on its side: a pass never counts a
  session the member's own course still opens, even one the site can't see (an admin grant).
- **The page arrives filled in.** The member app (a locked Q&A or deepening
  session) and the SVH app put the member's address in `?email=` and their name
  in `?first_name=` / `?last_name=`; with an address the page answers its status
  on the server and fills the name and country from the link, else from what
  the site holds for that address (latest order → workshop seat → contacts,
  `loadBuyerDetails` — the way the 12-week and certification pages fill theirs
  from Drip). `?extend=1` ticks the add-on, `?months=1|3|6|12` picks the length.
  **A discount link** (December 2026): `?discount=N` or the owner's `?adiscount=N` (wins
  when both are set), the courses' clamp, **1–99** (`?adiscount=100` reads as 99: no free
  pass here), `livePassLinkDiscountPercent`. The percent comes off each pass as it stands
  (after its length discount) and the add-on follows (20% of the pass as charged), floored
  to whole units and never under one unit ([`live-pass-discount.ts`](src/lib/courses/live-pass-discount.ts),
  `npm test`); **never on the monthly** (its card says so when a link is in use). With the
  site sale running the larger percent applies, never both. The page strikes the usual
  price through ("Your discount · N% off"), the form posts the URL's percent, the checkout
  re-clamps and re-prices it on Stripe and PayPal, records `discount_percent` in the
  Stripe metadata and the checkout event, and keeps it on the way back (`cancel_url`).
  The name fields sit top-aligned (`align-items` / `align-content: start`): a
  password manager's icon in one of them used to stretch the other down.
  The Grief and journey register forms fill `?email=`, `?first_name=` and
  `?last_name=` too (the member app's locked courses link there).
- **A free pass** (November 2026): Jacob gives one from **`/admin/people/<email>` → "Give a
  free live pass"** (length, the extension, whether to send "Your live pass is confirmed",
  a note) or Claude does through the app (`AppBridge.grantLivePass`); both run
  [`live-pass-grant.ts`](src/lib/courses/live-pass-grant.ts) (`grantLivePass`). It is a
  paid **€0 order** like a bought one (`live-pass-<n>m`, `source_variant 'comp'`, a €0
  `cert-extension` bump, payment intent **`comp-<id>`**, which the orders pages and the
  SD-ORDER read as "given free"), so the period, Drip, the member app and the reports
  follow by themselves; Meta hears nothing (€0). The extension follows the checkout's rule
  in its words (`extensionRefusal` in `live-pass-plan.ts`, shared with the checkout), and
  passes queue. With the email unticked, its claim (`live-pass-confirmed-<id>`) is taken
  first so no sweep sends it. Who gave it and why is the `course.live_pass.granted` event
  (and the SD-ORDER's Notes); the same grant (address, length, extension) within two
  minutes answers the first one again (`repeated: true`) rather than making a second pass.
  It counts among the passes on Stats → Live pass, at €0. To take one away, revoke it under
  App access.

## Masterclass — one event, two doors

`/courses/masterclass` and `/courses/heal-the-healer` (short: `/masterclass`,
`/heal-the-healer`) sell the **same** live masterclass — same €44 seat, same
dates, the same `MCRegister` → `/api/workshops/register` checkout, one ledger.
They differ only in the door: the professional page is the **"missing tool"**
(Somatic Vocal Healing in your work with clients); the heal-the-healer page is
**"who holds space for the healer?"** (the practice for the space holder
themselves). Each is the landing page of its own top-of-funnel campaign.

- **Shared chrome, slotted copy**: `MCNav`, `MCHero`, `MCVideo`, `MCMoments`,
  `MCLyric`, `MCTestimonials`, `MCAbout`, `MCPath`, `MCFaq`, `MCRegister`
  (`src/components/masterclass/`) render both pages; the lines that differ come
  in through named slots / props, and every default is the professional door's
  own copy, so that page renders unchanged when nothing is passed. The
  copy-heavy sections of the healer door (`HHOpening`, `HHWhat`, `HHBenefits`,
  `HHWho`) live in `src/components/heal-the-healer/`. A copy change that
  belongs to *the event* (dates, price, FAQ facts, what's inside) goes in the
  shared component; a change to *the angle* goes in the door's own file.
- **The ads say "release"; the pages never do.** The healer campaign's creative
  runs on "release it / clear your energy". On the page the mechanism is
  acknowledgment — *not letting go, letting in* (copy book law 2). Keep it that
  way when new creative arrives; message-match the *situation* ("you hold space
  for everyone but yourself"), not the ad's verb.
- **Both pages show the next live date in the hero** (`MCHero`'s `nextWhen`),
  and `MCRegister`'s "Times shown in" selector re-renders every live date *and*
  that hero line (`data-mc-live-when`) — so a page never shows one session at
  two times. The chosen timezone is what gets posted.
- **Attribution**: every registration records the page it started on
  (`signup_page`, migration 0083 — `masterclass` / `heal-the-healer` /
  `workshop` / `w`, see `signup-page.ts`), so "which door sold this seat" is a
  column, not a guess. Ad *spend* splits by campaign *name*
  (`campaignAudience` — the name must carry "Masterclass", plus "TOF" for
  prospecting), so both doors' spend pools as masterclass wherever the *product*
  is the question. Since September 2026 the name also carries the **door**
  ("Missing Tool" / "Heal The Healer", `campaignMasterclassDoor`), so the
  report can price each door against the seats *its* page sold and the courses
  those people bought (see "Ad attribution" below) — the per-door cards that
  showed it were taken off `/admin/stats` and `/ads` when the split test ended
  (October 2026). Keep the door in the campaign name or its spend falls
  back to the shared pool and the split goes quiet. The page-change bookmarks
  (`experiments.ts`, one panel each on the performance page) cover both doors,
  since they share `MCRegister` — including `MC_PAGE_OFFERS_WORKSHOPS`.
- **Price tokens** on these pages (`44€` in `MCWhat`, `MCPath`, `HHWhat`) carry
  `data-sd-price="masterclass"` so `PriceSync` localizes them; keep the
  euro-after `44€` form or the swap silently stops matching.

## The workshop order bump — one resolver, no exceptions

**Never read `workshops.bump_product_id` directly.** A workshop names its bump
in that column; a **masterclass never does** (`SYNC_MAPPINGS` in
`calendar-sync.ts` carries `bumpSlug: null`), so the bump it offers comes from a
default — and every caller used to apply its own. They drifted, and on
2026-07-21 that drift shipped: the registration calendar advertised the
€9 "Empowering You mantra pack" on masterclass dates while the checkout charged
the old `asj-bump` (€19), the ledger recorded ASJ, and `tagInDrip` — gating on
the NULL column — granted **no product tag at all**. Those buyers paid for a
bump and got nothing: no delivery email, nothing under "Your music", a locked
player. Migration `0078` repairs the rows.

Everything now goes through [`src/lib/workshops/bump.ts`](src/lib/workshops/bump.ts):

- `DEFAULT_BUMP_SLUG` (`mantra-empower-bump`) — the single default.
- `resolveWorkshopBumpProductId` / `resolveWorkshopBumpProduct` — the session's
  own bump, else the default for a masterclass. Used by the pages
  (`calendar.ts`, `/w/<slug>`), the checkout (`register.ts`), **both**
  fulfilment paths (Stripe webhook via the ledger, `paypal-fulfill.ts`) and the
  tagging (`paid-handler.tagInDrip`, `contacts/tag-backfill.ts`).
- `workshopOffersBumpSql` — the same rule as a SQL fragment, for D1 sweeps.
- `workshopBumpTagsForEmail` — what a buyer holds, per D1 (see music access).

So what is advertised, charged, recorded and granted are one decision. Adding a
caller that re-derives the bump re-opens this exact bug.

### The masterclass page offers the bump too (September 2026)

The bump plumbing has been right since the July 2026 reprice —
`resolveWorkshopBumpProductId` falls back to the mantra pack for a masterclass,
`buildCalendarItems` prices it onto every masterclass row (`hasBump`), and the
checkout, both fulfilment paths and the tagging all honour it. But
`MCRegister.astro` was written on **20 Jul 2026, the day before that reprice**,
when the default bump was the €19 Authentic Singing Journey; it rendered no bump
card and posted `bump: false`. That one line outlived the product it was a
judgement about, so `/courses/masterclass` — the page the ads point at — was the
only door to a masterclass seat that never offered the pack, while `/workshop`
and a direct `/w/<slug>` link sold the *same session* with it. The card now
reads the row's own `data-has-bump` (so the replay, and a workshop fallback if
`MC_PAGE_OFFERS_WORKSHOPS` is flipped back on, are handled by the same code path
rather than a masterclass special case), and the form posts what was ticked.
Bookmarked as `MC_ORDER_BUMP`.

## Page changes are bookmarked, and registrations remember their page

Two small pieces of instrumentation that only make sense together.

- **`signup_page` on a registration** (migration 0083,
  [`src/lib/workshops/signup-page.ts`](src/lib/workshops/signup-page.ts)):
  `/workshop`, `/courses/masterclass` and a direct `/w/<slug>` link all POST the
  same `/api/workshops/register`, so nothing ever recorded *which page* sold a
  seat — "how many workshop tickets did the masterclass page sell?" had no
  answer in the data. Each form now sends its own `location.pathname`; the
  server normalizes it (`masterclass` / `workshop` / `w`, else the cleaned path,
  query and hash dropped — they carry discounts, referral ids and emails) and
  writes it with `recordSignupPage`, **after** the row exists and wrapped in a
  try/catch: it is analytics, and a preview deploy runs against the live
  database *before* its migration is applied, so a checkout must never 500 over
  a reporting column. First page on a row wins. Rows created before this are
  NULL — **unknown, not zero**, and every readout must say so.
- **Bookmarked page changes** ([`src/lib/workshops/experiments.ts`](src/lib/workshops/experiments.ts)):
  the site has no page-view analytics, so "did conversion go up?" can only be
  answered by comparing like windows of registrations either side of a change —
  which is worthless without the exact date. Record one here whenever you change
  what a landing page offers. `MC_WORKSHOP_ALTERNATIVES` (2026-09-03) was the
  first: the masterclass page stopped listing the live €22 workshop dates under
  "in case the masterclass doesn't fit your schedule" (`MC_PAGE_OFFERS_WORKSHOPS`
  in `MCRegister` — flip it to put them back, and bookmark *that* date too). The
  masterclass **replay** stays: same product, same price. `MC_ORDER_BUMP`
  (2026-09-04) is the second — the bump above.
- **Where to read it**: `/admin/workshops/performance` → **one panel per
  bookmark**, each named after its change
  ([`mc-page-report.ts`](src/lib/workshops/mc-page-report.ts)). They
  deliberately **ignore the period picker** — each runs the days since its own
  change against the same number of days immediately before it, which is what
  makes the halves comparable. A change opts into the extra tiles that suit it
  (`showWorkshopSwitch` / `showBumpTakeUp` on the `PageChange`), so a bookmark
  never inherits a tile of noise from the one before it. The conversion rate is **started → secured**: a
  registration row is written at `prepared` the moment the form is submitted
  (before the gateway) and flips to `paid`/`coupon` when the seat is secured, so
  that ratio is a real funnel and the only one this database can offer.

## Share with a friend — one link builder, and the funnel behind it

The countdown page (`/workshop/success`) offers every secured registrant a link
to pass on, carrying the public `?discount=50`. Two things about it:

- **The landing page is decided in exactly one place** —
  `shareLandingPath` / `buildShareUrl`
  ([`src/lib/workshops/share.ts`](src/lib/workshops/share.ts)). A **masterclass
  shares `/courses/masterclass`**, a workshop shares `/workshop`. Until
  September 2026 the page hard-coded `/workshop` for both, so every masterclass
  attendee sent their friends to a different session at a different price, and
  the `?friend=<slug>` ★ marker pointed at a date that page didn't list.
  `MCRegister` now honours `?friend=` the way `WERegister` always did. Anything
  building a share link must call `buildShareUrl` — a caller that re-derives the
  path re-opens this bug.
- **It is measured.** The link carries `?ref=<registration id>.<sig>` (HMAC over
  `ADMIN_SESSION_SECRET`, domain-separated `sd-share:` — the sharer's
  `access_token` is a credential and never rides a public link) and `?rc=<channel>`
  per button, so a WhatsApp share is told from a paste all the way to the sale.

Four steps, three of them rows in `workshop_share_events` (migration 0082):

| step | recorded by | counted as |
| --- | --- | --- |
| panel shown | `/workshop/success` render | one row per registrant, ever (partial unique index + `INSERT OR IGNORE`) |
| button pressed | `/api/workshops/share` (sendBeacon) | every press — totals and distinct sharers |
| friend opened it | [`src/middleware.ts`](src/middleware.ts) | first landing per browser |
| friend registered | `referred_by_id` / `referral_channel` on the registration | joins straight to payment status and revenue |

- **Capture lives in the middleware**, not on the two landing pages: the link is
  public and gets pasted anywhere, and the `sd_ref` cookie (30d, HttpOnly) is
  what lets `/api/workshops/register` credit a friend who comes back days later
  on a bare URL. `share.ts` therefore stays free of heavy imports — the report
  lives in [`share-report.ts`](src/lib/workshops/share-report.ts) so the stats
  module isn't pulled into every request.
- **Two things would otherwise make the numbers lies**, and both are handled:
  WhatsApp/Facebook/Telegram fetch a shared URL themselves to build the preview
  card (`looksLikeShareBot` filters them, so the count moves when a link is
  *opened*, not when it is posted), and the countdown page is reloaded
  constantly while people wait for the Join button (hence the once-ever view).
  A checkout on your own link is never a self-referral.
- **Where to read it**: `/admin/workshops/performance` → "Share with a friend" —
  the funnel, a per-button table, and who is actually sending people. Money goes
  through `grossEurMinor` like every other euro on that page.

## Countdown page — no reschedule once they've attended

`/workshop/success` offers two ways to move a seat: **"Can't make this date?
Switch to another"** before the start (`/api/workshops/change-date`), and the
**free rebook** under "This session has passed" afterwards
(`/api/workshops/reregister`). Until September 2026 the second showed to
*everyone* once the session was over, attendees included — so someone who had
sounded with us for the full hour was invited to come again for free. Both are
now withheld from anyone who attended **live**, decided by `attendedLive`
([`src/lib/workshops/time.ts`](src/lib/workshops/time.ts)); an attendee sees a
thank-you and the replay instead, and both endpoints refuse with a 409 (a page
left open from before the session would otherwise still offer it).

"Live" matters: `attendance_status = 'attended'` alone is not the test, because
opening the replay marks attendance too — and a no-show who watches the replay
is still promised the free move onto a live date (the no-show emails say so).
`joined_at_utc` is the *first* join, and a first live join is only possible
until start + 20 min, so a stamp after that is a replay view. Attendance marked
by hand in the admin, with no join time, counts as live; setting a registrant
back to **No-show** in the admin reopens both doors.

**A missed seat moves once** (September 2026). The free rebook makes a *new*
coupon seat and leaves the original row as it was, so nothing recorded that the
original had been used: its page (the link in the first confirmation email)
kept offering the list, and every press minted another free seat
(`upsertRegistration` only dedupes per session + email). The record is the
`workshop.rebooked` event (`workshop-rebook-<from>-to-<to>`), read through
[`rebook.ts`](src/lib/workshops/rebook.ts) — `findRebook`, a range on the
unique `external_id` index, so there's no column or migration and every rebook
made before the rule counts. Once a seat has moved, `/reregister` refuses with
a 409, the page swaps the list for **"Your new date"** with a link to that
seat's own countdown page (replay link stays), and the no-show emails stop,
since two of them promise the move. The endpoint also only does what the page
offers: a *live* session that is over (start + 20 min), onto a live date still
ahead. The new seat is a seat like any other, so if it is missed too, its own
page offers its own move.

**A rebook never takes over a seat with money on it.** `upsertRegistration`
reuses the person's row on the chosen date if there is one, and the rebook then
wrote `coupon` over it — so moving onto a date they had *bought* turned that paid
seat into a comp (and reset its `wants_bump` and source). The endpoint now only
takes over a row that never secured anything (`prepared` / `failed`); a `paid` or
`coupon` seat gets "You already have a place on that date" (409), a `refunded` /
`chargeback` row is sent to info@, and in both cases the free move stays unspent.
The page's date lists leave out dates the email already holds
(`listCountdownLinksByEmail`), so the choice isn't offered in the first place.

## Changing a workshop registrant's email

`/admin/workshops/<id>` → **Change email** under each registrant (a typo at
checkout, or they ask to use another address). `changeRegistrantEmail`
([`paid-handler.ts`](src/lib/workshops/paid-handler.ts)) rewrites only that
row — the token, payment, ledger and sent-notification claims key on the
registration id, so every link already sent keeps working — and refuses an
address that already holds a seat on the same session. **Drip comes along**:
when Drip holds the old address and not the new one, the subscriber is
**renamed in place** (`changeSubscriberEmail`, `new_email` on the subscribers
endpoint), so tags, orders and workflow history travel with it. Drip can't
merge two subscribers, so when both addresses already exist the new one just
gets the seat's tags (re-applied via `tagInDrip`, which also mirrors the
contacts list) and the old one is left alone; the flash says which happened,
and a failed Drip call says to fix it by hand. A tick-box re-sends the
confirmation to the new address. Logged as
`workshop.registration.email_changed`.

## Email lifecycle (workshops)

All automated workshop email lives in the workshop engine:

- **Words**: `src/lib/workshops/emails.ts` (every template; copy-book rules apply)
- **Cadence**: `src/lib/workshops/cron.ts` (5-min cron; idempotent claims, staleness
  guards, sequence chaining, suppression checks)
- **Sequences**: abandoned checkout ×2 · confirmation + 7 reminders · attended ×3
  (12-week course, riding the 48h/20% participant-discount window from
  `src/lib/courses/twelve-week.ts`) · attended-PRO ×3 (certification path;
  masterclass attendees now, `is_pro` column when it lands) · no-show ×3 ·
  downsell ×2
- **Unsubscribe**: `src/lib/email/unsubscribe.ts`, `/unsubscribe`,
  `/api/unsubscribe` (RFC 8058 one-click), `email_suppressions` table. Marketing
  sends honor it; transactional (confirmation/reminders) always deliver.
- **Review**: `/admin/emails` previews every email with sample data + test-send.
- **Engagement stats**: every send is recorded in `email_sends` (keyed on the
  Resend message id) by `sendEmail`'s `track` option; the Resend event webhook
  (`/api/webhooks/resend`, Svix-signed via `RESEND_WEBHOOK_SECRET`) folds
  delivery/open/click/bounce/complaint events back onto the row. Open & click
  rates per email type show on `/admin/emails/stats`. A spam **complaint** and a
  **permanent (hard) bounce** also add the address to `email_suppressions`
  (reasons `complaint` / `bounced`) so marketing stops; soft/transient bounces
  are left alone, and Resend must report the bounce `type` for the hard-bounce
  suppression to fire (the bounce-check reimport below is the comprehensive
  cleanup). Transactional mail ignores suppression, so this never blocks
  confirmations/reminders. To light it up: enable
  open+click tracking on the sending domain in Resend, add the webhook endpoint,
  and set the signing secret. `variant` column is the seed for future A/B tests.
- **Timezone-aware sending**: non-urgent mail (early reminders 7d/2d/1d + all
  lifecycle marketing) is held to the recipient's local 08:00–21:00 window
  (`withinSendWindow` in `src/lib/workshops/time.ts`, keyed on the registrant's
  IANA timezone, falling back to the workshop's display tz). Time-critical mail
  always goes on schedule: imminent reminders (6h→start) and the discount-
  deadline emails (`urgent` steps). The discount emails compute their
  hours-remaining figure at send time, so the number is true even after an
  overnight hold.
- **A time names its place, never an offset** (September 2026): every session
  time we print — the confirmation and every reminder, the countdown page, the
  date calendar, `/access` — goes through `formatInTz`
  (`src/lib/workshops/time.ts`), which now ends on the timezone's **city**
  ("Tue, 22 Sept 2026, 10:00 **New York time**"). It used to print Intl's short
  name, which for most of the world is a raw offset — a US registrant read
  "10:00 GMT-4" and had to work out both the number and whose clock it was.
  `timezoneLabel` derives the city from the IANA id the registrant's browser
  gave us (so there's no table to maintain); an id that names no honest place
  (the `Etc/GMT+5` family, whose sign is inverted) falls back to the short name.
  The zone is only appended when the format actually carries a time. Because the
  label says whose clock it is, the "· your time" markers that sat beside these
  times on the pages are gone — anything rendering a session time should call
  `formatInTz` and print what it returns, not re-qualify it.
- **…and is printed on that place's own clock** (October 2026): a US registrant
  read "07:00 New York time" and wrote in to ask whether it was morning or
  evening. `formatInTz` now prints **"7:00 PM New York time"** wherever the
  zone's people use the 12-hour clock and keeps **"19:00 Brussels time"**
  everywhere else. The rule is `usesTwelveHourClock` (`time.ts`): CLDR's
  preferred hour cycle for the zone's country, written as each IANA area's
  usual clock plus the zones that differ, with **all of Europe on 24-hour**,
  Greece, Albania and Cyprus included (CLDR puts those three on 12-hour). The
  "Times shown in" pickers in `MCRegister` / `WERegister` re-render in the
  browser, so the server writes each option's clock on it (`data-clock`)
  rather than copying the table into the page.
- **A name is printed as a name** (September 2026): checkout stores the name
  exactly as typed, so "Dear felicia," went out in the seat confirmation.
  `tidyFirstName` / `tidyName` ([`src/lib/email/names.ts`](src/lib/email/names.ts))
  case it for display — used by the workshop `greeting` (so every lifecycle and
  transactional mail), the three retreat greetings (waiting list, balance, bank
  transfer) and the broadcast `{{first_name}}` merge tag. The rule is
  deliberately timid: a name carrying **both** cases has already told us how it
  is written ("McDonald", "de Vries") and is never touched; only a name written
  in one case throughout is re-cased, each letter-run capitalised so
  "mary-jane" → "Mary-Jane" and "o'brien" → "O'Brien"; and a two-letter capital
  ("JD") stays as typed rather than becoming "Jd". Display only — nothing is
  written back, so the row keeps what the buyer typed and history reads right
  too. Greeting someone by name anywhere new should go through it.
- **Sanctioned urgency exception** (owner's call, June 2026): discount-deadline
  emails may name the deadline plainly and the final one may be a "last chance"
  send. Keep it factual — no fake scarcity, no countdown theatrics. Marketing
  sends are from `MARKETING_FROM` (Jacob), reply-to `support@songdance.co`.

## Album delivery — buyers get their player link by email

Two ways to own a music album, one delivery shape
([`src/lib/music/delivery.ts`](src/lib/music/delivery.ts)):

- **As an order bump** — the mantra pack, below.
- **Bought on its own** (`album-<id>`, from `/music/<album>`) — `notifyCourseOrder`
  calls `sendAlbumPurchaseEmail`, so every fulfilment path delivers it (Stripe
  webhook, PayPal, free checkout, admin mark-paid, hourly reconcile). The
  template (`albumPurchaseEmail`) is **generic over the album**: title, cover,
  tracks and the blurb all come from the `music_albums` row, so a second album
  needs no new code. Transactional, idempotent on an `events` claim
  (`album-delivery-<id>`), released on failure so a retry gets through.

**The link opens signed in.** `albumPlayerUrl` puts the buyer's own address on
the player link (`/music/<album>?email=…`), and `/music/[album].astro` reads it,
checks entitlement, sets the `sd_music` cookie and **302s to the clean URL** — so
the buyer never types an address we already know, and it sits in the address bar
(and any referrer) for one hop only. The email *is* the credential in this system
(same as `/access` and the gate form), so the link grants nothing typing it
wouldn't, and entitlement is still re-checked on every render — a refund or a
removed tag closes the door as before. An address that doesn't match falls
through to the ordinary gate with the field **prefilled**.

### The mantra pack — the order bump emails itself

The €9 **"Empowering You"** workshop/masterclass order bump
(`mantra-empower-bump`) only ever applied its Drip tag, and the matching Drip
automation was never built — so buyers got the tag (which silently opens the
gated player) but no email telling them so. Delivery now lives in the site, in
[`src/lib/workshops/mantra-pack.ts`](src/lib/workshops/mantra-pack.ts):

- **What it sends**: `mantraPackEmail` (`emails.ts`) — transactional, so it
  ignores suppression, like the seat confirmation. It carries the album cover,
  the track list, the player link and the address that opens it (the buyer's
  own — email *is* the login there). Copy keeps mantra and sounding apart, as
  the copy book does (ch. 6): "a different door", never the practice.
- **What it links to**: whatever **published** music album carries the bump
  product's `drip_tag` — resolved at send time (`resolveMantraPackTarget`), so
  renaming/re-covering the album on `/admin/music` updates future emails with
  no code change. **No published album with that tag → nothing is sent** (there
  would be nothing to link to); the sweep just retries later.
- **When**: live, from `runWorkshopPaidSideEffects` right after the confirmation
  — *plus* a catch-up sweep (`runMantraPackBackfill`) on the 5-minute cron that
  mails every paid bump buyer with no send on record. That sweep is what caught
  up the people who bought before this existed, and it doubles as the safety net
  for a live send that failed.
- **Who counts as a buyer**: a recorded `workshop_purchases` line for the bump
  product, **or** `wants_bump = 1` on a paid/coupon registration whose workshop
  offers that product as its bump **and whose ledger holds no bump line at
  all**. That last clause is load-bearing: migration 0076 repointed every
  *upcoming* workshop from the old ASJ bump onto the mantra pack, so a session
  that has since taken place names the mantra pack today while its earlier
  buyers actually bought ASJ — their ledger line settles it, and intent only
  speaks for the coupon seats that have no ledger. Same pair of signals
  `workshopDripTags` uses to grant the tag, so the email and the access can't
  disagree. "Whose workshop offers that product" is
  `workshopOffersBumpSql` — the session's own `bump_product_id` **or** the
  masterclass fallback (below), never the column alone.
- **Admin**: when nothing is deliverable, the `/admin/emails` panel prints both
  sides of the match — the tag the bump product grants and the tag each album
  asks for. Delivery hinges on those two strings being equal and a mismatch is
  otherwise completely silent (no email, nothing under "Your music", no error).
- **One email per buyer, ever**: claimed atomically on
  (`registration_id`, `mantra_pack`) in `workshop_sent_notifications`, released
  if the send throws so it retries; and deduped by **email**, so taking the bump
  on two sessions doesn't mail the same album twice.
- **Admin**: previews on `/admin/emails` with the other transactional mail, and
  that page carries a **"Mantra pack — deliver to buyers"** panel showing which
  album is being delivered, how many buyers are still waiting, and a button
  (`/api/admin/workshops/mantra-pack-send`) that forces the sweep with a wider
  cap. Pressing it twice is harmless.

## Albums in the app — "Empowering You" moves to the CiRCLE library

The "Empowering You" mantras (the €9 workshop / masterclass bump, the album sold
on its own at `/music/empowering-you`, and the five mantras the 12-week course
has always come with — on Mighty, the 12-week space's "Ripples of Bliss"
playlist) are a **course in the member app's Library**, course key
`empowering-you` (October 2026). The site keeps selling it; **where it plays**
moves, one switch per album:
[`src/lib/music/in-app.ts`](src/lib/music/in-app.ts), `/admin/music/<id>` →
**Plays in the app** (`workshop_config` `album_in_app_on:<album id>`, logged as
`music.album.in_app_on/off`). Only an album named in `APP_ALBUM_COURSES` (album
id → app course key, the same string) can be switched; renaming its slug takes it
out of the app's reach.

- **Off (default)** — everything as before: the player, its emails, `/access`.
- **On** — `/music/<album>` still sells it, but an owner (the `sd_music` cookie,
  the `?email=` link, `?welcome=1` after checkout, an admin) is shown the way into
  the app instead of the player; a non-owner arriving with `?email=` (the app's
  locked shelf links here with `?email=`/`?first_name=`/`?last_name=`) gets the
  sales page with the checkout filled in. `mantraPackEmail` / `albumPurchaseEmail`
  take `inApp` (button → `circleCourseUrl(<course>)`, "sign in with the address
  you ordered with"), previewed on `/admin/emails` as "… — in the app";
  `/api/access-lookup` returns `in_app` per album (no listener cookie for those);
  `/music` and the bump cards (`WERegister`, `MCRegister`, `/w/<slug>`) say it
  waits in the app Library.
- **Turn it on only when** the app holds the tracks and answers at
  `circle.songdance.co` (after the cutover — before it, that address is Mighty).
  App side: deploy the API, then in Claude (Songdance App connector)
  `import_site_album {"albumId":"empowering-you"}` (copies the tracks out of this
  bucket into the app's, track N = lesson `empowering-you-lNN`; re-run after any
  change on `/admin/music`) and `publish_courses {"courseKeys":["empowering-you"],"note":"…"}`.
- **Who holds it in the app** (songdance-app `packages/shared`): `album-empowering-you`
  orders, the `mantra-empower-bump` workshop line, the `prod_MantraEmpower` tag
  (Drip or the contacts mirror — this covers coupon seats with `wants_bump` and no
  ledger line), and **12-week / path students who paid before 1 December 2026**
  (`svh-12week`, `cc-bundle`). **It no longer comes with the course** (Jacob,
  30 Nov 2026: "Don't give that for free anymore"): the app's
  `TWELVE_WEEK_ALBUM_UNTIL` leaves it out of later orders, and the 12-week page,
  the 12-week / path welcome emails and the after-workshop email stopped promising
  "five of Jacob's original mantras". Earlier buyers keep it. A refunded seat takes the bump back in
  the app without a mail of the app's own.

## Course emails — the site takes over from Drip, one course at a time

Every course buyer used to get their welcome (and, for some courses, a run of
follow-ups) from a **Drip workflow** fired by the purchase's tag/event; the site
sent none. The site now holds its own version of each, in
[`src/lib/courses/emails/`](src/lib/courses/emails/), written **as the new
CiRCLE app works**: every course is already on the buyer's account at
`circle.songdance.co` when the email lands, so there are no activation buttons
and no Mighty Networks plan/space links — one sentence says to sign in with the
address they bought with, one button opens the course. **Every CiRCLE URL comes
from [`src/lib/courses/circle.ts`](src/lib/courses/circle.ts)**, and its paths
are the app's real routes (checked against the `songdance-app` repo, October
2026): a course is `/course/<course key>` (`svh-12week`, `cc-cert`,
`grief-course`, `asj`, `jaz`, `mantra-pack`, `mmj`, `inner-child`), ASJ week N
is lesson `/lesson/asj-lNN` (`jaz-lNN` in Dutch), and the live calendar is
`/events` — **not** `/live` (Not found) and not `/courses/…` (the app sends
Mighty's old `/courses/*` to the library). If the app's routes move, that file
is the one place to change.

- **The switch — off by default, per course** ([`handover.ts`](src/lib/courses/emails/handover.ts),
  `workshop_config` key `course_emails_on:<unit>` = when it went on). Off →
  Drip keeps sending and the site sends nothing. On → the site sends, **for
  orders paid after that moment only**, and the matching Drip email steps must be
  switched off the same day or buyers hear it twice. Units: 12-week, certification,
  path, grief, asj (confirmation + the weekly series for everyone who holds it),
  mmj, inner-child, journeys-bundle. Flipped on **`/admin/emails/courses`**,
  which counts each sequence, previews + test-sends every email, and looks up /
  stops / restarts one person's series. **Nothing goes on before the CiRCLE app
  is live** (every one of these emails sends the buyer there; Drip's still
  point into Mighty Networks, which today *is* circle.songdance.co; the app
  redirects those old `/posts/…` / `/spaces/…` links itself, see `circle.ts`).
- **The Drip side, per switch** (`drip` on each unit in `handover.ts`, shown on
  that page; read from the Drip account through the Drip connector, read-only,
  October 2026 — re-read it before the day): what Drip sends that course today,
  the exact steps to switch off, and what must keep running. Switching off
  means **setting the email steps to draft, never pausing the workflow**:
  `prod_SVH_12w` also writes the `prod_SVH_week` counter that `prod_SVH_9m`
  waits on for path buyers, the Q&A fields, `prod_SVH_12w_end` and an HTTP post;
  `prod_ASJ` swaps `prod_ASJ` for `prod_ASJ_end` within seconds. The 12-week,
  certification and path switches share those two workflows, so they go on the
  **same day**; the bundle goes with the ASJ (its `prod_ASJ` tag starts Drip's
  ASJ series). **Drip Rules are in the map too**, read by hand in the Drip UI
  (Drip's API has no endpoint for Automation → Rules): Grief, MMJ and Inner
  Child get their welcome from one email-only rule each ("Order -> Grief Course
  2024 Self Paced", "Order -> MMJ", "Order -> Inner Child Healing" — pause it on
  the day), the Dutch edition from "Order -> JAZ + JAZ_PRO" (delete its email
  action, keep its `prod_JAZ_einde` tag), and the bundle gets all three plus
  Drip's ASJ series, so it goes on with the ASJ, MMJ and Inner Child switches. `DRIP_ELSEWHERE` lists what belongs to no switch: "Access
  to Products" (the Mighty activation links behind /access → "Activate all my
  products"), two Zapier webhooks on every tag, the old workshop workflows,
  and the "Join CEEE Monthly" series — the CEEE monthly membership it offers
  every 12-week finisher is replaced by the live pass, so `/ceee` and
  `/ceee-2026` now redirect to `/courses/live-pass` (they used to leave for a
  Mighty Networks plan).
- **Confirmations** ([`confirmation-emails.ts`](src/lib/courses/emails/confirmation-emails.ts),
  sent by [`confirmation.ts`](src/lib/courses/emails/confirmation.ts)): one per
  paid order, from `notifyCourseOrder` (so every paid path) + an hourly safety
  net (`reconcileCourseWelcomes`, last 7 days, paid after the earliest switch).
  Re-reads the row itself (the Stripe paths hand over a pre-paid one).
  Transactional, idempotent on `events` claim `course-confirmation-<id>`,
  released on failure. Includes the order (items, plan) and, for cert/path, the
  buyer's own end date from `cert-access.ts`. Bumps ride the parent's email
  ("Also in your order") — **but** if a bump's course is switched over while the
  parent's isn't, the bump gets its own welcome (`…-<id>-asj` / `-grief`), or an
  ASJ bump buyer on a Drip-run 12-week order would get no way in at all. ASJ
  bought in the Dutch edition only gets a Dutch welcome. Albums keep their own
  delivery email (no Drip version exists).
- **Sequences** ([`sequences.ts`](src/lib/courses/emails/sequences.ts), words in
  [`sequence-emails.ts`](src/lib/courses/emails/sequence-emails.ts), table
  `course_email_sequences`, **migration 0090**): one row per (sequence, email),
  so a second order never restarts a series. Step k is due at **09:00 in the
  buyer's timezone (08:00 for the ASJ series, as Drip sent it — `sendHour`),
  `dayOffset` days after they paid** (Drip's "wait N days, send at 9:00"); the **hourly** cron sends what's due inside 08:00–21:00
  local, claims each step by compare-and-swap on `next_step` and rolls it back
  if the send fails; a late step never bunches (≥20 h before the next).
  - `asj-weekly` — **Week 2 … Week 40**, one a week, each opening that week in
    the CiRCLE, and **nothing else**: Drip's day-3 note (additional videos /
    the Dutch Kennisdatabank) is left out on purpose in both languages — no
    videos, no knowledge base, no other mails (Jacob, October 2026). Week 1
    rides the confirmation, exactly as in Drip, and every step lands at
    **08:00** local as Drip's did. Everyone who
    holds the ASJ in English: standalone, a bundle, the course-checkout bump, or
    "both editions".
  - `asj-weekly-nl` — the same 39 weeks **in Dutch** (Authentiek Zingen,
    [`asj-weeks-nl.ts`](src/lib/courses/emails/asj-weeks-nl.ts)), for buyers
    who chose the Dutch edition only (`language_choice = 'nl'`); its stop page
    speaks Dutch too, and its buttons open the Dutch edition in the CiRCLE.
    Same `asj` switch. Every week is the Dutch Drip copy (the twelve missing
    from the mailbox came from the paused Drip series itself) except week 30,
    which Drip only ever sent inside its "Week 29 en 30" mail and is
    `translated`; Drip's combined
    week 29+30 mail and its "Integratietijd" pause are flattened into the same
    one-a-week rhythm as the English series. It only enrols anyone while every
    week 2–40 has its words (`ASJ_NL_COMPLETE`), so a week deleted from the
    file stops new Dutch enrolments rather than sending a series with a hole.
  - `twelve-week` — day 1 "See you in Q&A?", day 2 "How to pace yourself",
    week 2, week 6, week 12 (Q&As closing — standalone only; Drip's "Week 12
    Check-In", rewritten since its words can't be read), and for path
    buyers who chose to wait, "Your certification course is open" at week 13
    (Drip's "Activate the Certification Course Now", minus the activating).
  - `certification` — the day-1 / day-2 notes' certification twins.
- **Taking over the people already on Drip's weekly series**
  ([`drip-takeover.ts`](src/lib/courses/emails/drip-takeover.ts)): most of
  Drip's ASJ / Dutch series subscribers bought before the site took payments,
  so "Bring in earlier buyers" can't reach them. Drip knows where each stands
  (`last_sent_email_index` / `last_sent_email_at` on the series subscription;
  `weekReached` maps an index to a week — the Dutch series drifts after week 28
  around its combined "Week 29 en 30" mail and "Integratietijd"). **Take over
  from Drip** (per series on `/admin/emails/courses`, `drip_takeover_on:<seq>`)
  makes the hourly cron move a batch per tick: enrol at the **next** week, due a
  week after their last Drip email at 08:00 their time (or the next tick when
  that is already past — the paused Dutch series), the start set back so later
  weeks follow a week apart, never a backlog; then **remove them from the Drip
  series** (`removeFromCampaign`) in the same step, so nothing needs pausing by
  hand and nobody gets a week twice. Only while the `asj` switch is on too.
  Each person settles once (`events` claim `drip-takeover-<seq>-<email>`:
  moved / already-on-site / complete); left on, it picks up late arrivals.
  **The 12-week students too** (`drip_takeover_on:twelve-week`): their notes
  are steps in the `prod_SVH_12w` *workflow*, not a series, so there is no index
  to read and nothing to remove them from — but that workflow writes the day
  their 12 weeks began (`prod_SVH_start`). Everyone tagged `prod_SVH_12w` whose
  12 weeks are still running joins the site's series at the first step still
  ahead on their own schedule (as "Bring in earlier buyers" does), in their
  Drip `time_zone`; path students (`prod_SVH_9m` too) as path-wait while
  `prod_SVH_9m_status` reads "not activated", else path-now, and only once the
  path switch is on. Drip's six email steps are set to draft by hand the same
  day — the workflow keeps running. The certification course needs no
  takeover: its notes are day 1 and day 2.
- **Stopping is per series, and easy**: every sequence email carries a visible
  "Stop these … emails" button → `/courses/emails?t=<id>.<sig>`
  ([`stop-link.ts`](src/lib/courses/emails/stop-link.ts), HMAC over
  `ADMIN_SESSION_SECRET`, domain `sd-seqstop:`), which acts on **POST only** (a
  link prefetcher can't stop anyone) and offers "Start them again" from the step
  it stopped at; the `List-Unsubscribe` header points at
  `/api/courses/emails/stop` (RFC 8058 one-click), which stops the series too.
  Neither is an unsubscribe from Songdance, and neither touches the course. A
  series also stops on a **full** refund (`status='refunded'`) or an address in
  `email_suppressions`.
- **"Bring in earlier buyers"** (admin, per sequence): orders paid *before* the
  switch stay Drip's, until this joins them **at the step their own schedule
  has reached** (never from the start), respecting each order's own switch (a
  path buyer stays Drip's while the path switch is off). Press it only once the
  Drip workflow is off.
- **Where the words came from**: the Drip API can't read the emails inside a
  **workflow** (only their titles); it can read an **email series** (the Drip
  connector's `get_campaign_email`), which is how the ASJ series was checked
  against Drip in October 2026. The workflow copy was recovered from Jacob's
  Gmail — the ASJ "Authentic Singing Week N" series (originals + customers'
  quoted replies, an older and fuller version than today's Drip; weeks
  11/31/33/35 then came from the Drip series itself), its Dutch twin "Authentiek Zingen Week N" (from
  info@songdance.be), and Jacob's own May 2026 test purchase of the path (the
  12-week workflow, the path welcome). Each file's header says what changed and
  why (CiRCLE instead of activation links, "Year Course" → journey, copy-book
  laws). The Grief Course and the standalone certification had no Drip welcome
  on record: theirs are new.
- **One sanctioned exception to copy-book law 2**: the ASJ **"Let Go – Let In"
  trilogy (weeks 28–30) and week 31 keep their letting-go language as the
  sessions were made** — Jacob's call (October 2026): this is a singing
  journey, not the SVH practice the copy book governs. Don't "fix" them, in
  either language. (Weeks 15 and 19 were rewritten for law 2 and can be put
  back the same way if he asks.)
- **No refund promise in the confirmations** (Jacob, October 2026) — the
  receipt (`orderPanel`) closes them, with room above and below it.
- **Every one opens on a picture** ([`images.ts`](src/lib/courses/emails/images.ts)):
  a confirmation on its course page's own hero (the ASJ welcome on its Week 1
  session picture), each 12-week / certification note on a different retreat
  photo, each weekly ASJ email (both languages) on that week's session picture
  (`asjWeekImagePath`). All from the R2 library, checked at the shell's 558×260
  crop (`pos` moves the crop off a face); a new course or note picks one there.
- Tracks as `course_confirmation_<unit>` / `course_seq_<sequence>_<step>` in
  `email_sends` (labelled on `/admin/emails/stats`). Sequence mail is from
  `MARKETING_FROM` (Jacob); confirmations from the transactional sender.

## Sacred Remembrance — India, February 2027 (a retreat in US dollars)

`/retreats/sacred-remembrance` (short: `/sacred-remembrance`, `/india`) sells **Sacred
Remembrance: a pilgrimage and ashram immersion in Rishikesh, 23 February – 1 March 2027**,
held by **Vandana Sharma** (The Resonant Collective, Florida; she trains in SVH with Jacob)
with Selestine Overholser, offered by Songdance (Jacob, 17 Dec 2026). The Dolphin & Sound
pattern: product `sacred-remembrance-2027` (migration 0118), rooms as tiers + inventory units,
"free until paid", the waiting list, the balance link. One file holds the facts the page, the
form and the checkout read: [`src/lib/registrations/sacred-remembrance.ts`](src/lib/registrations/sacred-remembrance.ts).

- **Jacob's decisions**: base price **US$2,222, charged in USD**; a **15% deposit**; **no VAT**
  (`vat_rate 0.0`, held in India, like the boat in Egypt); **14 guests**; room prices in steps
  of $222; **no private room** ("don't have the capacity"), so every place is one of two
  sharing a room.
- **Rooms**: three nights at **Sri Bhagvatam** (Laxman Jhula, the whole house is the group's),
  three at the ashram **Swami Rama Sadhaka Grama** (part of every price, no inventory). The
  seven double rooms are sold by the place (`shared_tier_id`, no `solo_tier_id`): Deluxe,
  mountain view (Rama, Kalki) **$2,222**; Super Deluxe, Ganga view (Parshurama, Vamana)
  **$2,444**; Suites, Ganga view (Matsya, Kurma, Krishna) **$2,666**. The eighth room, the
  **Buddha** royal suite (sleeps three), is the team's: `status 'reserved'`, never sold. To
  sell it after all, set it to available on `/admin/retreats/sacred-remembrance-2027`. What is
  charged is the tier's price in the database; `priceUsd` / `label` in the facts file are what
  the static page prints, and `tests/sacred-remembrance.test.mjs` keeps the two the same.
- **Checkout** (`/api/registrations/sacred-remembrance-checkout`): the dolphin checkout with the
  deposit at 15% (the form's default choice), every amount through `formatMoney` with the
  product's currency, Company + VAT number, and **no bank transfer** (the Songdance account is
  a euro account): card through Stripe, or PayPal. **The rest is due by
  11 January 2027, the day booking closes, and Songdance collects it** (Vandana asked, Jacob
  said yes, 18 Dec 2026: one party holds all the money; `SR_BALANCE_DUE_LABEL`, until then a
  default of 23 January). The deposit is offered for as long as booking is open
  (`srDepositOpen`); after that the form hides it and the checkout charges in full whatever
  was posted.
- **The balance follows the booking's currency** (`balance.ts`, `balance-email.ts`,
  `registrations/balance.astro`): the amount is printed with `formatMoney`, and for a booking
  that is not in euros the bank-transfer block is left out of the email and the page
  (`balanceOffersBankTransfer`), which then offer the online link alone. The euro retreats read
  as before.
- **The guest gets a confirmation from the site** ("Your place on Sacred Remembrance is
  reserved", [`sacred-remembrance-email.ts`](src/lib/registrations/sacred-remembrance-email.ts),
  from `notifyRetreatOrder`, so every first-payment path sends it; claim
  `retreat-confirmation-<id>`, previewed on `/admin/emails`). Drip is cancelled, so without it
  a retreat guest hears nothing. The other retreats have none yet.
- **The page** (`src/components/sacred-remembrance/SR*.astro`, `src/styles/sacred-remembrance.css`,
  everything under `.sr-site`, colours from the brand tokens): hero, Jacob's note "The
  motherland of sound" (mantra and sounding as two doors), what the week holds, a plum band
  with Vandana's line, the arc of the week, the Ganga Aarti on night, where we stay with the
  room cards, photographs, guides, practical, questions, the form, the waiting list. Rules that
  hold for its words: Vandana's phone number stays off the page; nobody from her circle is
  named without Jacob's yes; a facilitator who is not confirmed is not promised; her programme's
  phase names are left out (one of them is "Release"); what is still being arranged (a kirtan
  at Neem Karoli Baba's ashram, the Kunjapuri sunrise) stands under the timeline as "hoped
  for". "Included" lists only what her messages and the hotel's quote carry: lunch at the house
  and airport transfers were not confirmed, so they are not promised.
- **The hero is night with one flame, and a scroll scene** (18 Dec 2026, after Jacob's "Can we do
  even better?" on the first one, then "the text shifts and the boxes appear and the ganga
  appears"). It opens on Vandana's photograph of an aarti lamp held out over the Ganga
  (`aarti-flame.webp`, masked into the night, an ember glow breathing behind it) beside the
  words. The inline script at the foot of `SRHero.astro` adds `is-live` and moves one number,
  `--p`, from 0 to 1 as the hero is scrolled; the stylesheet's "the scroll scene" block does the
  rest with the `translate` and `scale` properties (so nothing fights the entrance animations):
  the flame gives way to the river at dusk (`ganga-dusk.webp`, also the share image), the
  headline draws in and the lines gather, and the facts (dates, place, group, stay, the booking
  deadline; `.sr-hero-facts`, the deadline cell carries `data-sr-bookby`) rise in one by one.
  **Where the scene fits the screen it stays in place** (`is-pinned`: the hero is as tall as the
  screen plus the scroll, its stage sticks under the nav, the river opens across the whole stage
  as `.sr-hero-vista`); on a phone, or where it does not fit, the hero scrolls as any section
  and the river appears in the flame's own frame. **`.sr-site` is `overflow-x: clip`, not
  `hidden`**: with `hidden` nothing inside it could stick, which is also why the nav scrolled
  away until this change and stays on screen since. With "reduce motion" on, without the
  script, or in a browser without `overflow: clip`, the hero is the still one: the flame, every
  fact in place. "From $2,222" under the buttons is the lowest `priceUsd` of `SR_ROOMS`.
- **Photographs** are Vandana's own (her brief: real photography only, never generated), shipped
  in `public/images/sacred-remembrance/`. Her folder holds no picture of Sri Bhagvatam, so
  **the house, its hall and its seven rooms are the hotel's own photographs** (`bhagvatam-*.webp`,
  `room-*.webp`), taken from rishikesh.sribhagvatam.com on 17 Dec 2026 when Jacob asked for them:
  the house and the hall as two splits, six pictures of the house (`SR_HOUSE_PHOTOS`), and one
  band per room category with a picture of each of its rooms (`photos` on `SR_ROOMS`, the room's
  name on the picture). The Buddha suite is the team's, so its room is not shown. The two
  pictures on the hotel's wellness page are machine-made and were left out. A test keeps every
  listed file present. The `/events` card points at one of Vandana's: an `image_key`
  that starts with `/` is a site path used as it is, anything else is still an R2 key under
  `/media/` (`imageUrl` in `events/db.ts`).
- **A new retreat's staff rows must be `host = 1`** here too (Vandana, Selestine), or they read
  as guests in the intake and the capacity table.
- **The deadline to book is 11 January 2027** (Jacob, 18 Dec 2026; `SR_BOOK_BY_LABEL` /
  `srBookingOpen` in the facts file, change the two lines together). The page says it in the
  hero, under the rooms, over the form, in the practical notes and in the questions. The
  checkout refuses a new booking once that day is over anywhere on earth (noon UTC on the
  12th, logged `checkout.closed`), and the form then makes way for a note that sends people to
  info@songdance.co; its GET answers `booking_open`. **A waiting-list claim link still books**:
  that place was offered by hand.
- **Songdance keeps 15% of the revenue, the rest is Vandana's, less transaction fees** (Jacob,
  18 Dec 2026: "our share for promoting this"). Read as: 15% of what the guests paid, refunds
  taken off first; the fees Stripe and PayPal took come out of Vandana's part, never out of the
  15%. The rule is one entry in `REVENUE_SHARES`
  ([`revenue-share-rules.ts`](src/lib/registrations/revenue-share-rules.ts), pure, `npm test`),
  and **`/admin/retreats/sacred-remembrance-2027` → "Revenue share"** shows it (a retreat with
  no entry has no such section): received so far, still to come and expected total, each split,
  then one line per booking that adds up to the total line. **Each payment's fee is read from
  the gateway itself** ([`revenue-share.ts`](src/lib/registrations/revenue-share.ts)) the first
  time the page is opened after it (Stripe: the payment's balance transaction, a euro fee
  brought back to dollars at that payment's own rate; PayPal: the capture's `paypal_fee`,
  `getCaptureFee`) and kept in `events` (`retreat.fee.read`, `retreat-fee-<payment id>`). A fee
  not read yet is marked with a star and the page says Vandana's figure is too high by it; a
  payment marked paid by hand has no fee; a refunded payment's fee still counts. The report
  also says what arrived on Songdance's accounts after fees, per currency. It tracks no payout
  to Vandana: what was sent to her is not recorded anywhere yet.
- **`/vandana`: Vandana's own page of that report, behind a password** (Jacob, 18 Dec 2026;
  [`src/pages/vandana.astro`](src/pages/vandana.astro),
  [`partner-dashboard.ts`](src/lib/registrations/partner-dashboard.ts), tested by `npm test`). The
  same loader as the admin's "Revenue share", in her words ("Yours"): places paid, paid by the
  guests, hers so far, the whole picture and each booking. The gate is the `/ads` one: the password
  is Jacob's word, kept as the default in that file, and replaced by setting the Worker secret
  `VANDANA_DASHBOARD_PASSWORD`; the cookie (`sd_partner_vandana`, 30 days, only sent to `/vandana`)
  is signed with a key derived from `ADMIN_SESSION_SECRET` and the partner's key, so it is no
  admin or ads session; a signed-in admin sees the page without it. Because the password is a short
  word, **wrong ones are counted** (`events`, kind `partner.login.failed`, source `partner:vandana`,
  nothing about the visitor) and the form closes for 15 minutes after 8. **A guest is a first name
  and an initial there** (`guestShortName`), with no address or phone number; the page is
  `noindex`, never cached, and links nowhere into `/admin`. Before migration 0118 has run it says
  the retreat is not open yet. Another partner's page is one more entry in `PARTNER_DASHBOARDS`
  and a page file of its own.
  **A page that posts a form to itself must not set `no-referrer`** (18 Dec 2026): the page did,
  a browser then sends `Origin: null` with the form, and Astro's origin check (on by default)
  answered every sign-in "Cross-site POST form submissions are forbidden", in every browser.
  `astro dev` does not run that check, so it only shows on a deployed version; the page now
  says `same-origin`, which still tells no other site its address, and a test keeps it so.
  `/Vandana` in any other case is sent to `/vandana` (`ANY_CASE_PATHS` in `worker-entrypoint.ts`).
- **Booking conditions in the form** (`SRConditions.astro`, a **draft** of 18 Dec 2026 that Jacob
  and a lawyer still read; **closed until clicked**, Jacob the same day: a `<details>` whose closed
  face says what the nine points are about, opened too by any link to `#conditions`, such as
  "booking conditions" beside the tick-box): who organises the journey (Vandana) and what Songdance does (offers
  it, takes the registration and the payments), what the place covers, travel, insurance, health,
  "Paying" (every payment goes through this site, the rest by 11 January), "registration is
  final", "If a payment is returned" (the payment processing fee is not refundable, **unless the
  law gives the guest the right to the full amount**: when an organiser cancels a package the
  traveller is owed everything back, so that clause must stay), and that `/terms` applies to the
  rest (its article 1.4 allows special
  conditions). **It says nowhere that Songdance is not liable**: under the package travel rules a
  seller cannot sign that away, and a retailer of an organiser outside Europe carries the
  organiser's duties. What moves that risk between the two is the written agreement between
  Songdance and Vandana (a Claude Doc, draft of the same day; not in the repository). Open: article
  8.4.1 of the terms gives 50% back on a full payment up to 8 weeks before, while this page says
  final.
- **Vandana's picture** on her card (`vandana-harmonium.webp`) and **Selestine's picture**
  (`selestine.webp`) are the ones Jacob sent on 18 Dec 2026 (a second, close portrait of Vandana
  sent with hers looks machine-made and was left out). The Aarti
  quote ("Way beyond a holiday with a view, this is a devotional homecoming.") and the lines
  about the house as a warm, cosy home in the lap of the Ganga are wording Vandana and Jacob
  agreed that day; keep them as they are.
- **No intake exists for it** until someone presses "Create the intake for this retreat" on its
  admin page. The retreat itself is in `/admin/retreats` and on `/events` only once migration
  0118 has run, which is on merge.

## Retreat price — two discounts, neither of them a coupon

A retreat has no coupon codes. A booking charged less than its tier price came
down one of exactly two ways, both applied in
[`/api/registrations/checkout.ts`](src/pages/api/registrations/checkout.ts) and
both re-priced server-side (the client only asks):

- **The cook-help role** — 30% off the tier, stored on the row as
  `role_discount_cents`.
- **The Easter egg** — drag the heart into the house on the registration page
  (`RBRegister.astro`) for **10% off the running total**
  (`EASTER_EGG_DISCOUNT`), applied after any role discount. It is stored in **no
  column**: only the reduced `amount_cents` and the receipt line ("… (10%
  discount)") carry it, which is why registration #53 read €535.50 against a
  €595 tier with the admin page insisting "None — full price". All three
  checkout branches now log `easter_egg_discount_cents` in their checkout
  event, and `/admin/orders/R-<id>` re-derives it (tier price − role discount −
  `amount_cents + balance_due_cents`, so a deposit booking isn't read as a huge
  discount) and names it in the coupon note. Anything reporting a retreat
  discount must account for both — the role column alone calls a discounted
  booking full price.

## Retreat payment — three buttons, one of them not a gateway

Both retreat forms (`RBRegister` château, `DSRegister` boat) offer **Pay
online** (Stripe), **Pay with PayPal**, and **Pay by manual IBAN bank
transfer**. The third is not a gateway and must never be treated as one:
nothing is created at Stripe or PayPal, no webhook will ever fire, and the
money appears in the bank days later. Logic in
[`src/lib/registrations/bank-transfer.ts`](src/lib/registrations/bank-transfer.ts)
(account, reference, email) and
[`src/lib/client/bank-transfer-panel.ts`](src/lib/client/bank-transfer-panel.ts)
(the on-screen panel).

- **`parseProvider` deliberately never returns `bank_transfer`.** Most
  checkouts only branch on `=== 'paypal'`, so a widened return value would
  fall straight through to the Stripe path and open a card session on a row
  stamped bank_transfer. A checkout that offers the transfer opts in ahead of
  that call with **`wantsBankTransfer(payload.provider)`** — only the two
  retreat checkouts do. `OrderProvider` (= `PaymentProvider | 'bank_transfer'`)
  is what the `provider` **column** may hold; `PaymentProvider` stays "a
  gateway". No migration: the column has no CHECK constraint.
- **The hold is days, not minutes.** The row is an ordinary `pending`
  registration, but with `hold_minutes = BANK_TRANSFER_HOLD_MINUTES` (7 days)
  instead of 30 — at 30 minutes the room would go back on sale under someone
  who has already sent the money. Everything downstream (availability,
  `beds_sold`, the waiting-list hold) already keys on `hold_expires_at`, so
  nothing else changed. When it lapses the row is *not* deleted: a late
  transfer can still be marked paid by hand.
- **The reference is `SD-<registration id>`** (`bankTransferReference`),
  derived not stored, and is what the guest puts in the communication field
  and what Jacob matches the bank line against.
- **No redirect.** The checkout answers with `{ bank_transfer: {…} }` instead
  of a `checkout_url`, and the form swaps itself for the details panel — so
  the account details are on screen *and* in the email, and nothing about the
  booking is guessable from a URL.
- **Confirming it is the admin's job**: `/admin/retreats/<slug>` shows an
  **awaiting transfer** pill plus the amount, IBAN, reference and hold expiry
  on the row, and the ordinary **Mark paid** button (relabelled "Transfer
  received — mark paid") does the rest — it already runs every side-effect a
  webhook would: `assignRoomOnPaid`, `settleWaitlistOnPaid`, Drip, SD-ORDER.
  It also stamps the synthetic `manual-<id>` payment intent, which is why
  `/admin/orders` has always read such a row as "Bank transfer"; the provider
  column now says so from the moment of booking, before any payment intent
  exists. A bank-transfer order is **never refundable from the admin**
  (`isRefundable`) — the money goes back out of the bank by hand.
- **We raise the invoice, because Quaderno cannot.** Almost every retreat
  invoice comes from the native Stripe/PayPal→Quaderno connector: the gateway
  reports the charge and Quaderno makes the document. A transfer has no
  gateway, so nothing invoiced it at all — the money landed and the books
  stayed empty. [`retreat-invoice.ts`](src/lib/registrations/retreat-invoice.ts)
  fills that gap on both mark-paid paths, and **only** for money no gateway
  saw: `invoiceRetreatBooking` refuses anything that is not a `bank_transfer`
  row (a Stripe row marked paid by hand is the connector's to invoice, and a
  second document would bill the guest twice on paper), `invoiceRetreatBalance`
  is for the hand-settled balance whatever gateway took the deposit. Both are
  idempotent on an `events` claim (`retreat-invoice-<id>` /
  `retreat-balance-invoice-<id>`, kind `retreat.invoice.created`), release it
  on failure so the button retries, and never throw into the admin action.
  **The tax is not the course rule**: a course passes `tax_class: 'eservice'`
  and lets Quaderno derive destination VAT or reverse-charge from the contact
  — for a retreat that is wrong both ways. A physical event's place of supply
  is where it is held (Art. 53), B2C and B2B alike, so the rate comes from
  `products.vat_rate` and is passed explicitly as `tax_1_rate`. That column
  really varies: **0.21** for the château in Belgium, **0.0** for the boat in
  Egypt. `amount_cents` holds only what has been *charged* (the deposit on a
  deposit booking; `markBalancePaid` adds the balance to it later), so it is
  the sum to invoice as it stands — never a total to subtract the outstanding
  balance from. A row already marked paid before this existed can still get
  its invoice: `/admin/retreats/<slug>` shows **Create Quaderno invoice** /
  **Invoice the balance** on exactly the rows that are missing one
  (`/api/admin/quaderno-invoice`, which re-derives eligibility from the row
  and trusts nothing in the form). The balance table's **Mark paid** raises
  that invoice too, and carries a **no invoice** tick to settle without one
  (`skip_invoice`, recorded on the `registration.balance.paid` event) — no
  claim is written, so the row keeps its "Invoice the balance" button.
- **Every line we send Quaderno is GROSS, on `total_amount`** — never
  `unit_price`. The API defines `unit_price` as the price *before* tax and
  adds the tax on top; `total_amount` is the line *after* tax, which Quaderno
  back-calculates the net from ([the item schema](https://developers.quaderno.io/api/)).
  Site prices include their VAT, so sending a gross figure as `unit_price` bills
  the guest a tax they have already paid and leaves the document
  **OUTSTANDING** for the difference (retreat invoice 2026-4052: €535.50
  charged → €535.50 + €112.46 VAT = €647.96, €112.46 "due"). Backing the tax
  out ourselves is not the fix either — at 21% a gross €100 has no exact net,
  so the total would drift by a cent. `InvoiceItem.gross_amount`
  ([`quaderno.ts`](src/lib/registrations/quaderno.ts)) is the only shape;
  both callers (retreat invoices, the manual course order) pass it, and the
  payment registered against the invoice is the same sum, so it reads PAID.
- **The email** (`buildBankTransferEmail`) is transactional, uses the shared
  retreat shell (`retreatEmail` in `waitlist-emails.ts`, which grew an
  optional `details` panel for it), and asks the guest to **reply when they've
  transferred** — a SEPA credit carries no callback, so that reply is the only
  signal that the booking has become payable. A failed send is logged
  (`registration.bank_transfer.email_error`) and never fails the checkout: the
  booking stands and the details are on screen either way.

## Retreat waiting list — and the offer that holds a place

A sold-out retreat used to be a dead end. Now the page offers a waiting list,
and when a place frees up the admin offers it to someone from
**`/admin/retreats/<slug>` → "Waiting list"**. Table `retreat_waitlist`
(migration 0080), logic in
[`src/lib/registrations/waitlist.ts`](src/lib/registrations/waitlist.ts).

- **Joining** — [`RetreatWaitlist.astro`](src/components/RetreatWaitlist.astro)
  sits under the registration form on both retreat pages and **reveals itself**
  when any of the rooms it lists is full (all of them, or just the one someone
  wanted); the sold-out badges link to it (`#waiting-list`). `POST
  /api/registrations/waitlist` upserts on (retreat, email) — joining twice
  updates, never duplicates — and confirms by email. Someone who left the list
  and comes back rejoins at the **back** of the queue; the people who waited
  through keep their place.
- **Offering** — the admin picks the room and a window (default 48h) and the
  button emails a **claim link**
  (`/retreats/<page>?claim=<token>#register`, `RETREAT_PAGE_PATHS` maps the
  slug → page; a retreat missing from that map can't be offered). The send is
  what makes it real: **a failed email rolls the hold back**
  ([`waitlist-offer.ts`](src/lib/registrations/waitlist-offer.ts)).
- **An offer is a real hold, not just an email.** While it stands, that place
  stops being sold: `countActiveOffersByTier` is subtracted from public
  availability everywhere a visitor is shown or sold a place —
  `/api/registrations/availability`, the dolphin GET, and both checkout
  capacity guards. The claim link passes its token, which excludes **its own**
  hold, so the room reads open for the person it's kept for and for nobody
  else. Holds are per **tier**: in the château's room model two tiers can share
  a physical room, so a booking on a *different* tier can still consume the bed
  — the same coupling that already exists between two ordinary bookings.
- **The hold lifts exactly when the booking takes the place instead** — never
  both at once, never neither. Paid → lifted. Pending **with a room assigned**
  (the château, where checkout takes the room immediately) → lifted. Pending
  **with no room** (the boat: "free until paid", migration 0074) → the hold
  stands, or the promised place would go back on sale while the guest is on the
  payment page. Starting a second checkout on the same claim link releases the
  first (`releaseClaimCheckoutHold`), so one offer never holds two rooms — the
  second of which could be the next person's place.
- **Closing the loop** — the checkout records the booking on the entry
  (`attachRegistration`) and `settleWaitlistOnPaid` flips it to `booked` when
  the money lands. It is called from **every** paid path (Stripe webhook,
  PayPal fulfilment, admin "Mark paid"), alongside `assignRoomOnPaid`.
  Offers that run out are swept to `expired` by the **hourly cron**
  (`expireLapsedOffers`) — but never while the guest's own checkout is still in
  flight.
- **Admin** — the section lists the queue (position = join order among the
  people still waiting), each person's preference, notes and contact details,
  the live offer with its expiry and copyable claim link, and the booking it
  produced. Per row: offer / re-offer, withdraw, mark declined, put back on the
  list, delete. Plus "Add someone by hand" for the ones who ask by email (no
  confirmation email — you're already in the conversation). The retreats index
  shows "N waiting" per retreat.

## Retreat balance — bank transfer first, and a hand to close it

A retreat booked with a 50% deposit owes the rest before the retreat. The
"pay the remainder" email is sent by hand from **`/admin/retreats/<slug>` →
"Balance due"** (one person, or everyone at once); the sender lives in
[`src/lib/registrations/balance.ts`](src/lib/registrations/balance.ts), the
**words in [`balance-email.ts`](src/lib/registrations/balance-email.ts)** so
`/admin/emails` can preview and test-send it beside the lifecycle mail.

- **Two ways to settle, bank transfer first.** The email leads with the
  Songdance account (`BANK_TRANSFER` — Songdance BV, `BE43 0689 3690 1001`; a
  SEPA transfer needs the IBAN alone, so no BIC is quoted), the amount, and a
  **transfer reference** — `balancePaymentReference(id)` = the same `R-<id>`
  order number `/admin/orders` searches on. It asks the guest to **reply**
  once they have sent it (`BALANCE_REPLY_TO`, which is also the send's
  Reply-To — they must not drift). The Stripe/PayPal checkout link follows as
  the alternative, on the gateway the deposit was paid with.
- **The emailed pay link is OURS, and it never expires** (September 2026). It
  used to be the gateway's own URL, minted at send time — and a Stripe Checkout
  Session lives **24 hours at the outside** (`expires_at` cannot be pushed
  further), a PayPal approve URL less. A balance due "before 1 September" is
  read days or weeks after it is sent, so by the time the Dolphin & Sound guests
  clicked, every link was dead and Stripe met them with *"You're all done here —
  You've either completed your payment or this checkout session has timed
  out"*, which reads as **the money already left their account**. The email now
  carries `/registrations/balance?t=<id>.<sig>`
  ([`balance-link.ts`](src/lib/registrations/balance-link.ts), HMAC over
  `ADMIN_SESSION_SECRET`, domain-separated `sd-balance:`), and the gateway
  session is minted **on the click** by `createBalanceCheckout` — so the link
  keeps working, always charges the balance *as it stands today*, and once the
  balance is settled the page says so in our words. `sendBalanceInvite` touches
  no gateway at all now; it only builds the link, sends, and stamps
  `balance_invite_sent_at`. The page ([`balance.astro`](src/pages/registrations/balance.astro))
  302s to the fresh checkout; `?stay=1` renders its panel instead (bank details
  + a "pay online" button) and is the gateway's **cancel_url**, so backing out
  of Stripe lands somewhere useful rather than in a redirect loop. Both
  gateways hand back the *same* object for a repeated idempotency key, so the
  key is bucketed by the hour — a double-click is cheap, tomorrow's click is a
  live session. **Anything emailing a payment link people will read later must
  do the same**; a gateway URL in an inbox is this bug again.
- **The link is on the admin page too** — a **Pay link** column in the "Balance
  due" table, copyable into a reply for anyone who lost the email (or got one
  of the expired ones).
- **The email names no deadline unless one is passed in.** `buildBalanceEmail`'s
  `due_label` used to come from a fixed `BALANCE_DUE_LABEL` constant ("before 1
  September 2026") that nothing ever moved, so from 2 September every send told
  the guest their balance was due before a day that had already gone. The
  constant is gone; `due_label` is optional and unset, and the sentence reads
  "is now due." A **live** deadline may be passed again — but a hard-coded date
  in a shared constant will go stale silently, so it has to come from something
  that knows today. (The dolphin sales copy still names 1 Sept 2026 in
  `DSRegister`/`DSFAQ`/`DSPractical` and `dolphin-checkout.ts`'s `BALANCE_DUE` —
  a new deposit booking is quoted a passed date, and what replaces it is the
  owner's call.)
- **A bank transfer has no webhook**, so the balance table carries a **Mark
  paid** button per row (`/api/admin/balance/mark-paid`, admin-gated) next to
  Send/Resend link, and the transfer ref beside the amount so a statement line
  maps to a person. It does exactly what the two paid paths do
  (`markBalancePaid` → roll the balance into `amount_cents`, `recordRetreatOrder`
  to lift the Drip order from deposit to full, log
  `registration.balance.paid`) — **no** re-fired "Completed registration" Drip
  event and no SD-ORDER, same as the Stripe/PayPal balance handlers. It
  refuses a row that is not paid, already settled, or owes nothing, so a
  double-click can't log twice.

## One intake for courses and retreats (December 2026)

Jacob, 7 Dec 2026: **one intake system across courses and retreats, the retreat's more
extensive**, and **three classifications only: SAFE, KEEP AN EYE, RED FLAG** ("needs a call"
and "further investigation" are gone). Migration 0115.

- **A program is a course or a retreat**: `intake_retreats.kind` (the table keeps its name),
  chosen on `/admin/intakes/retreats`. `stepsForKind` ([`steps.ts`](src/lib/intake/steps.ts))
  gives a course the **shared core** (who you are, what brings you, therapy and whether it was
  discussed, a recent event, medication yes/no, dissociation, diagnoses, suicidality, support,
  the three agreements) and a retreat **everything**: the steps marked `scope: 'retreat'`
  (experience, sleep, energy, self-regulation, which medication, substances, trauma history,
  physical notes) come on top. A course's words are `COURSE_NL` / `COURSE_EN` over the retreat
  copy (`stepCopyForKind` in [`copy.ts`](src/lib/intake/copy.ts)); the assessor's message opens
  with `Soort intake: CURSUS` or `RETREAT` and its prompt weighs the two differently.
- **One record per person** ([`record.ts`](src/lib/intake/record.ts)): `intake_people`, keyed by
  the lower-cased address, holds name, phone and language, **never health**. Every intake is a
  new row in `intake_submissions` with `person_id`, `kind` and `previous_id` (the one before), so
  the submission page lists all of a person's intakes and **what changed** since the last. A
  returning person who opens **their own invitation link** finds their earlier answers filled in
  (`earlierAnswersForInvitee`, the form's `seed`) with a line saying so; the agreements are
  ticked anew. Never without a valid token.
- **The emails go exactly once, from wherever the assessment finishes**
  ([`notify.ts`](src/lib/intake/notify.ts)). Until this change the hourly catch-up
  (`sweep.ts`) finished an assessment the submit's `waitUntil` lost and **sent nothing**, so a
  RED FLAG could sit unseen. Now `sendIntakeEmails` claims Jacob's email per classified state
  (`assessor_emailed_at` / `assessor_emailed_class`: an intake mailed without a class is mailed
  again once the catch-up classifies it) and the person's "Arrived" once
  (`confirmation_emailed_at`); a failed send gives its claim back for the next hourly run. The
  migration marks every older row as already mailed. **The email's content is unchanged**
  (the full answers): whether it keeps them is Jacob's open decision.
- **Old classifications**: the migration maps the column (VEILIG → SAFE; NEEDS A CALL and
  FURTHER INVESTIGATION NEEDED → KEEP AN EYE; the old value kept in `classification_original`)
  and `normalizeClassification` reads an old heading in an assessment's text. The assessor runs
  on Claude Opus 5.5, like the travel-questions tool.
- **Questions per course or retreat, and which have none** (8 Dec 2026,
  [`flows.ts`](src/lib/intake/flows.ts), [`flows-db.ts`](src/lib/intake/flows-db.ts)):
  `intake_retreats.flow_json` = `{ steps: [built-in keys], extra?: { why, questions } }`, NULL
  = the kind's default. `validateFlow` refuses unknown keys and a follow-up without its
  question, and always keeps `welcome`, `full_name`, `email`, `consent`. `extra` is the travel
  section's shape and validator; its answers are `extra_<key>`, spliced before "anything
  else", and **the assessor reads them** (the travel answers it never does). Every reader goes
  through `event.flow` (`resolveEventWithDb`): the form, the submit's required check, the
  assessor, the submission page. **`/admin/intakes/flows`** lists every active course and
  retreat (`products`) with its questions or **No intake**: give a product an intake (a program
  keyed by its slug, linked by `product_id`), tick questions, paste own questions, back to the
  default, or switch it off (nothing deleted). A product with no program has no intake.
- **Claude changes the questions, never reads the answers**: `AppBridge.intakeFlows` and
  `AppBridge.saveIntakeFlow` ([`app-bridge/intake-flows.ts`](src/lib/app-bridge/intake-flows.ts);
  actions `create` by product slug, `save`, `default`, `off`, `on`; logged `app.intake_flow`)
  for the app's MCP tools. **Deploy order: this site first.**
- **The weekly report** ([`weekly-report.ts`](src/lib/intake/weekly-report.ts)): Mondays from
  08:00 Brussels, from the hourly cron, to Jacob: the past seven days' intakes by outcome (RED
  FLAG, KEEP AN EYE, SAFE, not assessed), older intakes still without an assessment, and
  invitations a week old with nothing back, each linked to the admin. **Names, programs and
  outcomes only**, never an answer or an assessment's text. Claimed once a week in `events`
  (`intake-weekly-<Monday's date>`), released on a failed send.
- **The 12 weeks and the certification course** (8 Dec 2026, Jacob): each course has its own
  intake (`svh-12week`; `cc-cert` and `cc-bundle` with the same questions: the core plus the
  certification's own). **A flow may ask only what is new** (`onlyNew`, the admin's "Ask only
  what is new" tick): someone who sent an intake within `CARRY_OVER_DAYS` (365), opening this
  one from their own invitation, is asked only the questions they have not answered; the rest
  is carried over (`carriedKeys` in `record.ts`, those screens hidden like a prefilled name),
  the welcome says so and "anything else" asks what has changed. The form sends the carried
  keys as `_carried`, which the submit keeps only behind an invitation and only for keys this
  intake asks; the assessor and the submission page mark them "(eerdere intake)". So the
  bundle is one combined form, and the upgrade from the 12 weeks is a small one.
- **The questions, 8 Dec 2026** (Jacob): gender beside age; therapy and psychiatric care are
  two questions (`therapist` + kind + discussed, `psychiatric_care` + discussed); the old
  combined `current_therapy*` steps are `scope: 'retired'` (asked by none, refused in a flow,
  still shown on older intakes with their own question); "worked with Jacob before" is a
  retreat question only.
- **A course's intake is made switched off** (`createIntakeForProduct`; a retreat's is on at
  once) and its questions show while off, so they can be set first. **Switching on records
  `active_since`** (migration 0116, `setIntakeActive`; switching on again keeps it, off clears
  it).
- **No email to course students: a card in the member app, for new students only** (Jacob,
  8 Dec 2026). `AppBridge.intakeCards({ emails })` ([`course-card.ts`](src/lib/intake/course-card.ts))
  answers which course intakes a member owes: a paid `course_registrations` row on the
  program's product, paid at or after `active_since`, and no submission to that program from
  that address. Each card carries the student's own invitation link (made on the first ask,
  `invitation_sent_at` left empty: never emailed), so the carry-over above works from the app.
  Only "due" and the link cross; never an answer or an outcome. The weekly report counts a
  course card open a week or more with the unanswered invitations. **Deploy order: this site
  first.**
- **Not built yet**: a lock on the course until the intake is in (asked, not decided), a "My
  intake" page, the checkout acknowledgment, and invitation emails worded for a course
  (`send.ts` still speaks of a retreat). Tested by `npm test` (`tests/intake.test.mjs`, the
  migrations on an in-memory SQLite).

## Retreat intake — invited from the retreat page, with a transport section per retreat

The intake (`/intake`, the screening form Claude assesses — `src/lib/intake/`)
and the retreats used to be two islands: inviting a retreat's guests meant
copying their addresses from one admin page and pasting them into another.
Now an intake retreat (`intake_retreats`) is **linked to its retreat product**
(`product_id`, migration 0085) and **`/admin/retreats/<slug>` → "Intake"** runs
it ([`retreat-intake.ts`](src/lib/intake/retreat-intake.ts)):

- **Link once**: "Create the intake for this retreat" (keyed by the product
  slug, so the link reads `/intake?event=dolphin-and-sound-2026`) or link one
  already made by hand on `/admin/intakes/retreats` (its invitees and answers
  come along). One retreat, one intake; unlinking deletes nothing.
- **The roster is every PAID, non-host booking**, one row per email address,
  beside its intake state. **Hosts are never invited** — a `host = 1` booking's
  address is skipped even as a hand-added invitee. Migration 0086 flagged them
  (Dolphin & Sound: Jacob, Jeremy; Ritual of Belonging: Jacob, Lesanne,
  Muriel); **a new retreat's staff rows must be flagged `host = 1` too**, or
  they read as guests here and as paying guests in its capacity table. Beside
  each guest: not invited / invited / reminded / final note /
  submitted, the assessment pill (→ the submission), and whether travel
  details are in. Invitees added by hand on the intakes page appear under the
  guests. A booking carrying a stand-in address (`…@placeholder.invalid` — the
  partners and co-facilitator booked onto a bed without an email) is **listed,
  never mailed**: `.invalid` can't deliver, so `emailable` is false and it has
  no buttons until a real address is added by hand.
- **Sending**: per person (Invite, then Reminder / Final once invited; Travel)
  or to everyone it applies to. Recipients are re-derived **server-side** by
  `eligibleFor` — the invitation only to those never invited, reminder/final
  only to invited-but-not-submitted, the travel email only to those whose
  intake is in but whose travel details aren't — so the count on a bulk button
  is exactly who it reaches, and a stale page can't mail someone who's done.
  The invitation row is created from the booking on first send (first name for
  the greeting via `tidyFirstName`, full name to prefill the form — new
  `full_name` column) and keeps its token, so links already sent keep working.
- **One sender** ([`send.ts`](src/lib/intake/send.ts)) behind both admin pages:
  builds the tokened link, paces bulk sends under Resend's 2 req/s, retries a
  429, stamps the `*_sent_at` column. The old `/api/admin/invitations/*`
  endpoints use it too.

### Assessments PDF, in English; a booking's email address (26 Nov 2026)

`/admin/intakes/retreat-pdf?event=<intake slug>` (the "Assessments PDF" link on the retreat
page) is in **English**: a cover with the overview, then one participant per page. The
assessor's section headings are Dutch and so are some assessments
([`translate.ts`](src/lib/intake/translate.ts)): an English one only has its headings put
into English on the page (`englishHeadings`, no call); a Dutch one (`looksDutch`) is
translated by Claude the first time the page is opened, one call per person from the page
itself (`/api/admin/intake-translate`), and kept in `events`
(`intake-assess-en-<submission id>-<hash of the Dutch text>`, so a re-run assessment is
translated anew). Print waits until they are in; one that fails is shown in Dutch with a
note. `&lang=nl` shows everything as written. No migration.

**Change email** on a booking (`/admin/retreats/<slug>` → Registrations, each row;
[`change-email.ts`](src/lib/registrations/change-email.ts), `/api/admin/change-retreat-email`):
the row keeps its id, the retreat's intake invitation, submission and travel answers move
to the new address (one the new address already holds there is left alone), and Drip
renames the subscriber when it knows the old address and not the new one. Logged as
`registration.email_changed`. The contact list and the member app are not touched.

### Transport section — built per retreat, on instruction

How people get to a retreat differs per retreat, so each one that needs it
gets a **`TransportSection`** in its own file,
`src/lib/intake/transport/<product-slug>.ts`, registered in
`TRANSPORT_SECTIONS` ([`transport.ts`](src/lib/intake/transport.ts)) **by the
retreat's product slug**. Two exist (first drafts written from the retreat
pages' practical info): `dolphin-and-sound-2026` (airport, landing date/time,
flight, same for the way home — for the shuttle) and `ritual-of-belonging-2026`
(car/plane/train; seats to offer; airport or station; arrival; departure).

**Two ways to change them.** Jacob can do it himself on the retreat page
(below — the Claude API drafts it, no deploy), or ask in a session: then write
or edit that file, register it if new, build. No migration either way — the
form, the stored answers, the admin tables and the Google Sheet all follow the
definition. **A version published from the admin wins over the file**, so
editing the file changes nothing while one is published — check the retreat
page ("Edited on this page") first. The rules, for both:

- A question is `{ key, type, title, body?, placeholder?, required?, options?,
  showIf?, column?, maxLength?, min?, max? }`; types `text`, `textarea`,
  `number`, `date` (min/max bound the picker), `time`, `radio`, `checkboxes`.
- **`key` is identity** (snake_case): the stored answer and the sheet column
  hang on it. Reword freely; change a key only when the question really
  changes — answers under an old key stop showing.
- **`showIf: { key, valueIn }`** points at a **radio** of the same section.
  Hidden questions are neither validated nor stored (and an answer the guest
  typed before changing their mind is dropped).
- Strings are `'…'` or `{ en, nl }` — the form shows the guest's language and
  falls back to English. Give both when the retreat invites in Dutch.
- `why` (one or two retreat-specific sentences about what the answers are for)
  opens the section on the form **and** is the body of the travel-questions
  email. `column` is the sheet header (defaults to the English title).
- Offer an honest way out on a required radio ("I haven't booked yet", "I'll
  make my own way") — required questions block sending, and the email tells
  people they can send what they know and update it later via the same link.
- Copy-book rules apply to every string, like everywhere on the site.

**From the admin, drafted by Claude** ([`transport-ai.ts`](src/lib/intake/transport-ai.ts),
migration 0087). `/admin/retreats/<slug>` → Intake → "Change the questions with
Claude": Jacob writes what to ask in plain words; the endpoint
(`/api/admin/retreat-intake/transport`) sends that, the retreat's dates, the
questions it asks today (the draft if one exists, so instructions stack) and
the keys that already hold answers to **Claude Opus 5.5** through the official
SDK — structured outputs against a JSON schema of the section, effort `high`,
`fallbacks: "default"` (beta `server-side-fallback-2026-07-01`) so a safety
decline re-runs on the recommended fallback model instead of failing. The reply
is converted and checked by the **same `validateTransportSection`** as a
hand-written file; a draft that breaks a rule gets one correction round with
the errors, then fails with them in the flash. Nothing goes live on its own:
- it is stored as a **draft** (`transport_draft_json` + Claude's
  `transport_draft_summary`), shown on the page as a readable list
  (`TransportQuestionList.astro`) with a warning for every answered question it
  drops or retypes;
- **Try the draft** opens `/intake?…&only=transport&preview=draft` — only with a
  valid admin session (anyone else gets the published questions), with a
  banner, and the client never posts;
- **Publish** copies it to `transport_json` (and pushes the sheet, so a new
  question becomes a column); **Discard** drops it; **Go back to the built-in
  questions** clears the published version so the file applies again.
`transportSectionForIntake` resolves published → file → none, and every
consumer (form, submit, emails, sheet, admin) goes through it. A stored section
that fails validation is ignored, never served. Needs `ANTHROPIC_API_KEY` (the
same key the intake assessor uses). The **screening** questions are
deliberately not editable this way: the assessor's system prompt
(`system-prompt.ts`) is written around those exact questions and answers.

**Where the questions appear**: inside the full intake, spliced in just before
"anything else" (after a "Getting there." screen); and **on their own** at
`/intake?event=…&inv=…&only=transport` — the **Travel** email — for a guest who
sent the intake before the section existed, or whose plans changed. Both doors
write the same `intake_transport_answers` row (one per person and retreat; the
latest answer wins; a phone number the travel-only form didn't ask for is kept).
The assessor never sees these answers — `assess.ts` walks the base `STEPS` only.

### Google Sheet — an Apps Script bridge, whole table every time

[`transport-sheet.ts`](src/lib/intake/transport-sheet.ts). The retreat page's
"Travel questions → Google Sheet" block shows a ready-made **Apps Script** (with
the intake's own `sheet_secret` filled in): paste it into the sheet
(Extensions → Apps Script), deploy as a **web app** (execute as me, access
Anyone), paste the `/exec` URL back. No Google Cloud project, service account or
API key — deliberately, so it is set up from the sheet itself.

- **Every push rewrites the whole table** on a tab called "Transport": Name,
  Email, Phone (from the answer, else the intake, else the booking), one column
  per question (option *labels*), Last updated (Brussels). Never an append — a
  newer answer replaces its person's row, a new question becomes a column, and
  a failed push is repaired by the next. Rows keep first-answered order and
  only the synced columns are cleared, so notes typed to the right stay put.
  Cells are written as plain text (a `+32` phone keeps its plus).
- **When**: beside every submission (waitUntil), on "Push to the sheet now",
  and from the **hourly cron** (`syncStaleTransportSheets`) for any retreat
  whose answers changed at/after its last successful push. `sheet_synced_at` /
  `sheet_error` record the outcome and the panel shows it in plain words (404 =
  wrong URL, a web page instead of JSON = not shared with Anyone, bad secret =
  paste the script again).
- The answers are also on the retreat page ("Travel answers") and on each
  submission's page, so nothing depends on the sheet being connected.

**Preview caveat**: migration 0085 is applied on merge to main, and a preview
shares the live D1 — before that, the retreat page's Intake section says it
needs the migration (the rest of the page, and the public intake, work as
before: every new read is `SELECT *` or wrapped).

## Workshop revenue in EUR — never count a charge at face value

Tickets are charged in the buyer's currency (`workshop_product_prices`), and a
Nordic ticket is **239 kr** with a **99 kr** bump. So a workshop payment's
`amount_minor` is only euros when `currency = 'EUR'` — every euro figure the
site reports has to convert.

`grossEurMinor` ([`src/lib/workshops/stats.ts`](src/lib/workshops/stats.ts))
used to fall back to the raw minor units when there was no EUR settlement
figure, i.e. it read 239 kr as **€239** (~11× for NOK/SEK, ~7.5× for DKK). One
such seat made a 4-registration workshop read **€333** of revenue and a 1.15×
ROAS on `/admin/workshops/performance` (real: ~€70, ~0.25×) — and the same
number fed `/admin/stats`, `/ads` and the SD-REPORT digests. It now converts at
the live `fx_rates` table (`getFxRatesToEur`, `FX_TO_EUR` as the fallback),
which is what `/admin/orders` always did — so the two pages agree.

The fallback is not an edge case, because a settlement figure is often absent:

- **PayPal** workshop payments only carry one when PayPal actually converted
  the money. `captureSettlement` (`src/lib/payments/paypal.ts`) reads the
  capture's `seller_receivable_breakdown.exchange_rate` and stores gross ×
  rate — the same shape as Stripe's `balance_transaction.amount`, on both the
  return and webhook paths. (Not `receivable_amount`: that is net of PayPal's
  fee and would understate gross next to the Stripe rows.) No conversion → the
  columns stay NULL and the FX conversion above does the work.
- **Stripe** rows miss one whenever the balance transaction couldn't be read
  (logged as `workshop.webhook.settlement_failed`).

So: an exact EUR settlement wins, otherwise convert. Anything summing money out
of `workshop_payments` must go through `grossEurMinor` — reading `amount_minor`
as euros is this bug again.

## Business days — Brussels, end to end

Every window on `/admin/stats`, `/ads`, `/admin/workshops/performance` and the
SD-REPORT digests is a range of **Brussels calendar days** (the presets resolve
"today" there), while every row is stamped in **UTC** (`datetime('now')`,
`YYYY-MM-DD HH:MM:SS`). Until September 2026 the compute functions filtered on
`from` … `to 23:59:59` and bucketed on the first ten characters — i.e. UTC days
— so a sale at 00:30 on a Brussels Tuesday (22:30 UTC Monday) sat in Monday's
figures and Monday's report. Now, in
[`periods.ts`](src/lib/workshops/periods.ts):

- `businessWindowUtc(from, to)` turns a Brussels window into the UTC instants
  that bound it — `start <= col < end`, DST handled (a spring-forward day is 23
  hours long, a fall-back day 25).
- `businessDayOf(stamp)` is the Brussels day a UTC stamp fell on (memoised per
  UTC hour, since the offset is whole hours).

`computeStats`, `computeCourseSales`, `computeCourseCashIn`,
`computeWorkshopPerformance`, `computeRegistrationsByDay`,
`computeUpcomingSessions`, the share report and the digest's own registration
query all use them. **Anything new that windows or buckets a UTC column by day
must too** — `created_at <= 'YYYY-MM-DD 23:59:59'` or `substr(created_at, 1,
10)` is a UTC day, i.e. this bug again. Ad spend needs neither: `spend_date` is
already a calendar day (the Meta ad account's). The page-change bookmark panels
(`mc-page-report.ts`) still compare UTC days — both halves of each comparison
the same way, so they stay like for like.

## Ad attribution — a payment plan is ONE sale, counted in full

`/admin/workshops/performance`, the ad-economics cards on `/admin/stats` and
`/ads`, and every ROAS on them ask one question: *what did this ad money buy?*
The answer is the whole purchase. A €1,200 certification path bought on a 6×
plan is a €1,200 sale on the day it was sold — the buyer signed for all six
charges — even though only €200 has been billed.

Until August 2026 the attribution counted `collectedMinorOf` (plan total ×
installments paid *so far*), so that sale entered its masterclass at €200 and
the 27 Aug masterclass read **1.06× ROAS** on ~€598 of spend instead of ~2.4×.
It also contradicted what we tell Meta: `sendCoursePurchaseEvent`
([`src/lib/courses/meta.ts`](src/lib/courses/meta.ts)) has always reported the
full `amount_cents` to the Conversions API, so Meta's ROAS for the very same
order was ~6× ours.

`contractedMinorOf` ([`src/lib/workshops/stats.ts`](src/lib/workshops/stats.ts))
is the attribution figure now:

- the **whole plan** — `amount_cents` is always the plan *total* (every course
  checkout stores monthly × count) — **plus the order bumps on the same
  checkout** (the `bumps` JSON; `amount_cents` deliberately holds the course
  line only, so leaving them out under-counted the same sale a second time);
- capped at what will really be charged, so it can never promise money that
  won't arrive: an admin-scheduled early stop (`cancel_after_installment`, via
  `effectiveTotal`) and a cancelled/refunded row are worth only their actual
  charges;
- refunds off, VAT stripped per country and FX-converted exactly as before.

`collectedMinorOf` stays the **charged-so-far** figure and still drives
`computeCourseSales`' `netEurMinor`, so the `/admin/stats` revenue tiles and the
daily streams are untouched — nothing there recognises revenue before it is
charged. (The SD-REPORT digests moved to full value in September 2026 — see
"Internal reports" below: they print **Sold**, which is this contracted figure,
beside **Cash in**, which is what was actually charged in the window.) The two travel together through the performance report
(`attributedCourseEurMinor` / `attributedCourseCollectedEurMinor`,
`totalEurMinor` / `totalCollectedEurMinor`, and
`AudienceAcquisition.revenueEurMinor` / `collectedRevenueEurMinor`) and both are
on screen: the revenue bar is two-tone — pale = the full value of the sales that
session produced, solid = charged so far — with the split spelled out beside it.

**No data migration was needed, and none exists.** Every figure on those pages
is recomputed from `course_registrations` on each page load, and `amount_cents`
has held the plan total since the first installment checkout, so the fix
restates *all* history the moment it deploys — past workshops included. (A
stale `installments_paid` can still under-state the *collected* half; "Sync
from Stripe now" on `/admin/courses/future-revenue` is what repairs that.)
Anything new that attributes a course sale to a campaign, a session or a
channel must use `contractedMinorOf` — reading the collected slice is this bug
again.

**Profit on a session card is revenue − *Meta* cost** (September 2026): the
workshop cards on `/admin/workshops/performance` and `/ads` (and, since October
2026, the "Recent workshops" boxes on `/ads`, beside cost per registration) print ROAS against
**TOF** cost, which is the right divisor for "what did acquisition buy" and the
wrong one for "did this session make money" — the retargeting euros were spent
too. So the profit line under the two bars subtracts `metaCostEurMinor` (the
day-by-day allocation of *total* spend, the same figure blended ROAS divides by)
and is labelled as such on the card. It is profit **after ad spend only** —
no gateway fees, no Zoom, no time — and, like the revenue bar above it, it
counts a payment plan in full on the day it was sold, so the performance card
prints the collected-revenue profit beside it whenever the two differ. A profit
figure that silently nets nothing but TOF, or that quietly means something other
than the revenue bar directly above it, is the bug this shape avoids.

**The same two figures are charted per session** (October 2026): the top of
`/admin/workshops/performance` and a section of `/ads` (just above "Results per
workshop") plot profit, ROAS and cost per registration per session
([`SessionProfitRoasChart.astro`](src/components/admin/SessionProfitRoasChart.astro))
— a **bar** per dated session with activity in the window, coloured by product
(workshop blue, masterclass ember — the page's own orange on `/ads`), built
from the cards' own row values by **one** builder,
[`sessionChartPoints`](src/lib/workshops/session-points.ts), so the chart, the
cards and the two pages can't disagree. The component brings its own styles
and `--spr-*` colour tokens (defaulting to the admin palette); `/ads`, which
has no admin stylesheet, re-points them in its own `<style>`. It renders with
`links={false}` there: a bar or table row opens `/admin/workshops/<id>` on the
admin page, but the `/ads` viewer holds only the ads password. **One panel per
measure on one shared axis, never one plot with several y-scales** — euros and
a ratio share nothing, and a second axis lets any series be stretched to say
anything. The third panel, cost per registration (TOF cost ÷ registrations),
has no break-even line and its trend slope keeps its cents. The axis is the **sessions,
evenly spaced, not the calendar** (dates under the bars): on a time axis a quiet
month stretched the chart into long empty runs. A dashed **trend line** per
product is a least-squares fit over that product's held sessions in order, so
its slope — printed above each panel — reads "per session of this product".
Toggles above the chart (also the legend) switch Workshop / Masterclass / Trend,
remembered per browser. A session that hasn't run yet (`isUpcoming`, the
site-wide rule) is a **pale** bar and is left out of the trend: its cost is
spent and its course income can't have landed. Replays have no date and stay on
the cards.

**Day & time** (October 2026): under that chart on `/admin/workshops/performance`,
the held sessions grouped by **weekday + start time** (Brussels), or by weekday
or start time alone (a switch, remembered per browser), one table per product
([`time-slots.ts`](src/lib/workshops/time-slots.ts),
[`SessionTimeSlots.astro`](src/components/admin/SessionTimeSlots.astro)):
sessions, seats per session, joined live, bought a course (distinct 12-week /
certification buyers, `courseCertBuyers` on the row), revenue and TOF cost per
seat, ROAS and profit per session — each a sum over the cards' own rows. Replays
and sessions not held yet are left out; a slot with fewer than 3 sessions is
greyed, and the best figure per column is marked only among the rest. It follows
the period picker. The same panel sits on `/ads` under its per-session chart
(October 2026); like the chart it carries its own styles and `--sts-*` colour
tokens, which `/ads` re-points to its palette.

**Live, replay or not at all** (30 Nov 2026, Jacob: "how many buy the 12-week or
the certification after watching the replay, not having attended live?"): under
Day & time on `/admin/workshops/performance`
([`attendance-conversion-rules.ts`](src/lib/workshops/attendance-conversion-rules.ts),
pure and tested by `npm test`; [`attendance-conversion.ts`](src/lib/workshops/attendance-conversion.ts)
reads D1; [`AttendanceConversion.astro`](src/components/admin/AttendanceConversion.astro)).
**One row per person, not per seat**: everyone with a paid / coupon seat on a session
that has run is **attended live** (joined any session before its live slot ended, or
marked attended by hand), else **replay only** (a first join after the live slot, or an
always-on replay seat — the cards' rule), else **never joined**. A 12-week or
certification purchase (a course order or a workshop-checkout add-on; the path is the
certification; refunded and €0 orders left out) counts only when made **after** the
person's anchor — their first live join, first replay view, or the end of the session
they missed — and they didn't hold that course before it; someone who already held the
certification is set aside and counted. Columns: people, 12-week, certification, bought a
course, conversion, median days to buy. All / Workshops / Masterclasses switch, remembered
per browser. The period picks the people (seats registered in it); their purchases are read
through to today. Sessions not run yet are left out.

**The summary card comes in three** (October 2026): **All sessions**, then
**Workshops** and **Masterclasses** on their own, same card shape, one money
scale across the three. Every bar, count and profit is a sum over the scope's
rows, so the two products add up to All; the big ROAS is the report's own
(each buyer counted once ÷ TOF spend) — `report.workshopRoas` for All, the
audience `roas` for a product, the same figure its ad-economics card on
`/admin/stats` prints. A product with no activity in the window gets no card.

**Every course figure converts and nets the same way, on every page.** The
attribution above only reads true if the money underneath it does, and two
pages were computing without a money context: `/admin/workshops/performance`
passed none at all (course revenue **gross of VAT**, so the same session read
higher there than on `/admin/stats`), and `computeAdsDashboard` passed none to
anything (so all of `/ads` also priced non-EUR course sales off the **static**
`FX_TO_EUR` approximations instead of the live `fx_rates` table — the course
twin of the kroner bug above). Now: `computeCourseSales` resolves live rates
itself when the caller passes none (as `computeStats` and
`computeWorkshopPerformance` already did, so no call site can silently fall
back), `computeAdsDashboard` takes a `MoneyOpts` and hands the same one to all
three computes plus its bump tally, and both pages build it with
`resolveMoneyOpts`. `fxRateToEur(currency, fxRates)` is the single
currency→EUR rule (live table, then the static fallback) — use it rather than
reaching for `FX_TO_EUR`; the SD-REPORT's course-bump tally now does too.

## Internal reports — daily + weekly "SD-REPORT" digests

Ops-only summary email (NOT customer-facing), sibling to the `SD-ORDER`
notifications. Lives in [`src/lib/workshops/reports.ts`](src/lib/workshops/reports.ts).

- **What it covers** for the window: the headline cards, each with its
  **change against the previous period** (below), new **workshop registrations**
  (paid/coupon, per workshop, with the seats each session holds now), **coming
  up** — the next five live sessions with their seats and how many were taken in
  the window (`computeUpcomingSessions`, the same list as the stats page's
  "Upcoming workshops" box), **course sales**
  (12-week / certification / grief, per product — full value beside charged so
  far), **bump offers** — both the workshop order bump (`workshop_purchases`) and
  the course checkout order bumps (the `bumps` JSON on `course_registrations`) —
  **ad economics** per product, and the **money** in two columns (below). Numbers
  reuse the dashboard's own `computeStats`, `computeCourseSales`,
  `computeCourseCashIn` and `computeWorkshopPerformance` (stats.ts) with the same
  live-FX + Quaderno money context, so every figure is on `/admin/stats` for the
  same window (the email's button opens that exact window).
- **Sold vs Cash in — a payment plan is one sale, paid a month at a time**
  (September 2026). The digest used to print one hybrid: each course sale at the
  installments it had collected *so far*, on the day it was sold — so a €797
  certification on a 3× plan entered yesterday's report at €266, and the later
  installments of every older plan never appeared in any report at all. Now two
  columns:
  - **Sold** — every sale at its **full value** on the day it was sold: the whole
    plan (`contractedMinorOf`: capped at an admin early stop, a cancelled or
    refunded row only what it took) plus the order bumps bought with it. The
    figure ad attribution, the ad-economics cards and Meta already use, so the
    digest's **blended ROAS is sold ÷ all ad spend** and agrees with them. A note
    says how much of it is still to bill.
  - **Cash in** — what was actually **charged** in the window
    (`computeCourseCashIn`): first payments on new sales (with their bumps), plus
    installment *k* of every plan on `paid_at + k` calendar months — the schedule
    Stripe/PayPal bill on and the future-revenue forecast projects — for each
    installment the row has recorded, less refunds dated on `refunded_at` (the
    *first* refund on a row; a later partial refund of it is dated there too).

  Workshop tickets, masterclass seats and their bumps are paid in full at
  checkout, so they read the same in both columns. `/admin/stats` prints both
  figures under its headline ("… sold at full value · … cash in") and the
  full-value ROAS under blended ROAS; the headline itself is still the
  charged-so-far value of the window's sales.
- **Compared with the previous period** (`reportPeriods`): the daily with the
  **same weekday a week earlier** (not the day before — sessions and campaigns
  run on a weekly rhythm, so Monday against Sunday mostly measures the
  calendar), the weekly with the **week before**. Every headline card carries
  "▲ 18% vs last Thu" / "vs prior week", green when it moved the good way (down,
  for ad spend and seat cost — the same colouring as the stats-page deltas);
  the comparison window is gathered with the same code, so it is the figure the
  dashboard would show for that window.
- **Profit, and new against returning clients** (November 2026): a third row
  of cards. **Profit = Sold − all ad spend** (after ad spend only, a plan in
  full, like the session cards; the cash-in figure beside it). **Course sales
  by new and returning customers** (`computeCourseCustomerMix` in `stats.ts`,
  25 Nov 2026; it replaced a "clients" split that counted workshop seats):
  only course orders that took money (courses, passes, albums, private
  sessions), at full value with their bumps, each read by
  [`course-buyers.ts`](src/lib/ads/course-buyers.ts). **Returning** = before
  that order the buyer had bought a course or a retreat on the site, or holds
  a product tag from the Drip years. **A workshop or masterclass seat never
  makes a returning customer** (Jacob: a workshop registrant buying a course is
  a new customer), **except on a Forgiveness Course order**, where an earlier
  paid seat counts (`seatsCountFor`), as it does in the Forgiveness box. The
  report asks Drip once per order (kept in `events`, `course-buyer-drip-<id>`).
- **And with the average** (25 Nov 2026): every headline card carries a second
  change, against the **average of the four weeks before** ("vs 28-day avg" on
  the daily = the 28 days before ÷ 28; "vs 4-week avg" on the weekly = ÷ 4;
  `averageHeadline`). ROAS and the seat prices are those 28 days' own ratio,
  not divided.
- **The pre-workshop briefing** (SD-BRIEFING, `briefing.ts`, ~5 minutes before
  each live session; November 2026): registered, the session's own **price
  per registration** (its row on the performance report, today's spend pulled
  from Meta first; a failed read costs the figure, never the email), add-on
  uptake, **where they registered** (`signup_page`: workshop page, masterclass
  page, Heal the Healer page, direct session link, not recorded) and **every
  country**. The three doors were taken out (Jacob).
- **Pipeline** (weekly only): what is still to collect on open payment plans,
  what falls due in the next 30 days, and what is at risk — the
  `loadInstallmentForecast` totals, which is now the one loader behind
  `/admin/courses/future-revenue`, the stats page's "Future revenue" box and the
  digest, so the three read the same number.
- **Ad economics** is the stats page's per-product card as a table — workshop and
  masterclass registrations, the prospecting spend charged to them day by day,
  cost per registration, made back (courses in full) and ROAS — straight off
  `computeWorkshopPerformance().audiences`, run with **`excludeFutureEvents`**:
  the table covers **sessions that have run** only. Most of a window's seats are
  for sessions still ahead, and a seat for a session that hasn't run carries its
  ad spend but cannot have produced its course sale yet, so counting it in
  reads every product as losing money (the weekly that prompted this showed
  the masterclass at 0.45×, all seats counted). Cost and
  income leave together, and a line under the table says what was set aside
  (seats, sessions, prospecting spend, the tickets they took) — the same
  numbers as the dashboard with **Future events → Exclude costs**. The **seat
  cost cards** above it stay on *every* seat bought in the window (a seat's
  price doesn't wait for its session), which is the dashboard's default view.
  The digest's "cost per registration" used to be *all* spend (retargeting
  included) ÷ *all* registrations; there is no such figure on the dashboard.
- **Course order bumps are netted of VAT** like every other course figure — they
  are tallied once, in `computeCourseSales().bumps`, which both the digest and
  `/ads` read (each used to keep its own gross-of-VAT copy).
- **Cadence**: a **daily** digest (covering *yesterday*) every morning, plus a
  **weekly** digest (the 7 days ending yesterday, with a by-day table of
  registrations, ad spend, sold and cash in) every **Tuesday**. Runs on the existing **hourly** cron (no new trigger):
  `runReports` self-gates to the first tick at/after **08:00 Europe/Brussels**,
  so it survives DST and a missed tick is caught up later the same day. Windows
  resolve in Brussels time, matching the stats-page presets.
- **Idempotency**: claims a unique `events` row (`external_id`
  `report-daily-<date>` / `report-weekly-<date>`, kind `report.sent`) before
  sending — once per day even if the cron double-fires; a send failure releases
  the claim so a later tick retries.
- **Recipients**: `REPORTS_TO` (comma/space-separated) → `ORDER_NOTIFICATIONS_TO`
  → `ADMIN_EMAIL` → `jacob@songdance.co`. Sent transactionally (not gated by
  suppression — it's internal).
- **Review**: both digests preview with sample data on `/admin/emails` (group
  "Reports (internal)") with a test-send, same as every other email.
- **D1 param cap**: the stats queries feed `IN (…)` id lists to D1, which caps
  bound params at **100/statement**. Anything binding a data-growing id list
  (payments in a window, all workshop registrations) must chunk it —
  [`src/lib/db/chunked.ts`](src/lib/db/chunked.ts) (`selectByIdsChunked`) is the
  shared helper. Un-chunked, this silently killed the digest on busy days and
  500'd `/admin/orders`.

## Order overview — paginated, filtered in SQL

`/admin/orders` used to load **every** row of `registrations` +
`course_registrations` + `workshop_registrations`, money-up the lot in JS and
render all of it — plus one extra `workshop_payments` query per 90
registrations (the D1 bound-param cap), i.e. dozens of sequential round-trips.
[`src/lib/admin/orders.ts`](src/lib/admin/orders.ts) now works in two passes:

- **Index pass** — one narrow query per source (`?page`/`?per`-independent),
  carrying only what the page needs to sort, count and money-total a row.
  Source / status / search / email compile to **SQL WHERE fragments**
  (`listOrdersPage`'s `OrderFilter`), so a filtered view scans far less. A
  course search maps the typed words back to product **slugs** (labels only
  exist in JS) and the order number is matched as `'c-' || id`; LIKE wildcards
  in the search term are escaped.
- **Hydration pass** — only the ~50 rows of the requested page are loaded in
  full (gateway ids, plan, names) and rendered. `?page` + `?per`
  (25/50/100/200, default 50) drive it; changing a filter resets to page 1.
- The workshop money join is now a single **`ROW_NUMBER() OVER (PARTITION BY
  registration_id …)`** sub-select ("latest paid/refunded payment per
  registration") instead of the chunked id-list queries.
- The summary tiles still cover the **whole filtered set** (they read the index
  pass, not the page), so a figure never silently means "just this page".
- `findOrder(db, 'C-12')` (order detail + the refund route) and
  `listAllOrders(db, { email })` (the person page) read only their own rows —
  those three pages used to load every order to find one.

## SD-ORDER notifications — safety-net reconcile

The internal per-purchase order emails (`src/lib/orders/notification.ts`, course
+ retreat only; workshops never notify) are idempotent on an `events` claim
(`order-notify-<type>-<id>`). A missed webhook/Resend blip could drop one, so the
hourly cron also runs `reconcileOrderNotifications`
([`src/lib/orders/reconcile.ts`](src/lib/orders/reconcile.ts)): it re-sends any
paid course/retreat order in the last 7 days that carries no sent-claim (bounded
per run, idempotent, so steady state is a no-op).

## Installment plans — the stop must sit exactly on the billing boundary

An N-installment Stripe plan is an ordinary monthly subscription bounded by a
`cancel_at` on the subscription (Checkout won't accept
`subscription_data[cancel_at]`, so the webhook sets it right after creation).
**Stripe prorates the invoice of any period the cancellation falls inside**, so
that timestamp has exactly one correct value: the instant the (N+1)th charge
would fall due — `billing_cycle_anchor + N calendar months`. Earlier, and the
final installment is charged for only the days before the stop; later, and the
plan bills one more time. There is no safe margin in either direction.

Until July 2026 `computeInstallmentCancelAt` used `now + (N-1)×30d + 15d` —
30-day months against Stripe's calendar-month billing, off our own clock. That
always landed ~10–16 days *into* the final period, so **every plan's last
installment was prorated**: 3× billed 43–53% of it, 6× 39–48%, 12× 29–36%. It
surfaced as a €349×3 certification plan whose third invoice came out at
**€157.62** ("Time on … after 27 Jul 2026" = 14 days of a 31-day period).

The rules now, all in [`src/lib/registrations/stripe.ts`](src/lib/registrations/stripe.ts):

- `addMonthsUnix` mirrors Stripe's own anchor arithmetic (every period is
  `anchor + k months`, clamped: a 31st anchor bills Feb 28 then **Mar 31 again**).
- `computeInstallmentCancelAt(n, anchorUnix)` **requires** the anchor, and the
  webhook reads it from the subscription (`billing_cycle_anchor`) before
  scheduling. If Stripe can't be read, we set **no** cancel_at and let the
  hourly repair do it — never a guess from our clock.
- When the final installment settles, `recordCourseInvoiceIfNew` flips
  `cancel_at_period_end` — the canonical proration-free stop, which also bounds
  a plan whose cancel_at never got set.
- `installment-cancel.ts` (the admin early stop) uses the same boundary, and
  `cancel_at_period_end` when the boundary is already behind us.
- The hourly reconcile **repairs live plans**: it re-pins cancel_at to the
  boundary — but only when the current value is *recognisably* the old math
  (`looksLikeLegacyCancelAt`), so a stop the owner set by hand in the Stripe
  dashboard is never pushed back out.

**The repair now reaches every plan** (December 2026, C-316). Until then it
ran only on plans the reconcile was already polling (stuck at 0/N, or an
installment two days overdue), so a healthy plan bought before 28 July 2026
kept its old stop: its final period was billed short (C-316: CAD 72.58 of
167.50), then `recordCourseInvoiceIfNew` flipped `cancel_at_period_end`, the
stop moved to the period end and Stripe billed the rest a month later as a
separate charge (CAD 94.92), which was counted as installment 4 of 3. Now a
third pass checks **every** live plan with charges still to come once
(remembered as `course.subscription.schedule_checked`, keyed on the row and its
effective length), and the rules are pure in
[`installment-schedule.ts`](src/lib/payments/installment-schedule.ts)
(`decideScheduleRepair`, tested by `tests/installment-schedule.test.mjs`). **A
paid invoice after the last installment is never counted** (`countsAsInstallment`):
it is logged with `counted: false` and `course.installment.beyond_plan`, so
`installments_paid` never exceeds `installments_total` on a fixed plan
(migration 0117 brought the rows already at "4 of 3" back, leaving a
`course.installment.count_capped` event each). The audit lists such a charge as
**charge past the plan** and nets it against the short cycle it completes.

**One invoice is one installment, claimed before it is counted** (December 2026,
C-662). Stripe sends `checkout.session.completed` and `invoice.paid` for a plan's
first charge in the same second, and the checkout handler backstops that same
invoice. The recorder used to check for its `course.installment.recorded` event,
bump, then write the event, so both deliveries could pass the check and bump: C-662
(3 × €156) read 2 of 3 after one charge and 3 of 3 after two, and reaching the total
made the recorder set `cancel_at_period_end`, so the third charge would never have
been taken. Now the event is inserted first as the claim (`INSERT OR IGNORE`,
[`installment-claim.ts`](src/lib/courses/installment-claim.ts)) and the bump refuses
to pass the plan in its own statement. **A fourth reconcile pass repairs rows already
counted twice**: a Stripe plan with more `installments_paid` than counted claims is
read against Stripe's paid invoices once per count; the count goes back to what
Stripe charged (`decideCountRepair`; never on a paid-off plan, an ended subscription
or below 1), and when the recorder's own period-end stop is on it
(`course-plan-complete-<sub>`), the flag comes off and `cancel_at` goes back to the
boundary after the last installment (`decideReopenStop`). Logged as
`course.installment.count_repaired` / `course.subscription.stop_reopened`; a
mismatch it leaves is `course.installment.count_mismatch`. Tests:
`tests/installment-claim.test.mjs`.

**Audit** (`/admin/courses/future-revenue` → **🔎 Audit plans**,
[`src/lib/payments/stripe-audit.ts`](src/lib/payments/stripe-audit.ts)):
read-only, checks every Stripe plan against Stripe's own paid invoices and
reports cycles charged **short** (with the invoice numbers), cycles charged but
**not recorded** here, stop dates off the boundary, and **webhook health** — how
many `invoice.paid` events actually arrived vs installments recorded. Zero
`invoice.paid` alongside live subscription events means the endpoint isn't
subscribed to that event, which is otherwise invisible. A short cycle is money
Stripe never took: it can't be fixed retroactively, only invoiced or waived.

## Refunding a course installment plan — one cycle at a time

A plan's charges live at the **gateway**, not on our row: `amount_cents` is the
whole plan total, and the row only ever keeps the **first** charge id
(`stripe_payment_intent` / `paypal_capture_id` are both written with
`COALESCE(…)`). So the admin refund button used to target installment 1 for
every plan — a blank ("full") refund quietly gave back one cycle while the
dialog promised the plan total, any larger amount was rejected by the gateway,
and cycle 2+ could only be refunded from the Stripe dashboard.

[`src/lib/admin/installments.ts`](src/lib/admin/installments.ts) reads the
cycles live (the refund itself is [`src/lib/admin/refund.ts`](src/lib/admin/refund.ts),
shared with Claude's `refund_order`, see AppBridge above) (`listSubscriptionInvoices` for Stripe, `listSubscriptionTransactions`
for PayPal) and `/admin/orders/C-<id>` renders one row per installment —
date, invoice/sale reference, amount, already-refunded, and its own Refund
button. `/api/admin/refund` takes an optional **`installment`** (a Stripe invoice
id / PayPal sale id):

- **The id is never trusted.** It is looked up in the ledger built from *this
  row's own* subscription id — that lookup is both the resolution and the
  authorisation check — and the amount is clamped to that cycle, not the plan.
- **The whole-order form's ceiling is ONE charge** (`perChargeRefundableMinor`),
  because that is all it can reach. It only appears for a plan as the fallback
  when the gateway can't be read; the panel is the normal path. Anything
  offering `refundableMinor` (the plan total) as refundable against a single
  charge is the original bug.
- **Two gateway holes had to be closed for cycle 2+ to record at all.** Stripe's
  basil API version hides the invoice's PaymentIntent behind an `expand`, so
  `listSubscriptionInvoices` asks for `data.payments` and falls back to a bare
  list on the 400; where it still comes back null, the anchor is recovered from
  our own `course.installment.recorded` events. On PayPal, a refund of cycle 2+
  matched no row and died as `paypal.refund.unmatched` — `recordPaypalRefund`
  now also routes by `subscriptionId` (the webhook passes the sale's
  `billing_agreement_id`) or an explicit `courseRegistrationId` (the admin path).
- Both gateway reads are capped at **8s** and degrade to the fallback form; the
  page never 500s on a Stripe blip.
- **A PayPal cycle is refunded through v2 captures, never the v1 sale endpoint.**
  A cycle arrives as a v1-shaped `PAYMENT.SALE.COMPLETED` and lists under
  `GET /v1/billing/subscriptions/{id}/transactions`, which made
  `/v1/payments/sale/{id}/refund` look like its reversal. It is not: all of
  `/v1/payments` is deprecated and a current REST app answers it **404
  RESOURCE_NOT_FOUND**, so every per-installment PayPal refund died at the
  gateway with the money untouched. The id PayPal gives a cycle IS a capture, so
  `refundSubscriptionCycle` ([`paypal.ts`](src/lib/payments/paypal.ts)) refunds
  it at `/v2/payments/captures/{id}/refund`, keeping v1 behind it only for a
  401/403/404 — statuses that prove nothing moved, so the fallback can never
  refund twice. `via` on the `admin.refund.requested` event records which one
  took it.
- **Only the gateway call may report "failed".** Everything after it —
  `recordPaypalRefund`, the audit note — runs against money that has already
  moved, so a throw there used to render "PayPal refund failed", which reads as
  *nothing happened* and invites a second press that refunds the cycle twice.
  The bookkeeping now reports a **warning** naming the refund id and saying not
  to retry, and the notes go through `logEventSafe`.
- **The failure says what the gateway said, and what to do about it.** There is
  no events viewer in the admin, so "see logs" was a dead end; the flash now
  carries PayPal's/Stripe's own message (`gatewayDetail`). PayPal buries the
  actionable half at the END of a long description — the part a trim cuts off —
  so `paypalRefundHint` leads with one plain sentence per known refund `issue`
  (carried on `PaypalApiError.issues`) and the raw text follows.
  **`REFUND_FAILED_INSUFFICIENT_FUNDS` is not a bug**: PayPal draws a refund
  from the account balance, then a linked confirmed bank account, and refuses —
  changing nothing — when neither covers it. Top the account up and press
  Refund again.
- **Stopping the plan sits in the same panel** — refunding a cycle and forgiving
  the ones still to come are two halves of one decision. It posts to the same
  `/api/admin/courses/cancel-installments` the Future-revenue table uses (which
  re-derives everything from the row), and both offer the same options in the
  same words via the shared `keepLabel`
  ([`installment-cancel.ts`](src/lib/courses/installment-cancel.ts)) — a second
  doorway to that control, never a second implementation. Stopping never
  refunds and never revokes access. It needs a live plan, so it depends on the
  status rule below: before it, refunding one cycle flipped the row to
  `refunded` and `isCancellablePlan` then refused — "refund one, stop the rest"
  was impossible in that order.

**A partial refund is no longer "this plan has stopped."**
`markCourseRegistrationRefunded` used to flip `status='refunded'` on any refund,
however small — and the revenue stack reads that status as terminal
(`contractedMinorOf` counts a refunded row at `installments_paid` instead of its
contracted total; the future-revenue forecast drops it entirely). So handing one
installment of six back wrote off the four still to bill, on a plan Stripe was
still charging. It now flips only once refunds reach everything the row has
**collected** (`collectedGrossMinor`, the mirror of `collectedMinorOf` in
stats.ts — the two must agree); below that the row keeps its status and only
`refunded_amount_cents` moves, which every figure already nets off. This governs
a Stripe-dashboard refund too, since the `charge.refunded` webhook shares the
writer. Side effect worth knowing: album entitlement gates on `status='paid'`
([`music/product.ts`](src/lib/music/product.ts)), so a *partial* refund of an
album now keeps access and only a full one revokes it.

**A fully refunded plan is closed at the gateway too** (October 2026). The
status rule above flips a row to `refunded` once refunds reach everything it
collected, and the order page then said "the plan is already closed" — but
nothing told PayPal or Stripe, so a 3× PayPal plan whose first cycle and bump
were refunded stayed ACTIVE and charged cycle 2 a month later, onto a row that
still read refunded (future revenue showed ACTIVE beside STOPPED). Now:
`markCourseRegistrationRefunded` returns true on the refund that flips it, and
every caller (both PayPal refund routes, both Stripe `charge.refunded`
branches) then runs `closePlanAtGateway`
([`installment-cancel.ts`](src/lib/courses/installment-cancel.ts)) — cancel the
subscription now, mirror `subscription_status='canceled'`, log
`course.plan.closed_at_gateway` (`.failed` on error, never thrown). The monthly
live pass (`installments_total 0`) is included: until October 2026 the check read
`<= 1`, so a fully refunded monthly kept billing. A cycle that
still lands on a refunded/cancelled row is recorded (a new charge puts a
`refunded` row back to `paid`, refunds still netted; `cancelled` stays), logged
`course.installment.charged_after_close`, and closes the subscription the same
way. A closed row whose gateway still bills reads **Watch** on future revenue,
and both Stop controls accept it (only "Stop now").

## Failed installments — a card link, three reminders, then support

When a Stripe plan's monthly charge fails, the buyer gets three reminders and
then support gets the decision (September 2026). Before this the failure only
reached a log line — and not even that: the `invoice.payment_failed` handler
reused the event's own id as `external_id`, hit the unique index and 500'd, so
the record never landed. Logic in
[`src/lib/courses/dunning.ts`](src/lib/courses/dunning.ts), words in
[`dunning-emails.ts`](src/lib/courses/dunning-emails.ts) (previewed on
`/admin/emails` → "Failed installment payments"), table `course_dunning`
(migration 0085).

- **The card link** — `/courses/update-payment?t=<id>.<sig>`
  ([`card-update-link.ts`](src/lib/courses/card-update-link.ts), HMAC over
  `ADMIN_SESSION_SECRET`, domain-separated `sd-card:`). Same shape as the
  retreat balance link and for the same reason: it is **ours**, and the Stripe
  page is minted **on the click** (a Checkout Session in **setup** mode), so it
  never expires in an inbox. On `/admin/courses/future-revenue` every live
  Stripe plan has **⧉ Copy card link** for support to paste into a reply; the
  reminders carry the same link.
- **Saving a card also pays what's owed**
  ([`card-update.ts`](src/lib/courses/card-update.ts) `applyCardUpdate`): it
  sets the card as the subscription's `default_payment_method` and then pays
  the plan's outstanding invoices with it, oldest first — `open` ones *and*
  `draft` ones (an `unpaid` subscription keeps generating invoices but stops
  collecting them, so a buyer who fell behind in August owes the September one
  too), never more than the plan has charges left (`effectiveTotal`). The
  second half is the point: an `unpaid` subscription makes **no further
  attempts on its own**, so a card saved without it changes nothing. It runs
  from the return page (so the buyer reads what the charge did — paid /
  declined with the bank's reason / "confirm with your bank" via the invoice's
  hosted page / SEPA processing) **and** from the `checkout.session.completed`
  webhook (the buyer who closed the tab); both converge on Stripe idempotency
  keys built from the session id, so an invoice is charged once. It does **not**
  record the installment — `invoice.paid` and the hourly reconcile do, and a
  third concurrent recorder is how `installments_paid` would double-count. A
  return link older than 6 hours charges nothing (`stale`). The webhook's setup
  branch sits **before** the course routing: a setup session carries
  `course_registration_id`, and falling through would re-fire the purchase's
  Drip + SD-ORDER.
- **The sequence**: reminder 1 as soon as a run is seen, reminder 2 five days
  later, reminder 3 seven days after that, then — still unpaid three days on — an
  internal **SD-PAYMENT** hand-off to `DUNNING_ALERTS_TO` (default
  `support@songdance.co`) with who, what's owed, what was sent, what the buyer
  tried, their card link, and the way to stop the plan (Cancel… → Stop now).
  Nothing else happens by itself: the plan stays as it is until someone
  decides. Each gap is counted from the step before, customer mail is held to
  the buyer's local 08:00–21:00, and the next reminder pauses a day after they
  save a card (a week while a SEPA debit clears). Transactional — ignores
  unsubscribes.
- **A run is one failed invoice.** Opened by `invoice.payment_failed`, or by the
  hourly sweep for any live plan marked `past_due` / `unpaid` with none open
  (so a plan that fell behind before this existed, or a missed webhook, is
  picked up — **on the first deploy every plan already behind gets reminder 1
  within the hour**). Closed by that invoice's live state (`invoice.paid` /
  `invoice.voided` / `invoice.marked_uncollectible`, and the sweep re-reads it)
  or by our row (cancelled, refunded, or stopped by an admin → `stopped`).
- **Stripe is asked before every send.** A stale `subscription_status` mirror
  must never email someone who has paid, so each reminder and the hand-off
  re-read the invoice first; if Stripe can't be read, nothing goes out that
  tick. Where the sequence stands shows under **State** on the future-revenue
  page.
- **Stripe's own failed-payment emails should be off** (Settings → Billing →
  Subscriptions and emails → "Send emails when card payments fail"), or buyers
  hear it twice. And **"If all retries for a payment fail" must not be "Cancel
  the subscription"** — that would end the plan before support gets to decide;
  "mark unpaid" (what the account does today) or "leave past-due" both work.
  PayPal plans are not covered: PayPal holds the payment method.

## Pay what's left — settle a plan in one payment, with a discount

`/admin/orders/C-<id>` → Installments → **Pay what's left, in one payment**
(November 2026): type an optional discount (in the plan's currency), press **Make
link**, copy it into a reply. The buyer's link,
`/courses/pay-remaining?t=<id>.<discount>.<sig>`
([`payoff-link.ts`](src/lib/courses/payoff-link.ts), HMAC over
`ADMIN_SESSION_SECRET`, domain `sd-payoff:`), carries the discount **signed**, so
nobody can change it, and never the amount: each click works out what the plan
still owes ([`payoff.ts`](src/lib/courses/payoff.ts) `payoffQuote` — the
installments not yet charged, up to an admin early stop on a live plan, the whole
term on a plan Stripe closed for an unpaid month), less the discount, and mints a
fresh one-off Stripe Checkout (card, Bancontact, iDEAL only — no SEPA / Sofort,
which take days; `immediate_methods_only`). Made on demand by a GET to the order
page (`?payoff_discount=50`); nothing is stored and nothing is emailed.

- **When it is paid** (`applyPayoff`, from the return page and the
  `checkout.session.completed` webhook's `payment_kind=course_payoff` branch, which
  sits before the course routing so it is never read as a purchase; one `events`
  claim, `course-payoff-<session>`, kind `course.plan.paid_off`):
  `installments_paid = installments_total`, `amount_cents` = what the earlier
  installments took + this payment (so every money figure reads the money that
  really came in, discount included), early stop cleared, a `cancelled` plan back
  to `paid` — **written before** the subscription is cancelled, so
  `customer.subscription.deleted` reads it as complete, not owing. Then the
  subscription is cancelled at Stripe, any `open` invoice voided, and the plan's
  dunning runs closed (`course.payoff.closed` / `.close_failed`).
- **Why it exists**: the card link answers "this plan is closed" once Stripe has
  given up on a month, which left no way to pay the last installment; and a buyer
  asking to pay the rest at once, at a small discount, had no way to do it.
- **Not covered**: PayPal plans, refunded orders, the monthly live pass. The
  payment is a charge outside the subscription, so it is not in the
  per-installment refund table; refund it from Stripe. Quaderno's Stripe connector
  invoices it like any charge.

## Stripe course-installment recognition — safety-net reconcile

Stripe **course installment plans** (3×/6×/12× subscriptions) record each cycle
from the `invoice.paid` webhook, with one backstop at
`checkout.session.completed` (the webhook reads the subscription's
`latest_invoice` and records it if already paid). Both can miss the *first*
charge: the checkout backstop fires only once, at completion — if the opening
invoice hadn't settled *at that instant* (an async method like SEPA debit, or a
few seconds' delay) it records nothing; and if the endpoint isn't subscribed to
`invoice.paid` (or a delivery drops), nothing else ever bumps the count.
Meanwhile `customer.subscription.updated` still flips the row's
`subscription_status` to `active`, so the plan sits at **0/N, `paid_at` NULL,
coarse status `pending`/`expired`** — "ACTIVE" in Stripe, "Not started" on
`/admin/courses/future-revenue` — while Stripe keeps charging monthly. No access,
no SD-ORDER, no Drip. (This is the exact Stripe twin of the PayPal hole below.)

The single idempotent fulfilment step —
[`recordCourseInvoiceIfNew`](src/lib/courses/stripe-fulfill.ts) (bump
`installments_paid`, grant access + Drip + SD-ORDER on the first cycle, guarded
on the Stripe **invoice id** in the `events` log via
`course.installment.recorded`) — is shared by the webhook and the reconcile, so
they converge and can't double-count.

**The same hole opens mid-plan**, and that one was live until July 2026: the
sweep only ever looked at rows stuck at **0/N**. A plan whose first cycle *was*
recorded (by the checkout backstop) and whose later cycles were not sits at
status `paid`, so nothing re-checked it — the €349×3 plan above read "1/3 paid ·
2 left" on the future-revenue page (and counted a third of its revenue in
`/admin/stats` + the SD-REPORT digests, since `collectedMinorOf` prorates by
`installments_paid`) while Stripe had charged all three.

`invoice.paid` itself has a silent failure mode worth knowing: Stripe's
**2025-04-30 "basil"** API version moved `invoice.subscription` →
`invoice.parent.subscription_details.subscription` (same for the metadata, and
`payment_intent` → `payments.data[].payment.payment_intent`), and webhook
payloads render at the **endpoint's** pinned version. Reading only the old shape
means a newer endpoint yields no subscription id, the handler 200s, and nothing
is recorded — with Stripe's dashboard still showing a healthy delivery.
`subscriptionIdFromInvoice` / `subscriptionMetadataFromInvoice` /
`paymentIntentFromInvoice` read every shape, and an invoice.paid we still can't
route is logged as `course.invoice.unlinked` instead of vanishing.

The hourly cron therefore also runs `reconcileStripeCourseOrders`
([`src/lib/payments/stripe-reconcile.ts`](src/lib/payments/stripe-reconcile.ts)),
the Stripe sibling of `reconcilePaypalCourseOrders`, in **two passes**:

1. **Stranded rows** — `provider='stripe'`, non-full plan with a
   `stripe_subscription_id`, status `pending` **or** `expired` (a stranded
   pending row is auto-flipped to `expired` after 15 min by
   `expireStaleCoursePendings`) in a 120-day window.
2. **Open plans** — `installments_paid` between 1 and the effective total, whose
   **next installment is ≥2 days overdue** (same calendar-month schedule the
   forecast projects). A healthy plan is filtered out in SQL/JS before any
   Stripe call, so this costs nothing in steady state.

Both list each subscription's **paid** invoices (`listSubscriptionInvoices`,
`GET /v1/invoices?subscription=…&status=paid`, oldest-first), record every
settled cycle through `recordCourseInvoiceIfNew`, and **repair the schedule**
(above). It's otherwise **read-only** against Stripe (never creates a charge or
subscription), respects an admin cancel/refund (a `refunded` row is skipped; a
`cancelled` one may count up but is never granted access — recording only ever
happens for rows that already hold ≥1 installment), never performs the terminal
cancelled flip itself (the webhook's job), and tolerates per-row errors. It
**no-ops entirely until `STRIPE_SECRET_KEY` is set**. A manual **"Sync from
Stripe now"** button on `/admin/courses/future-revenue`
(`/api/admin/courses/stripe-reconcile`, admin-gated, wider cap) forces the same
sweep so a stuck plan can be recovered on the spot. This is a *backstop*, not the
fix — if Stripe subscriptions stall, first check the webhook endpoint is
subscribed to `invoice.paid` (plus `customer.subscription.*`); the audit panel
tells you whether it is.

**A finished plan is not a cancelled one.** Every installment plan ends via
`cancel_at`, which fires `customer.subscription.deleted` — and that handler used
to flip the row to `status='cancelled'`, so *every* completed plan read as
cancelled on the orders page and in the sales digests. It now only cancels a plan
that ended **owing** charges; one that took everything it owed keeps
`status='paid'` and just records `subscription_status='canceled'`.

**And a finished plan says so** (September 2026): `/admin/courses/future-revenue`
had four plan states — on track / watch / stopped / not started — and no word for
*done*, so a 3/3-paid plan read **ACTIVE · ON TRACK**, exactly like one with two
charges still to come, and a plan whose subscription had since closed read
**Stopped**, as if it had been cut short. `planState`
([`installment-forecast.ts`](src/lib/courses/installment-forecast.ts)) now
resolves **`completed`** first — every charge the plan was ever going to take has
been taken — *before* `isDead`, so the gateway's own state no longer decides the
wording; those rows sort to the bottom, carry their own headline count, and a
scheduled stop reached short of the full term reads "Ended early" (the same
state, named for what the progress column shows). The **ACTIVE pill is not a
bug**: Stripe holds the subscription until the period the last charge opened runs
out (`cancel_at_period_end`, set by `recordCourseInvoiceIfNew`) and PayPal until
the final cycle lapses to `EXPIRED`, so up to a month of "active" is normal on a
plan that owes nothing — the row now says **✓ no further charges** beside the
pill rather than leaving the reader to wonder. Nothing about the money moved:
a completed plan projected €0 before and projects €0 now.

**Removing a dead not-started plan.** A plan stuck at 0/N whose gateway
subscription no longer exists (e.g. an abandoned PayPal checkout PayPal has since
purged) can't be paid or cancelled the normal way (`isCancellablePlan` requires
`status='paid'`), so it just clutters the watch list. `/admin/courses/future-revenue`
shows a **Remove** button on any **Not started** plan →
`/api/admin/courses/dismiss-plan` (admin-gated): it deletes the stranded row, but
**only after the gateway confirms no money and no live subscription** — any
settled charge or an ACTIVE/APPROVED (PayPal) / active/trialing/past_due (Stripe)
subscription makes it refuse (a not-started row can look identical to the
ACTIVE-but-unrecorded bug above, so removal is guarded; the reconcile records a
real one instead). It best-effort cancels any lingering approval first
(`cancelSubscriptionIfPresent`, tolerant of PayPal 404/422 via `PaypalApiError`),
logs a snapshot, then deletes. A verification error refuses (fail safe).

## PayPal payment recognition — safety-net reconcile

Direct-PayPal course orders (`src/lib/payments/paypal.ts` + `paypal-fulfill.ts`)
have an asymmetry: a **one-off** PayPal payment is fulfilled *synchronously* by
the buyer-return handler (`/api/payments/paypal-return`), but an **installment
subscription's** (3×/6×/12×) installments are recorded *only* by the `PAYMENT.SALE.COMPLETED`
webhook — the return handler deliberately skips them (it just mirrors the
subscription's status). So a dropped or unverified webhook (e.g. a missing/wrong
`PAYPAL_WEBHOOK_ID` makes `verifyPaypalWebhook` fail-closed → the endpoint 400s
*every* event, silently) leaves a subscription stuck at `status='pending'`,
`0/N` while PayPal keeps charging the customer — no access, no SD-ORDER,
no Drip. The webhook still 400s so PayPal keeps retrying, but a real delivery
that fails verification now writes a `paypal.webhook.verify_failed` event
(external_id `paypal-verify-failed-<event id>`, with the `reason` —
`no_webhook_id` / `FAILURE` / `verify_error:…`), so the failure is visible in
the `events` log instead of only in PayPal's own webhook dashboard.

The hourly cron therefore also runs `reconcilePaypalCourseOrders`
([`src/lib/payments/paypal-reconcile.ts`](src/lib/payments/paypal-reconcile.ts)):
it finds stranded PayPal course rows — status `pending` **or** `expired` (a
stranded pending row is auto-flipped to `expired` after 15 min by
`expireStaleCoursePendings` on admin page load, so live-but-unrecorded
subscriptions usually sit in `expired`) — and polls PayPal directly — for an
**installment subscription** (3×/6×/12×) it reads the subscription's transactions
(`listSubscriptionTransactions`, `GET /v1/billing/subscriptions/{id}/transactions`)
and records each COMPLETED cycle; for a **one-off** it reads the order and, *only
if a capture already COMPLETED*, fulfils it (never captures — that would charge a
genuinely abandoned checkout). Everything funnels through the same idempotent
fulfillment the webhook uses (`recordCoursePaypalSubscriptionSale` /
`fulfillCoursePaypalOneOff`, guarded on the capture/sale id in `events`), so it
converges with the webhook and can't double-count; steady state (webhook healthy)
is a no-op, and it no-ops entirely until the PayPal secrets are set.
**Setup-fee routing**: order bumps on a PayPal plan charge as the subscription's
`setup_fee`, which PayPal settles as its *own sale* on the same subscription
(alongside cycle 1, same minute — e.g. a £45 grief bump next to the £97.50
cycle). Both the webhook and the reconcile route every subscription sale by
amount (`recordCoursePaypalSubscriptionSale`): only a sale equal to the expected
monthly amount (`amount_cents / installments_total`) bumps `installments_paid`;
anything else is logged as `paypal.course.setup_fee` under the same
`paypal.course.installment.<saleId>` claim so no path ever counts it as a cycle.
Two same-minute PayPal charges on a plan with a bump are therefore *correct*,
not a double charge. Subscription
window is 120 days (a 3× monthly plan runs ~90d); one-offs 7 days. This is a
*backstop*, not the fix — if PayPal subscriptions stall, first check that the
webhook endpoint is registered in the PayPal app, subscribed to
`PAYMENT.SALE.COMPLETED` + `BILLING.SUBSCRIPTION.*`, and that `PAYPAL_WEBHOOK_ID`
matches that same live app.

## Meta Purchase events — the browser Pixel fires once per order

Every paid workshop/masterclass seat and course order reports one `Purchase` to
Meta twice by design — the server CAPI send (`paid-handler`) and the browser
Pixel on the thank-you page — folded into one by a shared event id
(`wpur-<id>` / `cpur-<id>`). Meta only folds them inside ~48h, and
`/workshop/success` is the page every confirmation and reminder links to (and is
reloaded while people wait for Join), so until October 2026 **every visit sent
another Purchase**: one buyer read as several sales in Meta, days apart, and
Meta's cost per result came out far below ours. The Pixel now fires only on the
first paid render, claimed in `events` by
[`claimBrowserPurchase`](src/lib/meta/pixel-once.ts) (used by
`/workshop/success` and `CoursePurchasePixel`). A failed claim fires nothing —
the CAPI send already reports the sale. Any new page that fires a browser
Purchase must go through it. Meta's history before the fix stays inflated.
An order bump is never its own event: it rides in the one Purchase's value.

## Meta ad spend — direct pull from the Marketing API

Ad spend feeds `/ads` (cost-per-registration, ROAS) and `/admin/stats`
straight from one table: `workshop_ad_spend` (migration 0021). Two paths write
it, both idempotent and interchangeable:

- **Direct pull** ([`src/lib/ads/meta-insights.ts`](src/lib/ads/meta-insights.ts)):
  `runMetaAdSpendSync` reads the ad account's daily `spend` **per campaign** from
  the Graph Marketing API (`GET /act_<id>/insights?level=campaign&fields=spend,
  account_currency,campaign_name&time_increment=1`, sibling to the Conversions
  API *send* in `src/lib/workshops/meta.ts`) and writes one row per
  (`spend_date`, `campaign`) via `replaceMetaAdSpend` (`workshops/db.ts`) — an
  atomic delete-then-insert over a **rolling 14-day window**, so Meta is the
  single source of truth for its channel inside that window and can't
  double-count against a CSV import. A 14-day window (not just yesterday) absorbs
  Meta's retroactive spend revisions; a (day, campaign) Meta reports as zero
  correctly clears. The replace only runs on a *successful* fetch (a transient
  API error never wipes data). Spend is converted to EUR with the live
  `fx_rates` table (`getFxRatesToEur`), stored in `amount_eur_minor`.
- **CSV import** (`/api/admin/workshops/ad-spend-import`, the old export→import
  flow) still works as a manual fallback/backfill; both write the same daily
  rows (it already reads a `campaign` column when present).

**Prospecting (TOF) vs retargeting** ([`src/lib/ads/campaigns.ts`](src/lib/ads/campaigns.ts)):
now that spend is per-campaign, **cost per registration** is charged against the
**prospecting** campaign only — the one that actually buys new registrations.
The convention: a campaign with **`TOF`** in its name (as a token, delimiter-
tolerant) is prospecting/acquisition; everything else is retargeting.
`isAcquisitionCampaign` classifies it (a **blank** campaign name — legacy
account-level rows, or a CSV with no campaign column — counts as acquisition, so
pre-breakdown windows keep the old "all spend ÷ regs" figure). Cost per
registration = prospecting spend ÷ registrations; **total** ad spend and
**blended ROAS** still count every campaign. `/admin/stats` shows a **By
campaign** table (spend + prospecting/retargeting tag + the product it's charged
to) so the split is verifiable; `/ads` labels its cost-per-registration tiles as
prospecting-based and breaks the "Ad spend" tile into prospecting · retargeting.

**A campaign's money only buys its own product** ([`campaignAudience`](src/lib/ads/campaigns.ts),
August 2026): prospecting runs one campaign per top-of-funnel product —
`… SVH Workshop` and `… SVH Masterclass`. Pooling the two and pricing every
registration off the pool charged masterclass euros to €22 workshop seats and
workshop euros to €44 masterclass seats, so **neither cost per registration was
real** (one blended number for two products bought at different prices). A
campaign is now bucketed by the product its **name** carries — `masterclass`
(tested first, delimiter-tolerant, "master class"/"masterclasses" too) →
masterclass, `workshop`/`workshops` → workshop, anything naming neither (a broad
brand campaign, a blank legacy/CSV name) → **general**, charged across both as
before. A session is a masterclass when its main product slug contains
"masterclass" — the same test the calendar and the bump resolver use. Each
bucket is only ever charged to its own sessions, so
`/admin/workshops/performance`, `/admin/stats` and `/ads` all report **cost per
workshop registration** and **cost per masterclass registration** side by side
(`report.audiences.{workshop,masterclass}`), and the blended
`costPerRegistrationEurMinor` stays only as the mixed headline. On `/admin/stats`
and `/ads` that audience block is rendered as the **ad-economics card** per
product — *spend → made back → ROAS so far*, plus **how much more revenue it
needs to reach 2×** (`ROAS_TARGET` / `roasGapEurMinor` in `stats.ts`). An
audience's `revenueEurMinor` is its own sessions' checkout net **plus** the
standalone 12-week/cert revenue of the people who registered for them, each
buyer counted **once** (summing the per-session rows would count a buyer again
for every session they attended). Adding a third
TOF product = add its token here and its scope in `computeWorkshopPerformance`.

**And a masterclass campaign only buys its own door** (`campaignMasterclassDoor`
in [`campaigns.ts`](src/lib/ads/campaigns.ts), September 2026): the masterclass
runs **two** TOF campaigns, one per landing page — `… SVH Masterclass (Missing
Tool)` → `/courses/masterclass`, `… SVH Masterclass (Heal The Healer)` →
`/courses/heal-the-healer`. Both are `campaignAudience === 'masterclass'`, so the
*product* figures above pool them exactly as before — that is what a masterclass
seat costs. A second classification splits that pool one level down, because
"which door is worth its spend" is otherwise unanswerable: a door's own campaigns
are priced **day by day against the registrations its own page produced**
(`signup_page`, migration 0083 — the door keys **are** the `signup_page` values,
so campaign → door → page is one string and cannot drift). Masterclass spend
naming no door, plus the masterclass share of campaigns naming no product, is
**shared** across the doors by the registrations each took. It rides on
`report.masterclassDoors` (`DoorAcquisition`, same shape as an audience, with
tickets and course sales split out). `/admin/stats` + `/ads` rendered two cards
directly under the workshop/masterclass ones until **the split test ended
(October 2026)**: the cards and their notes are gone from both pages, and
nothing on screen reads `masterclassDoors` now — the calculation is left in
place, so a new door test needs only its cards back. Three rules keep it honest: a
masterclass registration with no page recorded is **unknown, not a door** (a
seat taken on a direct `/w/<slug>` link — its spend and income are reported
beside the cards and belong to neither); a door whose page took no registration
in the window has its spend **charged to nothing** rather than to the other
door's seats (the card says so, with the figure); and so doors + unknown +
before-the-split add back to the masterclass card *except* by exactly that
unallocated amount.

**The split never reaches back before the split existed**
(`MASTERCLASS_DOOR_SPLIT_START` = 2026-09-11 in
[`experiments.ts`](src/lib/workshops/experiments.ts), September 2026): before
the day `/courses/heal-the-healer` opened there was **one** masterclass page, so
a seat sold earlier belongs to no door and the euros that bought it were not
part of a split test. Reading them in is what made the comparison lie — the
Missing Tool card read "€0.00 · nothing charged here" while the campaign table
showed €199.94, because weeks of pre-test spend sat against registrations
recorded before the doors could be told apart. So **both sides** of the per-door
report are clamped to that date (or the window's own start, when later): a
registration enters a door bucket only when its `created_at` day is in the
window, a payment counts toward a door only when the seat it paid for was sold
in it, and masterclass spend before it is set aside as
`masterclassDoors.beforeSplit`. Nothing is lost — those seats and euros count on
the masterclass **product** card exactly as they always did, as masterclass and
nothing finer, and both dashboards print the figure under the cards so the
difference is never a silent one. Cost and seats travel together here for the
same reason they do in the future-events filter: clamping one without the other
charges a door for a period the other door could not sell in.

**"Include costs for future events / Exclude costs"** (`FUTURE_COSTS_PARAM` /
`excludeFutureEventsFrom` in [`periods.ts`](src/lib/workshops/periods.ts),
September 2026): ad money is paid **before** a session runs and the income it
buys — the ticket now, the 12-week/certification sale weeks later — lands after
it. So every window reaching today carries the cost of sessions that haven't
happened against none of their return, and ROAS reads permanently behind the
facts, worst of all on "all time". The toggle on the date selector of **both**
`/ads` and `/admin/stats` drops upcoming sessions from the whole snapshot:
`excludeFutureEvents` on `computeWorkshopPerformance` (their rows, their
registrations and — the point of it — the ad spend allocated to them) and on
`computeStats` (the checkout income those seats have taken). **Cost and income
for an event travel together**, or the ROAS is only a different lie. Two things
make the arithmetic right: the allocation always runs over **every**
registration, upcoming included, so a day's price stays what that day's money
really bought — the upcoming half is then *dropped, never re-spread* onto the
sessions that remain — and "upcoming" is the site-wide rule (`ends_at_utc`, or
`starts_at_utc` when null, still ahead; a replay is never upcoming). Ad spend on
those two pages now comes off `computeWorkshopPerformance` rather than
`computeStats`, since only the allocation knows which euros were charged to a
session that hasn't run. With the filter **off**, both dashboards say how much
spend is riding on sessions that haven't happened yet. **`/ads` opens with it
on** (October 2026): no `future` param means exclude there, so its "Include
costs" option posts an explicit `future=include` — an empty value would read as
"absent" and snap back to exclude. `/admin/stats` still defaults to include.

**"Ad spend vs revenue" carries a cumulative profit line** (October 2026), on
`/ads` and — the same chart, full width — on `/admin/stats` (where it replaced
"Daily revenue vs ad spend" and keeps that chart's 7-day average): the running
total of revenue − ad spend from the first day shown, on the same euro axis as
the two daily lines, every line switchable from the legend so the scale can
refit to the daily ones. It is the chart's own two lines netted, so it is
profit after **ad spend only** and counts every ad euro spent that day; with
"Exclude costs" on, the revenue line drops upcoming seats' tickets but a day's
spend stays whole. `SDChart.line` grew a below-zero scale for it (whole nice
steps either side of a zero baseline; all-positive charts draw exactly as
before).

**A registration costs what it cost *that day*** ([`src/lib/ads/allocation.ts`](src/lib/ads/allocation.ts),
July 2026): the per-workshop ad cost used to be one window-wide average — total
spend ÷ total registrations, charged flat to every workshop by registration
count — which smears an expensive week over a cheap one, so a workshop that
filled at €50/seat looked identical to one that filled at €2/seat. Spend is
priced **per day** instead: that day's spend ÷ that day's registrations = the
price of a registration bought that day; every registration carries the price of
the day it came in, and a workshop's cost is the sum of what its own
registrations cost (`allocateSpendPools`, run twice — prospecting spend for the
**TOF cost / workshop ROAS**, total spend for the **Meta cost / blended ROAS**).
Registrations on a day with no spend are free, as before. Each run allocates
**one pool per campaign audience** (workshop / masterclass / general, above),
priced day by day against the registrations **in that pool's scope** — so a
day's masterclass price is that day's masterclass spend ÷ that day's masterclass
registrations, and a session's cost is the sum of its own registrations' prices
plus its share of any general campaign. **Spend on a day with no registrations
of its own product** can't be priced against a registration, so it is spread
evenly over that product's registrations in the window
(`unattributedAcquisitionSpendEurMinor` — the old flat treatment, now applied
inside the pool). A pool whose product took **no registration at all** in the
window is reported as `unallocatedAcquisitionSpendEurMinor` and charged to
nothing: smearing it onto the other product's seats is precisely the
mis-attribution the split removes, so the per-workshop columns intentionally
stop summing to total prospecting spend by exactly that amount (footnoted
wherever non-zero). `WorkshopPerformanceRow.costPerRegistrationEurMinor` is a
session's own day-weighted seat price, out of its own product's budget;
`dailyCosts` on the report is the day-by-day ledger with a price *per product*
(shown as a table on `/admin/workshops/performance`, and as the `/ads`
cost-per-registration chart — one line per product since October 2026, each
with a dashed trend weighted by that day's registrations, all four switchable
from the legend; a day its product took no paid-for registration is a gap,
there being nothing to price).

**Cadence**: rides the existing **hourly** cron (`worker-entrypoint.ts`),
self-gating via a `meta_ad_spend_synced_at` marker in `workshop_config` to the
first tick at/after **06:00 Europe/Brussels**, at most once per Brussels
calendar day (mirroring the SD-REPORT digest's 08:00 hold); a failed run
leaves the marker untouched so the next tick retries later the same morning.
**No-ops entirely** until the secrets are set, so deploying it changes nothing
until the owner opts in.

**Today's spend is live** (`syncTodayAdSpend`, August 2026): the daily cron is
right for history and useless for "what has today cost me so far", so opening
**`/admin/stats`** or **`/ads`** pulls the current day from Meta *inline*,
before the page's figures are computed — the ROAS and seat prices you read are
minutes old. It is deliberately cheap and unfailable: **2 days** only (today +
the previous UTC day, since Meta buckets in the ad account's timezone), its own
`meta_ad_spend_live_synced_at` marker (never satisfies or starves the daily
14-day sync), throttled to once a minute across all viewers with the marker
stamped at *attempt* time (a broken token backs off too), an 8s hard timeout,
and every error swallowed into a result the page reports as "⚠ live Meta sync
failed" rather than a 500. `/admin/stats` **opens on today** and `/ads` on the
**last 30 days** (October 2026; `resolvePeriod` takes a fallback preset;
everything else still defaults to all-time) — the live pull runs on both
either way, since today sits inside both windows.

**Setup** (Meta side is the only real work):
- **`META_AD_ACCOUNT_ID`** — the ad account, `act_1234567890` or bare
  `1234567890`.
- **`META_ADS_TOKEN`** — a token with the **`ads_read`** permission on that
  account. A **non-expiring System User token** (Business Settings → System
  Users) is ideal for a server cron. Falls back to `META_ACCESS_TOKEN`, but the
  Conversions API token usually lacks `ads_read`, so set this one explicitly.
- Optional **`META_API_VERSION`** overrides the Graph version (default `v21.0`).

**Manual trigger**: `/admin/stats` → "Pull from Meta now" button
(`/api/admin/workshops/ad-spend-sync`, admin-gated) forces a sync (bypasses the
daily gate) so the token/account can be verified and today's spend land at once.

Caveats: Meta's daily buckets are in the ad account's timezone, and
registrations bucket by their **Brussels** day (see "Business days" below) — so
the day-by-day pricing lines up exactly when the ad account is set to Brussels
time; if the account currency has no EUR rate, `amount_eur_minor` is null and
the sync flags `fxMissing`.

## Broadcasts — one-off marketing to a standalone contact list

Separate from the workshop lifecycle: a `contacts` list (imported from a CSV,
e.g. a Drip export) and one-off `broadcasts` sent to it. Lives in
[`src/lib/broadcasts/`](src/lib/broadcasts/) and three admin pages
(`/admin/contacts`, `/admin/broadcasts`, `/admin/broadcasts/[id]`). Tables in
`migrations/0047_broadcasts.sql`: `contacts`, `broadcasts`,
`broadcast_recipients`.

- **Import**: `/admin/contacts` parses the CSV in the browser (auto-detecting
  email / name / timezone / country / tags headers) and posts it in chunks, so
  55k streams in with a progress bar. Re-importing an address updates, never
  dups — but an existing **name is never overwritten** (only filled when
  missing), so a verifier re-import can't downgrade good names. Every other
  column is preserved: `tags` is normalized into a
  `contact_tags` table (for fast targeting + counts) and kept as a display
  string; all remaining non-empty columns go into a `custom` JSON blob, so the
  full export is retained and filterable. Rows whose `status` is `unsubscribed`
  are stored but added to `email_suppressions` (so they're never emailed).
  D1 caps bound params at 100/statement, so the batch upsert chunks rows
  accordingly (12 contacts / 45 tag-pairs / 90 emails per statement). Tags are
  only replaced for rows that actually carry a tags value — a tag-less re-import
  (e.g. a verifier file) never wipes a contact's existing targeting tags.
- **Email-verifier re-import** (e.g. MillionVerifier): the import recognises a
  `result`/`quality` verdict column and acts on it — `bad` (invalid / disposable)
  → `email_suppressions` (reason `invalid_address`); `risky` (unknown / catch_all)
  → the `risky` tag, added *additively* so the address can be excluded (or
  segmented) per broadcast without losing its other tags; `good`/blank → no
  action. The raw verdict columns are still kept in `custom`.
- **Timezone is everything here**: the import stores each contact's IANA
  timezone (validated; bad/blank → null → default window) so the send rides the
  same `withinSendWindow` 08:00–21:00 gate as lifecycle mail — truly local.
- **Audience targeting**: a broadcast can include tags (match ANY), exclude
  tags, and one custom-field equals filter (e.g. `Nederlands = No`). The compose
  page lists all your tags with counts — searchable, click to add — and shows a
  live "X contacts match" estimate (`/api/admin/broadcasts/audience`); the launch
  snapshot applies the same `audienceWhere` criteria. Blank = the whole sendable
  list. (Tag fields are free text too — any tag works, listed or not.)
  - **Opened or clicked in the last N days** (25 Nov 2026, `audience_engaged_days`,
    migration 0103; `engagedDays` in `AudienceCriteria` and on Claude's
    `broadcast_audience` / `broadcast_save`): narrows whatever the tags give (AND) to
    contacts with an open or a click on **any** email in `email_sends` (broadcasts,
    lifecycle, transactional) whose latest one falls inside the window, counted back from
    the moment of the count or the launch snapshot. Blank = no filter, 1 to 730 days.
    Opens include Apple Mail's automatic ones, so it is generous. Only mail the site sent
    counts: Drip's opens are not here. The column is written by its own guarded statement
    (`writeEngagedDays`), so saving works on a preview before the migration (the setting
    is then not kept).
  - **The Send box states the saved audience** (25 Nov 2026): on a draft's page the count,
    the audience in words (`describeAudience`) and the `in-drip` warning are asked of the
    server by the broadcast's id (`/api/admin/broadcasts/audience` with `{ id }`), again
    after every save and before the launch question, which names the figure. The page used
    to keep the audience it was rendered with, so after a save the Send box and "Refresh
    segments" still counted the old one while a launch used the new. Unsaved changes in the
    Audience box show a warning there and hold back Launch and Schedule.
  - **`in-drip` is not "everyone in Drip"**: it marks only people who paid or registered
    on the site (about 2,200; Drip itself holds about 12,500 active subscribers, 25 Nov
    2026). **Jacob no longer sends marketing from Drip (25 Nov 2026), so a broadcast should
    not exclude `in-drip`**: it would skip every site buyer. The page warns when one does.
  - **Everyone in Drip is on this list** (25 Nov 2026,
    [`src/lib/contacts/drip-sync.ts`](src/lib/contacts/drip-sync.ts), `/admin/contacts` →
    "Everyone in Drip, on this list", `/api/admin/contacts/drip-sync`): every **active,
    deliverable** Drip subscriber becomes a contact when missing (source `drip`; an existing
    one only gets a missing name / timezone / country, and Drip's tags **added**, never
    replaced, never under `app:` / `cert:` / `bfcm:` / `in-drip`); everyone **unsubscribed**
    or flagged **undeliverable** in Drip goes on `email_suppressions` (source `drip`). It
    never deletes and never lifts a suppression. Resumable by page (`workshop_config`
    `drip_contact_sync`): the hourly cron reads 4 pages of 1,000 per tick and starts a new
    run a day after the last finished; the button drives a run to its end. The panel says
    how many Drip-active people were missing and how many are active in Drip but
    do-not-mail here, by reason.
  - **Everyone in the app** (`app:` tags, October 2026,
    [`src/lib/broadcasts/app-tags.ts`](src/lib/broadcasts/app-tags.ts)): the site asks the
    member app (`APP_ADMIN` → `broadcastMembers`, the app's `lib/broadcast-tags.ts`, where the
    tags are defined) who has an account and what they can open, and writes `app:member`
    (every account that may be written to), `app:signed-in`, `app:course:<course key>`,
    `app:live` and `app:certified` onto the contact list — **every hour** (worker-entrypoint)
    and **again at launch / "Refresh segments"** when a broadcast names one
    (`refreshBroadcastSegments`, which now takes the env so `launchBroadcast` can pass
    `APP_ADMIN`). Everything under `app:` belongs to the app: a tag it no longer lists comes
    off, nothing outside the prefix is touched, the app can't write another tag. A member who
    isn't a contact becomes one (source `app`), so `app:member` really is everyone; an
    existing contact only gets a missing name/timezone filled. One D1 batch, diffed first
    (steady state writes nothing); an empty answer changes nothing. Last result in
    `workshop_config` `broadcast_app_tags_synced` / `_error`. No Drip tag starts with `app:`
    (checked October 2026); keep it that way.
  - **The certification students by their window** (`cert:` tags, November 2026,
    [`src/lib/broadcasts/cert-tags.ts`](src/lib/broadcasts/cert-tags.ts)): `cert:holder`,
    `cert:ends-2026` (the course, extension included, ends on or before 31 Dec 2026),
    `cert:ends-later` and `cert:no-certification` (the CEEE 2025 cohort), computed from the
    same data as the Drip push (`listCertAccess` + the Drip-only roster), so they match
    Drip's `cert_ends_2026` / `cert_ends_later` / `cert_no_certification`. Written onto the
    contact list **hourly** and again at launch / "Refresh segments" when a broadcast names
    one; everything under `cert:` is this module's (a tag it no longer computes comes off),
    a holder not yet on the list becomes a contact (source `cert`). Pair with
    `app:certified` to leave out who is certified already. The window-deadline broadcast
    (migration 0099, `docs/emails/cert-window-deadline.broadcast.html`) is aimed with them.
  - **Don't double-send with Drip** (`in-drip` tag): the contacts list was a CSV
    import from a Drip export (those people are no longer in Drip), but every site
    **buyer** is pushed to Drip *and* mirrored into contacts — so buyers live in
    both lists. The purchase mirror stamps every buyer with a single `in-drip`
    tag (`IN_DRIP_TAG`, `src/lib/contacts/mirror.ts`; migration 0069 backfilled
    the history) — a marker a pure CSV row can never carry, so it cleanly
    separates "also in Drip" from the shared product tags (which the CSV also
    carried). Put `in-drip` in a broadcast's **exclude tags** to mail buyers from
    Drip only and the CSV cohort from here — nobody twice. (Edge: someone who
    re-entered Drip via a newsletter opt-in rather than a purchase isn't mirrored,
    so isn't tagged.)
- **Compose / preview / test**: a broadcast is a draft with a **live preview**
  (the compose pages POST to `/api/admin/broadcasts/preview`, which renders the
  unsaved fields server-side). Two `format`s: `simple` (subject, heading,
  preheader, body paragraphs, optional hero + CTA) wrapped in the shared email
  `shell()` (exported from `emails.ts`); or `html` (paste a full email — `body`
  is used as-is). `{{first_name}}` substitutes everywhere (and Drip/Liquid-style
  `{{ subscriber.first_name | default: "there" }}` is understood, honouring the
  default; unknown `{{ … }}` merge tags resolve to their default or are dropped,
  never sent literally); in `html` mode `{{unsubscribe_url}}` does too (absent →
  a footer is appended). Optional
  `body_text` overrides the auto plain-text part. Same copy-book rules apply to
  the words. Test-send before launch.
- **Links carry the reader** (November 2026, `personalize` / `personalizeHtml`
  in `broadcasts/email.ts`): a merge tag inside the button link or any
  `href="…"` in the body is url-encoded by itself, and **`{{prefill}}`** expands
  to `email=…&first_name=…&last_name=…` (the parts known; the name is the
  recipient row's full name split on its first space; `{{last_name}}` works on
  its own too). So `https://songdance.co/courses/forgiveness?{{prefill}}#register`
  opens the checkout filled in — every course, pass and journey form reads those
  three. The save checks (admin and `saveBroadcast`) accept a merge tag in a link.
- **Send window is per-broadcast** (`window_start_hour`/`window_end_hour`,
  default 08:00–21:00 local). Widen it to push faster — but the real throughput
  lever is `MAX_PER_RUN` in `cron.ts` (currently **1000**/tick ≈ up to ~288k/day).
  The drain sends in **`BATCH_SIZE`=90 chunks through Resend's batch endpoint**
  (`sendEmailBatch`, `POST /emails/batch` — one HTTP request per chunk, not one
  per recipient), with a short `BATCH_GAP_MS`=600 pause between chunks to stay
  under Resend's 2 req/s. So a full tick clears in a few **seconds** and finishes
  well inside the 300s tick interval — which is the point: two drains can never
  overlap and double the request rate into Resend 429s (the old
  one-send-every-550ms loop ran a tick ~300–400s, overlapped the next, and that
  doubled rate is exactly what throttled it to a trickle). The ceiling now is
  Resend's account rate limit + daily cap, not Worker wall-clock — raise those to
  go higher. Each recipient is only mailed inside the window for their own
  timezone.
- **Launch → cron drain**: launch snapshots sendable contacts (minus
  suppressions) into `broadcast_recipients`; `runBroadcasts` (in
  `src/lib/broadcasts/cron.ts`, wired into the 5-min cron) claims a paced,
  in-window batch each tick (`MAX_PER_RUN` total, `BATCH_SIZE` per Resend
  request), so a big list spreads over hours rather than blasting at once.
  Idempotent atomic claims (a whole chunk claimed in one `db.batch`); transient
  failures retry, then park as `failed`.
- **Circuit breaker**: once a real sample is out, the cron auto-pauses a
  broadcast if complaint / **hard-bounce** rates cross threshold — a dormant list
  that's gone sour stops instead of burning the domain. Pause/resume by hand too.
  The bounce side weighs **permanent bounces only** (`hard_bounced_at`, migration
  0052, stamped by the Resend webhook when `bounce.type = 'Permanent'`): a
  transient/greylist bounce clears on its own and isn't removed by list cleaning,
  so counting it would re-trip the breaker on every resume. The rates are measured
  **since the last launch/resume** (`broadcasts.breaker_baseline_at`, migration
  0049), so cleaning the list and resuming gets a fresh sample to prove itself
  instead of staying permanently tripped by a sour historical rate.
- **List cleaning is list-level** (`src/lib/broadcasts/clean.ts`,
  `/admin/contacts` → "Clean dead domains", `/api/admin/contacts/clean`): scans
  every contact's domain — MX/A checked via DNS-over-HTTPS (cloudflare-dns.com),
  cached in `domain_status` (migration 0048) so each domain resolves once across
  runs/imports — and adds addresses at dead domains (no mail server, typo TLDs
  like `.con`, NXDOMAIN) to the **global `email_suppressions`** list
  (`suppressContactsAtDeadDomains`, reason `invalid_domain`). So a domain cleaned
  once is gone from this broadcast, every future broadcast, and lifecycle
  marketing; live broadcast queues are scrubbed to match
  (`suppressPendingRecipientsAtDeadDomains`). Fails open so a DNS hiccup never
  drops a valid address; non-destructive (contact rows stay). New imports at a
  known-dead domain are auto-suppressed on the way in (`importContacts`). For
  dead mailboxes at live providers, use the **bounce-check loop** on
  `/admin/contacts`: export the whole sendable list
  (`/api/admin/contacts/export` → `sendableContactsForExport`), run it through a
  mailbox-level checker (NeverBounce/ZeroBounce/Bouncer/…), then reimport the
  results — the page detects the result column, you tick which values mean
  undeliverable, and `/api/admin/contacts/suppress` (`suppressEmailsBatch`,
  reason `bounced`) adds them to the global `email_suppressions` list and scrubs
  live broadcast queues. (Or export a single broadcast's queue via
  `/api/admin/broadcasts/export` for a per-send check.) Separately,
  a broadcast's detail page can remove already-queued contacts carrying given
  tags (`/api/admin/broadcasts/exclude-tags` → `suppressPendingByTags`), e.g.
  ones Drip flagged undeliverable — audience exclude-tags only apply at launch,
  this scrubs a live/paused queue.
- **Feedback**: each broadcast tracks under `email_type = broadcast_<id>` in
  `email_sends`, so open/click/bounce/complaint flow in from the Resend webhook.
  Per-broadcast stats show on its detail page; the rollup shows on
  `/admin/emails/stats` under "Broadcasts" (`emailTypeMeta` knows the prefix).
- **Compliance**: every send honours `email_suppressions` (re-checked at send
  time), carries the RFC 8058 one-click `List-Unsubscribe` header, and a footer
  unsubscribe link — same plumbing as lifecycle marketing. The physical postal
  address (`MAILING_ADDRESS` in `emails.ts`) is in the shell footer (simple) and
  auto-appended to pasted HTML (`ensureAddress`, idempotent).
- **Editable until done**: a broadcast can be edited while `sending`/`paused`
  (not just `draft`) — the cron re-renders each batch from the row, so content
  edits reach recipients not yet sent. Stats label broadcasts by their real name
  (`/admin/emails/stats` looks the name up from the id).

## Broadcasts about one course — "stop emails about this", and sales per email (December 2026)

Two pieces Jacob asked for together (8 Dec 2026).

- **A topic per broadcast** ([`src/lib/email/topics.ts`](src/lib/email/topics.ts), migration
  0114, `broadcasts.topic`): the compose pages (and Claude's `broadcast_save`, field `topic`)
  pick one from a fixed list — `forgiveness-course`, `grief-course`, `workshops`, `12-week`,
  `certification`, `live-pass`, `journeys`, `retreats`, `private-sessions`, `music`, `sales`.
  Add a line to add one; **never change a key**, the opt-outs hang on it. With a topic the
  footer reads **"Stop emails about the Forgiveness Course · Unsubscribe from all emails"**
  (shell, the footer appended to pasted HTML, the text part; pasted HTML may place
  `{{unsubscribe_topic_url}}` itself), and `/unsubscribe?…&topic=<key>` offers both buttons
  (`&scope=topic` puts the topic one first). The topic choice is a row in
  **`email_topic_suppressions`** (email, topic): every later broadcast with that topic leaves
  the address out — audience count, launch snapshot and the drain's send-time re-check
  (`suppressedEmailsIn(db, emails, topic)`) — while everything else still reaches them. "All"
  stays `email_suppressions`. **The one-click `List-Unsubscribe` header stays global**: a mail
  client's button says "unsubscribe from this sender", and a reader who pressed it and got the
  next email would mark it as spam. The topic is not signed (the token authorises the address;
  a changed topic can only unsubscribe that same address from something else). The People
  page lists a person's topic opt-outs with **Send them again** (`/api/admin/resubscribe` with
  `topic`). Lifecycle and course emails don't carry a topic.
- **Sales after a click** ([`attribution-rules.ts`](src/lib/email/attribution-rules.ts) pure,
  tested; [`attribution.ts`](src/lib/email/attribution.ts) reads D1): no new link tracking — a
  paid order is credited to the email (any `email_sends` type, broadcasts and lifecycle alike)
  whose link its buyer clicked **last** before paying, within **7 days**
  (`ATTRIBUTION_DAYS_DEFAULT`); one order, one email, so rows add up. Matched on the address
  (the links carry `{{prefill}}`), using Resend's first/last click stamps. Values like ad
  attribution: a course in full with its bumps, net of VAT, EUR (`contractedMinorOf`, now
  exported); a seat what it charged, net; a retreat net of its VAT rate. Free and fully
  refunded orders left out. Shown on **`/admin/broadcasts/<id>`** (bought after a click, their
  value, share of clickers, the purchases) and **`/admin/emails/stats#sales`** (every email
  side by side, last 30 / 90 / 365 days). It works back over every broadcast already sent,
  since the clicks were always recorded. It says a click came before a purchase, not that the
  email alone made it; a buyer who paid with another address or never clicked isn't seen.

## Drip — cancelled (2 December 2026), and nothing reads it but this lookup

**Drip is cancelled and `DRIP_API_TOKEN` / `DRIP_ACCOUNT_ID` are removed** (Jacob, 2 Dec
2026, after a full CSV export). Every function in
[`src/lib/registrations/drip.ts`](src/lib/registrations/drip.ts) starts with
`dripConnected(cfg)`: without both secrets nothing is sent (writes return, a read answers
"nobody", a list answers empty), so no purchase, unsubscribe, email change or cron job
calls Drip, and the scheduled jobs (`drip-sync`, `cert-access-drip`, the legacy roster,
`drip-takeover`, the order backfill) skip. The "Drip profile" links, the certification
page's "Push to Drip now" and Drip's line on `/system-check` show only while the secrets
are set. Put them back and it all talks to Drip again. What follows is how the move off
Drip was made.

Marketing left Drip on 25 Nov 2026 and the course emails on 20 Oct; Jacob wanted
the account cancelled (28 Nov 2026). Everything that used to **ask Drip about a
person** now asks [`src/lib/contacts/subscriber.ts`](src/lib/contacts/subscriber.ts)
(`lookupSubscriber`): the contact row, its tags and its `custom` JSON, with
Drip's own answer merged in **only while Drip is connected** (tags added, its
custom fields preferred). Callers: the certification / 12-week offers
(`subscriber-status`, `twelve-week-status`, the German check in `checkout`),
`bump-offers`, `/access`, album access (`hasAlbumAccess`), early activation, and
the new/returning split (`course-buyers.ts`, whose Drip cache stays but is no
longer needed: with Drip off the contact list is the whole answer and nothing
counts as unread). **Tags on the contact list are lowercased**, so every one of
those compares tags without regard to case (`decideVariant` included); a new
caller must too.

- **The contact list holds everyone Drip holds**: the daily copy
  (`drip-sync.ts`) brings every active subscriber **and every unsubscribed one**
  (those stay on `email_suppressions` and are never mailed), with Drip's tags
  and custom fields merged into `custom` (Drip's value wins per key, the CSV's
  other columns stay) and `drip_created_at`. The unsubscribed are kept because
  they still own what they bought.
- **The newsletter form** (`/api/newsletter`) writes the contact (tags
  `newsletter` / `forgiveness course waitlist`, no `in-drip`), Drip only as an
  extra; a do-not-mail row is not lifted by signing up again.
- **`DRIP_READS = off`** (a var, not a secret) stops every Drip read while the
  token stays for the writes, to try the site-only answer before cancelling.
  Removing `DRIP_API_TOKEN` stops reads and writes alike: every write (purchase
  tags, events, orders, unsubscribes, end dates) is already best-effort.
- **Left before cancelling**: a full CSV export of Drip kept as an archive; the
  member app's first-sign-in Drip probe moved to the site's contact tags (its
  `import_contact_tags` already reads them); the Songdeck welcome (Shopify →
  Drip, "Songdeck Account Welcome") and the two Zapier webhooks on Drip tags.
  `prod_ASJ` was paused on 28 Nov 2026, so an ASJ buyer keeps `prod_ASJ` and no
  longer gets `prod_ASJ_end` (nothing on the site reads it).

## Music albums — buyer-only mantra players

Gated audio albums (e.g. the mantra album sold as a checkout bump), managed at
the bottom of `/admin` → **Music albums** (`/admin/music`). Tables
`music_albums` + `music_tracks` (migration 0076); logic in
[`src/lib/music/`](src/lib/music/) (`db.ts` CRUD, `access.ts` signing/entitlement).

- **Admin**: `/admin/music` lists/creates albums; `/admin/music/<id>` is the
  workspace — cover (drag/click, public R2 `music-covers/`), title/slug/
  description, **Drip tag** (the access key), published toggle, audio dropzone
  (MP3/M4A/WAV/FLAC/OGG, ≤90 MB per file, one request per file), track
  rename/reorder/delete with inline preview players, and the copyable public
  player link.
- **Access model — email is the login** (same trust model as `/access`): each
  album stores a `drip_tag`; the product/bump automation applies that tag on
  payment, so the buyer's checkout email carries it in Drip. The player page
  `/music/<slug>` shows an email gate → `/api/music/login` checks the tag via
  `getSubscriber` and sets the **`sd_music` cookie** (HMAC-signed email, 30
  days, domain-separated from the admin session's MAC so the tokens are never
  interchangeable). Admin sessions always pass (and are the only way to see an
  unpublished album). No tag configured / Drip unset / Drip error → deny
  (fail closed; support@ is the fallback in the gate copy).
  **Drip is never the only path.** Tagging on a paid registration is
  best-effort and never retried, so one API blip used to hide a paid album
  forever. `hasAlbumAccess` therefore also grants from D1 —
  `workshopBumpTagsForEmail` ([`src/lib/workshops/bump.ts`](src/lib/workshops/bump.ts)):
  every order-bump Drip tag this email has actually paid for, read from the same
  two signals that grant the tag (a `workshop_purchases` bump line, or
  `wants_bump` on a paid/coupon seat with no bump line). `/access` merges those
  tags into its own lookup, so **"Your music" appears whether or not Drip
  agrees.** Anything that gates on a music album must use these paths, not
  `getSubscriber` alone.
- **Audio is never public**: tracks live under the R2 **`music-audio/`** prefix,
  which `/media/[...key]` refuses to serve. Playback uses **short-lived signed
  URLs** (`/api/music/stream/<track>?e=…&s=…`, 12h HMAC) minted server-side
  only after the entitlement check — so seeking (many Range requests) never
  hits Drip. Range serving is shared with `/media` via `parseRange` /
  `r2RangeResponse` in `src/lib/media.ts`. Covers are ordinary public media.
- **/access integration**: the `/access` lookup matches the subscriber's tags
  against published albums (`listAlbumsForTags`) and shows a "Your music"
  block with player links; finding any also sets the `sd_music` cookie so the
  links open straight into the player.
- **Player** (`/music/[album].astro`, SiteLayout): cover + description, track
  list, sticky bottom bar (play/pause/prev/next/seek), auto-advance, and Media
  Session metadata for phone lock screens.
- **Selling an album** (migration 0077 + [`src/lib/music/product.ts`](src/lib/music/product.ts)):
  set a **price (EUR)** in the album settings and `/music/<slug>` renders a
  full **sales page** for non-owners — cover/description hero, the track list
  (names + durations; the audio itself stays gated), a checkout card, and an
  "Already own this album?" email-login section at the bottom; blank price =
  login-only gate (bump/course bonus). **Multi-currency**: the one EUR price
  scales to each market with the journeys' EUR-relative ratios
  (`albumPriceCents`, clean-rounded; kr currencies to the nearest 5). The
  visitor's edge country picks the opening currency, the form's country select
  repaints every price client-side, and the checkout re-derives it server-side
  from the same function, so headline and charge always agree. The purchase
  rides the ordinary **course machinery** as
  product slug `album-<id>` — `/api/music/checkout` (journey-checkout sibling:
  full payment, B2C, Stripe + direct PayPal) → `course_registrations`
  → the shared paid-handler, which looks the album up and applies its
  `drip_tag` (`courseDripTags` returns `[]` for album slugs so they can never
  fall through to the cert tags). Every fulfilment backstop (webhooks, PayPal
  return, reconciles, admin mark-paid, SD-ORDER, Drip order mirror, Meta CAPI)
  works unchanged. **Entitlement is two-path** (`hasAlbumAccess`): the Drip tag
  *or* a paid `album-<id>` registration row — so a fresh buyer returning via
  `?welcome=1` plays immediately, before Drip has seen the order, and a Drip
  outage never locks paying buyers out.
- **/music is the music home** (`/music/index.astro`), the **"Music" tab** in
  the site menu (`src/data/nav.ts` tail links — it replaced the Songdeck link):
  lists the Songdeck + every published album with cover/price. **The Songdeck
  page moved** from `/courses/songdeck` to `/music/songdeck` (it's a music
  product, not a course); 301s for the old paths live in the `MOVED_URLS` map
  in `src/worker-entrypoint.ts`. Album slugs `songdeck`/`index`/`stream` are
  reserved (static routes shadow `/music/[album]`).

## R2 image library — how to view and use images

The bucket holds two kinds of images:

- `library/…` — general images uploaded via the admin image manager
- `events/…` — event-card pictures (renaming/deleting one breaks its card)

The library also accepts **short, self-hosted video** (MP4/WebM, ≤70 MB) for
background/accent clips — uploaded the same way, served at `/media/<key>`, and
embedded on a page with `<video src="/media/library/<name>.webm" muted loop
playsinline>`. The serving route honours HTTP Range so video seeks/plays. Longer
or watch-with-sound video still belongs on Vimeo (see
`src/components/forgiveness/FCVideo.astro`). The CLI helper and manifest list
videos alongside images; `pull` downloads their bytes the same way.

There is **no Cloudflare credential in the dev container**, so don't reach for
`wrangler r2`. Instead use the public, read-only manifest + the CLI helper:

```bash
# What's in the bucket? (newest first; folders summary at the top)
node scripts/r2-library.mjs list
node scripts/r2-library.mjs list hero --prefix library/   # filter by name + folder

# Pull images down so you can actually look at them with the Read tool.
# They land in .r2-library/ (gitignored).
node scripts/r2-library.mjs pull hero
node scripts/r2-library.mjs pull --limit 12               # newest 12 to eyeball

# Just the URLs to paste onto a page:
node scripts/r2-library.mjs urls --prefix library/
```

Workflow to **use an image on a page**:

1. `list` / `pull` to find the right image, then `Read` the pulled file to
   confirm what it actually shows before using it.
2. Reference it on a page by its public path: `/media/library/<name>.webp`
   (the `url` field in the manifest). No import needed — it's served by the
   worker, same origin.

The manifest endpoint itself: `GET /api/library/manifest.json`
(`?prefix=library/`, `?limit=20`). It's public and returns `{ count, folders,
images[] }` where each image has `key`, `size`, `uploaded`, `contentType`,
`url` (`/media/<key>`) and `absoluteUrl`.

The CLI defaults to `https://songdance.co`; override with
`SONGDANCE_BASE_URL` or `--base` (e.g. a `*.workers.dev` preview URL).

## Preview link — always share one after pushing

Every push to a non-`main` branch triggers the **Preview** workflow
(`.github/workflows/preview.yml`): it uploads a Cloudflare preview version of
the worker and prints its `*.workers.dev` URL in the run log / job summary.
After pushing work, **always** fetch that URL (wait for the run to finish,
pull it from the "Upload preview version" step log) and include the clickable
preview link in your reply — Jacob expects one with every change. The preview
shares production bindings (D1, R2), so it shows real data without touching
the live deployment.

**Deep-link the preview to the page that shows the change — not the bare root.**
Append the most relevant path to the `*.workers.dev` origin so the link opens
straight onto the work: e.g. `…workers.dev/admin/emails` for email/template
work, `/admin/broadcasts` for a broadcast, the specific `/courses/<slug>` or
landing page for a page edit, `/admin/…` for an admin tool. Only fall back to
the root when the change is genuinely site-wide. (Most admin pages gate on
login, but the deep link still lands Jacob in the right place after he signs in.)

**If Jacob says "skip preview", skip the preview step entirely and instead open
a PR and merge it** — no preview link needed. Otherwise the default stands:
share the deep-linked preview, and only open a PR when asked.
