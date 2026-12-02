// The site's half of the member app's MCP tool `card_update_link`: the durable
// "update your card" link of a Stripe course installment plan, the same link
// "⧉ Copy card link" on /admin/courses/future-revenue copies, so Claude can put
// it in a support reply instead of Jacob copying it by hand. Reached only
// through the AppBridge entrypoint (src/worker-entrypoint.ts), never over HTTP.
//
// Read-only. It signs our own URL (src/lib/courses/card-update-link.ts) and
// touches no gateway: the Stripe page is minted only when the buyer clicks, so
// the link never expires. Which plans get one is the page's own rule,
// `offersCardLink` (src/lib/courses/installment-forecast.ts): a live Stripe
// installment plan with charges left. A refusal answers
// { ok: false, error, message } in plain words, like the other AppBridge answers.

import { logEventSafe } from '../registrations/db';
import { findOrder } from '../admin/orders';
import { loadForecastPerson, offersCardLink } from '../courses/installment-forecast';
import { buildCardUpdateUrl } from '../courses/card-update-link';

export type CardLinkAnswer =
  | {
      ok: true;
      orderNo: string;
      email: string;
      product: string;
      url: string;
      plan: { paid: number; total: number };
      provider: 'stripe';
    }
  | { ok: false; error: string; message: string };

type CardLinkEnv = {
  DB: D1Database;
  ADMIN_SESSION_SECRET: string;
  PUBLIC_BASE_URL?: string;
};

const refuse = (error: string, message: string): CardLinkAnswer => ({ ok: false, error, message });

// "C-12", "c-12" or "12" → "C-12"; another prefix stays as it is (and is
// refused as not a course order); anything else → null.
function normaliseOrderNo(raw: string): string | null {
  const s = raw.trim().toUpperCase();
  if (/^\d+$/.test(s)) return `C-${parseInt(s, 10)}`;
  if (/^[RCW]-\d+$/.test(s)) return s;
  return null;
}

export async function cardLinkForApp(env: CardLinkEnv, input: { orderNo?: unknown; actor?: unknown }): Promise<CardLinkAnswer> {
  const actor = String(input?.actor ?? '').trim().slice(0, 120) || 'unknown';
  const orderNo = normaliseOrderNo(String(input?.orderNo ?? ''));
  if (!orderNo) return refuse('invalid-input', 'Give the order number, e.g. "C-12" (list_site_orders shows it).');
  if (!orderNo.startsWith('C-')) {
    return refuse('not-a-plan', `${orderNo} is not a course order: only a course paid in installments has a card link.`);
  }
  if (!env.ADMIN_SESSION_SECRET) return refuse('not-configured', 'The site cannot sign links here (ADMIN_SESSION_SECRET is not set).');

  const order = await findOrder(env.DB, orderNo);
  if (!order) return refuse('not-found', `There is no order ${orderNo}.`);

  const plan = await loadForecastPerson(env.DB, order.rowId);
  if (!plan) {
    return refuse(
      'not-a-plan',
      order.installmentsTotal === 0
        ? `${orderNo} is a monthly live pass, not an installment plan: it has no card link. The buyer manages it from the link in its confirmation email.`
        : `${orderNo} was paid in one payment: there is no plan to put a card on.`,
    );
  }
  if (plan.provider === 'paypal') {
    return refuse('paypal', `${orderNo} is a PayPal plan: PayPal holds the payment method, so there is no card link. The buyer changes it in their PayPal account.`);
  }
  if (!offersCardLink(plan)) {
    const why =
      plan.rowStatus === 'refunded'
        ? 'it was refunded'
        : plan.rowStatus === 'cancelled'
          ? 'it was cancelled'
          : plan.state === 'completed' || plan.remaining <= 0
            ? 'every installment it will take has been charged'
            : plan.state === 'not_started'
              ? 'its first payment never went through'
              : plan.state === 'stopped'
                ? 'its subscription at Stripe has closed'
                : !plan.stripeSubscriptionId
                  ? 'it has no subscription at Stripe'
                  : `its status is ${plan.rowStatus}`;
    return refuse(
      'plan-closed',
      `${orderNo} has no card link: ${why}. (${plan.installmentsPaid} of ${plan.installmentsTotal} installments paid.)`,
    );
  }

  const base = (env.PUBLIC_BASE_URL || 'https://songdance.co').replace(/\/+$/, '');
  const url = await buildCardUpdateUrl(env.ADMIN_SESSION_SECRET, base, plan.id);
  const answer: CardLinkAnswer = {
    ok: true,
    orderNo: order.orderNo,
    email: order.email,
    product: order.productLabel,
    url,
    plan: { paid: plan.installmentsPaid, total: plan.installmentsTotal },
    provider: 'stripe',
  };
  // The link is a way into the buyer's plan: who asked for it is worth a line.
  await logEventSafe(env.DB, {
    registration_id: null,
    kind: 'app.card_link',
    source: 'app',
    payload: { orderNo: order.orderNo, courseRegistrationId: plan.id, actor },
  });
  return answer;
}
