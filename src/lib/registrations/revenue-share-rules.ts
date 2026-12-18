// A retreat held together with someone else: who gets what of the money.
//
// Sacred Remembrance (India, February 2027) is Vandana Sharma's journey, sold
// by Songdance. Jacob, 18 Dec 2026: "songdance gets 15% of the revenue (our
// share for promoting this) the rest goes to Vandana entirely (minus
// transaction fees)". Read here as:
//
//   Songdance = 15% of what the guests paid (refunds taken off first)
//   Partner   = everything else, less the fees Stripe and PayPal took
//
// so the gateway's fees come out of the partner's part, never out of the 15%.
// A retreat with no entry below has no split and its admin page shows no
// report. Pure, so `npm test` covers the arithmetic
// (tests/revenue-share.test.mjs); the reading of the database and of the
// gateways' fees is in revenue-share.ts.

export type RevenueShare = {
  /** The person or organisation the rest of the money goes to. */
  partner: string;
  /** How the report names them in a column head. */
  partnerShort: string;
  /** Songdance's part of the revenue, in whole percent. */
  songdancePercent: number;
};

export const REVENUE_SHARES: Record<string, RevenueShare> = {
  'sacred-remembrance-2027': {
    partner: 'Vandana Sharma',
    partnerShort: 'Vandana',
    songdancePercent: 15,
  },
};

export function revenueShareFor(productSlug: string): RevenueShare | null {
  return Object.prototype.hasOwnProperty.call(REVENUE_SHARES, productSlug)
    ? REVENUE_SHARES[productSlug]
    : null;
}

/** One booking as the report needs it. Amounts in the booking's minor units. */
export type ShareBooking = {
  id: number;
  name: string;
  room: string;
  status: 'paid' | 'refunded' | 'pending';
  /** Money that has come in, refunds taken off. */
  receivedMinor: number;
  /** Money this booking still owes: a deposit's balance, or all of a held booking. */
  outstandingMinor: number;
};

/** One payment's gateway fee. `feeMinor` null = a gateway payment whose fee is not read yet. */
export type SharePaymentFee = {
  registrationId: number;
  feeMinor: number | null;
};

export type ShareRow = ShareBooking & {
  feesMinor: number;
  /** Payments on this booking whose fee could not be read (yet). */
  feesUnread: number;
  songdanceMinor: number;
  partnerMinor: number;
};

export type ShareSplit = {
  revenueMinor: number;
  songdanceMinor: number;
  feesMinor: number;
  partnerMinor: number;
};

export type ShareReport = {
  percent: number;
  rows: ShareRow[];
  /** What has come in, split. Fees are the ones read from the gateways. */
  received: ShareSplit;
  /** What is still owed. Its fees are not known until it is paid, so `feesMinor` is 0. */
  toCome: ShareSplit;
  /** Gateway payments whose fee is still unread: the partner's figure is too high by those. */
  feesUnread: number;
};

/** Songdance's part of an amount: the percent, rounded to the nearest minor unit. */
export function songdancePart(revenueMinor: number, percent: number): number {
  return Math.round((revenueMinor * percent) / 100);
}

export function splitRevenue(revenueMinor: number, feesMinor: number, percent: number): ShareSplit {
  const songdanceMinor = songdancePart(revenueMinor, percent);
  return {
    revenueMinor,
    songdanceMinor,
    feesMinor,
    partnerMinor: revenueMinor - songdanceMinor - feesMinor,
  };
}

/**
 * A fee in the currency the guest was charged in. Stripe reports a fee in the
 * currency the money settled in (euros, on Songdance's account), so a fee on a
 * dollar payment is brought back to dollars at that payment's own rate:
 * fee × charged ÷ settled. Null when it cannot be worked out.
 */
export function feeInChargeCurrency(input: {
  feeMinor: number;
  feeCurrency: string;
  chargeMinor: number;
  chargeCurrency: string;
  /** The payment's gross in the fee's currency, when the two currencies differ. */
  settledGrossMinor: number | null;
}): number | null {
  if (!Number.isFinite(input.feeMinor) || input.feeMinor < 0) return null;
  if (input.feeCurrency.toUpperCase() === input.chargeCurrency.toUpperCase()) {
    return Math.round(input.feeMinor);
  }
  if (!input.settledGrossMinor || input.settledGrossMinor <= 0 || input.chargeMinor <= 0) return null;
  return Math.round((input.feeMinor * input.chargeMinor) / input.settledGrossMinor);
}

/**
 * The report. Each row is split on its own and the totals are the sum of the
 * rows, so the table adds up to its own total line.
 */
export function buildShareReport(
  bookings: ShareBooking[],
  fees: SharePaymentFee[],
  percent: number,
): ShareReport {
  const feeByBooking = new Map<number, { minor: number; unread: number }>();
  for (const f of fees) {
    const cur = feeByBooking.get(f.registrationId) ?? { minor: 0, unread: 0 };
    if (f.feeMinor === null) cur.unread += 1;
    else cur.minor += f.feeMinor;
    feeByBooking.set(f.registrationId, cur);
  }

  // A booking refunded in full keeps its row while it has a fee: the gateway
  // does not give a fee back, so it still comes off the partner's part.
  const rows: ShareRow[] = bookings
    .filter((b) => {
      const fee = feeByBooking.get(b.id);
      return (
        b.receivedMinor !== 0 || b.outstandingMinor !== 0 || !!fee?.minor || !!fee?.unread
      );
    })
    .map((b) => {
      const fee = feeByBooking.get(b.id) ?? { minor: 0, unread: 0 };
      const split = splitRevenue(b.receivedMinor, fee.minor, percent);
      return {
        ...b,
        feesMinor: fee.minor,
        feesUnread: fee.unread,
        songdanceMinor: split.songdanceMinor,
        partnerMinor: split.partnerMinor,
      };
    });

  const sum = (pick: (r: ShareRow) => number) => rows.reduce((n, r) => n + pick(r), 0);
  const received: ShareSplit = {
    revenueMinor: sum((r) => r.receivedMinor),
    songdanceMinor: sum((r) => r.songdanceMinor),
    feesMinor: sum((r) => r.feesMinor),
    partnerMinor: sum((r) => r.partnerMinor),
  };
  const toComeSongdance = rows.reduce((n, r) => n + songdancePart(r.outstandingMinor, percent), 0);
  const toComeRevenue = sum((r) => r.outstandingMinor);
  const toCome: ShareSplit = {
    revenueMinor: toComeRevenue,
    songdanceMinor: toComeSongdance,
    feesMinor: 0,
    partnerMinor: toComeRevenue - toComeSongdance,
  };

  return { percent, rows, received, toCome, feesUnread: sum((r) => r.feesUnread) };
}
