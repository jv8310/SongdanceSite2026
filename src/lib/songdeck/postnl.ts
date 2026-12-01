// The PostNL call: settings (on /admin/songdeck, kept in workshop_config), the
// label for one parcel, and the labels kept for printing. The request and its
// answer are pure, in postnl-request.ts. The API key is the Worker secret
// POSTNL_API_KEY (Mijn PostNL → My account → API management).

import { getConfig, setConfig } from '../workshops/db';
import { logEventSafe } from '../registrations/db';
import {
  POSTNL_DEFAULTS,
  buildLabelRequest,
  parseLabelResponse,
  postnlSettingsProblems,
  type PostnlParcel,
  type PostnlSettings,
} from './postnl-request';
import { shipmentReference, type ShipmentRow } from './db';

const CONFIG_KEY = 'songdeck_postnl';

export type PostnlEnv = { DB: D1Database; POSTNL_API_KEY?: string };

export async function loadPostnlSettings(db: D1Database): Promise<PostnlSettings> {
  try {
    const raw = await getConfig(db, CONFIG_KEY);
    const o = raw ? (JSON.parse(raw) as Partial<PostnlSettings>) : {};
    return { ...POSTNL_DEFAULTS, ...o, sender: { ...POSTNL_DEFAULTS.sender, ...(o.sender ?? {}) } };
  } catch {
    return POSTNL_DEFAULTS;
  }
}

export async function savePostnlSettings(db: D1Database, s: PostnlSettings): Promise<void> {
  await setConfig(db, CONFIG_KEY, JSON.stringify(s));
}

// Ready to make labels: the key is there and the settings are complete.
export function postnlReady(env: PostnlEnv, s: PostnlSettings): { ok: boolean; missing: string[] } {
  const missing = postnlSettingsProblems(s);
  if (!env.POSTNL_API_KEY) missing.unshift('the API key (Worker secret POSTNL_API_KEY)');
  return { ok: missing.length === 0, missing };
}

export function parcelOf(s: ShipmentRow): PostnlParcel {
  return {
    reference: shipmentReference(s),
    firstName: s.first_name,
    lastName: s.last_name,
    company: s.company,
    email: s.email,
    phone: s.phone,
    country: s.country,
    postalCode: s.postal_code,
    houseNumber: s.house_number,
    addition: s.addition,
    street: s.street,
    city: s.city,
    region: s.region,
    quantity: s.quantity,
    valueCents: s.value_cents,
  };
}

// One parcel's label: asked of PostNL, kept, and noted on the parcel (its
// barcode, product, time). On a refusal the reason is noted instead, and
// nothing else changes.
export async function createLabel(
  env: PostnlEnv,
  settings: PostnlSettings,
  s: ShipmentRow,
  handInDay: string,
  by: string,
): Promise<{ ok: true; barcode: string } | { ok: false; error: string }> {
  const base = settings.sandbox ? 'https://api-sandbox.postnl.nl' : 'https://api.postnl.nl';
  const body = buildLabelRequest(settings, parcelOf(s), {
    messageId: String(s.id),
    now: new Date(),
    handInDay,
  });
  let result;
  try {
    const res = await fetch(`${base}/shipment/v2_2/label?confirm=true`, {
      method: 'POST',
      headers: { apikey: env.POSTNL_API_KEY ?? '', 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });
    const json = await res.json().catch(() => null);
    result = parseLabelResponse(res.status, json);
  } catch (err) {
    result = { ok: false as const, error: `PostNL could not be reached: ${String(err).slice(0, 160)}` };
  }

  if (!result.ok) {
    await env.DB.prepare(`UPDATE songdeck_shipments SET label_error = ? WHERE id = ?`).bind(result.error.slice(0, 500), s.id).run();
    await logEventSafe(env.DB, {
      registration_id: null,
      kind: 'songdeck.postnl.label_error',
      source: 'admin',
      payload: { by, shipment_id: s.id, error: result.error, sandbox: settings.sandbox },
    });
    return result;
  }

  const stmts = [
    env.DB.prepare(`DELETE FROM songdeck_labels WHERE shipment_id = ?`).bind(s.id),
    ...result.labels.map((l, i) =>
      env.DB
        .prepare(`INSERT INTO songdeck_labels (shipment_id, seq, label_type, content_type, data_base64) VALUES (?, ?, ?, ?, ?)`)
        .bind(s.id, i, l.type, contentTypeOf(l.outputType), l.base64),
    ),
    env.DB
      .prepare(
        `UPDATE songdeck_shipments
            SET tracking_code = ?, label_product_code = ?, label_at = datetime('now'), label_error = NULL
          WHERE id = ?`,
      )
      .bind(result.barcode, result.productCode || null, s.id),
  ];
  await env.DB.batch(stmts);
  await logEventSafe(env.DB, {
    registration_id: null,
    kind: 'songdeck.postnl.label',
    source: 'admin',
    payload: { by, shipment_id: s.id, barcode: result.barcode, product: result.productCode, sandbox: settings.sandbox, warnings: result.warnings },
  });
  return { ok: true, barcode: result.barcode };
}

function contentTypeOf(outputType: string): string {
  const t = outputType.toUpperCase();
  if (t.includes('PDF')) return 'application/pdf';
  if (t.includes('GIF')) return 'image/gif';
  if (t.includes('PNG')) return 'image/png';
  return 'image/jpeg';
}

export type StoredLabel = { shipment_id: number; seq: number; label_type: string | null; content_type: string; data_base64: string };

export async function labelsFor(db: D1Database, shipmentIds: number[]): Promise<StoredLabel[]> {
  if (!shipmentIds.length) return [];
  const res = await db
    .prepare(
      `SELECT shipment_id, seq, label_type, content_type, data_base64 FROM songdeck_labels
        WHERE shipment_id IN (${shipmentIds.map(() => '?').join(',')}) ORDER BY shipment_id, seq`,
    )
    .bind(...shipmentIds)
    .all<StoredLabel>();
  return res.results ?? [];
}
