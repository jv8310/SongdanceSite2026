// What people who have done the work said about it: real words, shared with
// permission, lightly edited for length. One list for /reviews (which shows
// them all) and the homepage (which shows one of them per visit, HomeVoice).
//
// A quote is never reworded: trim it at a sentence end or leave it. An
// anonymous one carries no picture (a real face under anonymised words would
// defeat the anonymisation).

export interface Voice {
  name: string;
  place: string;
  quote: string;
  /** A small portrait, only for someone named. */
  avatar?: string;
}

/** The line that opens /reviews. */
export const FEATURED_VOICE: Voice = {
  name: 'Monike',
  place: 'Netherlands',
  quote: 'The honesty of it is the point. Nothing here is performance.',
};

/** The grid on /reviews, in its order. */
export const VOICES: Voice[] = [
  { name: 'Rebecca Lucy', place: 'USA', quote: 'I came for the voice and left with something steadier underneath it.', avatar: '/media/library/ritual-rebecca.jpg' },
  { name: 'Dr. Karen Evans', place: 'USA', quote: 'A rigorous, kind way of working that fits beside clinical practice.', avatar: '/media/library/workshop-karen.webp' },
  { name: 'Gwenola Emilia Enciu', place: 'Romania', quote: 'I finally have a practice I can return to on my own, for life.', avatar: '/media/library/workshop-gwenola.jpg' },
  { name: 'Workshop participant', place: 'Belgium', quote: 'An hour in, I made a sound I’d been holding for years. Then I could breathe.' },
];

/** The longer one that closes the grid, full width. */
export const WIDE_VOICE: Voice = {
  name: 'Course student',
  place: 'Germany',
  quote: 'Since learning this, I catch myself the moment I’m not being fully honest — I hear it in my own voice.',
};

/** Every voice, for a place that shows one at a time. */
export const ALL_VOICES: Voice[] = [FEATURED_VOICE, ...VOICES, WIDE_VOICE];
