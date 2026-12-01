// The Songdeck's own emails, in the site's parchment shell. Transactional:
// part of the purchase, never gated by unsubscribes. Previewed on
// /admin/emails → "Songdeck". Copy-book rules apply: what is in the box, when
// it ships — no promise about what a song will do.

import { escapeHtml, PALETTE, shell, type EmailContent } from '../workshops/emails';
import { tidyFirstName } from '../email/names';
import { formatMoney } from '../workshops/currency';

const BOX_IMG = 'https://songdance.co/images/songdeck/open-box.jpg';

function hello(name?: string | null): string {
  const first = tidyFirstName(name);
  return first ? `Dear ${first},` : 'Hello,';
}

function addressBox(lines: string[]): string {
  return `<p style="margin:0 0 14px;padding:14px 16px;background-color:${PALETTE.bg};border:1px solid ${PALETTE.border};border-radius:10px;font-size:15px;line-height:1.6;color:${PALETTE.ink};">${lines
    .map((l) => escapeHtml(l))
    .join('<br />')}</p>`;
}

function boxes(n: number): string {
  return n === 1 ? 'one Songdeck' : `${n} Songdecks`;
}

export type SongdeckOrderEmailCtx = {
  name?: string | null;
  orderNo: string;
  quantity: number;
  percent: number;
  goodsCents: number;
  shippingCents: number;
  shippingMethod: string;
  totalCents: number;
  addressLines: string[];
};

export function songdeckOrderEmail(c: SongdeckOrderEmailCtx): EmailContent {
  const eur = (n: number) => formatMoney(n, 'EUR');
  const rows: [string, string][] = [
    [`Songdeck × ${c.quantity}${c.percent ? ` (${c.percent}% off)` : ''}`, eur(c.goodsCents)],
    [`Shipping${c.shippingCents ? ` · ${c.shippingMethod}` : ''}`, c.shippingCents ? eur(c.shippingCents) : 'free'],
    ['Total paid', eur(c.totalCents)],
  ];
  const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;font-size:15px;">${rows
    .map(
      ([k, v], i) =>
        `<tr><td style="padding:6px 0;border-top:${i ? `1px solid ${PALETTE.border}` : '0'};color:${PALETTE.soft};${i === rows.length - 1 ? `color:${PALETTE.ink};` : ''}">${escapeHtml(k)}</td><td align="right" style="padding:6px 0;border-top:${i ? `1px solid ${PALETTE.border}` : '0'};color:${PALETTE.ink};">${escapeHtml(v)}</td></tr>`,
    )
    .join('')}</table>`;
  const html = shell({
    preheader: `Your order ${c.orderNo} is in. We'll write again the day it goes in the post.`,
    heading: 'Your Songdeck is ordered',
    heroImage: { src: BOX_IMG, alt: 'The Songdeck box, open, with its cards' },
    bodyHtml: `<p style="margin:0 0 14px;">${escapeHtml(hello(c.name))}</p>
      <p style="margin:0 0 14px;">Thank you — your order for ${boxes(c.quantity)} is in. Thirty-six illustrated cards in a magnetic box, each with its own message and its own song, mantra or soundscape.</p>
      ${table}
      <p style="margin:0 0 8px;">It goes to:</p>
      ${addressBox(c.addressLines)}
      <p style="margin:0 0 14px;">We're a small team and post the decks in batches, so it can take a few weeks to reach you. We'll email you the day yours goes in the post. If anything in the address looks off, reply to this email and we'll put it right before it leaves.</p>
      <p style="margin:0;">When it arrives: the free Songdeck app (iPhone and Android) plays each card's music when you scan it.</p>`,
    footerNote: `Order ${c.orderNo} · Songdance · songdance.co`,
  });
  const text = `${hello(c.name)}

Thank you — your order for ${boxes(c.quantity)} is in. Thirty-six illustrated cards in a magnetic box, each with its own message and its own song, mantra or soundscape.

${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}

It goes to:
${c.addressLines.join('\n')}

We're a small team and post the decks in batches, so it can take a few weeks to reach you. We'll email you the day yours goes in the post. If anything in the address looks off, reply to this email and we'll put it right before it leaves.

When it arrives: the free Songdeck app (iPhone and Android) plays each card's music when you scan it.

Warmly,
Jacob

Order ${c.orderNo}`;
  return { subject: `Your Songdeck order (${c.orderNo})`, html, text };
}

export type SongdeckShippedEmailCtx = {
  name?: string | null;
  quantity: number;
  gift: boolean;
  addressLines: string[];
  trackingCode?: string | null;
};

export function songdeckShippedEmail(c: SongdeckShippedEmailCtx): EmailContent {
  const what = c.gift ? 'Your free Songdeck' : c.quantity === 1 ? 'Your Songdeck' : 'Your Songdecks';
  const track = c.trackingCode?.trim();
  const html = shell({
    preheader: `${what} went in the post today.`,
    heading: `${what} is on its way`,
    heroImage: { src: BOX_IMG, alt: 'The Songdeck box, open, with its cards' },
    bodyHtml: `<p style="margin:0 0 14px;">${escapeHtml(hello(c.name))}</p>
      <p style="margin:0 0 14px;">${escapeHtml(what)} went in the post today, with PostNL, to:</p>
      ${addressBox(c.addressLines)}
      ${track ? `<p style="margin:0 0 14px;">Track and trace: <strong>${escapeHtml(track)}</strong></p>` : `<p style="margin:0 0 14px;">PostNL sends its own email with the track-and-trace code once the parcel is scanned.</p>`}
      <p style="margin:0 0 14px;">Within Europe it usually arrives within a week; further away it can take two to three. If it hasn't come after a month, reply to this email and we'll look into it.</p>
      <p style="margin:0;">When it's there: install the free Songdeck app (iPhone and Android), draw a card, scan it, and its music plays.</p>`,
    footerNote: 'Songdance · songdance.co',
  });
  const text = `${hello(c.name)}

${what} went in the post today, with PostNL, to:
${c.addressLines.join('\n')}

${track ? `Track and trace: ${track}` : 'PostNL sends its own email with the track-and-trace code once the parcel is scanned.'}

Within Europe it usually arrives within a week; further away it can take two to three. If it hasn't come after a month, reply to this email and we'll look into it.

When it's there: install the free Songdeck app (iPhone and Android), draw a card, scan it, and its music plays.

Warmly,
Jacob`;
  return { subject: `${what} is on its way`, html, text };
}
