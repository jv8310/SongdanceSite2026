// December 2026, after the solstice session (CEEE of Monday 21 December, open to the whole
// list once, with Vandana Sharma): four emails with its replay, each to its own people.
// Jacob, 22 Dec 2026: replay + ways in (12-week course with 20% off, India) for everyone who
// is neither CEEE nor an SVH student; the live pass that replaces CEEE for CEEE 2025 and
// former students; a renewal for CEEE 2026; the replay alone for whoever is active now; the
// India journey in all four. The replay lives in the app (his card choice of 22 Dec).
//
//   node docs/emails/solstice-replay-2026/build.mjs
//
// writes <key>.html (the broadcast body, format "html") and <key>.txt (its plain-text part)
// next to this file. The drafts on songdance.co are saved from those files (Claude's
// broadcast_save), so change the words HERE, run it, and save the drafts again. Shell and
// blocks as docs/emails/solstice-india-2026/build.mjs. Copy book laws apply to every string
// (docs/svh-copy-book.md): mantra is sung, sounding is a different door (chapters 6 and 43);
// sounding is one tone, never "singing"; acknowledgment, never release as the method.
//
// What the session held is taken from its own recording (Zoom transcript, 21 Dec 2026):
// Vandana's Purnamadah mantra in its original form and her translation; sounding the small
// truth that stands between us and a complete inner world, then a complete outer world, then
// "Om, peace, peace, peace"; a mantra in English born at the piano ("I am part of this
// completeness, all my parts belong to the whole"); an intention for the turning year. No
// participant is quoted (the copy book: only with consent).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const F = 'font-family:Figtree,Helvetica,Arial,sans-serif;';
const S = 'font-family:Spectral,Georgia,serif;';
const C = "font-family:'Cormorant Garamond',Georgia,serif;font-style:italic;";

// ---- where the links go ----
const utm = (key, where) => `utm_source=broadcast&amp;utm_medium=email&amp;utm_campaign=solstice_replay_2026&amp;utm_content=${key}_${where}`;
const utmText = (key) => `utm_source=broadcast&utm_medium=email&utm_campaign=solstice_replay_2026&utm_content=${key}_text`;
const INDIA = 'https://songdance.co/retreats/sacred-remembrance';
const india = (key, where, hash = '') => `${INDIA}?${utm(key, where)}${hash ? `#${hash}` : ''}`;
// The session's own page in the member app. Everyone signed in may come (the
// session's access rule is "all" for this one evening).
const SESSION = 'https://circle.songdance.co/event/mty-evt-106753055';
const PASS = 'https://songdance.co/courses/live-pass';
const pass = (key, where) => `${PASS}?${utm(key, where)}&amp;{{prefill}}`;
const HELLO = 'Hello {{ subscriber.first_name | default: "there" }},';
const IMG = 'https://songdance.co/images/sacred-remembrance/';
const LIB = 'https://songdance.co/media/library/';

// ---- the facts, said once ----
const DAY = 'Monday 21&nbsp;December';
const CITIES = [
  ['Brussels', '19:00'],
  ['London', '18:00'],
  ['New York', '1:00 PM'],
  ['Los Angeles', '10:00 AM'],
];
const CITIES_LINE = CITIES.map(([c, t]) => `${t} ${c}`).join(' &middot; ');
const CITIES_TEXT = CITIES.map(([c, t]) => `${t} ${c}`).join(' · ');
const HOW = 'The session is in the Songdance app, on the web or on your phone. Sign in with your email address (no account yet? This makes one, free), say you are coming, and the Join button appears on that page fifteen minutes before we start.';

// ---- blocks (each returns one <tr>, or html for inside a row) ----
const em = (t) => `<em style="${C}font-weight:500;font-size:1.05em;color:#C9603A;">${t}</em>`;
const paleEm = (t) => `<em style="${C}font-weight:500;font-size:1.05em;color:#F2DCC9;">${t}</em>`;
const b = (t) => `<strong style="font-weight:600;">${t}</strong>`;
const row = (inner, pad = '0 44px') => `<tr><td class="pad" style="padding:${pad};">${inner}</td></tr>`;
const hero = (src, alt, href, pos = 'center', h = 320) =>
  `<tr><td style="padding:0;"><a href="${href}" style="display:block;"><img src="${src}" width="600" alt="${alt}" style="display:block;width:100%;height:${h}px;object-fit:cover;object-position:${pos};background-color:#4A3848;"></a></td></tr>`;
const eyebrow = (t) =>
  `<p style="margin:0 0 22px;${F}font-size:11px;letter-spacing:2.5px;color:#A14826;font-weight:600;text-transform:uppercase;"><span style="display:inline-block;width:26px;height:1px;background-color:#A14826;vertical-align:middle;margin-right:12px;"></span>${t}</p>`;
const h1 = (t) => `<h1 class="h1" style="${S}font-weight:400;font-size:44px;line-height:1.1;color:#2A1B2A;margin:0 0 28px;">${t}</h1>`;
const h2 = (t) => `<h2 class="h2" style="${S}font-weight:400;font-size:30px;line-height:1.2;color:#2A1B2A;margin:0 0 20px;">${t}</h2>`;
const p = (t, last = false) => `<p style="${F}font-size:16px;line-height:1.7;color:#2A1B2A;margin:0 0 ${last ? 0 : 16}px;">${t}</p>`;
const label = (t, mb = 6) => `<p style="margin:0 0 ${mb}px;${F}font-size:11px;letter-spacing:2.5px;color:#A14826;font-weight:600;text-transform:uppercase;">${t}</p>`;
const night = (html, by = '') =>
  `<tr><td style="padding:34px 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#2A1B2A;"><tr><td class="pad" align="center" style="padding:44px 44px 46px;text-align:center;"><p class="lyric" style="${C}font-weight:400;font-size:32px;line-height:1.3;color:#F4ECDF;margin:0;">${html}</p>${by ? `<p style="${F}font-size:11px;letter-spacing:2.5px;text-transform:uppercase;color:#C9B4C3;font-weight:600;margin:20px 0 0;">${by}</p>` : ''}</td></tr></table></td></tr>`;
const warm = (t) => `<span style="color:#EBC9B5;font-weight:500;">${t}</span>`;
// Rows with a big Cormorant marker on the left.
const marked = (items, w = 56) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid #E2D5C1;">${items
    .map(
      ([mark, title, body]) =>
        `<tr><td class="num" style="width:${w}px;padding:20px 0 22px;border-top:1px solid #E2D5C1;vertical-align:top;${C}font-weight:500;font-size:36px;line-height:1;color:#C9603A;">${mark}</td><td style="padding:20px 0 22px;border-top:1px solid #E2D5C1;vertical-align:top;"><p style="${S}font-size:21px;line-height:1.3;color:#2A1B2A;margin:0 0 8px;">${title}</p><p style="${F}font-size:15px;line-height:1.7;color:#4A3848;margin:0;">${body}</p></td></tr>`,
    )
    .join('')}</table>`;
// The hour in four cities.
const clocks = () =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 0;"><tr>${CITIES.map(
    ([c, t]) =>
      `<td class="clock" align="center" style="width:25%;padding:14px 4px;border:1px solid #E2D5C1;background-color:#FAF5EA;text-align:center;"><p style="${S}font-size:20px;line-height:1.2;color:#2A1B2A;margin:0;">${t}</p><p style="${F}font-size:11px;letter-spacing:1.6px;text-transform:uppercase;color:#A14826;font-weight:600;margin:5px 0 0;">${c}</p></td>`,
  ).join('')}</tr></table>`;
const button = (href, t, dark = false) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0;"><tr><td style="background-color:${dark ? '#4A2540' : '#F4ECDF'};border-radius:32px;"><a href="${href}" style="display:inline-block;${F}font-size:15px;font-weight:600;letter-spacing:0.3px;color:${dark ? '#F4ECDF' : '#4A2540'};padding:16px 34px;text-decoration:none;">${t} &rarr;</a></td></tr></table>`;
const offer = ({ tag, head, body, href, cta, note }) =>
  `<tr><td class="pad" style="padding:36px 44px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#4A2540;border-radius:4px;"><tr><td class="pad" style="padding:40px 38px 38px;"><p style="margin:0 0 16px;${F}font-size:11px;letter-spacing:2.5px;color:#E7C9B8;font-weight:600;text-transform:uppercase;">${tag}</p><h2 class="offer-h" style="${S}font-weight:400;font-size:32px;line-height:1.18;color:#F4ECDF;margin:0 0 20px;">${head}</h2><p style="${F}font-size:16px;line-height:1.7;color:#EADFCB;margin:0 0 28px;">${body}</p>${button(href, cta)}${note ? `<p style="${F}font-size:13px;line-height:1.6;color:#C9B4C3;margin:14px 0 0;">${note}</p>` : ''}</td></tr></table></td></tr>`;
// A paper panel: the smaller invitation inside another email.
const panel = ({ tag, lyric, body, href, cta }) =>
  row(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#FAF5EA;border:1px solid #E2D5C1;border-radius:4px;"><tr><td style="padding:28px 28px 30px;">${label(tag, 12)}<p style="${C}font-weight:500;font-size:25px;line-height:1.35;color:#2A1B2A;margin:0 0 12px;">${lyric}</p><p style="${F}font-size:15px;line-height:1.7;color:#4A3848;margin:0 0 22px;">${body}</p>${button(href, cta, true)}</td></tr></table>`,
    '36px 44px 0',
  );
// A portrait beside a few lines.
const person = (src, alt, head, body) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="face" style="width:150px;vertical-align:top;padding:4px 24px 0 0;"><img src="${src}" width="150" alt="${alt}" style="display:block;width:150px;height:190px;object-fit:cover;object-position:center 30%;border-radius:4px;background-color:#4A3848;"></td><td class="bio" style="vertical-align:top;">${label('Your guide')}<p style="${S}font-size:24px;line-height:1.25;color:#2A1B2A;margin:0 0 10px;">${head}</p><p style="${F}font-size:15px;line-height:1.7;color:#4A3848;margin:0;">${body}</p></td></tr></table>`;
const signoff = (ps, close = 'With love,') =>
  row(
    `<p style="${C}font-size:20px;line-height:1.5;color:#4A3848;margin:0 0 ${ps ? 28 : 0}px;">${close}<br>Jacob</p>${ps ? `<p style="${F}font-size:15px;line-height:1.7;color:#4A3848;margin:0;"><strong style="font-weight:600;color:#2A1B2A;">P.S.</strong> ${ps}</p>` : ''}`,
    '36px 44px 42px',
  );
const a = (href, t) => `<a href="${href}" style="color:#A14826;text-decoration:underline;">${t}</a>`;
const FOOT = `<tr><td class="pad" style="background-color:#EADFCB;padding:32px 44px 34px;"><img src="https://songdance.co/brand/logo-wordmark-dark.png" width="130" alt="Songdance" style="width:130px;height:auto;margin:0 0 18px;"><p style="${C}font-size:16px;line-height:1.5;color:#7A6A78;margin:0 0 18px;">The sound was always yours.</p><p style="${F}font-size:11px;line-height:1.7;color:#7A6A78;margin:0 0 6px;">Not for you? <a href="{{ unsubscribe_url }}" style="color:#7A6A78;text-decoration:underline;">Unsubscribe</a> and you won&rsquo;t hear from this list again.</p><p style="${F}font-size:11px;line-height:1.7;color:#9A8A78;margin:0;">Songdance BV &middot; Beaupréstraat 13, 8310 Bruges, Belgium<br>BE0743575076</p></td></tr>`;

const page = (title, preheader, rows) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${title}</title>
<link href="https://fonts.googleapis.com/css2?family=Spectral:ital,wght@0,400;0,500;1,400&family=Cormorant+Garamond:ital,wght@1,400;1,500&family=Figtree:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
body{margin:0;padding:0;background-color:#EADFCB;}
table{border-collapse:collapse;}
img{display:block;border:0;outline:none;text-decoration:none;}
a{color:#A14826;text-decoration:none;}
.preheader{display:none!important;visibility:hidden;opacity:0;max-height:0;overflow:hidden;mso-hide:all;}
@media only screen and (max-width:600px){
.wrapper{width:100%!important;}
.pad{padding-left:26px!important;padding-right:26px!important;}
.h1{font-size:36px!important;line-height:1.12!important;}
.h2{font-size:27px!important;}
.lyric{font-size:27px!important;}
.offer-h{font-size:29px!important;}
.india-h{font-size:38px!important;}
.num{width:44px!important;font-size:30px!important;}
.clock{display:block!important;width:auto!important;padding:10px 0!important;}
.face{display:block!important;width:auto!important;padding:0 0 18px!important;}
.bio{display:block!important;}
}
</style>
</head>
<body style="margin:0;padding:0;background-color:#EADFCB;-webkit-font-smoothing:antialiased;">
<span class="preheader">${preheader}&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#EADFCB;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" class="wrapper" width="600" cellpadding="0" cellspacing="0" style="width:600px;background-color:#F4ECDF;border-radius:4px;overflow:hidden;">
${rows.join('\n')}
${FOOT}
</table>
</td></tr>
</table>
</body>
</html>
`;
const TEXT_FOOT = `--
Not for you? Unsubscribe: {{ unsubscribe_url }}
Songdance BV, Beaupréstraat 13, 8310 Bruges, Belgium
`;

// ---- where the links go (more) ----
const REPLAY = SESSION; // the session's page in the app: the replay is put there
const TWELVE = 'https://songdance.co/courses/12-week';
const twelve = (key, where) => `${TWELVE}?discount=20&amp;${utm(key, where)}&amp;{{prefill}}#register`;
const twelveText = (key) => `${TWELVE}?discount=20&${utmText(key)}&{{prefill}}#register`;
const CERT = 'https://songdance.co/courses/certification';
const cert = (key, where) => `${CERT}?discount=20&amp;${utm(key, where)}&amp;{{prefill}}`;
const certText = (key) => `${CERT}?discount=20&${utmText(key)}&{{prefill}}`;
const passText = (key) => `${PASS}?${utmText(key)}&{{prefill}}`;
const passExtend = (key, where) => `${PASS}?extend=1&amp;${utm(key, where)}&amp;{{prefill}}`;
const passExtendText = (key) => `${PASS}?extend=1&${utmText(key)}&{{prefill}}`;
const indiaText = (key) => `${INDIA}?${utmText(key)}`;

const HEADER = 'https://songdance.co/email/solstice-2026/mantra-sun.jpg';
const HEADER_ALT = 'Mantra, मन्त्र: a painted sun of sound circles rising on a plum night';
const painted = (href) =>
  `<tr><td style="padding:0;"><a href="${href}" style="display:block;"><img src="${HEADER}" width="600" alt="${HEADER_ALT}" style="display:block;width:100%;height:auto;background-color:#3F2140;"></a></td></tr>`;

// ---- what the solstice held: said once, used in every email ----
const HELD = [
  [
    'i',
    'A mantra in its original form',
    'Vandana Sharma sang the Purnamadah mantra from the Upanishads the way it is sung in India, and then told us what it says: the outer world is complete, the inner world is complete. From the complete comes the complete. Take anything from the complete, and what remains is complete. Om, peace, peace, peace.',
  ],
  [
    'ii',
    'The sound of what stands in between',
    'Not everyone feels complete inside, and the world around us does not look complete. So we did not skip over that. We sounded the small truth that stands between us and that big one, and gave it our full acknowledgment.',
  ],
  [
    'iii',
    'A new mantra, in English',
    'Born at the piano, there and then, so we understand every word of it. We sang it together, and set an intention for the year that is turning.',
  ],
];
const HELD_TEXT = `1. A mantra in its original form
${HELD[0][2]}

2. The sound of what stands in between
${HELD[1][2]}

3. A new mantra, in English
${HELD[2][2]}`;
const MANTRA = `I am part of this completeness.<br>${warm('All my parts belong to the whole.')}`;
const MANTRA_TEXT = '"I am part of this completeness. All my parts belong to the whole."';
const HOW_REPLAY =
  'The replay is on the session&rsquo;s own page in the Songdance app, on the web or on your phone. Sign in with your email address (no account yet? This makes one, free).';
const HOW_REPLAY_TEXT =
  'The replay is on the session\u2019s own page in the Songdance app, on the web or on your phone. Sign in with your email address (no account yet? This makes one, free).';

// ---- the India journey, a panel in every email ----
// Jacob, 22 Dec 2026: one large picture, three smaller ones beneath it, and a large "India
// Retreat" title. Real photographs only (Vandana's brief). Each file already has the shape it is
// shown in (3:2, then 3:4). It has to: Gmail ignores aspect-ratio and object-fit, so a file
// of another shape hangs out of the row (22 Dec 2026, Vandana's 2:3 picture did).
const INDIA_BIG = ['bhagvatam-house.webp', 'The house on the Ganga in Rishikesh, yellow walls among palm trees'];
const INDIA_SMALL = [
  ['aarti-flame.webp', 'A lamp held out over the Ganga during the evening aarti'],
  ['vandana-harmonium-3x4.webp', 'Vandana Sharma at her harmonium'],
  ['flower-bowl.webp', 'A bowl of marigolds on a terrace above the Ganga'],
];
const indiaPic = (k, [file, alt], w, ratio, more = '') =>
  `<a href="${india(k, 'panel')}" style="display:block;"><img src="${IMG}${file}" width="${w}" alt="${alt}" style="display:block;width:100%;height:auto;aspect-ratio:${ratio};object-fit:cover;background-color:#4A3848;${more}"></a>`;
const indiaPanel = (k, intro) =>
  row(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#FAF5EA;border:1px solid #E2D5C1;border-radius:4px;"><tr><td style="padding:0;">${indiaPic(k, INDIA_BIG, 510, '3/2', 'border-radius:4px 4px 0 0;')}</td></tr><tr><td style="padding:6px 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;"><tr>${INDIA_SMALL.map(
      (pic, i) => `<td width="33%" style="width:33.33%;vertical-align:top;padding:0 ${[4, 2, 0][i]}px 0 ${[0, 2, 4][i]}px;">${indiaPic(k, pic, 166, '3/4')}</td>`,
    ).join('')}</tr></table></td></tr><tr><td style="padding:30px 28px 32px;">${label('Sacred Remembrance&nbsp;&middot; Rishikesh', 10)}<h2 class="india-h" style="${S}font-weight:400;font-size:46px;line-height:1.08;color:#2A1B2A;margin:0 0 10px;">${em('India')} Retreat</h2><p style="${S}font-size:20px;line-height:1.35;color:#2A1B2A;margin:0 0 14px;">23&nbsp;February &ndash; 1&nbsp;March&nbsp;2027</p><p style="${C}font-weight:500;font-size:24px;line-height:1.35;color:#4A3848;margin:0 0 12px;">To where the mantra comes from.</p><p style="${F}font-size:15px;line-height:1.7;color:#4A3848;margin:0 0 24px;">${intro} Seven days in Rishikesh with Vandana and Selestine Overholser: a house on the Ganga that is ours alone, a Ganga Aarti of our own, then three days in a living ashram. Fourteen places, from $2,222 per person. Registration closes on 11&nbsp;January&nbsp;2027.</p>${button(india(k, 'panel'), 'See the India retreat', true)}</td></tr></table>`,
    '36px 44px 0',
  );
const indiaPanelText = (k, intro) => `INDIA RETREAT
Sacred Remembrance: Rishikesh, 23 February to 1 March 2027

${intro} Seven days in Rishikesh with Vandana and Selestine Overholser: a house on the Ganga that is ours alone, a Ganga Aarti of our own, then three days in a living ashram. Fourteen places, from $2,222 per person. Registration closes on 11 January 2027.

See the India retreat:
${indiaText(k)}`;
const INDIA_INTRO = 'Vandana is taking a small circle to India in February.';
const INDIA_INTRO_TEXT = INDIA_INTRO;

// ---- the live pass: what it holds (emails to students) ----
const PASS_HOLDS = [
  ['i', 'A live Q&amp;A every week', 'With me or with Karen Evans, on different days and at different hours, so one of them fits your week. Bring your questions, your sound, what came up in your practice.'],
  ['ii', 'A deepening session every month', 'Two hours on one theme, like the solstice. The monthly session you knew as CEEE goes on, inside the pass.'],
  ['iii', 'The Saturday Sangha, new', 'Once a month, Karen gathers the community for 75 minutes of practice and good company. Every live pass includes it.'],
  ['iv', 'One month, or twelve', 'A pass for 1, 3, 6 or 12 months, or a monthly you can stop at any time. The longer the pass, the less each month costs: the year is 30% less than twelve single months.'],
];
const PASS_HOLDS_TEXT = PASS_HOLDS.map(([, t, b], i) => `${i + 1}. ${t.replace(/&amp;/g, '&')}\n${b.replace(/&amp;/g, '&')}`).join('\n\n');


// ---- the community: said once, in the emails to students (Jacob, 22 Dec: "Highlight the community as an important aspect") ----
const COMMUNITY = [
  'This work was never meant to be done alone. Sounding with people who know it, hearing someone else&rsquo;s tone and finding your own in it, being witnessed and witnessing: that is what the circle gives. Monday reminded me how much.',
  'The live sessions are where this circle meets: the same faces month after month, people from the 12 weeks, the certification course and CEEE, from many countries. Between sessions, the CiRCLE in the app keeps us together, where we share what came up in practice. The live pass is your seat in those sessions.',
];
const community = (head) => row(h2(head) + COMMUNITY.map((t, i) => p(t, i === COMMUNITY.length - 1)).join(''), '40px 44px 0');
const communityText = (head) => `${head.toUpperCase()}\n\n${COMMUNITY.map((t) => t.replace(/&rsquo;/g, '\u2019')).join('\n\n')}`;

// ---- 2: one email for CEEE 2025, one for former students (Jacob, 22 Dec: "Is this for the people of 2025 or 2026?") ----
const COME_BACK = {
  '2-ceee-2025': {
    name: 'Solstice replay · CEEE 2025, not in CEEE 2026, no live sessions now: the live pass (Dec 2026)',
    subject: 'A new way back into the circle',
    preheader: 'You joined CEEE in 2025. The solstice replay, and a new, flexible way to reconnect with the community.',
    eyebrow: 'CEEE 2025&nbsp;&middot; the circle',
    h1: `A new way back<br>${em('into the circle.')}`,
    hello: 'You joined CEEE in 2025, and on Monday, more than 180 of us met again on the solstice. I saw faces I had missed for a while. If you were there: thank you for coming back into the circle. If you were not: the replay is in the app for you.',
    next: 'And there is now a new, flexible way for you to reconnect with the community.',
    passHead: `From CEEE ${em('to the live pass.')}`,
    passIntro: 'When you joined CEEE in 2025, it was a year, from January to December. Life does not always fit a year. So from January, CEEE becomes the live pass: more flexible, more affordable, and it holds more.',
    certLine: 'Did the certification course, and not certified yet?',
  },
  '2b-former-students': {
    name: 'Solstice replay · former 12-week and certification students, not CEEE, no live sessions now: the live pass (Dec 2026)',
    subject: 'Come back into the circle',
    preheader: 'The solstice replay, and a flexible way to be part of the community again: the live pass, from one month to a year.',
    eyebrow: 'For the Somatic Vocal Healing circle',
    h1: `Come back<br>${em('into the circle.')}`,
    hello: 'You walked the 12 weeks or the certification course with us, and its live sessions are behind you now. On Monday, more than 180 of us met on the solstice, and I saw faces I had missed for a while. If you were there: thank you for coming back into the circle. If you were not: the replay is in the app for you.',
    next: 'And there is now a flexible way for you to be part of the community again, without starting a new course.',
    passHead: `The live ${em('pass.')}`,
    passIntro: 'The live sessions of your course had an end. The live pass carries them on, for as long as you want, from one month to a whole year. It is also what CEEE, our year of monthly sessions, becomes from January: more flexible, more affordable, and it holds more.',
    certLine: 'Did the certification course, and not certified yet?',
  },
};
const comeBack = (key) => {
  const c = COME_BACK[key];
  const plain = (t) => t.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&rsquo;/g, '\u2019');
  return {
    key,
    name: c.name,
    subject: c.subject,
    preheader: c.preheader,
    rows: (k) => [
      painted(REPLAY),
      row(eyebrow(c.eyebrow) + h1(c.h1) + p(HELLO) + p(c.hello) + p(c.next, true), '46px 44px 8px'),
      row(h2(`What the solstice ${em('held.')}`) + marked(HELD) + `<div style="height:22px;"></div>` + button(REPLAY, 'Watch the replay', true), '40px 44px 0'),
      night(MANTRA, 'The mantra we sang'),
      community(`Why the circle ${em('matters.')}`),
      row(h2(c.passHead) + p(c.passIntro) + marked(PASS_HOLDS), '40px 44px 0'),
      offer({
        tag: 'The live pass&nbsp;&middot; from January',
        head: `Join again. Sound again. ${paleEm('Dive again.')}`,
        body: 'Choose 1, 3, 6 or 12 months, or the monthly. Everything happens in the Songdance app, where your courses already are, and the course materials you have stay yours whatever you choose.',
        href: pass(k, 'offer'),
        cta: 'Choose your pass',
        note: 'Your address is in the link, so the page shows your own dates.',
      }),
      row(
        p(`${b(c.certLine)} The live pass can keep your window to apply open as well: tick &ldquo;Extend my certification window&rdquo; on ${a(passExtend(k, 'cert'), 'the pass page')}.`, true),
        '30px 44px 0',
      ),
      indiaPanel(k, INDIA_INTRO),
      signoff(''),
    ],
    text: (k) => `${HELLO}

${c.hello}

${c.next}


WHAT THE SOLSTICE HELD

${HELD_TEXT}

The mantra we sang: ${MANTRA_TEXT}

Watch the replay:
${REPLAY}


${communityText('Why the circle matters')}


${plain(c.passHead).replace(/\.$/, "").toUpperCase()}

${plain(c.passIntro)}

${PASS_HOLDS_TEXT}

Join again. Sound again. Dive again. Choose 1, 3, 6 or 12 months, or the monthly. Everything happens in the Songdance app, where your courses already are, and the course materials you have stay yours whatever you choose.

Choose your pass:
${passText(k)}

${c.certLine} The live pass can keep your window to apply open as well: tick "Extend my certification window" on the pass page:
${passExtendText(k)}

${indiaPanelText(k, INDIA_INTRO_TEXT)}

With love,
Jacob

${TEXT_FOOT}`,
  };
};

// =====================================================================
const emails = [
  // ---------------------------------------------- 1 everyone else
  {
    key: '1-everyone',
    name: 'Solstice replay · everyone who is not CEEE nor an SVH student (Dec 2026)',
    subject: 'The replay of the solstice',
    preheader: 'Two hours of mantra and sounding with Vandana Sharma, in the Songdance app. And three ways further in.',
    rows: (k) => [
      painted(REPLAY),
      row(
        eyebrow('The solstice&nbsp;&middot; the replay') +
          h1(`More than 180 of us,<br>${em('on the longest night.')}`) +
          p(HELLO) +
          p('On Monday, for the first time, I opened our monthly deepening session to everyone on this list. More than 180 of you came, from all over the world, many sounding with us for the first time. Thank you. It moved me to see so many faces in one circle.') +
          p(`If you could not be there, or want to go back to it: ${b('the replay is in the Songdance app')}, free, as part of the same end-of-year gift.`, true),
        '46px 44px 8px',
      ),
      row(h2(`What the evening ${em('held.')}`) + marked(HELD), '40px 44px 0'),
      night(MANTRA, 'The mantra we sang'),
      row(
        p(HOW_REPLAY) + button(REPLAY, 'Watch the replay', true),
        '36px 44px 0',
      ),
      row(
        h2(`If you want to ${em('go further.')}`) +
          p('At the end of the evening I shared the ways in. Here they are again.', true),
        '44px 44px 0',
      ),
      offer({
        tag: 'The 12-week course&nbsp;&middot; 20% off',
        head: `Learn to hear what ${paleEm('your body is saying.')}`,
        body: 'Somatic Vocal Healing is giving voice to what you feel: not singing, not words, one honest tone, the sound of what is there. It meets what words do not reach. In twelve weeks you learn to use it on your own, for the rest of your life: six classes and six deepening classes with manuals, and a live Q&amp;A every week. Start on any day; the materials stay yours. As thanks for the solstice, this link takes 20% off.',
        href: twelve(k, 'offer'),
        cta: 'See the 12-week course',
        note: 'The 20% is in the link: your price shows on the page.',
      }),
      indiaPanel(k, 'Vandana, who sang the mantra on Monday, is taking a small circle to India in February.'),
      signoff(`For those who want to hold space for others with this practice, as a coach, a therapist or a teacher: the same 20% applies to ${a(cert(k, 'ps'), 'the certification course')}, nine months to learn to guide it.`),
    ],
    text: (k) => `${HELLO}

On Monday, for the first time, I opened our monthly deepening session to everyone on this list. More than 180 of you came, from all over the world, many sounding with us for the first time. Thank you. It moved me to see so many faces in one circle.

If you could not be there, or want to go back to it: the replay is in the Songdance app, free, as part of the same end-of-year gift.


WHAT THE EVENING HELD

${HELD_TEXT}

The mantra we sang: ${MANTRA_TEXT}

${HOW_REPLAY_TEXT}

Watch the replay:
${REPLAY}


IF YOU WANT TO GO FURTHER

At the end of the evening I shared the ways in. Here they are again.

THE 12-WEEK COURSE, 20% OFF

Somatic Vocal Healing is giving voice to what you feel: not singing, not words, one honest tone, the sound of what is there. It meets what words do not reach. In twelve weeks you learn to use it on your own, for the rest of your life: six classes and six deepening classes with manuals, and a live Q&A every week. Start on any day; the materials stay yours. As thanks for the solstice, this link takes 20% off:
${twelveText(k)}

${indiaPanelText(k, 'Vandana, who sang the mantra on Monday, is taking a small circle to India in February.')}

With love,
Jacob

P.S. For those who want to hold space for others with this practice, as a coach, a therapist or a teacher: the same 20% applies to the certification course, nine months to learn to guide it:
${certText(k)}

${TEXT_FOOT}`,
  },

  comeBack('2-ceee-2025'),
  comeBack('2b-former-students'),

  // ----------------------------------------------- 3 CEEE 2026 renewal
  {
    key: '3-ceee-2026',
    name: 'Solstice replay · CEEE 2026: go on with the live pass (Dec 2026)',
    subject: 'Your CEEE year ends on 31 December',
    preheader: 'Thank you for this year. The solstice replay, and how CEEE goes on in 2027: the live pass.',
    rows: (k) => [
      painted(REPLAY),
      row(
        eyebrow('CEEE 2026&nbsp;&middot; the circle') +
          h1(`Thank you<br>${em('for this year.')}`) +
          p(HELLO) +
          p('On Monday we closed CEEE 2026 with its twelfth session, on the solstice. The circle was wider than ever, more than 180 people, and it was you, the ones who came every month, who held it. Thank you for this year.') +
          p(`The replay is in the app. ${b('Your 2026 replays stay yours')}, whatever you choose next.`, true),
        '46px 44px 8px',
      ),
      row(h2(`What the solstice ${em('held.')}`) + marked(HELD) + `<div style="height:22px;"></div>` + button(REPLAY, 'Watch the replay', true), '40px 44px 0'),
      night(MANTRA, 'The mantra we sang'),
      community(`What this circle ${em('is.')}`),
      row(
        h2(`How CEEE ${em('goes on.')}`) +
          p(`Your CEEE year, its weekly Q&amp;As and its monthly deepening sessions, ends on ${b('31 December')}. From January, CEEE goes on as the live pass. Everything you had is in it, there is more, and it costs less:`) +
          marked(PASS_HOLDS),
        '40px 44px 0',
      ),
      offer({
        tag: 'Go on in 2027',
        head: `The same circle, ${paleEm('a new shape.')}`,
        body: 'A pass you choose now begins on 1&nbsp;January, the day after your CEEE year ends, so there is no gap. Choose the whole year, or try a shorter stretch first.',
        href: pass(k, 'offer'),
        cta: 'Choose your pass',
        note: 'Your address is in the link, so the page shows your own dates. Already chose one? Thank you: it begins on 1 January, and there is nothing more to do.',
      }),
      row(
        p(`${b('In the certification course, and not certified yet?')} The pass can keep your window to apply open as well: tick &ldquo;Extend my certification window&rdquo; on ${a(passExtend(k, 'cert'), 'the pass page')}.`, true),
        '30px 44px 0',
      ),
      indiaPanel(k, INDIA_INTRO),
      signoff(''),
    ],
    text: (k) => `${HELLO}

On Monday we closed CEEE 2026 with its twelfth session, on the solstice. The circle was wider than ever, more than 180 people, and it was you, the ones who came every month, who held it. Thank you for this year.

The replay is in the app. Your 2026 replays stay yours, whatever you choose next.


WHAT THE SOLSTICE HELD

${HELD_TEXT}

The mantra we sang: ${MANTRA_TEXT}

Watch the replay:
${REPLAY}


${communityText('What this circle is')}


HOW CEEE GOES ON

Your CEEE year, its weekly Q&As and its monthly deepening sessions, ends on 31 December. From January, CEEE goes on as the live pass. Everything you had is in it, there is more, and it costs less:

${PASS_HOLDS_TEXT}

A pass you choose now begins on 1 January, the day after your CEEE year ends, so there is no gap. Choose the whole year, or try a shorter stretch first.

Choose your pass:
${passText(k)}

Already chose one? Thank you: it begins on 1 January, and there is nothing more to do.

In the certification course, and not certified yet? The pass can keep your window to apply open as well: tick "Extend my certification window" on the pass page:
${passExtendText(k)}

${indiaPanelText(k, INDIA_INTRO_TEXT)}

With love,
Jacob

${TEXT_FOOT}`,
  },

  // ----------------------------------------------- 4 active now
  {
    key: '4-active',
    name: 'Solstice replay · everyone with live sessions now (Dec 2026)',
    subject: 'The solstice replay is in the app',
    preheader: 'Two hours of mantra and sounding with Vandana Sharma, on the longest night.',
    rows: (k) => [
      painted(REPLAY),
      row(
        eyebrow('The solstice&nbsp;&middot; the replay') +
          h1(`The replay<br>${em('is in the app.')}`) +
          p(HELLO) +
          p('On Monday our last deepening session of the year fell on the solstice, and the circle was wider than ever: more than 180 people, many sounding for the first time. Thank you for being part of it, there or in spirit.') +
          p('The replay is on the session&rsquo;s page in the app.', true),
        '46px 44px 8px',
      ),
      row(h2(`What the evening ${em('held.')}`) + marked(HELD), '40px 44px 0'),
      night(MANTRA, 'The mantra we sang'),
      row(button(REPLAY, 'Watch the replay', true), '36px 44px 0'),
      indiaPanel(k, INDIA_INTRO),
      signoff(`Do your course&rsquo;s live sessions end on 31&nbsp;December? ${a(pass(k, 'ps'), 'A live pass')} carries them on: a Q&amp;A every week, the monthly deepening session and Karen&rsquo;s new Saturday Sangha, for 1 to 12 months.`),
    ],
    text: (k) => `${HELLO}

On Monday our last deepening session of the year fell on the solstice, and the circle was wider than ever: more than 180 people, many sounding for the first time. Thank you for being part of it, there or in spirit.

The replay is on the session's page in the app.


WHAT THE EVENING HELD

${HELD_TEXT}

The mantra we sang: ${MANTRA_TEXT}

Watch the replay:
${REPLAY}

${indiaPanelText(k, INDIA_INTRO_TEXT)}

With love,
Jacob

P.S. Do your course's live sessions end on 31 December? A live pass carries them on: a Q&A every week, the monthly deepening session and Karen's new Saturday Sangha, for 1 to 12 months.
${passText(k)}

${TEXT_FOOT}`,
  },

  // ----------------------------------------------- 5 the people who came
  {
    key: '5-joined',
    name: 'Solstice follow-up · everyone who pressed Join in the app, not CEEE 2026, no live sessions now (Dec 2026)',
    subject: 'Thank you for being there',
    preheader: 'You were in the circle on the solstice. The replay, the mantra we sang, and where to go from here.',
    rows: (k) => [
      painted(REPLAY),
      row(
        eyebrow('The solstice&nbsp;&middot; you were there') +
          h1(`Thank you<br>${em('for being there.')}`) +
          p(HELLO) +
          p('On Monday you were one of more than 180 people in one circle, on the longest night, from all over the world. Many of you sounded with us for the first time. Thank you for coming, for sounding, and for staying with what came up.') +
          p(`If you want to go back to it, or hear the mantra again: ${b('the replay is in the Songdance app')}, on the same page where you pressed Join.`, true),
        '46px 44px 8px',
      ),
      row(h2(`What we ${em('held together.')}`) + marked(HELD) + `<div style="height:22px;"></div>` + button(REPLAY, 'Watch the replay', true), '40px 44px 0'),
      night(MANTRA, 'The mantra we sang'),
      row(
        h2(`The circle ${em('goes on.')}`) +
          p('What you felt on Monday, sounding with so many others, is what our circle is made of, every month. This work was never meant to be done alone: hearing someone else&rsquo;s tone and finding your own in it, being witnessed and witnessing.') +
          p('Here are two ways to stay in it.', true),
        '40px 44px 0',
      ),
      offer({
        tag: 'New to the practice&nbsp;&middot; the 12-week course, 20% off',
        head: `Learn to hear what ${paleEm('your body is saying.')}`,
        body: 'Somatic Vocal Healing is giving voice to what you feel: not singing, not words, one honest tone, the sound of what is there. In twelve weeks you learn to use it on your own, for the rest of your life: six classes and six deepening classes with manuals, and a live Q&amp;A every week with the others on the course. Start on any day; the materials stay yours. As thanks for the solstice, this link takes 20% off.',
        href: twelve(k, 'offer'),
        cta: 'See the 12-week course',
        note: 'The 20% is in the link: your price shows on the page.',
      }),
      offer({
        tag: 'Already know the practice&nbsp;&middot; the live pass',
        head: `Come back ${paleEm('every month.')}`,
        body: 'A live Q&amp;A every week, a deepening session like Monday&rsquo;s every month, and Karen Evans&rsquo; new Saturday Sangha, for 1, 3, 6 or 12 months, or a monthly you can stop at any time. It is what CEEE becomes from January.',
        href: pass(k, 'offer'),
        cta: 'Choose your pass',
        note: 'Your address is in the link, so the page shows your own dates.',
      }),
      indiaPanel(k, 'Vandana, who sang the mantra with us, is taking a small circle to India in February.'),
      signoff(''),
    ],
    text: (k) => `${HELLO}

On Monday you were one of more than 180 people in one circle, on the longest night, from all over the world. Many of you sounded with us for the first time. Thank you for coming, for sounding, and for staying with what came up.

If you want to go back to it, or hear the mantra again: the replay is in the Songdance app, on the same page where you pressed Join.


WHAT WE HELD TOGETHER

${HELD_TEXT}

The mantra we sang: ${MANTRA_TEXT}

Watch the replay:
${REPLAY}


THE CIRCLE GOES ON

What you felt on Monday, sounding with so many others, is what our circle is made of, every month. This work was never meant to be done alone: hearing someone else\u2019s tone and finding your own in it, being witnessed and witnessing.

Here are two ways to stay in it.

NEW TO THE PRACTICE: THE 12-WEEK COURSE, 20% OFF

Somatic Vocal Healing is giving voice to what you feel: not singing, not words, one honest tone, the sound of what is there. In twelve weeks you learn to use it on your own, for the rest of your life: six classes and six deepening classes with manuals, and a live Q&A every week with the others on the course. Start on any day; the materials stay yours. As thanks for the solstice, this link takes 20% off:
${twelveText(k)}

ALREADY KNOW THE PRACTICE: THE LIVE PASS

A live Q&A every week, a deepening session like Monday\u2019s every month, and Karen Evans\u2019 new Saturday Sangha, for 1, 3, 6 or 12 months, or a monthly you can stop at any time. It is what CEEE becomes from January:
${passText(k)}

${indiaPanelText(k, 'Vandana, who sang the mantra with us, is taking a small circle to India in February.')}

With love,
Jacob

${TEXT_FOOT}`,
  },
];

const meta = [];
for (const e of emails) {
  const html = page(e.subject, e.preheader, e.rows(e.key));
  const text = e.text(e.key);
  writeFileSync(join(here, `${e.key}.html`), html);
  writeFileSync(join(here, `${e.key}.txt`), text);
  meta.push({ key: e.key, name: e.name, subject: e.subject, preheader: e.preheader });
}
writeFileSync(join(here, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
console.log(emails.map((e) => `${e.key}: ${e.subject}`).join('\n'));
