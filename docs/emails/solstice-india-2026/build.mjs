// December 2026: the India retreat (Sacred Remembrance) and the solstice
// deepening session (CEEE of 21 December 2026, opened to the whole list once).
//
//   node docs/emails/solstice-india-2026/build.mjs
//
// writes <key>.html (the broadcast body, format "html") and <key>.txt (its
// plain-text part) next to this file. The drafts on songdance.co are saved from
// those files (Claude's broadcast_save), so change the words HERE, run it, and
// save the draft again. Same look as the Forgiveness run-up emails
// (docs/emails/forgiveness-runup/build.mjs). Copy book laws apply to every
// string (docs/svh-copy-book.md): mantra is sung and sounding is a different
// door (chapters 6 and 43); sounding is one tone, never "singing".
//
// Five emails:
//   1-india          Fri 18 Dec  everyone: the retreat, with a smaller invitation to Monday
//   2a-open-door     Sat 19 Dec  everyone who has no deepening sessions: free, this once
//   2b-members       Sat 19 Dec  whoever has the deepening sessions now: the last one of the year
//   2c-ceee-2025     Sat 19 Dec  CEEE 2025 who did not go on in 2026: join again
//   3-few-hours      Mon 21 Dec, 15:00 Brussels  everyone: we begin in a few hours
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const F = 'font-family:Figtree,Helvetica,Arial,sans-serif;';
const S = 'font-family:Spectral,Georgia,serif;';
const C = "font-family:'Cormorant Garamond',Georgia,serif;font-style:italic;";

// ---- where the links go ----
const utm = (key, where) => `utm_source=broadcast&amp;utm_medium=email&amp;utm_campaign=solstice_india_2026&amp;utm_content=${key}_${where}`;
const utmText = (key) => `utm_source=broadcast&utm_medium=email&utm_campaign=solstice_india_2026&utm_content=${key}_text`;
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

// ---- what Monday holds: the same four parts in every email about it ----
const MONDAY = [
  [
    'i',
    'Mantra in its original form',
    'Vandana Sharma is from India, and sound is her profession. She brings a mantra the way it is sung there: the words, how they are said, what they name.',
  ],
  [
    'ii',
    'And in our own language',
    'Then we sing in English, so we understand the meaning. The same devotion, in words that need no translation.',
  ],
  [
    'iii',
    'One mantra, with Somatic Vocal Healing',
    'A mantra connects you with what its words name. Sounding asks something else: what is here, in you, when you sing them? We take one mantra and sound what it stirs. Not singing. One tone, the tone of what is here.',
  ],
  [
    'iv',
    'The solstice',
    'The year turns on Monday. We keep time to look back, and to set an intention for what comes.',
  ],
];
const MONDAY_TEXT = `1. Mantra in its original form
Vandana Sharma is from India, and sound is her profession. She brings a mantra the way it is sung there: the words, how they are said, what they name.

2. And in our own language
Then we sing in English, so we understand the meaning. The same devotion, in words that need no translation.

3. One mantra, with Somatic Vocal Healing
A mantra connects you with what its words name. Sounding asks something else: what is here, in you, when you sing them? We take one mantra and sound what it stirs. Not singing. One tone, the tone of what is here.

4. The solstice
The year turns on Monday. We keep time to look back, and to set an intention for what comes.`;
const WHEN_TEXT = `Monday 21 December 2026, two hours, on Zoom.
${CITIES_TEXT}`;
const HOW_TEXT = 'The session is in the Songdance app, on the web or on your phone. Sign in with your email address (no account yet? This makes one, free), say you are coming, and the Join button appears on that page fifteen minutes before we start.';
// The painted header of the solstice emails (Jacob, 18 Dec 2026: a graphic in the new painted
// style instead of the candle, with mantra and its Devanagari in it). Made with Gemini 3 Pro
// Image, the word set with Tiro Devanagari Sanskrit and baked in; three versions lie in
// public/email/solstice-2026/ (mantra-sun, mantra-circles, mantra-paper). 1200 x 520.
const HEADER = 'https://songdance.co/email/solstice-2026/mantra-sun.jpg';
const HEADER_ALT = 'Mantra, मन्त्र: a painted sun of sound circles rising on a plum night';
const painted = (href) =>
  `<tr><td style="padding:0;"><a href="${href}" style="display:block;"><img src="${HEADER}" width="600" alt="${HEADER_ALT}" style="display:block;width:100%;height:auto;background-color:#3F2140;"></a></td></tr>`;

// =====================================================================
const emails = [
  // ------------------------------------------------------------ 1 india
  {
    key: '1-india',
    name: 'India retreat · Sacred Remembrance · everyone (18 Dec), with the solstice session',
    subject: 'The motherland of sound',
    preheader: 'Seven days in Rishikesh with Vandana Sharma, 23 February to 1 March 2027. Fourteen places.',
    rows: (k) => [
      hero(`${IMG}ganga-dusk.webp`, 'The Ganga at dusk, seen from a terrace above Rishikesh', india(k, 'hero'), 'center 30%', 340),
      row(
        eyebrow('Sacred Remembrance&nbsp;&middot; Rishikesh, India') +
          h1(`A journey to the<br>${em('motherland of sound.')}`) +
          p(HELLO) +
          p('I have always felt that India is the motherland of sound. The mantras we sing in our circles in the West come from there: from temples, from riverbanks, from people who have chanted them every day of their lives.') +
          p(`So this time Songdance goes to the source. From ${b('23&nbsp;February to 1&nbsp;March 2027')}, a small circle of fourteen travels to Rishikesh, where the Ganga comes down out of the Himalaya.`) +
          p('Seven days in two places. First a house on the river that is ours alone. Then the quiet of a living ashram.', true),
        '46px 44px 8px',
      ),
      row(
        h2(`River, temple, ${em('ashram.')}`) +
          marked([
            ['i', 'A Ganga Aarti of our own', 'The fire offering to the river at dusk, held for our circle alone on the river steps of the house, with its own priest.'],
            ['ii', 'Mantra at the source', 'A grounding chant on the first evening, kirtan through the week, and the Purnamadah mantra to close the circle.'],
            ['iii', 'Sounding by the river', 'Sounding is not singing. One tone, the tone of what is here, with the Ganga moving past.'],
            ['iv', 'Three days of ashram life', 'Prayer, pranayama, meditation, meals in silence, karma yoga and philosophy at Swami Rama Sadhaka Grama.'],
          ]),
        '40px 44px 0',
      ),
      night(`Transformation is<br>${warm('remembrance.')}`, 'Vandana Sharma'),
      row(
        person(
          `${IMG}vandana-bowl.webp`,
          'Vandana Sharma, seated among singing bowls',
          'Vandana Sharma',
          'Vandana is from India and lives in Northeast Florida, where she founded The Resonant Collective: kirtan, Nada Yoga, mantra and story circles. She is training in Somatic Vocal Healing with me, and this journey is her own: the places, the people who receive us, the order of the days. She holds it together with Selestine Overholser.',
        ),
        '40px 44px 0',
      ),
      offer({
        tag: 'Sacred Remembrance&nbsp;&middot; 23&nbsp;Feb &ndash; 1&nbsp;March 2027',
        head: `Fourteen places,<br>${paleEm('two sharing a room.')}`,
        body: 'Six nights in Rishikesh: three at Sri Bhagvatam on the Ganga, three at the ashram. From $2,222 per person, in US dollars. A 15% deposit reserves your place. Registration closes on 11&nbsp;January 2027.',
        href: india(k, 'cta'),
        cta: 'See the journey',
        note: 'The page shows the rooms, the days, and what is and is not included.',
      }),
      panel({
        tag: 'This Monday&nbsp;&middot; the solstice&nbsp;&middot; free',
        lyric: 'A first taste, before India.',
        body: `On ${DAY}, Vandana joins CEEE, our monthly deepening session (the letters stand for Continued Exploration, Education and Exchange). She brings mantra in its original form, we sing it in English too so we understand the meaning, and then we take one mantra into Somatic Vocal Healing: what does it stir in you, and what is the sound of that? With time to set an intention for the year ahead.<br><br>These sessions are meant for our students, and I have never opened them to people outside the courses. This once, everyone on this list is welcome, as my end-of-year gift to you. Two hours on Zoom, at ${CITIES_LINE}.`,
        href: SESSION,
        cta: 'Join us on Monday',
      }),
      signoff(`Questions about the journey? Write to ${a('mailto:info@songdance.co', 'info@songdance.co')}.`),
    ],
    text: () => `${HELLO}

I have always felt that India is the motherland of sound. The mantras we sing in our circles in the West come from there: from temples, from riverbanks, from people who have chanted them every day of their lives.

So this time Songdance goes to the source. From 23 February to 1 March 2027, a small circle of fourteen travels to Rishikesh, where the Ganga comes down out of the Himalaya.

Seven days in two places. First a house on the river that is ours alone. Then the quiet of a living ashram.


RIVER, TEMPLE, ASHRAM

A Ganga Aarti of our own
The fire offering to the river at dusk, held for our circle alone on the river steps of the house, with its own priest.

Mantra at the source
A grounding chant on the first evening, kirtan through the week, and the Purnamadah mantra to close the circle.

Sounding by the river
Sounding is not singing. One tone, the tone of what is here, with the Ganga moving past.

Three days of ashram life
Prayer, pranayama, meditation, meals in silence, karma yoga and philosophy at Swami Rama Sadhaka Grama.

"Transformation is remembrance." (Vandana Sharma)


YOUR GUIDE: VANDANA SHARMA

Vandana is from India and lives in Northeast Florida, where she founded The Resonant Collective: kirtan, Nada Yoga, mantra and story circles. She is training in Somatic Vocal Healing with me, and this journey is her own: the places, the people who receive us, the order of the days. She holds it together with Selestine Overholser.


SACRED REMEMBRANCE, 23 FEBRUARY TO 1 MARCH 2027

Fourteen places, two sharing a room. Six nights in Rishikesh: three at Sri Bhagvatam on the Ganga, three at the ashram. From $2,222 per person, in US dollars. A 15% deposit reserves your place. Registration closes on 11 January 2027.

See the journey:
${INDIA}?${utmText('1-india')}


THIS MONDAY, THE SOLSTICE, FREE: A FIRST TASTE BEFORE INDIA

On Monday 21 December, Vandana joins CEEE, our monthly deepening session (the letters stand for Continued Exploration, Education and Exchange). She brings mantra in its original form, we sing it in English too so we understand the meaning, and then we take one mantra into Somatic Vocal Healing: what does it stir in you, and what is the sound of that? With time to set an intention for the year ahead.

These sessions are meant for our students, and I have never opened them to people outside the courses. This once, everyone on this list is welcome, as my end-of-year gift to you. Two hours on Zoom, at ${CITIES_TEXT}.

Join us on Monday:
${SESSION}

With love,
Jacob

P.S. Questions about the journey? Write to info@songdance.co.

${TEXT_FOOT}`,
  },

  // ------------------------------------------------------- 2a open door
  {
    key: '2a-open-door',
    name: 'Solstice session · invitation · everyone without deepening sessions (19 Dec)',
    subject: 'On Monday, the door is open',
    preheader: 'Our monthly deepening session is meant for students. On the solstice, everyone on this list is welcome, free: my end-of-year gift to you.',
    rows: (k) => [
      painted(SESSION),
      row(
        eyebrow(`${DAY}&nbsp;&middot; the solstice`) +
          h1(`On Monday,<br>${em('the door is open.')}`) +
          p(HELLO) +
          p('Once a month, the students of Somatic Vocal Healing meet for two hours and go deeper into one theme. We call it CEEE: Continued Exploration, Education and Exchange. It is meant for our students, and I have never opened it to people outside the courses.') +
          p(`This Monday I do. It is the solstice, it is the last session of the year, and I have invited a guest. So this once, ${b('everyone on this list is welcome')}, as my end-of-year gift to you.`, true),
        '46px 44px 8px',
      ),
      row(h2(`What we will do ${em('together.')}`) + marked(MONDAY), '40px 44px 0'),
      night(`First the mantra.<br>${warm('Then the sound of what it stirs.')}`),
      row(label('The hour where you are', 12) + clocks(), '36px 44px 0'),
      offer({
        tag: `${DAY}&nbsp;&middot; free`,
        head: `Two hours, ${paleEm('on the solstice.')}`,
        body: 'On Zoom, with Vandana Sharma and me. You do not need any experience with sounding or with mantra. Your microphone can stay off, and nobody has to share.',
        href: SESSION,
        cta: 'Save my place',
        note: HOW,
      }),
      signoff(`Vandana also holds our journey to India in February: seven days in Rishikesh, on the Ganga and in an ashram. ${a(india(k, 'ps'), 'Sacred Remembrance, 23 February to 1 March 2027')}.`),
    ],
    text: (k) => `${HELLO}

Once a month, the students of Somatic Vocal Healing meet for two hours and go deeper into one theme. We call it CEEE: Continued Exploration, Education and Exchange. It is meant for our students, and I have never opened it to people outside the courses.

This Monday I do. It is the solstice, it is the last session of the year, and I have invited a guest. So this once, everyone on this list is welcome, as my end-of-year gift to you.


WHAT WE WILL DO TOGETHER

${MONDAY_TEXT}

First the mantra. Then the sound of what it stirs.


WHEN

${WHEN_TEXT}

With Vandana Sharma and me. You do not need any experience with sounding or with mantra. Your microphone can stay off, and nobody has to share.

Save my place:
${SESSION}

${HOW_TEXT}

With love,
Jacob

P.S. Vandana also holds our journey to India in February: seven days in Rishikesh, on the Ganga and in an ashram. Sacred Remembrance, 23 February to 1 March 2027:
${INDIA}?${utmText(k)}

${TEXT_FOOT}`,
  },

  // --------------------------------------------------------- 2b members
  {
    key: '2b-members',
    name: 'Solstice session · invitation · whoever has the deepening sessions now (19 Dec)',
    subject: 'Monday: the last deepening session of the year',
    preheader: 'On the solstice, with Vandana Sharma and mantra. And this once, with guests.',
    rows: (k) => [
      painted(SESSION),
      row(
        eyebrow(`CEEE&nbsp;&middot; ${DAY}`) +
          h1(`The last one of the year.<br>${em('It will be a good one.')}`) +
          p(HELLO) +
          p(`On ${DAY} we meet for the last deepening session of 2026. It falls on the solstice, and I have invited a guest: Vandana Sharma, who is from India and brings mantra the way it is sung there.`, true),
        '46px 44px 8px',
      ),
      row(h2(`What we will do ${em('together.')}`) + marked(MONDAY), '40px 44px 0'),
      night(`First the mantra.<br>${warm('Then the sound of what it stirs.')}`),
      row(
        p(`One more thing. These sessions are yours, and I have never opened them to people outside the courses. This once I do, as an end-of-year gift: everyone on our newsletter is invited on Monday. So the circle will be wider than usual, with people who are sounding with us for the first time.`) +
          label('The hour where you are', 12) +
          clocks(),
        '36px 44px 0',
      ),
      offer({
        tag: `${DAY}&nbsp;&middot; two hours on Zoom`,
        head: `Come and close ${paleEm('the year with us.')}`,
        body: 'It is on your calendar in the app, as always. Say you are coming and the Join button is there fifteen minutes before we start.',
        href: SESSION,
        cta: 'Open the session',
        note: '',
      }),
      signoff(`Vandana also holds our journey to India in February: seven days in Rishikesh, on the Ganga and in an ashram. ${a(india(k, 'ps'), 'Sacred Remembrance, 23 February to 1 March 2027')}.`),
    ],
    text: (k) => `${HELLO}

On Monday 21 December we meet for the last deepening session of 2026. It falls on the solstice, and I have invited a guest: Vandana Sharma, who is from India and brings mantra the way it is sung there.


WHAT WE WILL DO TOGETHER

${MONDAY_TEXT}

First the mantra. Then the sound of what it stirs.

One more thing. These sessions are yours, and I have never opened them to people outside the courses. This once I do, as an end-of-year gift: everyone on our newsletter is invited on Monday. So the circle will be wider than usual, with people who are sounding with us for the first time.


WHEN

${WHEN_TEXT}

It is on your calendar in the app, as always. Say you are coming and the Join button is there fifteen minutes before we start.

Open the session:
${SESSION}

With love,
Jacob

P.S. Vandana also holds our journey to India in February: seven days in Rishikesh, on the Ganga and in an ashram. Sacred Remembrance, 23 February to 1 March 2027:
${INDIA}?${utmText(k)}

${TEXT_FOOT}`,
  },

  // ------------------------------------------------------- 2c ceee 2025
  {
    key: '2c-ceee-2025',
    name: 'Solstice session · invitation · CEEE 2025, not in CEEE 2026 (19 Dec)',
    subject: 'Join again. Sound again.',
    preheader: 'Monday\u2019s deepening session is open to you, free. On the solstice, with mantra.',
    rows: (k) => [
      painted(SESSION),
      row(
        eyebrow('For the CEEE 2025 circle') +
          h1(`Join again. Sound again.<br>${em('Dive again.')}`) +
          p(HELLO) +
          p('You were part of CEEE in 2025. You know what two hours in that circle can be.') +
          p(`On ${DAY}, the last deepening session of this year falls on the solstice, and I am opening it, as my end-of-year gift to you. No pass, nothing to pay. I would love to have you in the circle again.`, true),
        '46px 44px 8px',
      ),
      row(h2(`What we will do ${em('together.')}`) + marked(MONDAY), '40px 44px 0'),
      night(`First the mantra.<br>${warm('Then the sound of what it stirs.')}`),
      row(label('The hour where you are', 12) + clocks(), '36px 44px 0'),
      offer({
        tag: `${DAY}&nbsp;&middot; free`,
        head: `Two hours, ${paleEm('on the solstice.')}`,
        body: 'On Zoom, with Vandana Sharma and me.',
        href: SESSION,
        cta: 'Save my place',
        note: 'The session is in the Songdance app, on the web or on your phone. Sign in with the email address you know us by, say you are coming, and the Join button appears on that page fifteen minutes before we start.',
      }),
      signoff(`If Monday makes you want more of this in 2027: ${a(pass(k, 'ps'), 'the live pass')} opens every deepening session and every Q&amp;A, for a month or for the whole year.`),
    ],
    text: (k) => `${HELLO}

You were part of CEEE in 2025. You know what two hours in that circle can be.

On Monday 21 December, the last deepening session of this year falls on the solstice, and I am opening it, as my end-of-year gift to you. No pass, nothing to pay. I would love to have you in the circle again.


WHAT WE WILL DO TOGETHER

${MONDAY_TEXT}

First the mantra. Then the sound of what it stirs.


WHEN

${WHEN_TEXT}

With Vandana Sharma and me.

Save my place:
${SESSION}

The session is in the Songdance app, on the web or on your phone. Sign in with the email address you know us by, say you are coming, and the Join button appears on that page fifteen minutes before we start.

With love,
Jacob

P.S. If Monday makes you want more of this in 2027: the live pass opens every deepening session and every Q&A, for a month or for the whole year.
${PASS}?${utmText(k)}&{{prefill}}

${TEXT_FOOT}`,
  },

  // ------------------------------------------------------- 3 few hours
  {
    key: '3-few-hours',
    name: 'Solstice session · a few hours before · everyone (21 Dec, 15:00 Brussels)',
    subject: 'We begin in a few hours',
    preheader: 'The solstice session: 19:00 Brussels time, free, open to everyone this once. Here is how to get in.',
    rows: () => [
      painted(SESSION),
      row(
        eyebrow('Today&nbsp;&middot; the solstice') +
          h1(`We begin<br>${em('in a few hours.')}`) +
          p(HELLO) +
          p(`Today the year turns, and in a few hours we meet: two hours of mantra and sounding with Vandana Sharma and me. It is CEEE (Continued Exploration, Education and Exchange), our monthly deepening session, and this once it is ${b('open to everyone on this list')}, as my end-of-year gift to you.`) +
          label('The hour where you are', 12) +
          clocks(),
        '46px 44px 0',
      ),
      row(
        h2(`How to ${em('get in.')}`) +
          marked([
            ['1', 'Open the session', `It is in the Songdance app, on the web or on your phone. ${a(SESSION, 'This link opens it')}.`],
            ['2', 'Sign in with your email address', 'A code arrives in your inbox. No account yet? This makes one, free. A student finds the session on the calendar as always.'],
            ['3', 'Press Join', 'The button appears on that page fifteen minutes before we start. You can also find the session under Events.'],
          ]),
        '40px 44px 0',
      ),
      row(
        p(`${b('What we will do.')} Vandana brings a mantra in its original form, we sing in English too so we understand the meaning, and then we take one mantra into Somatic Vocal Healing: the sound of what it stirs in you. We close with time to set an intention for the year ahead.`) +
          p(`${b('What to bring.')} A place where you can make sound, something to write with, and a candle if you like. Your microphone can stay off, and nobody has to share.`, true),
        '32px 44px 0',
      ),
      row(button(SESSION, 'Open the session', true), '30px 44px 0'),
      signoff('', 'See you in a few hours,'),
    ],
    text: () => `${HELLO}

Today the year turns, and in a few hours we meet: two hours of mantra and sounding with Vandana Sharma and me. It is CEEE (Continued Exploration, Education and Exchange), our monthly deepening session, and this once it is open to everyone on this list, as my end-of-year gift to you.

${CITIES_TEXT}


HOW TO GET IN

1. Open the session. It is in the Songdance app, on the web or on your phone:
${SESSION}

2. Sign in with your email address. A code arrives in your inbox. No account yet? This makes one, free. A student finds the session on the calendar as always.

3. Press Join. The button appears on that page fifteen minutes before we start. You can also find the session under Events.

What we will do. Vandana brings a mantra in its original form, we sing in English too so we understand the meaning, and then we take one mantra into Somatic Vocal Healing: the sound of what it stirs in you. We close with time to set an intention for the year ahead.

What to bring. A place where you can make sound, something to write with, and a candle if you like. Your microphone can stay off, and nobody has to share.

See you in a few hours,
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
  meta.push({ key: e.key, name: e.name, subject: e.subject, preheader: e.preheader.replace(/&rsquo;/g, '\u2019').replace(/&nbsp;/g, ' ') });
}
writeFileSync(join(here, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
console.log(emails.map((e) => `${e.key}: ${e.subject}`).join('\n'));
