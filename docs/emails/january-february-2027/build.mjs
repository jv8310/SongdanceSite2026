// January and February 2027: one general letter with what is coming. Jacob, 30 Dec 2026:
// "maybe we should prepare a general email with what's to come in January and Feb? Sangha /
// Forgiveness course self paced / Live passes / Indian (deadline approaching)".
//
//   node docs/emails/january-february-2027/build.mjs
//
// writes january-february.html (the broadcast body, format "html") and .txt (its plain-text
// part). The draft on songdance.co is saved from those files (Claude's broadcast_save), so
// change the words HERE, run it, and save the draft again. Blocks as
// docs/emails/solstice-replay-2026/build.mjs; the header is colour and live text, no picture.
// It goes to the whole list, so it also has to read right for students, pass holders and the
// Forgiveness participants of December. Copy book laws apply (docs/svh-copy-book.md).
// Gmail ignores aspect-ratio and object-fit: every picture file here has the shape it shows.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const F = 'font-family:Figtree,Helvetica,Arial,sans-serif;';
const S = 'font-family:Spectral,Georgia,serif;';
const C = "font-family:'Cormorant Garamond',Georgia,serif;font-style:italic;";
const HELLO = 'Hello {{ subscriber.first_name | default: "there" }},';

// ---- where the links go ----
const SITE = 'https://songdance.co';
const link = (path, where, { prefill = true, hash = '' } = {}) => ({
  html: `${SITE}${path}?utm_source=broadcast&amp;utm_medium=email&amp;utm_campaign=january_february_2027&amp;utm_content=${where}${prefill ? '&amp;{{prefill}}' : ''}${hash}`,
  text: `${SITE}${path}?utm_source=broadcast&utm_medium=email&utm_campaign=january_february_2027&utm_content=${where}_text${prefill ? '&{{prefill}}' : ''}${hash}`,
});
const INDIA = link('/retreats/sacred-remembrance', 'india', { prefill: false });
const SANGHA = link('/sangha', 'sangha');
const FORGIVE = link('/courses/forgiveness', 'forgiveness', { hash: '#register' });
const PASS = link('/courses/live-pass', 'live_pass');
const WORKSHOP = link('/workshop', 'workshop');

// ---- blocks (each returns one <tr>, or html for inside a row) ----
const em = (t) => `<em style="${C}font-weight:500;font-size:1.05em;color:#C9603A;">${t}</em>`;
const paleEm = (t) => `<em style="${C}font-weight:500;font-size:1.05em;color:#F2DCC9;">${t}</em>`;
const b = (t) => `<strong style="font-weight:600;">${t}</strong>`;
const row = (inner, pad = '0 44px') => `<tr><td class="pad" style="padding:${pad};">${inner}</td></tr>`;
const eyebrow = (t) =>
  `<p style="margin:0 0 22px;${F}font-size:11px;letter-spacing:2.5px;color:#A14826;font-weight:600;text-transform:uppercase;"><span style="display:inline-block;width:26px;height:1px;background-color:#A14826;vertical-align:middle;margin-right:12px;"></span>${t}</p>`;
const h1 = (t) => `<h1 class="h1" style="${S}font-weight:400;font-size:44px;line-height:1.1;color:#2A1B2A;margin:0 0 28px;">${t}</h1>`;
const h2 = (t) => `<h2 class="h2" style="${S}font-weight:400;font-size:30px;line-height:1.2;color:#2A1B2A;margin:0 0 20px;">${t}</h2>`;
const p = (t, last = false) => `<p style="${F}font-size:16px;line-height:1.7;color:#2A1B2A;margin:0 0 ${last ? 0 : 16}px;">${t}</p>`;
const label = (t, mb = 6) => `<p style="margin:0 0 ${mb}px;${F}font-size:11px;letter-spacing:2.5px;color:#A14826;font-weight:600;text-transform:uppercase;">${t}</p>`;
const button = (href, t, dark = false) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0;"><tr><td style="background-color:${dark ? '#4A2540' : '#F4ECDF'};border-radius:32px;"><a href="${href}" style="display:inline-block;${F}font-size:15px;font-weight:600;letter-spacing:0.3px;color:${dark ? '#F4ECDF' : '#4A2540'};padding:16px 34px;text-decoration:none;">${t} &rarr;</a></td></tr></table>`;
const banner = (eyebrowText, lead, italic) =>
  `<tr><td class="ban" bgcolor="#4A2540" style="padding:46px 44px 50px;background-color:#4A2540;background-image:radial-gradient(ellipse at 88% 0%,rgba(201,96,58,0.92) 0%,rgba(201,96,58,0.38) 34%,rgba(201,96,58,0) 66%),radial-gradient(ellipse at 0% 100%,rgba(26,16,24,0.96) 0%,rgba(26,16,24,0) 62%),linear-gradient(135deg,#2A1B2A 0%,#4A2540 52%,#7A3550 100%);"><img src="https://songdance.co/brand/symbol-orange.png" width="38" height="38" alt="" style="width:38px;height:38px;margin:0 0 30px;"><p style="margin:0 0 20px;${F}font-size:11px;letter-spacing:2.5px;color:#EBC9B5;font-weight:600;text-transform:uppercase;"><span style="display:inline-block;width:26px;height:1px;background-color:#EBC9B5;vertical-align:middle;margin-right:12px;"></span>${eyebrowText}</p><h1 class="h1" style="${S}font-weight:400;font-size:44px;line-height:1.1;color:#F4ECDF;margin:0;">${lead}<br>${paleEm(italic)}</h1></td></tr>`;
// The dates at a glance: [day, what, a small line under it].
const dates = (items) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid #E2D5C1;">${items
    .map(
      ([day, title, sub]) =>
        `<tr><td class="day" style="width:112px;padding:14px 10px 15px 0;border-top:1px solid #E2D5C1;vertical-align:top;${C}font-weight:500;font-size:26px;line-height:1.1;color:#C9603A;">${day}</td><td style="padding:14px 0 15px;border-top:1px solid #E2D5C1;vertical-align:top;"><p style="${S}font-size:19px;line-height:1.35;color:#2A1B2A;margin:0;">${title}</p><p style="${F}font-size:14px;line-height:1.6;color:#6A5868;margin:3px 0 0;">${sub}</p></td></tr>`,
    )
    .join('')}</table>`;
// A picture across the column; the file itself has the shape shown.
const picture = (src, alt, href, pad = '44px 44px 0') =>
  row(`<a href="${href}" style="display:block;"><img src="${SITE}${src}" width="512" alt="${alt}" style="display:block;width:100%;height:auto;border-radius:4px;background-color:#EADFCB;"></a>`, pad);
const small = (t) => `<p style="${F}font-size:14px;line-height:1.65;color:#6A5868;margin:18px 0 0;">${t}</p>`;
const offer = ({ tag, head, body, href, cta, note }) =>
  `<tr><td class="pad" style="padding:36px 44px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#4A2540;border-radius:4px;"><tr><td class="pad" style="padding:40px 38px 38px;"><p style="margin:0 0 16px;${F}font-size:11px;letter-spacing:2.5px;color:#E7C9B8;font-weight:600;text-transform:uppercase;">${tag}</p><h2 class="offer-h" style="${S}font-weight:400;font-size:32px;line-height:1.18;color:#F4ECDF;margin:0 0 20px;">${head}</h2><p style="${F}font-size:16px;line-height:1.7;color:#EADFCB;margin:0 0 28px;">${body}</p>${button(href, cta)}${note ? `<p style="${F}font-size:13px;line-height:1.6;color:#C9B4C3;margin:14px 0 0;">${note}</p>` : ''}</td></tr></table></td></tr>`;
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
.ban{padding:38px 26px 42px!important;}
.day{width:78px!important;font-size:23px!important;}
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


// ---- the India panel: one large picture, three small ones (Jacob, 22 Dec 2026) ----
const R = '/images/sacred-remembrance/';
const indiaPic = (file, alt, w, radius = '') =>
  `<a href="${INDIA.html}" style="display:block;"><img src="${SITE}${R}${file}" width="${w}" alt="${alt}" style="display:block;width:100%;height:auto;background-color:#EADFCB;${radius}"></a>`;
const INDIA_SMALL = [
  ['aarti-flame.webp', 'An aarti lamp held out over the Ganga'],
  ['vandana-harmonium-3x4.webp', 'Vandana Sharma at the harmonium'],
  ['flower-bowl.webp', 'A bowl of marigolds on a terrace above the Ganga'],
];
const indiaPanel = row(
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#FAF5EA;border:1px solid #E2D5C1;border-radius:4px;"><tr><td style="padding:0;">${indiaPic('bhagvatam-house.webp', 'The house in Rishikesh where the group stays', 510, 'border-radius:4px 4px 0 0;')}</td></tr><tr><td style="padding:6px 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;"><tr>${INDIA_SMALL.map(
    ([f, alt], i) => `<td width="33%" style="width:33.33%;vertical-align:top;padding:0 ${[4, 2, 0][i]}px 0 ${[0, 2, 4][i]}px;">${indiaPic(f, alt, 166)}</td>`,
  ).join('')}</tr></table></td></tr><tr><td style="padding:30px 28px 32px;">${label('Registration closes on Monday 11&nbsp;January', 10)}<h2 class="india-h" style="${S}font-weight:400;font-size:46px;line-height:1.08;color:#2A1B2A;margin:0 0 10px;">${em('India')} Retreat</h2><p style="${S}font-size:20px;line-height:1.35;color:#2A1B2A;margin:0 0 16px;">Rishikesh, 23&nbsp;February &ndash; 1&nbsp;March&nbsp;2027</p><p style="${F}font-size:15px;line-height:1.7;color:#4A3848;margin:0 0 14px;">Vandana Sharma, who brought us the mantra at the solstice, is taking a small group to the place that mantra comes from, together with Selestine Overholser. Seven days: a house on the Ganga that is yours alone, a Ganga Aarti of your own, then three days in a living ashram.</p><p style="${F}font-size:15px;line-height:1.7;color:#4A3848;margin:0 0 24px;">There are fourteen places, from $2,222 per person in a shared room. If India has been calling you, this is the week to decide.</p>${button(INDIA.html, 'See the India retreat', true)}</td></tr></table>`,
  '30px 44px 0',
);

// ---- the letter ----
const NAME = 'January and February 2027: what is coming';
const SUBJECT = 'What&rsquo;s coming in January and February'.replace('&rsquo;', '\u2019');
const PREHEADER = 'A monthly circle with Karen, India (book by 11 January), forgiveness at your own pace, and a live Q&amp;A every week.';

const rows = [
  banner('January and February 2027', 'What&rsquo;s coming', 'in the new year.'),
  row(
    p(HELLO) +
      p('Happy new year. I hope you had some quiet days, and that there was a little sound in them.') +
      p('Here is what we are doing in January and February: a monthly gathering with Karen Evans, a journey to India, a course on forgiveness that you can begin on any day, and live sessions every week.') +
      p(`One of them can&rsquo;t wait. ${b('Registration for India closes on Monday 11&nbsp;January.')}`, true),
    '40px 44px 0',
  ),
  row(
    label('At a glance', 14) +
      dates([
        ['11 Jan', 'Last day to register for India', 'The retreat itself: 23&nbsp;February to 1&nbsp;March, in Rishikesh'],
        ['16 Jan', 'Saturday Sangha with Karen Evans', '18:00&nbsp;Brussels, 17:00&nbsp;London, 12:00&nbsp;noon&nbsp;New&nbsp;York, 9:00&nbsp;AM&nbsp;Los&nbsp;Angeles'],
        ['13 Feb', 'Saturday Sangha with Karen Evans', 'At the same hours'],
        ['Any day', 'The Forgiveness Course', 'Four recorded classes, at your own pace'],
        ['Weekly', 'A live Q&amp;A on Zoom', 'With the live pass, or inside your course'],
      ]),
    '34px 44px 0',
  ),
  indiaPanel,
  picture('/images/sound-art/gathering-circle-card.jpg', 'A drawing of seven people sitting together in a circle, with tea and a notebook', SANGHA.html),
  row(
    label('Saturday 16&nbsp;January and Saturday 13&nbsp;February', 10) +
      h2(`Saturday ${em('Sangha')}`) +
      p('New this year. Once a month, Karen Evans gathers our community on Zoom for 75 minutes of exploration, expression and discovery. Every gathering opens a different doorway.') +
      p('Come as you are. There is no right answer and no performance, and you don&rsquo;t need to have it all figured out. If you have never made a sound on purpose, this is a fine place to begin. You can also come and mostly listen.') +
      p(`A ticket for one gathering is &euro;20 / $25. Is your 12-week or certification course running now? Then you pay half. ${b('Every live pass includes it.')}`) +
      `<div style="height:10px;line-height:10px;">&nbsp;</div>${button(SANGHA.html, 'Choose your Saturday', true)}`,
    '28px 44px 0',
  ),
  picture('/email/forgiveness-sunflowers.jpg', 'Sunflowers in the last light of the day', FORGIVE.html, '52px 44px 0'),
  row(
    label('Now self-paced', 10) +
      h2(`The Forgiveness ${em('Course')}`) +
      p('You can decide to forgive someone. And then, at three in the morning, it is back. The mind says forgiven, the body says not yet.') +
      p('In December, Daniela Hess and I held four classes about that &ldquo;not yet&rdquo;. We forgive with the body, through the voice: one honest tone, the sound of what is still there. Nobody has to pretend it was fine.') +
      p('The four classes are recorded now, with their notes, practices and music. You begin when you want, and you keep them. &euro;119 / $119, once.') +
      `<div style="height:10px;line-height:10px;">&nbsp;</div>${button(FORGIVE.html, 'Start the course', true)}` +
      small('Were you with us in December? Then it is already in your Library in the Songdance app.'),
    '28px 44px 0',
  ),
  offer({
    tag: 'The live pass',
    head: `Sound with us, ${paleEm('every week.')}`,
    body: 'A live Q&amp;A every week, with me or with Karen. A deepening session every month, two hours on one theme. And every Saturday Sangha.<br><br>Take it for 1, 3, 6 or 12 months, from &euro;52 / $52, or month by month and stop whenever you like. It is for you if you know the practice and want to keep sounding in company. If your course still gives you live sessions, your pass begins on the day they end.',
    href: PASS.html,
    cta: 'See the live pass',
  }),
  signoff(
    `New to all of this? The simplest way in is our live workshop: 70 minutes on Zoom, where you try sounding for yourself. ${a(WORKSHOP.html, 'See the next dates')}.`,
    'I hope to hear you soon,',
  ),
];

const text = `${HELLO}

Happy new year. I hope you had some quiet days, and that there was a little sound in them.

Here is what we are doing in January and February: a monthly gathering with Karen Evans, a journey to India, a course on forgiveness that you can begin on any day, and live sessions every week.

One of them can\u2019t wait. Registration for India closes on Monday 11 January.


INDIA RETREAT: REGISTRATION CLOSES ON MONDAY 11 JANUARY
Rishikesh, 23 February to 1 March 2027

Vandana Sharma, who brought us the mantra at the solstice, is taking a small group to the place that mantra comes from, together with Selestine Overholser. Seven days: a house on the Ganga that is yours alone, a Ganga Aarti of your own, then three days in a living ashram.

There are fourteen places, from $2,222 per person in a shared room. If India has been calling you, this is the week to decide.
${INDIA.text}


SATURDAY SANGHA
Saturday 16 January and Saturday 13 February
18:00 Brussels, 17:00 London, 12:00 noon New York, 9:00 AM Los Angeles

New this year. Once a month, Karen Evans gathers our community on Zoom for 75 minutes of exploration, expression and discovery. Every gathering opens a different doorway.

Come as you are. There is no right answer and no performance, and you don\u2019t need to have it all figured out. If you have never made a sound on purpose, this is a fine place to begin. You can also come and mostly listen.

A ticket for one gathering is \u20ac20 / $25. Is your 12-week or certification course running now? Then you pay half. Every live pass includes it.
${SANGHA.text}


THE FORGIVENESS COURSE, NOW SELF-PACED

You can decide to forgive someone. And then, at three in the morning, it is back. The mind says forgiven, the body says not yet.

In December, Daniela Hess and I held four classes about that \u201cnot yet\u201d. We forgive with the body, through the voice: one honest tone, the sound of what is still there. Nobody has to pretend it was fine.

The four classes are recorded now, with their notes, practices and music. You begin when you want, and you keep them. \u20ac119 / $119, once.
${FORGIVE.text}

Were you with us in December? Then it is already in your Library in the Songdance app.


THE LIVE PASS: SOUND WITH US, EVERY WEEK

A live Q&A every week, with me or with Karen. A deepening session every month, two hours on one theme. And every Saturday Sangha.

Take it for 1, 3, 6 or 12 months, from \u20ac52 / $52, or month by month and stop whenever you like. It is for you if you know the practice and want to keep sounding in company. If your course still gives you live sessions, your pass begins on the day they end.
${PASS.text}

I hope to hear you soon,
Jacob

P.S. New to all of this? The simplest way in is our live workshop: 70 minutes on Zoom, where you try sounding for yourself.
${WORKSHOP.text}

${TEXT_FOOT}`;

const html = page(SUBJECT, PREHEADER, rows);
writeFileSync(join(here, 'january-february.html'), html);
writeFileSync(join(here, 'january-february.txt'), text);
writeFileSync(join(here, 'meta.json'), JSON.stringify({ name: NAME, subject: SUBJECT, preheader: PREHEADER.replace('&amp;', '&') }, null, 2) + '\n');
console.log(SUBJECT, html.length);
