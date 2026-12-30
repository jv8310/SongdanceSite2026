// The link page for Songdance's Instagram bio: songdance.co/links (also /bio
// and /link). Jacob, 18 Dec 2026: "a small link page ... And then you can
// update it yourself".
//
// THIS LIST IS THE PAGE. To change what the bio shows, edit the entries below:
// nothing else needs to move. The page shows them in this order.
//
// - `featured` entries stand at the top as large cards with their picture;
//   the rest are rows with a small one.
// - `showFrom` / `showUntil` (UTC instants) put an entry up and take it down by
//   themselves, so a dated offer leaves the page the moment it is over and
//   nobody has to remember. Leave both out for an entry that always stands.
// - `at` (a UTC instant) is printed on the reader's own clock, with the city
//   ("Mon 21 Dec 2026, 19:00 Brussels time"), after `note`.
// - A `featured` entry also stands on the homepage under "What's on" for as
//   long as it shows here (src/lib/home/now-rules.ts), nearest first when it
//   has an `at`. `thumb` is its picture for the small rows there.
// - `app: true` is the member app's card: the button for the reader's own store
//   (App Store on an iPhone, Google Play on Android, both on a computer).
// - `image` is a site path (/images/…, /media/…, /email/…). Featured cards are
//   cropped to 16:9 unless `imageRatio` gives the picture's own shape
//   ("1200 / 520"), rows to a square.
//
// The words follow the copy book like every string on the site: the practice
// first, sounding not singing, no outcome promises.

export interface BioLink {
  /** Stable name, used for the test and the click log. snake/kebab case. */
  key: string;
  title: string;
  note: string;
  href: string;
  image?: string;
  imageAlt?: string;
  /** A featured card's picture shape as CSS aspect-ratio, when 16:9 would cut it. */
  imageRatio?: string;
  /** Where a crop centres the picture, as CSS object-position ("20% 30%"). */
  imagePosition?: string;
  /** A picture that survives a square crop, for small places (the homepage's "What's on" rows). */
  thumb?: string;
  /** A short label over the title: "Free · Monday", "Book by 11 January". */
  tag?: string;
  featured?: boolean;
  /**
   * The member app: drawn as its own card with the store button for the
   * reader's phone (both stores on a computer). Its `href` is /app, the short
   * address that sends a phone to the right store (src/lib/app-stores.ts).
   */
  app?: boolean;
  /** UTC instant: printed on the reader's clock after the note. */
  at?: string;
  /** UTC instant from which the entry shows. */
  showFrom?: string;
  /** UTC instant from which the entry no longer shows. */
  showUntil?: string;
}

export const BIO_LINKS: BioLink[] = [
  {
    key: 'forgiveness',
    featured: true,
    tag: 'Now open',
    title: 'The Forgiveness Course',
    note: 'When forgiveness feels impossible, come anyway. Four recorded classes with Daniela Hess and Jacob, in your own time: forgiving with the body, through the voice.',
    href: '/courses/forgiveness',
    image: '/images/forgiveness/sunflowers-wide.jpg',
    imageAlt: 'A field of sunflowers with the sun going down behind it',
    thumb: '/images/forgiveness/sunflowers-card.jpg',
    showUntil: '2027-02-01T00:00:00Z', // a month of being new; after that it can stand as a row
  },
  {
    key: 'solstice-replay',
    featured: true,
    tag: 'Free replay',
    title: 'The sound of completeness',
    note: 'The solstice session with Vandana Sharma: a mantra from the Īśa Upaniṣad as it is chanted in India, then taken into Somatic Vocal Healing. Free to watch in the Songdance app.',
    href: 'https://circle.songdance.co/replay/632a8859-f23c-4f66-9047-ef4b1eb40257',
    image: '/email/solstice-2026/mantra-sun.jpg',
    imageAlt: 'A sun of rings rising on a plum night, with the word mantra written beside it',
    imageRatio: '1200 / 520',
    thumb: '/images/sound-art/solstice-sun-card.jpg',
    showUntil: '2027-01-07T00:00:00Z', // two weeks and a bit after the session
  },
  {
    key: 'sacred-remembrance',
    featured: true,
    tag: 'Book by 11 January',
    title: 'Sacred Remembrance, Rishikesh',
    note: 'A pilgrimage and ashram immersion in India with Vandana Sharma, 23 February to 1 March 2027. Fourteen places.',
    href: '/india',
    image: '/images/sacred-remembrance/ganga-dusk.webp',
    imageAlt: 'The Ganga at dusk in Rishikesh',
    showUntil: '2027-01-12T12:00:00Z', // booking closes (srBookingOpen)
  },
  {
    key: 'app',
    app: true,
    title: 'The Songdance app',
    note: 'The CiRCLE, your courses, the live sessions and their replays, in one place. Making an account is free.',
    href: '/app',
    image: '/images/app/songdance-app-icon-256.png',
    imageAlt: 'The Songdance app’s icon',
  },
  {
    key: 'workshop',
    tag: 'Start here',
    title: 'Vocal Healing Workshop',
    note: 'Seventy live minutes on Zoom to meet the practice: one honest tone, and what it opens.',
    href: '/workshop',
    image: '/images/sound-art/glass-tone-800.webp',
    imageAlt: 'A woman sounding, softly lit behind frosted glass',
    imagePosition: '78% 40%',
  },
  {
    key: '12-week',
    title: 'The 12-Week Course',
    note: 'Giving voice to what you feel: not singing, the sound of what’s there. Twelve weeks until the practice is your own.',
    href: '/courses/12-week',
    image: '/images/sound-art/course-12-week-800.webp',
    imageAlt: 'A woman in profile, hand on her heart, a fine line of sound leaving her mouth',
    imagePosition: '12% 40%',
  },
  {
    key: 'sangha',
    title: 'Saturday Sangha with Karen Evans',
    note: 'Once a month, 75 minutes together on Zoom. Come as you are.',
    href: '/sangha',
    image: '/images/sound-art/sangha-lake-square-800.webp',
    imageAlt: 'Seven people sitting together in a circle at the edge of a still, misty lake, drawn in pencil',
  },
  {
    key: 'live-pass',
    title: 'The live pass',
    note: 'A live Q&A every week, a deepening session every month and every Saturday Sangha. For one month, or for twelve.',
    href: '/courses/live-pass',
    image: '/images/sound-art/figure-circle-800.webp',
    imageAlt: 'Six people sitting in a circle, seen from above, each in a wash of colour',
  },
  {
    key: 'certification',
    title: 'Practitioner Training',
    note: 'Go fully in with your own voice, and learn to hold space for another’s.',
    href: '/courses/certification',
    image: '/images/sound-art/course-certification-800.webp',
    imageAlt: 'Two people facing each other: one sounding, one holding space',
  },
  {
    key: 'masterclass',
    title: 'Professional Masterclass',
    note: 'For therapists, coaches and facilitators: when words can’t reach it, sound can.',
    href: '/masterclass',
    image: '/images/sound-art/glass-two-800.webp',
    imageAlt: 'Two people seated facing each other, one sounding, one holding space',
  },
  {
    key: 'private-session',
    title: 'A private session with Jacob',
    note: 'Fifty minutes, one to one, on Zoom.',
    href: '/sessions',
    image: '/images/sound-art/figure-two-seated-800.webp',
    imageAlt: 'Two people sitting together, drawn in pencil with a warm wash',
  },
  {
    key: 'music',
    title: 'Music and the Songdeck',
    note: 'Jacob’s albums and the Songdeck card deck.',
    href: '/music',
    image: '/images/songdeck/open-box.webp',
    imageAlt: 'The Songdeck, its box open',
  },
];

/** The entries that stand at this moment, in their order. */
export function currentBioLinks(now: Date = new Date(), links: BioLink[] = BIO_LINKS): BioLink[] {
  const t = now.getTime();
  return links.filter((l) => {
    if (l.showFrom && t < Date.parse(l.showFrom)) return false;
    if (l.showUntil && t >= Date.parse(l.showUntil)) return false;
    return true;
  });
}
