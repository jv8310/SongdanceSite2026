// Drip integration: creates/updates a subscriber on payment and fires a
// "Completed retreat registration" event. Drip workflows listen for the event
// to send the confirmation email + any follow-up sequences — copy is edited
// inside Drip, not in code.
//
// Docs: https://developer.drip.com/

export type DripConfig = {
  apiToken: string;
  accountId: string;
};

type UpsertSubscriberInput = {
  email: string;
  first_name?: string;
  last_name?: string;
  country?: string | null;
  phone?: string | null;
  // IANA timezone (e.g. "Europe/Brussels"). Drip stores it as the subscriber's
  // native `time_zone`, which drives its local-time send scheduling. Null/blank
  // is omitted so a known timezone is never wiped by a later tz-less upsert.
  time_zone?: string | null;
  custom_fields?: Record<string, string | number | null>;
  tags?: string[];
};

// Drip was cancelled on 2 December 2026 and its key removed. Without a token
// and an account every call below does nothing at all: no request leaves the
// site, a read answers "nobody", a list answers empty. Put the two secrets back
// and they talk to Drip again.
export function dripConnected(cfg: Partial<DripConfig> | null | undefined): cfg is DripConfig {
  return !!(cfg && cfg.apiToken && cfg.accountId);
}

function authHeader(cfg: DripConfig) {
  return `Basic ${btoa(`${cfg.apiToken}:`)}`;
}

function baseUrl(cfg: DripConfig) {
  return `https://api.getdrip.com/v2/${cfg.accountId}`;
}

export async function upsertSubscriber(cfg: DripConfig, input: UpsertSubscriberInput) {
  if (!dripConnected(cfg)) return;
  const body = {
    subscribers: [
      {
        email: input.email,
        first_name: input.first_name,
        last_name: input.last_name,
        country: input.country ?? undefined,
        phone: input.phone ?? undefined,
        time_zone: input.time_zone || undefined,
        custom_fields: scrubCustomFields(input.custom_fields ?? {}),
        tags: input.tags,
      },
    ],
  };
  const res = await fetch(`${baseUrl(cfg)}/subscribers`, {
    method: 'POST',
    headers: {
      Authorization: authHeader(cfg),
      'Content-Type': 'application/vnd.api+json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Drip upsertSubscriber: ${res.status} ${await res.text()}`);
  }
}

export type DripSubscriber = {
  // Drip's internal subscriber id — used to build a deep link into the Drip
  // app (https://www.getdrip.com/<account>/subscribers/<id>).
  id?: string;
  email: string;
  first_name?: string;
  last_name?: string;
  country?: string;
  phone?: string;
  time_zone?: string;
  tags: string[];
  custom_fields: Record<string, string>;
  // When Drip first saw this address (ISO).
  created_at?: string;
};

// Look up a subscriber by email. Returns null when Drip 404s — the email
// has never been seen. Used by the course-page variant gate to decide
// which offer to show a returning vs. new visitor.
// This read sits on the synchronous request path of the certification "see
// your price" page, so a slow/stalled Drip must not hang the Worker until the
// edge kills it (which surfaces to the visitor as a hard "could not reach the
// server" error). Bound it with a timeout: on stall the fetch aborts and
// throws, and callers like `subscriber-status` fall back to the newcomer offer
// rather than failing the page.
const GET_SUBSCRIBER_TIMEOUT_MS = 8000;

export async function getSubscriber(
  cfg: DripConfig,
  email: string,
): Promise<DripSubscriber | null> {
  if (!dripConnected(cfg)) return null;
  const res = await fetch(
    `${baseUrl(cfg)}/subscribers/${encodeURIComponent(email)}`,
    {
      method: 'GET',
      headers: {
        Authorization: authHeader(cfg),
        Accept: 'application/vnd.api+json',
      },
      signal: AbortSignal.timeout(GET_SUBSCRIBER_TIMEOUT_MS),
    },
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Drip getSubscriber: ${res.status} ${await res.text()}`);
  }
  const data = (await res.json()) as {
    subscribers?: Array<{
      id?: string;
      email: string;
      first_name?: string;
      last_name?: string;
      country?: string;
      phone?: string;
      tags?: string[];
      custom_fields?: Record<string, string>;
      created_at?: string;
    }>;
  };
  const s = data.subscribers?.[0];
  if (!s) return null;
  return {
    id: s.id,
    email: s.email,
    first_name: s.first_name,
    last_name: s.last_name,
    country: s.country,
    phone: s.phone,
    tags: s.tags ?? [],
    custom_fields: s.custom_fields ?? {},
    created_at: s.created_at,
  };
}

// Apply a single tag to a subscriber. Drip creates the subscriber if the
// address is new, so this is safe to call for anyone who clicks a link in a
// send. Used by the promo-launch opt-out (`nopromo_June26`) — the tag lets a
// Drip segment exclude them from the launch campaign while keeping them on the
// general monthly list.
// POST /v2/:account_id/tags  { tags: [{ email, tag }] }
export async function applyTag(
  cfg: DripConfig,
  email: string,
  tag: string,
): Promise<void> {
  if (!dripConnected(cfg)) return;
  const res = await fetch(`${baseUrl(cfg)}/tags`, {
    method: 'POST',
    headers: {
      Authorization: authHeader(cfg),
      'Content-Type': 'application/vnd.api+json',
    },
    body: JSON.stringify({ tags: [{ email, tag }] }),
  });
  if (!res.ok) {
    throw new Error(`Drip applyTag: ${res.status} ${await res.text()}`);
  }
}

// Every subscriber carrying a tag, whatever their mailing status (an
// unsubscribed buyer still owns what they bought). Pages through
// GET /v2/:account_id/subscribers?tags=…&status=all, 1000 at a time.
export async function listSubscribersByTag(
  cfg: DripConfig,
  tag: string,
): Promise<DripSubscriber[]> {
  if (!dripConnected(cfg)) return [];
  const out: DripSubscriber[] = [];
  for (let page = 1; page <= 50; page++) {
    const qs = new URLSearchParams({ tags: tag, status: 'all', per_page: '1000', page: String(page) });
    const res = await fetch(`${baseUrl(cfg)}/subscribers?${qs}`, {
      method: 'GET',
      headers: { Authorization: authHeader(cfg), Accept: 'application/vnd.api+json' },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      throw new Error(`Drip listSubscribersByTag: ${res.status} ${await res.text()}`);
    }
    const data = (await res.json()) as {
      subscribers?: Array<{
        id?: string;
        email: string;
        first_name?: string;
        last_name?: string;
        time_zone?: string;
        tags?: string[];
        custom_fields?: Record<string, string>;
      }>;
      meta?: { total_pages?: number };
    };
    for (const s of data.subscribers ?? []) {
      out.push({
        id: s.id,
        email: s.email,
        first_name: s.first_name,
        last_name: s.last_name,
        time_zone: s.time_zone,
        tags: s.tags ?? [],
        custom_fields: s.custom_fields ?? {},
      });
    }
    if (page >= (data.meta?.total_pages ?? 1)) break;
  }
  return out;
}

// One page of the whole subscriber list by mailing status, for the contact-list
// sync (contacts/drip-sync.ts). `deliverable` is false when Drip has flagged
// the address (hard bounce, complaint) while the status still reads active.
// Drip's custom fields as plain strings; anything that isn't a value is left out.
function customFieldsOf(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v == null || typeof v === 'object') continue;
    const val = String(v).trim();
    if (val) out[k] = val;
  }
  return out;
}

export type DripListedSubscriber = DripSubscriber & { status?: string; deliverable?: boolean };

export async function listSubscribersPage(
  cfg: DripConfig,
  status: 'active' | 'unsubscribed',
  page: number,
  perPage = 1000,
): Promise<{ subscribers: DripListedSubscriber[]; totalPages: number; totalCount: number }> {
  if (!dripConnected(cfg)) return { subscribers: [], totalPages: 0, totalCount: 0 };
  const qs = new URLSearchParams({ status, per_page: String(perPage), page: String(page) });
  const res = await fetch(`${baseUrl(cfg)}/subscribers?${qs}`, {
    method: 'GET',
    headers: { Authorization: authHeader(cfg), Accept: 'application/vnd.api+json' },
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error(`Drip listSubscribersPage: ${res.status} ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as {
    subscribers?: Array<Record<string, unknown>>;
    meta?: { total_pages?: number; total_count?: number };
  };
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const subscribers: DripListedSubscriber[] = [];
  for (const s of data.subscribers ?? []) {
    const email = str(s.email);
    if (!email) continue;
    subscribers.push({
      id: str(s.id),
      email,
      first_name: str(s.first_name),
      last_name: str(s.last_name),
      country: str(s.country),
      time_zone: str(s.time_zone),
      phone: str(s.phone),
      tags: Array.isArray(s.tags) ? (s.tags as unknown[]).map((t) => String(t)) : [],
      custom_fields: customFieldsOf(s.custom_fields),
      created_at: str(s.created_at),
      status: str(s.status),
      deliverable: typeof s.deliverable === 'boolean' ? s.deliverable : undefined,
    });
  }
  return { subscribers, totalPages: data.meta?.total_pages ?? 1, totalCount: data.meta?.total_count ?? subscribers.length };
}

// Remove a single tag from a subscriber.
// DELETE /v2/:account_id/subscribers/:id_or_email/tags/:tag
// A 404 (no such subscriber, or they never had the tag) is the state we wanted.
export async function removeTag(
  cfg: DripConfig,
  email: string,
  tag: string,
): Promise<void> {
  if (!dripConnected(cfg)) return;
  const res = await fetch(
    `${baseUrl(cfg)}/subscribers/${encodeURIComponent(email)}/tags/${encodeURIComponent(tag)}`,
    {
      method: 'DELETE',
      headers: { Authorization: authHeader(cfg) },
    },
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(`Drip removeTag: ${res.status} ${await res.text()}`);
  }
}

export async function recordEvent(
  cfg: DripConfig,
  email: string,
  action: string,
  properties?: Record<string, string | number | null>,
) {
  if (!dripConnected(cfg)) return;
  const res = await fetch(`${baseUrl(cfg)}/events`, {
    method: 'POST',
    headers: {
      Authorization: authHeader(cfg),
      'Content-Type': 'application/vnd.api+json',
    },
    body: JSON.stringify({
      events: [
        {
          email,
          action,
          properties: scrubCustomFields(properties ?? {}),
        },
      ],
    }),
  });
  if (!res.ok) {
    throw new Error(`Drip recordEvent: ${res.status} ${await res.text()}`);
  }
}

// ─────────────────────────────────────────────────────────────────────
//  Shopper Activity (ecommerce) — record an order so Drip natively tracks
//  the purchase and the subscriber's lifetime value.
//
//  Unlike the v2 events/subscribers endpoints above (vnd.api+json on /v2),
//  Shopper Activity is /v3, plain application/json, and requires a User-Agent.
//  An order is identified by (provider, order_id): re-sending the same
//  order_id UPDATES that order rather than creating a new one, so this is
//  naturally idempotent — webhook + admin double-fires, installment re-calls,
//  and the historical backfill all fold into a single order and never
//  double-count revenue. Drip derives "lifetime value" from these orders.
//  https://developer.drip.com/#orders
// ─────────────────────────────────────────────────────────────────────

// One stable provider name groups every Songdance order under one store in
// Drip. Order ids are namespaced per purchase type (retreat-/course-/workshop-)
// so they never collide across the three tables.
export const DRIP_ORDER_PROVIDER = 'songdance';
const DRIP_USER_AGENT = 'Songdance (https://songdance.co)';

export type DripOrderItem = {
  name: string; // required by Drip
  product_id?: string | null; // our product slug
  sku?: string | null;
  price?: number | null; // major units (per unit)
  quantity?: number | null;
  total?: number | null; // major units (line total)
};

export type DripOrderAction =
  | 'placed'
  | 'updated'
  | 'paid'
  | 'fulfilled'
  | 'refunded'
  | 'canceled';

export type DripOrder = {
  email: string;
  action?: DripOrderAction; // defaults to 'placed'
  order_id: string; // stable, idempotent key
  order_public_id?: string | null;
  grand_total?: number | null; // major units
  total_taxes?: number | null;
  total_discounts?: number | null;
  currency?: string | null;
  occurred_at?: string | null; // ISO-8601; defaults to now on Drip's side
  order_url?: string | null;
  items?: DripOrderItem[];
  properties?: Record<string, string | number | null>;
};

export async function recordOrder(cfg: DripConfig, order: DripOrder): Promise<void> {
  if (!dripConnected(cfg)) return;
  const items = (order.items ?? [])
    .filter((it) => it.name)
    .map((it) => ({
      name: it.name,
      product_id: it.product_id || undefined,
      sku: it.sku || undefined,
      price: it.price ?? undefined,
      quantity: it.quantity ?? 1,
      total: it.total ?? undefined,
    }));
  const body = {
    provider: DRIP_ORDER_PROVIDER,
    email: order.email,
    // Create the subscriber as active if Drip hasn't seen them — a purchase is
    // a consented relationship. Never resurrects an unsubscribed contact: Drip
    // only applies initial_status to brand-new subscribers.
    initial_status: 'active',
    action: order.action ?? 'placed',
    occurred_at: order.occurred_at || undefined,
    order_id: order.order_id,
    order_public_id: order.order_public_id || undefined,
    grand_total: order.grand_total ?? undefined,
    total_taxes: order.total_taxes ?? undefined,
    total_discounts: order.total_discounts ?? undefined,
    currency: order.currency || undefined,
    order_url: order.order_url || undefined,
    items: items.length ? items : undefined,
    properties: order.properties ? scrubCustomFields(order.properties) : undefined,
  };
  const res = await fetch(
    `https://api.getdrip.com/v3/${cfg.accountId}/shopper_activity/order`,
    {
      method: 'POST',
      headers: {
        Authorization: authHeader(cfg),
        'Content-Type': 'application/json',
        'User-Agent': DRIP_USER_AGENT,
      },
      body: JSON.stringify(body),
    },
  );
  // 202 Accepted is the documented success; accept any 2xx.
  if (!res.ok) {
    throw new Error(`Drip recordOrder: ${res.status} ${await res.text()}`);
  }
}

// Globally unsubscribe a subscriber from all mailings.
// POST /v2/:account_id/subscribers/:id_or_email/unsubscribe_all
// A 404 means Drip has never seen the address — nothing to unsubscribe, so we
// treat it as success rather than an error.
export async function unsubscribeFromAll(cfg: DripConfig, email: string): Promise<void> {
  if (!dripConnected(cfg)) return;
  const res = await fetch(
    `${baseUrl(cfg)}/subscribers/${encodeURIComponent(email)}/unsubscribe_all`,
    {
      method: 'POST',
      headers: {
        Authorization: authHeader(cfg),
        'Content-Type': 'application/vnd.api+json',
      },
    },
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(`Drip unsubscribeFromAll: ${res.status} ${await res.text()}`);
  }
}

// Change a subscriber's email address in place. Drip's create/update endpoint
// takes the current address as `email` and the replacement as `new_email`, and
// renames the SAME subscriber — tags, custom fields, orders, event history and
// workflow positions all carry over. Drip refuses when `new_email` already
// belongs to another subscriber (two people can't share an address), so callers
// should look both addresses up first and only rename when the new one is free.
export async function changeSubscriberEmail(
  cfg: DripConfig,
  oldEmail: string,
  newEmail: string,
): Promise<void> {
  if (!dripConnected(cfg)) return;
  const res = await fetch(`${baseUrl(cfg)}/subscribers`, {
    method: 'POST',
    headers: {
      Authorization: authHeader(cfg),
      'Content-Type': 'application/vnd.api+json',
    },
    body: JSON.stringify({ subscribers: [{ email: oldEmail, new_email: newEmail }] }),
  });
  if (!res.ok) {
    throw new Error(`Drip changeSubscriberEmail: ${res.status} ${await res.text()}`);
  }
}

// Re-activate a previously unsubscribed subscriber. Drip resubscribes when the
// subscriber is (re)created with status "active" on the create/update endpoint.
// Only call this for a deliberate, consented opt-in (e.g. an admin action).
export async function resubscribe(cfg: DripConfig, email: string): Promise<void> {
  if (!dripConnected(cfg)) return;
  const res = await fetch(`${baseUrl(cfg)}/subscribers`, {
    method: 'POST',
    headers: {
      Authorization: authHeader(cfg),
      'Content-Type': 'application/vnd.api+json',
    },
    body: JSON.stringify({ subscribers: [{ email, status: 'active' }] }),
  });
  if (!res.ok) {
    throw new Error(`Drip resubscribe: ${res.status} ${await res.text()}`);
  }
}

function scrubCustomFields(
  obj: Record<string, string | number | null | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue;
    out[k] = String(v);
  }
  return out;
}

// ── Email series (campaigns) — for moving people off a Drip series ──────────

export type DripCampaignSubscriber = {
  id: string;
  email: string;
  first_name: string | null;
  time_zone: string | null;
};

// One page of the people actively receiving an email series.
// GET /v2/:account_id/campaigns/:campaign_id/subscribers
export async function listCampaignSubscribers(
  cfg: DripConfig,
  campaignId: string,
  page: number,
  perPage = 1000,
): Promise<{ subscribers: DripCampaignSubscriber[]; totalPages: number; totalCount: number }> {
  if (!dripConnected(cfg)) return { subscribers: [], totalPages: 0, totalCount: 0 };
  const qs = new URLSearchParams({ status: 'active', per_page: String(perPage), page: String(page) });
  const res = await fetch(`${baseUrl(cfg)}/campaigns/${encodeURIComponent(campaignId)}/subscribers?${qs}`, {
    method: 'GET',
    headers: { Authorization: authHeader(cfg), Accept: 'application/vnd.api+json' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Drip listCampaignSubscribers: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as {
    subscribers?: Array<{ id: string; email: string; first_name?: string | null; time_zone?: string | null }>;
    meta?: { total_pages?: number; total_count?: number };
  };
  return {
    subscribers: (data.subscribers ?? []).map((s) => ({
      id: s.id,
      email: s.email,
      first_name: s.first_name ?? null,
      time_zone: s.time_zone ?? null,
    })),
    totalPages: data.meta?.total_pages ?? 1,
    totalCount: data.meta?.total_count ?? 0,
  };
}

export type DripCampaignSubscription = {
  campaign_id: string;
  status: string;
  is_complete: boolean;
  // 0-based position in the series of the last email sent; null before the first.
  last_sent_email_index: number | null;
  last_sent_email_at: string | null;
};

// Where one subscriber stands in each email series they were ever on.
// GET /v2/:account_id/subscribers/:id_or_email/campaign_subscriptions
export async function listSubscriberCampaignSubscriptions(
  cfg: DripConfig,
  idOrEmail: string,
): Promise<DripCampaignSubscription[]> {
  if (!dripConnected(cfg)) return [];
  const res = await fetch(
    `${baseUrl(cfg)}/subscribers/${encodeURIComponent(idOrEmail)}/campaign_subscriptions?per_page=100`,
    {
      method: 'GET',
      headers: { Authorization: authHeader(cfg), Accept: 'application/vnd.api+json' },
      signal: AbortSignal.timeout(15000),
    },
  );
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`Drip campaign_subscriptions: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as { campaign_subscriptions?: Array<Record<string, unknown>> };
  return (data.campaign_subscriptions ?? []).map((c) => ({
    campaign_id: String(c.campaign_id ?? ''),
    status: String(c.status ?? ''),
    is_complete: c.is_complete === true,
    last_sent_email_index: typeof c.last_sent_email_index === 'number' ? c.last_sent_email_index : null,
    last_sent_email_at: typeof c.last_sent_email_at === 'string' ? c.last_sent_email_at : null,
  }));
}

// Take a subscriber off ONE email series (nothing else about them changes).
// POST /v2/:account_id/subscribers/:id_or_email/remove?campaign_id=…
export async function removeFromCampaign(cfg: DripConfig, idOrEmail: string, campaignId: string): Promise<void> {
  if (!dripConnected(cfg)) return;
  const res = await fetch(
    `${baseUrl(cfg)}/subscribers/${encodeURIComponent(idOrEmail)}/remove?campaign_id=${encodeURIComponent(campaignId)}`,
    {
      method: 'POST',
      headers: { Authorization: authHeader(cfg), 'Content-Type': 'application/vnd.api+json' },
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(`Drip removeFromCampaign: ${res.status} ${await res.text()}`);
  }
}
