// 30 December 2026: the Level 2 students (contact tag prod_vsh_l2, from the years this work was
// called Vocal Sound Healing) get the certification course's class videos and manuals free, in
// place of the old Level 2 videos. Jacob: "a free upgrade to the certification videos that
// replaces the old level 2 videos ... absolutely for free", and a live pass for whoever wants
// the Q&As, the deepening sessions and the community as well. In the app it is a cc-cert grant
// with no start date: the course for good, no live sessions. So the email says what is not in
// it, and promises no certification.
//
//   node docs/emails/level-2-upgrade/build.mjs
//
// writes level-2-upgrade.html (the broadcast body, format "html") and .txt (its text part). The
// draft on songdance.co is saved from those files (Claude's broadcast_save): change the words
// HERE, run it, save the draft again. Look: docs/emails/solstice-replay-2026/build.mjs. Copy
// book laws apply to every string. Pictures: Gmail ignores aspect-ratio and object-fit, so the
// file must already have the shape it is shown in.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const F = 'font-family:Figtree,Helvetica,Arial,sans-serif;';
const S = 'font-family:Spectral,Georgia,serif;';
const C = "font-family:'Cormorant Garamond',Georgia,serif;font-style:italic;";

const COURSE = 'https://circle.songdance.co/course/cc-cert';
const PASS = 'https://songdance.co/courses/live-pass?utm_source=broadcast&utm_medium=email&utm_campaign=level_2_upgrade&{{prefill}}';
const attr = (u) => u.replace(/&/g, '&amp;');
const HELLO = 'Hello {{ subscriber.first_name | default: "there" }},';

const SUBJECT = 'Your Level 2 videos, upgraded for free';
const PREHEADER = 'The newest certification course videos are open for you in the Songdance app.';

const CLASSES = [
  ['A Healing Journey', 'The architecture of a session, and sounding as distinct from singing.'],
  ['Receiving Information from Sound', 'The art of listening.'],
  ['Emotional Expertise: Grief &amp; Pain', 'How to hold space for each, and what to do when one hides the other.'],
  ['Shock &amp; the Body', 'How the body responds to life.'],
  ['The ABC of Healing', 'Working with the layers: the child, the adult, and the now.'],
  ['Therapeutic Foundations', 'Space holding, and the ethics that carry it.'],
  ['Healing Templates', 'The inner child, the ancestors, the body&rsquo;s signals.'],
  ['Emotional Expertise: Anger &amp; Fear', 'Where anger points, and what fear protects.'],
  ['Into the World', 'Bringing this work into your life, in the shape that is yours.'],
];
const HOLDS = [
  ['A live Q&amp;A every week', 'With me or with Karen Evans. Bring your questions, and your sound.'],
  ['A deepening session every month', 'Two hours together on one theme.'],
  ['The Saturday Sangha', 'Once a month, Karen gathers the community to practise together.'],
];

const INTRO = [
  'You took Level 2 with me when this work was still called Vocal Sound Healing. It has grown since then. It has a new name, and a certification course of nine classes, recorded in 2026.',
  'So I am giving you an upgrade. The newest version of the certification course videos now replaces your old Level 2 videos, <strong style="font-weight:600;">absolutely free</strong>.',
  'The course is already open for you in the Songdance app. There is nothing to pay and nothing to order.',
];
const SIGNIN = 'Sign in with the address this email came to. No account in the app yet? Signing in with this address makes one, free.';
const WAITING = 'Nine classes, each more than an hour and a half, each with a written manual. Watch them at your own pace. They stay yours.';
const LIVE = [
  'Your upgrade holds the videos and the manuals. The live sessions are not part of it.',
  'If you would also like to join the Q&amp;As and the live deepening sessions, and get back to the community, you are free to add a live pass. It opens:',
];
const OFFER = 'Take a pass for 1, 3, 6 or 12 months, or a monthly you can stop at any time. And if the videos are all you want right now, they are yours just the same.';
const PS = 'Not sure where to start? Begin with class 1, A Healing Journey, even if you remember Level 2 well. It lays out how a session is built.';

const em = (t, c = '#C9603A') => `<em style="${C}font-weight:500;font-size:1.05em;color:${c};">${t}</em>`;
const row = (inner, pad) => `<tr><td class="pad" style="padding:${pad};">${inner}</td></tr>`;
const p = (t, mb = 16) => `<p style="${F}font-size:16px;line-height:1.7;color:#2A1B2A;margin:0 0 ${mb}px;">${t}</p>`;
const h2 = (t) => `<h2 class="h2" style="${S}font-weight:400;font-size:30px;line-height:1.2;color:#2A1B2A;margin:0 0 18px;">${t}</h2>`;
const button = (href, t, dark) =>
  `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background-color:${dark ? '#4A2540' : '#F4ECDF'};border-radius:32px;"><a href="${attr(href)}" style="display:inline-block;${F}font-size:15px;font-weight:600;color:${dark ? '#F4ECDF' : '#4A2540'};padding:16px 32px;text-decoration:none;">${t} &rarr;</a></td></tr></table>`;
const list = (items, numbered) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid #E2D5C1;">\n${items
    .map(
      ([t, d], i) =>
        `<tr>${numbered ? `<td class="num" style="width:42px;padding:13px 0;border-top:1px solid #E2D5C1;vertical-align:top;${C}font-size:28px;line-height:1;color:#C9603A;">${i + 1}</td>` : ''}<td style="padding:13px 0 14px;border-top:1px solid #E2D5C1;"><p style="${S}font-size:19px;line-height:1.3;color:#2A1B2A;margin:0 0 3px;">${t}</p><p style="${F}font-size:15px;line-height:1.6;color:#4A3848;margin:0;">${d}</p></td></tr>`,
    )
    .join('\n')}\n</table>`;

const rows = [
  `<tr><td><a href="${COURSE}" style="display:block;"><img src="https://songdance.co/images/sound-art/course-certification-1600.webp" width="600" alt="Two people sitting facing each other: a woman sounding with her hand on her heart, a man holding space" style="display:block;width:100%;height:auto;"></a></td></tr>`,
  row(
    `<p style="margin:0 0 20px;${F}font-size:11px;letter-spacing:2.5px;color:#A14826;font-weight:600;text-transform:uppercase;">For my Level 2 students</p><h1 class="h1" style="${S}font-weight:400;font-size:42px;line-height:1.12;color:#2A1B2A;margin:0 0 26px;">Your Level 2 videos, ${em('upgraded.')}</h1>${p(HELLO)}${INTRO.map((t, i) => p(t, i === INTRO.length - 1 ? 26 : 16)).join('')}${button(COURSE, 'Open the certification course', true)}<p style="${F}font-size:13px;line-height:1.6;color:#6B5A68;margin:14px 0 0;">${SIGNIN}</p>`,
    '44px 44px 0',
  ),
  row(h2(`What is waiting ${em('for you.')}`) + p(WAITING, 22) + list(CLASSES, true), '44px 44px 44px'),
  `<tr><td class="pad" align="center" style="background-color:#2A1B2A;padding:42px 44px;text-align:center;"><p class="lyric" style="${C}font-size:32px;line-height:1.3;color:#F4ECDF;margin:0;">Witnessed is different from watched.</p></td></tr>`,
  row(h2(`And if you want the ${em('live circle')} too`) + p(LIVE[0]) + p(LIVE[1], 22) + list(HOLDS), '44px 44px 0'),
  row(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#4A2540;border-radius:4px;"><tr><td style="padding:36px 32px;"><p style="margin:0 0 14px;${F}font-size:11px;letter-spacing:2.5px;color:#E7C9B8;font-weight:600;text-transform:uppercase;">The live pass, if you like</p><h2 class="h2" style="${S}font-weight:400;font-size:30px;line-height:1.2;color:#F4ECDF;margin:0 0 16px;">Come back ${em('into the circle.', '#F2DCC9')}</h2><p style="${F}font-size:16px;line-height:1.7;color:#EADFCB;margin:0 0 26px;">${OFFER}</p>${button(PASS, 'See the live pass', false)}</td></tr></table>`,
    '32px 44px 0',
  ),
  row(
    `${p('Thank you for being part of this work from so early on.', 20)}<p style="${C}font-size:21px;line-height:1.5;color:#4A3848;margin:0 0 26px;">With love,<br>Jacob</p><p style="${F}font-size:15px;line-height:1.7;color:#4A3848;margin:0;"><strong style="font-weight:600;color:#2A1B2A;">P.S.</strong> ${PS}</p>`,
    '36px 44px 42px',
  ),
  `<tr><td class="pad" style="background-color:#EADFCB;padding:32px 44px 34px;"><img src="https://songdance.co/brand/logo-wordmark-dark.png" width="130" alt="Songdance" style="width:130px;height:auto;margin:0 0 18px;"><p style="${C}font-size:16px;line-height:1.5;color:#7A6A78;margin:0 0 18px;">The sound was always yours.</p><p style="${F}font-size:11px;line-height:1.7;color:#7A6A78;margin:0 0 6px;">Not for you? <a href="{{ unsubscribe_url }}" style="color:#7A6A78;text-decoration:underline;">Unsubscribe</a> and you won&rsquo;t hear from this list again.</p><p style="${F}font-size:11px;line-height:1.7;color:#7A6A78;margin:0;">Songdance BV &middot; Beaupréstraat 13, 8310 Bruges, Belgium<br>BE0743575076</p></td></tr>`,
];

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light">
<title>${SUBJECT}</title>
<link href="https://fonts.googleapis.com/css2?family=Spectral:wght@400&family=Cormorant+Garamond:ital,wght@1,400;1,500&family=Figtree:wght@400;600&display=swap" rel="stylesheet">
<style>
body{margin:0;padding:0;background-color:#EADFCB;}
table{border-collapse:collapse;}
img{display:block;border:0;}
@media only screen and (max-width:600px){
.wrapper{width:100%!important;}
.pad{padding-left:26px!important;padding-right:26px!important;}
.h1{font-size:35px!important;}
.h2{font-size:27px!important;}
.lyric{font-size:27px!important;}
}
</style>
</head>
<body style="margin:0;padding:0;background-color:#EADFCB;">
<span style="display:none!important;visibility:hidden;opacity:0;max-height:0;overflow:hidden;mso-hide:all;">${PREHEADER}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#EADFCB;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" class="wrapper" width="600" cellpadding="0" cellspacing="0" style="width:600px;background-color:#F4ECDF;">
${rows.join('\n')}
</table>
</td></tr></table>
</body>
</html>
`;

const plain = (t) => t.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&rsquo;/g, '\u2019');
const text = `${HELLO}

${INTRO.map(plain).join('\n\n')}

Open the certification course:
${COURSE}

${SIGNIN}


WHAT IS WAITING FOR YOU

${WAITING}

${CLASSES.map(([t, d], i) => `${i + 1}. ${plain(t)}\n${plain(d)}`).join('\n\n')}


AND IF YOU WANT THE LIVE CIRCLE TOO

${LIVE.map(plain).join('\n\n')}

${HOLDS.map(([t, d]) => `- ${plain(t)}. ${plain(d)}`).join('\n')}

${OFFER}

See the live pass:
${PASS}

Thank you for being part of this work from so early on.

With love,
Jacob

P.S. ${PS}

--
Not for you? Unsubscribe: {{ unsubscribe_url }}
Songdance BV, Beaupréstraat 13, 8310 Bruges, Belgium
`;
writeFileSync(join(here, 'level-2-upgrade.html'), html);
writeFileSync(join(here, 'level-2-upgrade.txt'), text);
console.log(SUBJECT, html.length);
