// The revenue-share report of a retreat held with a partner, for its admin
// page (/admin/retreats/<slug> → "Revenue share"). Who gets what is decided in
// revenue-share-rules.ts; this file reads the bookings from D1 and the fee of
// every payment from the gateway that took it.
//
// A gateway's fee is nowhere on a retreat booking, so it is asked of Stripe
// (the payment's balance transaction) or PayPal (the capture's
// seller_receivable_breakdown) the first time the report is opened after a
// payment, and kept in `events` (kind `retreat.fee.read`, external_id
// `retreat-fee-<payment id>`): a payment's fee never changes, so it is read
// once. A read that fails keeps nothing and is tried again on the next visit.
// Read-only against both gateways, capped per page view and timed out, so the
// admin page never waits on them for long and never fails over them.
//
// A booking has at most two payments: the first (the deposit, or everything),
// whose id is on the row, and the balance, whose id is in the event its
// payment wrote (`registration.balance.paid` from Stripe, `paypal.balance.paid`
// from PayPal). Money marked paid by hand (a bank transfer, a balance settled
// in the admin) passed no gateway and carries no fee.

import { getCaptureFee, paypalConfigured, type PaypalEnv } from '../payments/paypal';
import { logEventSafe } from './db';
import {
  buildShareReport,
  feeInChargeCurrency,
  type RevenueShare,
  type ShareBooking,
  type SharePaymentFee,
  type ShareReport,
} from './revenue-share-rules';

type ShareEnv = PaypalEnv & { DB: D1Database; STRIPE_SECRET_KEY?: string };

const FEE_EVENT = 'retreat.fee.read';
const MAX_READS_PER_VIEW = 12;
const READ_TIMEOUT_MS = 6000;

type Payment = {
  registrationId: number;
  provider: 'stripe' | 'paypal';
  /** A Stripe PaymentIntent id or a PayPal capture id. */
  ref: string;
};

type StoredFee = {
  ref: string;
  /** The fee in the booking's currency; null when it could not be brought to it. */
  fee_minor: number | null;
  /** What arrived after the fee, in the currency it arrived in. */
  net_minor: number | null;
  net_currency: string | null;
};

export type RevenueShareView = {
  share: RevenueShare;
  currency: string;
  report: ShareReport;
  /** What landed on Songdance's accounts after fees, per currency it landed in. */
  arrived: { currency: string; minor: number }[];
  /** True when a fee was asked of a gateway on this view and it did not answer. */
  readFailed: boolean;
};

function parse<T>(json: string | null): T | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

function timeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error('timed out')), READ_TIMEOUT_MS),
    ),
  ]);
}

async function readStripeFee(
  secretKey: string,
  paymentIntent: string,
  bookingCurrency: string,
): Promise<StoredFee> {
  const res = await fetch(
    `https://api.stripe.com/v1/payment_intents/${encodeURIComponent(paymentIntent)}?expand[]=latest_charge.balance_transaction`,
    { headers: { Authorization: `Bearer ${secretKey}` } },
  );
  if (!res.ok) throw new Error(`Stripe payment_intents.retrieve: ${res.status}`);
  const pi = (await res.json()) as {
    amount_received?: number;
    currency?: string;
    latest_charge?: {
      balance_transaction?: {
        amount?: number;
        fee?: number;
        net?: number;
        currency?: string;
      } | null;
    } | null;
  };
  const bt = pi.latest_charge?.balance_transaction;
  // No balance transaction yet (a payment still settling): keep nothing, ask again later.
  if (!bt || typeof bt.fee !== 'number' || !bt.currency) throw new Error('no balance transaction yet');
  const chargeCurrency = (pi.currency ?? bookingCurrency).toUpperCase();
  return {
    ref: paymentIntent,
    fee_minor:
      chargeCurrency === bookingCurrency.toUpperCase()
        ? feeInChargeCurrency({
            feeMinor: bt.fee,
            feeCurrency: bt.currency,
            chargeMinor: pi.amount_received ?? 0,
            chargeCurrency,
            settledGrossMinor: typeof bt.amount === 'number' ? bt.amount : null,
          })
        : null,
    net_minor: typeof bt.net === 'number' ? bt.net : null,
    net_currency: bt.currency.toUpperCase(),
  };
}

async function readPaypalFee(
  env: PaypalEnv,
  captureId: string,
  bookingCurrency: string,
): Promise<StoredFee> {
  const c = await getCaptureFee(env, captureId);
  if (c.feeMinor === null || !c.feeCurrency) throw new Error('no fee on the capture yet');
  return {
    ref: captureId,
    fee_minor:
      c.feeCurrency === bookingCurrency.toUpperCase() ? c.feeMinor : null,
    net_minor: c.netMinor,
    net_currency: c.netCurrency,
  };
}

export async function loadRevenueShare(
  env: ShareEnv,
  product: { id: number; currency: string },
  share: RevenueShare,
): Promise<RevenueShareView> {
  const currency = (product.currency || 'EUR').toUpperCase();

  const regs =
    (
      await env.DB.prepare(
        `SELECT r.id, r.name, r.first_name, r.last_name, r.status, r.provider,
                r.amount_cents, r.refunded_amount_cents, r.balance_due_cents,
                r.hold_expires_at, r.stripe_payment_intent, r.paypal_capture_id,
                t.name AS tier_name, iu.name AS unit_name,
                (r.status = 'pending' AND (r.hold_expires_at IS NULL OR r.hold_expires_at > datetime('now'))) AS held
           FROM registrations r
           JOIN tiers t ON t.id = r.tier_id
           LEFT JOIN inventory_units iu ON iu.id = r.inventory_unit_id
          WHERE r.product_id = ?
            AND r.status IN ('paid', 'refunded', 'pending')
          ORDER BY r.paid_at IS NULL, r.paid_at, r.id`,
      )
        .bind(product.id)
        .all<{
          id: number;
          name: string | null;
          first_name: string | null;
          last_name: string | null;
          status: 'paid' | 'refunded' | 'pending';
          provider: string | null;
          amount_cents: number;
          refunded_amount_cents: number;
          balance_due_cents: number;
          stripe_payment_intent: string | null;
          paypal_capture_id: string | null;
          tier_name: string;
          unit_name: string | null;
          held: number;
        }>()
    ).results ?? [];

  // The same reading of the money as the Income table above this report.
  const bookings: ShareBooking[] = regs.map((r) => {
    const received =
      r.status === 'paid'
        ? r.amount_cents
        : r.status === 'refunded'
          ? r.amount_cents - r.refunded_amount_cents
          : 0;
    const outstanding =
      r.status === 'paid'
        ? r.balance_due_cents
        : r.status === 'pending' && r.held && r.amount_cents > 0
          ? r.amount_cents + r.balance_due_cents
          : 0;
    const name =
      [r.first_name, r.last_name].filter(Boolean).join(' ').trim() || r.name || `Booking ${r.id}`;
    return {
      id: r.id,
      name,
      // A room's own name already says its category; before a room is given, the category.
      room: r.unit_name ?? r.tier_name,
      status: r.status,
      receivedMinor: received,
      outstandingMinor: outstanding,
    };
  });

  // Balance payments, and the fees already read, in one pass over the events.
  const events =
    (
      await env.DB.prepare(
        `SELECT e.registration_id, e.kind, e.source, e.payload_json
           FROM events e
           JOIN registrations r ON r.id = e.registration_id
          WHERE r.product_id = ?
            AND e.kind IN ('registration.balance.paid', 'paypal.balance.paid', ?)`,
      )
        .bind(product.id, FEE_EVENT)
        .all<{ registration_id: number; kind: string; source: string | null; payload_json: string | null }>()
    ).results ?? [];

  const payments: Payment[] = [];
  const paidOrRefunded = new Set(regs.filter((r) => r.status !== 'pending').map((r) => r.id));
  for (const r of regs) {
    if (r.status === 'pending') continue;
    if (r.stripe_payment_intent && r.stripe_payment_intent.startsWith('pi_')) {
      payments.push({ registrationId: r.id, provider: 'stripe', ref: r.stripe_payment_intent });
    } else if (r.paypal_capture_id) {
      payments.push({ registrationId: r.id, provider: 'paypal', ref: r.paypal_capture_id });
    }
  }
  const stored = new Map<string, StoredFee>();
  for (const e of events) {
    if (e.kind === FEE_EVENT) {
      const f = parse<StoredFee>(e.payload_json);
      if (f?.ref) stored.set(f.ref, f);
      continue;
    }
    if (!paidOrRefunded.has(e.registration_id)) continue;
    const p = parse<{ payment_intent?: unknown; capture_id?: unknown }>(e.payload_json);
    if (e.kind === 'registration.balance.paid' && e.source === 'stripe') {
      const pi = typeof p?.payment_intent === 'string' ? p.payment_intent : '';
      if (pi.startsWith('pi_')) payments.push({ registrationId: e.registration_id, provider: 'stripe', ref: pi });
    } else if (e.kind === 'paypal.balance.paid') {
      const cap = typeof p?.capture_id === 'string' ? p.capture_id : '';
      if (cap) payments.push({ registrationId: e.registration_id, provider: 'paypal', ref: cap });
    }
  }

  // Ask the gateways for the fees not on record yet.
  let readFailed = false;
  const missing = payments.filter((p) => !stored.has(p.ref)).slice(0, MAX_READS_PER_VIEW);
  await Promise.all(
    missing.map(async (p) => {
      try {
        let fee: StoredFee;
        if (p.provider === 'stripe') {
          if (!env.STRIPE_SECRET_KEY) return;
          fee = await timeout(readStripeFee(env.STRIPE_SECRET_KEY, p.ref, currency));
        } else {
          if (!paypalConfigured(env)) return;
          fee = await timeout(readPaypalFee(env, p.ref, currency));
        }
        stored.set(p.ref, fee);
        await logEventSafe(env.DB, {
          registration_id: p.registrationId,
          kind: FEE_EVENT,
          source: p.provider,
          external_id: `retreat-fee-${p.ref}`,
          payload: fee,
        });
      } catch (err) {
        readFailed = true;
        console.error(`revenue-share: fee of ${p.provider} ${p.ref} not read: ${String(err)}`);
      }
    }),
  );

  const fees: SharePaymentFee[] = payments.map((p) => ({
    registrationId: p.registrationId,
    feeMinor: stored.get(p.ref)?.fee_minor ?? null,
  }));

  const arrivedBy = new Map<string, number>();
  for (const p of payments) {
    const f = stored.get(p.ref);
    if (f && f.net_minor !== null && f.net_currency) {
      arrivedBy.set(f.net_currency, (arrivedBy.get(f.net_currency) ?? 0) + f.net_minor);
    }
  }

  return {
    share,
    currency,
    report: buildShareReport(bookings, fees, share.songdancePercent),
    arrived: [...arrivedBy.entries()].map(([c, minor]) => ({ currency: c, minor })),
    readFailed,
  };
}
