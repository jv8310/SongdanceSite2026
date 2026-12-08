// Reading and writing intake flows, for the admin overview
// (/admin/intakes/flows) and for Claude through the app's connector
// (AppBridge `intakeFlows` / `saveIntakeFlow`). Questions only: nothing here
// reads an intake's answers.

import { describeFlow, flowFromJson, validateFlow, type IntakeFlow } from './flows';
import { stepCopyForKind } from './copy';
import type { IntakeKind } from './events';
import type { TransportSection } from './transport';

export interface FlowOverviewRow {
  product: { id: number; slug: string; name: string; type: 'course' | 'retreat' } | null;
  program: {
    slug: string;
    name: string;
    kind: IntakeKind;
    active: boolean;
    link: string;
    updatedAt: string | null;
  } | null;
  // Null when the product has no intake (no program, or its program is off).
  flow: {
    isDefault: boolean;
    steps: { key: string; title: string; scope: 'core' | 'retreat' }[];
    extra: TransportSection | null;
    onlyNew: boolean;
  } | null;
}

interface ProgramRow {
  slug: string;
  name: string;
  active: number;
  kind?: string | null;
  product_id?: number | null;
  flow_json?: string | null;
  flow_updated_at?: string | null;
}

const SITE = 'https://songdance.co';

function programOf(row: ProgramRow) {
  const kind: IntakeKind = row.kind === 'course' ? 'course' : 'retreat';
  return {
    kind,
    flow: flowFromJson(row.flow_json),
    view: {
      slug: row.slug,
      name: row.name,
      kind,
      active: row.active === 1,
      link: `${SITE}/intake?event=${encodeURIComponent(row.slug)}`,
      updatedAt: row.flow_updated_at ?? null,
    },
  };
}

// Every active course and retreat, each with its intake or none, then any
// program not tied to a product.
export async function listFlowOverview(db: D1Database): Promise<FlowOverviewRow[]> {
  const products =
    (
      await db
        .prepare(
          `SELECT id, slug, name, type FROM products
            WHERE type IN ('course', 'retreat') AND active = 1
            ORDER BY type DESC, name`,
        )
        .all<{ id: number; slug: string; name: string; type: 'course' | 'retreat' }>()
    ).results ?? [];
  const programs =
    (await db.prepare(`SELECT * FROM intake_retreats ORDER BY name`).all<ProgramRow>()).results ?? [];
  const byProduct = new Map<number, ProgramRow>();
  for (const p of programs) if (p.product_id != null && !byProduct.has(p.product_id)) byProduct.set(p.product_id, p);

  const rows: FlowOverviewRow[] = [];
  const used = new Set<string>();
  const add = (product: FlowOverviewRow['product'], prog: ProgramRow | undefined) => {
    if (!prog) {
      rows.push({ product, program: null, flow: null });
      return;
    }
    used.add(prog.slug);
    const { kind, flow, view } = programOf(prog);
    rows.push({
      product,
      program: view,
      // Shown while off too, so a course's questions can be made ready
      // before its intake is switched on.
      flow: describeFlow(kind, flow, stepCopyForKind('en', kind)),
    });
  };
  for (const p of products) add(p, byProduct.get(p.id));
  for (const prog of programs) if (!used.has(prog.slug)) add(null, prog);
  return rows;
}

export type SaveFlowResult =
  | { ok: true; slug: string; flow: IntakeFlow | null }
  | { ok: false; error: string; errors?: string[] };

// Sets a program's flow; `null` puts back the kind's default.
export async function saveIntakeFlow(
  db: D1Database,
  slug: string,
  raw: unknown | null,
): Promise<SaveFlowResult> {
  const prog = await db
    .prepare(`SELECT slug FROM intake_retreats WHERE slug = ?`)
    .bind(slug)
    .first<{ slug: string }>();
  if (!prog) return { ok: false, error: 'not-found' };
  let flow: IntakeFlow | null = null;
  if (raw !== null) {
    const check = validateFlow(raw);
    if (!check.ok) return { ok: false, error: 'invalid', errors: check.errors };
    flow = check.flow;
  }
  await db
    .prepare(
      `UPDATE intake_retreats
          SET flow_json = ?, flow_updated_at = datetime('now'), updated_at = datetime('now')
        WHERE slug = ?`,
    )
    .bind(flow ? JSON.stringify(flow) : null, slug)
    .run();
  return { ok: true, slug, flow };
}

// Gives a product an intake: a program keyed by the product's slug, of the
// product's kind, with the default questions. A retreat's is on at once (its
// guests are invited by hand from the retreat page); a course's is made
// switched off, so its questions can be set before new students see the card
// in the app. A program that exists is left as it is.
export async function createIntakeForProduct(
  db: D1Database,
  productId: number,
): Promise<{ ok: true; slug: string } | { ok: false; error: string }> {
  const product = await db
    .prepare(`SELECT id, slug, name, type FROM products WHERE id = ? AND type IN ('course', 'retreat')`)
    .bind(productId)
    .first<{ id: number; slug: string; name: string; type: 'course' | 'retreat' }>();
  if (!product) return { ok: false, error: 'not-found' };
  const existing = await db
    .prepare(`SELECT slug FROM intake_retreats WHERE product_id = ? OR slug = ?`)
    .bind(product.id, product.slug)
    .first<{ slug: string }>();
  if (existing) {
    await db
      .prepare(`UPDATE intake_retreats SET product_id = ?, updated_at = datetime('now') WHERE slug = ?`)
      .bind(product.id, existing.slug)
      .run();
    return { ok: true, slug: existing.slug };
  }
  const on = product.type === 'retreat' ? 1 : 0;
  await db
    .prepare(
      `INSERT INTO intake_retreats (slug, name, active, invite_locale, kind, product_id)
       VALUES (?, ?, ?, 'en', ?, ?)`,
    )
    .bind(product.slug, product.name, on, product.type, product.id)
    .run();
  if (on) await setIntakeActive(db, product.slug, true);
  return { ok: true, slug: product.slug };
}

// "No intake" for a program: switched off, nothing deleted (its intakes and
// invitations stay).
// Switching on records when (active_since, migration 0116): the app's card
// asks only students who got the course from then on.
export async function setIntakeActive(db: D1Database, slug: string, active: boolean): Promise<boolean> {
  try {
    const r = await db
      .prepare(
        `UPDATE intake_retreats
            SET active = ?,
                active_since = CASE WHEN ? = 1 THEN COALESCE(CASE WHEN active = 1 THEN active_since END, datetime('now')) ELSE NULL END,
                updated_at = datetime('now')
          WHERE slug = ?`,
      )
      .bind(active ? 1 : 0, active ? 1 : 0, slug)
      .run();
    return (r.meta?.changes ?? 0) > 0;
  } catch {
    // Before migration 0116.
    const r = await db
      .prepare(`UPDATE intake_retreats SET active = ?, updated_at = datetime('now') WHERE slug = ?`)
      .bind(active ? 1 : 0, slug)
      .run();
    return (r.meta?.changes ?? 0) > 0;
  }
}
