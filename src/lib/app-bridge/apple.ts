// The site's half of an Apple in-app purchase made in the iPhone member app:
// the order it becomes here, and its refund when Apple gives the money back.
// Reached only through the AppBridge entrypoint (src/worker-entrypoint.ts),
// never over HTTP. The app's API has verified the transaction with Apple before
// it calls; the work itself is lib/courses/apple-order.ts. The answers have the
// same shape as the other AppBridge answers ({ ok: false, error, message } on a
// refusal, never a throw).

import {
  appleOrder,
  appleRefund,
  type AppleEnv,
  type AppleOrderAnswer,
  type AppleOrderInput,
  type AppleRefundAnswer,
  type AppleRefundInput,
} from '../courses/apple-order';

export async function appleOrderFromApp(env: AppleEnv, input: AppleOrderInput): Promise<AppleOrderAnswer> {
  try {
    return await appleOrder(env, input ?? {});
  } catch (err) {
    return { ok: false, error: 'failed', message: `The order could not be recorded: ${String(err).replace(/^Error:\s*/, '')}` };
  }
}

export async function appleRefundFromApp(env: AppleEnv, input: AppleRefundInput): Promise<AppleRefundAnswer> {
  try {
    return await appleRefund(env, input ?? {});
  } catch (err) {
    return { ok: false, error: 'failed', message: `The refund could not be recorded: ${String(err).replace(/^Error:\s*/, '')}` };
  }
}
