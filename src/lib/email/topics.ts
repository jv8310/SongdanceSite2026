// Email topics: "unsubscribe from emails about this course" (December 2026).
//
// A broadcast may name ONE topic (broadcasts.topic, migration 0114). Its footer
// then offers two ways out — "stop emails about the Forgiveness Course" and
// "unsubscribe from all emails" — and the /unsubscribe page asks which. A topic
// unsubscribe is a row in email_topic_suppressions (email, topic): every later
// broadcast with that topic leaves the address out (audience count, launch
// snapshot and the send-time re-check), while broadcasts about anything else
// still reach them. "All emails" is the global email_suppressions list, as
// before.
//
// The list is fixed in code so a topic means the same thing in every broadcast:
// someone who stopped the Forgiveness emails in November is still out of the
// Forgiveness broadcast written in January. Add a line to add a topic; never
// change a key (the opt-outs hang on it). Pure: no D1, so `npm test` can read it.

export type EmailTopic = {
  key: string;
  // Reads after "emails about …": "the Forgiveness Course".
  label: string;
};

export const EMAIL_TOPICS: readonly EmailTopic[] = [
  { key: 'forgiveness-course', label: 'the Forgiveness Course' },
  { key: 'grief-course', label: 'the Grief Course' },
  { key: 'workshops', label: 'workshops and masterclasses' },
  { key: '12-week', label: 'the 12-week course' },
  { key: 'certification', label: 'the certification course' },
  { key: 'live-pass', label: 'the live pass' },
  { key: 'journeys', label: 'the singing journeys' },
  { key: 'retreats', label: 'retreats' },
  { key: 'private-sessions', label: 'private sessions' },
  { key: 'music', label: 'music and the Songdeck' },
  { key: 'sales', label: 'sales and special offers' },
];

const BY_KEY = new Map(EMAIL_TOPICS.map((t) => [t.key, t]));

// The topic for a key, or null for blank / unknown (an unknown key is never
// stored and never honoured on the unsubscribe page).
export function topicOf(key: unknown): EmailTopic | null {
  const k = String(key ?? '').trim().toLowerCase();
  return k ? (BY_KEY.get(k) ?? null) : null;
}

// For a save: '' / null → null (no topic); a known key → that key; anything
// else → undefined, which the caller refuses in words naming the list.
export function normalizeTopic(v: unknown): string | null | undefined {
  if (v === null || v === undefined) return null;
  const k = String(v).trim().toLowerCase();
  if (!k) return null;
  return BY_KEY.has(k) ? k : undefined;
}

export function topicKeysList(): string {
  return EMAIL_TOPICS.map((t) => t.key).join(', ');
}

// The two footer link texts, shared by the shell, the pasted-HTML footer and
// the plain-text part, so they read the same everywhere.
export function topicUnsubscribeText(topic: EmailTopic): string {
  return `Stop emails about ${topic.label}`;
}
export const UNSUBSCRIBE_ALL_TEXT = 'Unsubscribe from all emails';
