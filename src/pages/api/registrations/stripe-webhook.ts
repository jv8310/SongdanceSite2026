import type { APIRoute } from 'astro';
import {
  assignRoomOnPaid,
  eventExists,
  getRegistrationById,
  getRegistrationByPaymentIntent,
  getRegistrationBySession,
  logEvent,
  logEventSafe,
  markBalancePaid,
  markRegistrationPaid,
  markRegistrationRefunded,
} from '../../../lib/registrations/db';
import { settleWaitlistOnPaid } from '../../../lib/registrations/waitlist';
import {
  computeInstallmentCancelAt,
  paymentIntentFromInvoice,
  retrieveChargeWithInvoice,
  retrieveSubscriptionWithLatestInvoice,
  setSubscriptionCancelAt,
  subscriptionIdFromInvoice,
  subscriptionMetadataFromInvoice,
  verifyStripeSignature,
  type StripeInvoiceLike,
} from '../../../lib/registrations/stripe';
import { pushPaidRegistrationToDrip, recordRetreatOrder } from '../../../lib/registrations/paid-handler';
import {
  attachStripeSubscriptionToCourse,
  getCourseRegistrationById,
  getCourseRegistrationByPaymentIntent,
  getCourseRegistrationBySession,
  getCourseRegistrationBySubscription,
  markCourseRegistrationCancelled,
  markCourseRegistrationPaid,
  markCourseRegistrationRefunded,
  type SubscriptionStatus,
  updateCourseSubscriptionStatus,
} from '../../../lib/courses/db';
import { pushPaidCourseRegistrationToDrip } from '../../../lib/courses/paid-handler';
import { effectiveTotal } from '../../../lib/courses/installment-forecast';
import { closePlanAtGateway } from '../../../lib/courses/installment-cancel';
import { stopUnpaidMonthly } from '../../../lib/courses/live-pass-monthly';
import { recordCourseInvoiceIfNew } from '../../../lib/courses/stripe-fulfill';
import { noteScheduledMonthly } from '../../../lib/courses/live-pass-scheduled';
import {
  handleWorkshopCheckoutCompleted,
  handleWorkshopDispute,
  handleWorkshopRefund,
} from '../../../lib/workshops/webhook';
import {
  notifyCourseOrder,
  notifyRetreatOrder,
} from '../../../lib/orders/notification';
import {
  applyCardUpdate,
  CARD_UPDATE_PAYMENT_KIND,
} from '../../../lib/courses/card-update';
import { PAYOFF_PAYMENT_KIND, applyPayoff } from '../../../lib/courses/payoff';
import {
  openDunningRun,
  resolveDunningRunsForInvoice,
} from '../../../lib/courses/dunning';

// Invoicing note: Quaderno is connected to Stripe via Quaderno's own Stripe
// integration, so invoices are created automatically by Quaderno when a
// Stripe payment completes (reading the Stripe customer's tax_id for B2B,
// and applying the configured 21% Belgian VAT for this physical event).
// We therefore do not call the Quaderno API from this webhook.

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
  const env = locals.runtime.env;
  const sig = request.headers.get('Stripe-Signature');
  const body = await request.text();
  if (!sig) return new Response('Missing signature', { status: 400 });

  const ok = await verifyStripeSignature(body, sig, env.STRIPE_WEBHOOK_SECRET);
  if (!ok) return new Response('Bad signature', { status: 400 });

  const event = JSON.parse(body) as {
    id: string;
    type: string;
    data: { object: any };
  };

  // Idempotency: skip if we've seen this event id before.
  if (await eventExists(env.DB, event.id)) {
    return new Response('OK (duplicate)', { status: 200 });
  }

  await logEvent(env.DB, {
    registration_id: null,
    kind: event.type,
    source: 'stripe',
    external_id: event.id,
    payload: event.data.object,
  });

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as {
      id: string;
      mode?: 'payment' | 'subscription' | 'setup';
      payment_intent: string | null;
      subscription: string | null;
      customer_details?: {
        name?: string;
        email?: string;
        address?: { country?: string };
      };
      amount_total: number;
      currency: string;
      metadata?: Record<string, string>;
    };

    // Workshop checkouts carry `workshop_registration_id`. Handle them first
    // (own tables, own idempotency on the payment row) and early-return so the
    // retreat/course routing below never sees them.
    const ctx = (locals.runtime as any)?.ctx;
    const handledWorkshop = await handleWorkshopCheckoutCompleted(
      env,
      session as any,
      ctx ? { waitUntil: (p: Promise<unknown>) => ctx.waitUntil(p) } : undefined,
    );
    if (handledWorkshop) {
      return new Response('OK (workshop)', { status: 200 });
    }

    // Balance ("pay the remainder") payments carry payment_kind=balance plus
    // the registration_id. The registration is already 'paid' from the
    // deposit, so we only clear the outstanding balance here and stop —
    // letting it fall through to the normal routing would re-fire the
    // "Completed registration" Drip event. We DO re-emit the idempotent Drip
    // ecommerce order, though, so its grand total rises from deposit to full.
    if (session.metadata?.payment_kind === 'balance') {
      const balRegId = session.metadata?.registration_id
        ? parseInt(session.metadata.registration_id, 10)
        : null;
      const balReg = balRegId
        ? await getRegistrationById(env.DB, balRegId)
        : null;
      if (balReg && session.payment_intent) {
        await markBalancePaid(env.DB, balReg.id);
        // Lift the Drip order to the now-full amount_cents (idempotent; no event).
        await recordRetreatOrder(env, balReg.id);
        await logEvent(env.DB, {
          registration_id: balReg.id,
          kind: 'registration.balance.paid',
          source: 'stripe',
          external_id: `${event.id}.balance`,
          payload: {
            session_id: session.id,
            payment_intent: session.payment_intent,
            amount_total: session.amount_total,
          },
        });
      }
      return new Response('OK (balance)', { status: 200 });
    }

    // A buyer saved a new card for their installment plan through the
    // card-update link (src/lib/courses/card-update.ts). A setup session
    // carries `course_registration_id` too, so it MUST stop here: falling
    // through to the course routing below would re-run the purchase side
    // effects (Drip, SD-ORDER) for a plan that was bought months ago.
    //
    // The return page usually does this same work a second earlier; both
    // converge on Stripe idempotency keys, so the invoice is charged once.
    // This call is for the buyer who closed the tab. Run after the response
    // where we can: the pay calls may take a few seconds.
    if (
      session.mode === 'setup' &&
      session.metadata?.payment_kind === CARD_UPDATE_PAYMENT_KIND
    ) {
      const cardRegId = parseInt(session.metadata.course_registration_id ?? '', 10);
      const cardReg = Number.isFinite(cardRegId)
        ? await getCourseRegistrationById(env.DB, cardRegId)
        : null;
      if (cardReg) {
        const work = applyCardUpdate(env, cardReg, session.id).then(
          () => undefined,
          (err) => console.error(`[card-update] webhook apply failed: ${String(err)}`),
        );
        if (ctx) ctx.waitUntil(work);
        else await work;
      }
      return new Response('OK (card update)', { status: 200 });
    }

    // A plan paid off in one go through the "pay what's left" link
    // (src/lib/courses/payoff.ts). It carries course_registration_id, so it
    // MUST stop here too, or the course routing below would treat it as a new
    // purchase. The return page usually records it a second earlier; both
    // converge on one events claim.
    if (
      session.mode === 'payment' &&
      session.metadata?.payment_kind === PAYOFF_PAYMENT_KIND
    ) {
      const payoffRegId = parseInt(session.metadata.course_registration_id ?? '', 10);
      if (Number.isFinite(payoffRegId)) {
        const work = applyPayoff(env, payoffRegId, session.id).then(
          (r) => {
            if (r.result === 'error') console.error(`[payoff] webhook apply failed: ${r.detail}`);
          },
          (err) => console.error(`[payoff] webhook apply failed: ${String(err)}`),
        );
        if (ctx) ctx.waitUntil(work);
        else await work;
      }
      return new Response('OK (payoff)', { status: 200 });
    }

    // Route by metadata: retreat checkouts carry `registration_id`,
    // course checkouts carry `course_registration_id`. We try the course
    // path first because it's a strict-id match.
    const courseRegId = session.metadata?.course_registration_id
      ? parseInt(session.metadata.course_registration_id, 10)
      : null;

    if (courseRegId || (!session.metadata?.registration_id)) {
      const courseReg =
        (courseRegId
          ? await getCourseRegistrationById(env.DB, courseRegId)
          : null) ??
        (await getCourseRegistrationBySession(env.DB, session.id));

      if (courseReg) {
        // Subscription mode. Store the subscription id, set cancel_at on
        // the underlying Stripe Subscription (Checkout doesn't accept
        // `subscription_data[cancel_at]`), and then backstop the first
        // installment ourselves: fetch the subscription's latest_invoice
        // and treat it as if invoice.paid had fired. This makes the flow
        // resilient to a webhook endpoint that isn't subscribed to
        // invoice.paid (or to a delayed delivery). The dedup is keyed on
        // invoice id via `recordCourseInvoiceIfNew`, so a later invoice.paid
        // event for the same first invoice becomes a no-op.
        if (session.mode === 'subscription' && session.subscription) {
          await attachStripeSubscriptionToCourse(
            env.DB,
            courseReg.id,
            session.subscription,
          );
          const installmentCount = parseInt(
            session.metadata?.installment_count ?? '',
            10,
          );

          // Read the subscription once: it carries both the billing anchor the
          // cancellation must be pinned to and the first invoice we backstop
          // from. The anchor is not optional — a cancel_at computed from our
          // own clock lands a minute past the boundary (an extra charge) or,
          // as the +30-day math used to, a fortnight inside the final period
          // (a prorated last installment). If this fetch fails we set no
          // cancel_at at all and let the hourly reconcile's schedule repair
          // fix it; the first unwanted charge is a month away.
          let sub: Awaited<
            ReturnType<typeof retrieveSubscriptionWithLatestInvoice>
          > | null = null;
          try {
            sub = await retrieveSubscriptionWithLatestInvoice(
              env.STRIPE_SECRET_KEY,
              session.subscription,
            );
          } catch (err) {
            await logEvent(env.DB, {
              registration_id: null,
              kind: 'course.subscription.backstop.failed',
              source: 'stripe',
              external_id: event.id,
              payload: {
                course_registration_id: courseReg.id,
                subscription_id: session.subscription,
                error: String(err),
              },
            });
          }

          if (
            Number.isFinite(installmentCount) &&
            installmentCount > 0 &&
            sub?.billing_cycle_anchor
          ) {
            try {
              await setSubscriptionCancelAt(
                env.STRIPE_SECRET_KEY,
                session.subscription,
                computeInstallmentCancelAt(
                  installmentCount,
                  sub.billing_cycle_anchor,
                ),
              );
            } catch (err) {
              await logEvent(env.DB, {
                registration_id: null,
                kind: 'course.subscription.cancel_at.failed',
                source: 'stripe',
                external_id: event.id,
                payload: {
                  course_registration_id: courseReg.id,
                  subscription_id: session.subscription,
                  error: String(err),
                },
              });
            }
          }

          // A monthly live pass with a later first charge: agreed today,
          // nothing charged until it starts (live-pass-scheduled.ts).
          if (sub?.status === 'trialing') {
            await noteScheduledMonthly(env, courseReg.id, {
              subscriptionStatus: sub.status,
              customer: sub.customer ?? null,
            });
          }

          const inv = sub?.latest_invoice ?? null;
          if (inv && (inv.paid || inv.status === 'paid')) {
            const refreshed = await getCourseRegistrationById(
              env.DB,
              courseReg.id,
            );
            if (refreshed) {
              await recordCourseInvoiceIfNew(
                env,
                refreshed,
                inv.id,
                inv.payment_intent,
                inv.amount_paid,
              );
            }
          }
          return new Response('OK (subscription created)', { status: 200 });
        }

        if (courseReg.status !== 'paid' && session.payment_intent) {
          await markCourseRegistrationPaid(
            env.DB,
            courseReg.id,
            session.payment_intent,
          );
        }
        await pushPaidCourseRegistrationToDrip(env, courseReg.id);
        // Internal SD-ORDER notification (idempotent; never blocks the webhook).
        await notifyCourseOrder(env, courseReg, {
          stripePaymentIntent: session.payment_intent,
        });
        return new Response('OK', { status: 200 });
      }
    }

    const registrationId = session.metadata?.registration_id
      ? parseInt(session.metadata.registration_id, 10)
      : null;
    const reg =
      (registrationId
        ? await getRegistrationById(env.DB, registrationId)
        : null) ??
      (await getRegistrationBySession(env.DB, session.id));

    if (!reg) {
      return new Response('Registration not found', { status: 200 });
    }

    if (reg.status !== 'paid' && session.payment_intent) {
      await markRegistrationPaid(env.DB, reg.id, session.payment_intent);
    }

    // Place the guest in a cabin now that they've paid (no-op if they were
    // already assigned — e.g. a seeded/held booking). Pending rows carry no
    // room, so this is where a checkout booking first gets one.
    await assignRoomOnPaid(env.DB, reg.id);

    // If this booking came off the waiting list, close that entry (and
    // release the place it was holding). No-op for an ordinary booking.
    await settleWaitlistOnPaid(env.DB, reg.id);

    // Drip: upsert subscriber + fire the "Completed retreat registration"
    // event so the confirmation email (and any follow-up sequence) is sent
    // from Drip. Shared with the admin "Mark paid" fallback button.
    await pushPaidRegistrationToDrip(env, reg.id);

    // Internal SD-ORDER notification (idempotent; never blocks the webhook).
    await notifyRetreatOrder(env, reg, {
      stripePaymentIntent: session.payment_intent,
    });
  }

  // ─────────────────────────────────────────────────────────────────────
  // Stripe-side session expiry. Stripe sessions live up to 24h, but the
  // admin pages also sweep `pending` course rows to `expired` after 15
  // min. This handler is the real-time path: if Stripe fires before any
  // admin visit, the row is already up to date.
  if (event.type === 'checkout.session.expired') {
    const session = event.data.object as {
      id: string;
      metadata?: Record<string, string>;
    };
    const courseRegId = session.metadata?.course_registration_id
      ? parseInt(session.metadata.course_registration_id, 10)
      : null;
    const courseReg =
      (courseRegId
        ? await getCourseRegistrationById(env.DB, courseRegId)
        : null) ??
      (await getCourseRegistrationBySession(env.DB, session.id));
    // A row with a subscription attached completed its checkout (a SEPA
    // debit still clearing): an expiry of some other session for it changes
    // nothing (see expireStaleCoursePendings).
    if (courseReg && courseReg.status === 'pending' && !courseReg.stripe_subscription_id) {
      await env.DB
        .prepare(
          `UPDATE course_registrations
              SET status = 'expired'
            WHERE id = ? AND status = 'pending' AND stripe_subscription_id IS NULL`,
        )
        .bind(courseReg.id)
        .run();
    }
    return new Response('OK', { status: 200 });
  }

  // ─────────────────────────────────────────────────────────────────────
  // Subscription installments: every successful monthly charge fires an
  // invoice.paid event. The first one is the "you're in" moment for the
  // student — that's when we grant access (mark paid + Drip handoff).
  // Subsequent ones just bump installments_paid for the admin view.
  //
  // Every field this handler needs (the subscription id, the routing
  // metadata, the PaymentIntent) sits somewhere different depending on the
  // API version the ENDPOINT is pinned to — Stripe's 2025-04-30 "basil"
  // release moved them under `parent` / `payments`. Reading only the legacy
  // shape means a newer endpoint yields no subscription id, the handler
  // returns 200, and the installment is never recorded while Stripe's
  // dashboard reports a healthy delivery. The helpers in registrations/stripe
  // read every shape; an invoice we still can't route is logged rather than
  // silently dropped.
  if (event.type === 'invoice.paid') {
    const invoice = event.data.object as StripeInvoiceLike & {
      id: string;
      billing_reason?: string;
      amount_paid: number;
      customer?: string;
    };
    const subscriptionId = subscriptionIdFromInvoice(invoice);
    const meta = subscriptionMetadataFromInvoice(invoice);
    const paymentIntent = paymentIntentFromInvoice(invoice);

    // A failed installment that has now been paid (a Stripe retry, or the
    // card-update link): stop its reminders at once. No-op for any other
    // invoice.
    await resolveDunningRunsForInvoice(env.DB, invoice.id, 'paid');

    // Try the dedicated subscription-id lookup first; fall back to the
    // metadata that Stripe copies onto the subscription (and invoice)
    // for the very first invoice, before our attach happened.
    let courseReg = subscriptionId
      ? await getCourseRegistrationBySubscription(env.DB, subscriptionId)
      : null;
    const metaCourseRegId = meta.course_registration_id;
    if (!courseReg && metaCourseRegId) {
      courseReg = await getCourseRegistrationById(
        env.DB,
        parseInt(metaCourseRegId, 10),
      );
      if (courseReg && subscriptionId) {
        await attachStripeSubscriptionToCourse(
          env.DB,
          courseReg.id,
          subscriptionId,
        );
      }
    }
    if (!courseReg) {
      // Not ours (a workshop/retreat invoice, another product on the same
      // account) — or a routing failure we need to see. Either way, leave a
      // trace: a silently-unrouted invoice.paid is exactly how an installment
      // plan stalls at 1/3 while Stripe keeps charging.
      await logEvent(env.DB, {
        registration_id: null,
        kind: 'course.invoice.unlinked',
        source: 'stripe',
        external_id: `${event.id}.unlinked`,
        payload: {
          invoice_id: invoice.id,
          subscription_id: subscriptionId,
          billing_reason: invoice.billing_reason ?? null,
          amount_paid: invoice.amount_paid,
          had_metadata: Boolean(metaCourseRegId),
        },
      });
      return new Response('Subscription not linked', { status: 200 });
    }

    await recordCourseInvoiceIfNew(env, courseReg, invoice.id, paymentIntent, invoice.amount_paid);

    return new Response('OK', { status: 200 });
  }

  // A failed installment leaves the row in `paid` (access granted on
  // first payment) and opens the failed-payment sequence for it: three
  // reminders carrying the buyer's card-update link, then a hand-off to
  // support (src/lib/courses/dunning.ts; the hourly sweep sends them). We
  // don't auto-revoke access here — that's a business call, and the hand-off
  // is where it gets made. Stripe fires this again on every retry of the same
  // invoice; the run is keyed on the invoice, so a retry opens nothing new.
  if (event.type === 'invoice.payment_failed') {
    const invoice = event.data.object as StripeInvoiceLike & {
      id: string;
      attempt_count?: number;
      amount_due?: number;
      amount_remaining?: number;
      currency?: string;
    };
    const failedSubscriptionId = subscriptionIdFromInvoice(invoice);
    if (failedSubscriptionId) {
      const courseReg = await getCourseRegistrationBySubscription(
        env.DB,
        failedSubscriptionId,
      );
      if (courseReg) {
        const opened = await openDunningRun(env.DB, courseReg, {
          id: invoice.id,
          amountMinor: invoice.amount_remaining ?? invoice.amount_due ?? null,
          currency: invoice.currency ?? null,
        });
        // Suffixed: the bare event id was already written by the logEvent at
        // the top of this handler, and the unique index on external_id made
        // this insert throw — a 500, so this record never landed.
        await logEventSafe(env.DB, {
          registration_id: null,
          kind: 'course.installment.failed',
          source: 'stripe',
          external_id: `${event.id}.applied`,
          payload: {
            course_registration_id: courseReg.id,
            invoice_id: invoice.id,
            attempt_count: invoice.attempt_count,
            dunning_opened: opened,
          },
        });
      }
    }
    return new Response('OK', { status: 200 });
  }

  // An installment written off or voided in the Stripe dashboard is no longer
  // owed: its reminders stop. (The hourly sweep reads the same thing off the
  // invoice if this endpoint isn't subscribed to these events.)
  if (
    event.type === 'invoice.voided' ||
    event.type === 'invoice.marked_uncollectible'
  ) {
    const invoice = event.data.object as { id: string };
    await resolveDunningRunsForInvoice(env.DB, invoice.id, 'void');
    return new Response('OK', { status: 200 });
  }

  // ─────────────────────────────────────────────────────────────────────
  // Subscription lifecycle. Fires whenever Stripe changes the
  // subscription record — most importantly: status flips (active →
  // past_due / unpaid / canceled), cancel_at_period_end being toggled
  // on, and the scheduled cancel_at being set/cleared. We mirror
  // `subscription.status` onto the row so the admin sees the live
  // Stripe-side state, without flipping the coarse-grained `status`
  // until the subscription actually ends.
  if (event.type === 'customer.subscription.updated') {
    const sub = event.data.object as {
      id: string;
      status: SubscriptionStatus;
      cancel_at_period_end?: boolean;
      cancel_at?: number | null;
      canceled_at?: number | null;
    };
    const updated = await updateCourseSubscriptionStatus(
      env.DB,
      sub.id,
      sub.status,
    );
    // The monthly live pass renews until cancelled; once Stripe has given up
    // retrying this month's charge (`unpaid`) it ends, rather than opening
    // sessions nobody paid for (src/lib/courses/live-pass-monthly.ts).
    if (updated && sub.status === 'unpaid') {
      const monthly = await getCourseRegistrationBySubscription(env.DB, sub.id);
      if (monthly) await stopUnpaidMonthly(env, monthly, 'stripe_unpaid');
    }
    if (!updated) {
      // We saw an updated event before our checkout.session.completed
      // handler had attached the subscription — fine, the next event
      // will land on a linked row. Log so we can spot real desync.
      await logEvent(env.DB, {
        registration_id: null,
        kind: 'course.subscription.updated.unlinked',
        source: 'stripe',
        external_id: `${event.id}.unlinked`,
        payload: {
          subscription_id: sub.id,
          status: sub.status,
          cancel_at_period_end: sub.cancel_at_period_end ?? false,
        },
      });
    }
    return new Response('OK', { status: 200 });
  }

  // Terminal subscription end (cancel_at hit, or admin clicked Cancel
  // in the Stripe dashboard, or every retry attempt for unpaid was
  // exhausted). We do NOT push to Drip on cancel: Drip already has
  // the original "paid" event, and cancelling a course subscription is
  // a business question (refund? keep access? talk to them?) that the
  // host handles manually.
  //
  // A plan that has taken every installment it owed ends here too — that's
  // how an installment plan is *supposed* to finish (cancel_at / the
  // period-end flip). Flipping a fully-paid plan to 'cancelled' would
  // misreport it as a lost customer on the orders page and in the sales
  // digests, so a completed plan just records the ended subscription and
  // stays 'paid'.
  if (event.type === 'customer.subscription.deleted') {
    const sub = event.data.object as {
      id: string;
      status: SubscriptionStatus;
    };
    const courseReg = await getCourseRegistrationBySubscription(
      env.DB,
      sub.id,
    );
    if (courseReg) {
      const completed =
        courseReg.installments_total > 1 &&
        courseReg.installments_paid >= effectiveTotal(courseReg);
      if (completed) {
        await updateCourseSubscriptionStatus(env.DB, sub.id, 'canceled');
      } else {
        await markCourseRegistrationCancelled(env.DB, courseReg.id);
      }
      await logEvent(env.DB, {
        registration_id: null,
        kind: completed
          ? 'course.subscription.plan.completed'
          : 'course.subscription.cancelled',
        source: 'stripe',
        external_id: `${event.id}.applied`,
        payload: {
          course_registration_id: courseReg.id,
          subscription_id: sub.id,
          final_status: sub.status,
          installments_paid: courseReg.installments_paid,
          installments_total: courseReg.installments_total,
        },
      });
    }
    return new Response('OK', { status: 200 });
  }

  // ─────────────────────────────────────────────────────────────────────
  // Refunds. Fires once per refund operation — for partial refunds the
  // event fires once with `amount_refunded` carrying the running total,
  // and again on each subsequent partial. We add the *delta* (this
  // refund's amount) so a sequence of partials sums correctly even if
  // events arrive out of order.
  //
  // Lookup chain (one-off retreats and first-installment courses both
  // resolve from `payment_intent`; later installments need the
  // charge → invoice → subscription walk):
  //   1. registrations.stripe_payment_intent
  //   2. course_registrations.stripe_payment_intent
  //   3. fetch charge.invoice from Stripe → subscription_id →
  //      course_registrations.stripe_subscription_id
  if (event.type === 'charge.refunded') {
    const charge = event.data.object as {
      id: string;
      payment_intent: string | null;
      amount: number;
      amount_refunded: number;
      refunded: boolean;
      currency: string;
      invoice?: string | null;
      // refunds.data[*].amount is the per-refund amount; we sum the
      // newest one if present, else fall back to amount_refunded.
      refunds?: {
        data?: Array<{
          id: string;
          amount: number;
          created: number;
        }>;
      };
    };

    // Pick the most-recent refund object's amount as the delta for this
    // event. Stripe orders refunds.data with newest first, but we sort
    // defensively in case that ever changes.
    const refundDelta = (() => {
      const list = charge.refunds?.data ?? [];
      if (list.length === 0) return charge.amount_refunded;
      const newest = [...list].sort((a, b) => b.created - a.created)[0];
      return newest?.amount ?? charge.amount_refunded;
    })();

    // 0. Workshop lookup by PaymentIntent (own payment table).
    if (await handleWorkshopRefund(env, charge)) {
      return new Response('OK (workshop refund)', { status: 200 });
    }

    // 1. Retreat lookup by PaymentIntent.
    if (charge.payment_intent) {
      const reg = await getRegistrationByPaymentIntent(
        env.DB,
        charge.payment_intent,
      );
      if (reg) {
        await markRegistrationRefunded(env.DB, reg.id, refundDelta);
        await logEvent(env.DB, {
          registration_id: reg.id,
          kind: 'registration.refunded',
          source: 'stripe',
          external_id: `${event.id}.applied`,
          payload: {
            charge_id: charge.id,
            payment_intent: charge.payment_intent,
            amount_refunded_total: charge.amount_refunded,
            refund_delta: refundDelta,
            currency: charge.currency,
          },
        });
        return new Response('OK', { status: 200 });
      }
    }

    // 2. Course lookup by PaymentIntent (first installment / full
    //    payment plans).
    if (charge.payment_intent) {
      const courseReg = await getCourseRegistrationByPaymentIntent(
        env.DB,
        charge.payment_intent,
      );
      if (courseReg) {
        const closed = await markCourseRegistrationRefunded(
          env.DB,
          courseReg.id,
          refundDelta,
        );
        if (closed) await closePlanAtGateway(env as any, courseReg.id, 'refunded');
        await logEvent(env.DB, {
          registration_id: null,
          kind: 'course.registration.refunded',
          source: 'stripe',
          external_id: `${event.id}.applied`,
          payload: {
            course_registration_id: courseReg.id,
            charge_id: charge.id,
            payment_intent: charge.payment_intent,
            amount_refunded_total: charge.amount_refunded,
            refund_delta: refundDelta,
            currency: charge.currency,
          },
        });
        return new Response('OK', { status: 200 });
      }
    }

    // 3. Course subscription installment 2+ — the PaymentIntent isn't
    //    on our row, so resolve charge → invoice → subscription via the
    //    Stripe API. `charge.invoice` is sometimes a bare id and
    //    sometimes the expanded object depending on event version; we
    //    re-fetch to normalise.
    if (charge.invoice) {
      try {
        const fresh = await retrieveChargeWithInvoice(
          env.STRIPE_SECRET_KEY,
          charge.id,
        );
        const subscriptionId = fresh.invoice?.subscription ?? null;
        if (subscriptionId) {
          const courseReg = await getCourseRegistrationBySubscription(
            env.DB,
            subscriptionId,
          );
          if (courseReg) {
            const closed = await markCourseRegistrationRefunded(
              env.DB,
              courseReg.id,
              refundDelta,
            );
            if (closed) {
              await closePlanAtGateway(env as any, courseReg.id, 'refunded');
            }
            await logEvent(env.DB, {
              registration_id: null,
              kind: 'course.registration.refunded',
              source: 'stripe',
              external_id: `${event.id}.applied`,
              payload: {
                course_registration_id: courseReg.id,
                charge_id: charge.id,
                subscription_id: subscriptionId,
                amount_refunded_total: charge.amount_refunded,
                refund_delta: refundDelta,
                currency: charge.currency,
                lookup: 'invoice.subscription',
              },
            });
            return new Response('OK', { status: 200 });
          }
        }
      } catch (err) {
        await logEvent(env.DB, {
          registration_id: null,
          kind: 'charge.refunded.lookup.failed',
          source: 'stripe',
          external_id: `${event.id}.lookup_failed`,
          payload: { charge_id: charge.id, error: String(err) },
        });
      }
    }

    // None of our rows match this refund — likely a charge we don't
    // own (e.g. test data, or an unrelated Stripe customer if this key
    // is shared). Log and move on; the initial logEvent at the top of
    // the handler already captured the full payload.
    await logEvent(env.DB, {
      registration_id: null,
      kind: 'charge.refunded.unmatched',
      source: 'stripe',
      external_id: `${event.id}.unmatched`,
      payload: {
        charge_id: charge.id,
        payment_intent: charge.payment_intent,
        amount_refunded_total: charge.amount_refunded,
      },
    });
    return new Response('OK', { status: 200 });
  }

  // ─────────────────────────────────────────────────────────────────────
  // Disputes (chargebacks). Currently only workshop payments track a
  // chargeback status; for anything else we just log via the top-level
  // logEvent above and move on.
  if (event.type === 'charge.dispute.created') {
    const dispute = event.data.object as { payment_intent: string | null };
    if (await handleWorkshopDispute(env, dispute)) {
      return new Response('OK (workshop chargeback)', { status: 200 });
    }
    return new Response('OK', { status: 200 });
  }

  return new Response('OK', { status: 200 });
};
