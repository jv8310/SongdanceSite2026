import type { APIRoute } from 'astro';
import { getSessionEmail, readCookie } from '../../../lib/registrations/auth';
import { logEventSafe } from '../../../lib/registrations/db';
import { findCountry } from '../../../lib/countries';
import {
  addressProblems,
  cleanAddress,
  getShipmentsByIds,
  insertShipment,
  markExported,
  markShipped,
  orderStopped,
  setStatus,
  shipmentReference,
  toExport,
  updateShipment,
} from '../../../lib/songdeck/db';
import { sendShippedEmail } from '../../../lib/songdeck/fulfil';
import {
  clampQuantity,
  postnlCsv,
  postnlGroupFor,
  POSTNL_GROUP_LABELS,
  songdeckQuote,
  type PostnlGroup,
} from '../../../lib/songdeck/rules';
import { brusselsToday } from '../../../lib/workshops/periods';
import { createLabel, loadPostnlSettings, postnlReady, savePostnlSettings } from '../../../lib/songdeck/postnl';
import { POSTNL_DEFAULTS, type PostnlSettings } from '../../../lib/songdeck/postnl-request';

export const prerender = false;

// Everything /admin/songdeck and /admin/songdeck/<id> change:
//   labels          PostNL labels (API) for the ticked parcels outside the US,
//                   then the print page; `again` makes a new label for a
//                   parcel that has one (a new barcode — the old one is void)
//   postnl_settings the PostNL account details
//   export:<group>  the PostNL import for the ticked parcels of one group
//                   (eu / non-eu / us) — a file download
//   ship            ticked parcels → shipped, optionally "on its way" to each
//   save / create   a parcel's address, boxes, note, track and trace
//   to_ship / cancel / email   one parcel
// Everything else comes back to the page with a flash.
export const POST: APIRoute = async ({ request, locals }) => {
  const env = locals.runtime.env;
  const admin = await getSessionEmail(env.ADMIN_SESSION_SECRET, readCookie(request));
  if (!admin) return new Response('Unauthorized', { status: 401 });

  const form = await request.formData();
  const action = String(form.get('action') ?? '').trim();
  const str = (k: string) => String(form.get(k) ?? '').trim();
  const ids = form.getAll('id').map((v) => parseInt(String(v), 10)).filter((n) => Number.isSafeInteger(n) && n > 0);
  const listBack = (flash: 'ok' | 'err', msg: string, status = 'to_ship') =>
    back(`/admin/songdeck?status=${status}`, flash, msg);
  const oneBack = (id: number | string, flash: 'ok' | 'err', msg: string) => back(`/admin/songdeck/${id}`, flash, msg);

  try {
    if (action === 'postnl_settings') {
      const cur = await loadPostnlSettings(env.DB);
      const ct = str('customs_type');
      const next: PostnlSettings = {
        customerCode: str('customer_code').toUpperCase(),
        customerNumber: str('customer_number'),
        collectionLocation: str('collection_location'),
        sender: {
          companyName: str('sender_company'),
          street: str('sender_street'),
          houseNr: str('sender_house_nr'),
          houseNrExt: str('sender_house_ext'),
          zipcode: str('sender_zipcode'),
          city: str('sender_city'),
          countrycode: (str('sender_country') || 'NL').toUpperCase(),
          email: str('sender_email'),
        },
        productNl: str('product_nl') || cur.productNl,
        productIntl: str('product_intl') || cur.productIntl,
        customsType: (['Commercial Sample', 'Gift', 'Commercial Goods'].includes(ct) ? ct : POSTNL_DEFAULTS.customsType) as PostnlSettings['customsType'],
        voecNumber: str('voec_number'),
        sandbox: form.get('sandbox') === 'on',
      };
      await savePostnlSettings(env.DB, next);
      await logEventSafe(env.DB, { registration_id: null, kind: 'songdeck.postnl.settings', source: 'admin', payload: { by: admin, ...next } });
      const r = postnlReady(env, next);
      return back('/admin/songdeck?status=to_ship#postnl', r.ok ? 'ok' : 'err', r.ok ? 'PostNL settings saved — ready to make labels.' : `Saved. Still missing: ${r.missing.join(', ')}.`);
    }

    if (action === 'labels' || action === 'label_again') {
      const settings = await loadPostnlSettings(env.DB);
      const ready = postnlReady(env, settings);
      const from = str('from') === 'one' && ids[0] ? `/admin/songdeck/${ids[0]}` : '/admin/songdeck?status=to_ship';
      if (!ready.ok) return back(from, 'err', `PostNL isn't set up yet: ${ready.missing.join(', ')}.`);
      const rows = await getShipmentsByIds(env.DB, ids);
      if (!rows.length) return back(from, 'err', 'Tick the parcels first.');
      const again = action === 'label_again';
      const us = rows.filter((r) => postnlGroupFor(r.country) === 'us');
      const skipped: string[] = [];
      const failed: string[] = [];
      let made = 0;
      const day = /^\d{4}-\d{2}-\d{2}$/.test(str('hand_in_date')) ? str('hand_in_date') : brusselsToday();
      for (const r of rows) {
        if (postnlGroupFor(r.country) === 'us') continue;
        const why = orderStopped(r) ? [`order ${r.reg_status}`] : r.status !== 'to_ship' ? [r.status.replace('_', ' ')] : addressProblems(r);
        if (why.length) { skipped.push(`${shipmentReference(r)} (${why.join(', ')})`); continue; }
        if (r.label_at && !again) continue; // has its label already: printed below
        if (made + failed.length) await new Promise((res) => setTimeout(res, 250));
        const res = await createLabel(env, settings, r, day, admin);
        if (res.ok) made++;
        else failed.push(`${shipmentReference(r)}: ${res.error}`);
      }
      const parts = [`${made} label${made === 1 ? '' : 's'} made${settings.sandbox ? ' (sandbox — not real)' : ''}.`];
      if (failed.length) parts.push(`Refused — ${failed.join(' · ')}.`);
      if (skipped.length) parts.push(`Skipped — ${skipped.join('; ')}.`);
      if (us.length) parts.push(`${us.length} US parcel${us.length === 1 ? '' : 's'} left out: those go by hand, from the US file.`);
      const printIds = rows.filter((r) => postnlGroupFor(r.country) !== 'us').map((r) => `id=${r.id}`).join('&');
      return back(`/admin/songdeck/labels?${printIds}`, failed.length ? 'err' : 'ok', parts.join(' '));
    }

    if (action.startsWith('export:')) {
      const group = action.slice(7) as PostnlGroup;
      if (!(group in POSTNL_GROUP_LABELS)) return listBack('err', 'Unknown file.');
      const rows = (await getShipmentsByIds(env.DB, ids)).filter((r) => postnlGroupFor(r.country) === group);
      const status = rows[0]?.status ?? 'to_ship';
      if (!rows.length) return listBack('err', `None of the ticked parcels goes in the ${POSTNL_GROUP_LABELS[group]} file.`, status);
      const blocked = rows
        .map((r) => {
          const why = orderStopped(r) ? [`order ${r.reg_status}`] : addressProblems(r);
          return why.length ? `${shipmentReference(r)} (${why.join(', ')})` : null;
        })
        .filter(Boolean);
      if (blocked.length) {
        return listBack('err', `Not made — fix or untick these first: ${blocked.join('; ')}.`, status);
      }
      const day = /^\d{4}-\d{2}-\d{2}$/.test(str('hand_in_date')) ? str('hand_in_date') : brusselsToday();
      const csv = postnlCsv(rows.map(toExport), { handInDate: day, group });
      await markExported(env.DB, rows.map((r) => r.id));
      await logEventSafe(env.DB, {
        registration_id: null,
        kind: 'songdeck.postnl.exported',
        source: 'admin',
        payload: { by: admin, group, count: rows.length, ids: rows.map((r) => r.id), hand_in_date: day },
      });
      const name = { eu: 'EU', 'non-eu': 'buiten_EU', us: 'US' }[group];
      return new Response(csv, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="PostNL_import_${name}_${rows.length}_zendingen_${day}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    if (action === 'ship') {
      if (!ids.length) return listBack('err', 'Tick the parcels first.');
      const rows = await getShipmentsByIds(env.DB, ids);
      const stopped = rows.filter(orderStopped);
      if (stopped.length) {
        return listBack('err', `Not marked — these orders are refunded or cancelled: ${stopped.map(shipmentReference).join(', ')}. Untick or cancel them.`);
      }
      const moved = new Set(await markShipped(env.DB, rows.map((r) => r.id), admin));
      let mailed = 0;
      if (form.get('email')) {
        const fresh = await getShipmentsByIds(env.DB, [...moved]);
        for (const [i, r] of fresh.entries()) {
          if (i) await new Promise((res) => setTimeout(res, 550)); // Resend: 2 a second
          if (await sendShippedEmail(env, r)) mailed++;
        }
      }
      await logEventSafe(env.DB, {
        registration_id: null,
        kind: 'songdeck.shipped',
        source: 'admin',
        payload: { by: admin, ids: [...moved], emailed: mailed },
      });
      const one = ids.length === 1 && str('from') === 'one';
      const text = `${moved.size} parcel${moved.size === 1 ? '' : 's'} marked as shipped${form.get('email') ? `, ${mailed} emailed` : ''}.${moved.size < ids.length ? ` ${ids.length - moved.size} were not on "To ship".` : ''}`;
      return one ? oneBack(ids[0], 'ok', text) : listBack('ok', text);
    }

    if (action === 'save' || action === 'create') {
      const a = cleanAddress({
        first_name: str('first_name'), last_name: str('last_name'), company: str('company'), email: str('email'),
        phone: str('phone').replace(/[^\d+]/g, ''), country: str('country'), postal_code: str('postal_code'),
        house_number: str('house_number'), addition: str('addition'), street: str('street'), city: str('city'), region: str('region'),
      });
      if (!findCountry(a.country)) return action === 'save' ? oneBack(ids[0] ?? 'new', 'err', 'Choose a country.') : oneBack('new', 'err', 'Choose a country.');
      const quantity = clampQuantity(str('quantity'));
      const note = str('note').slice(0, 300) || null;
      const tracking = str('tracking_code').slice(0, 60) || null;
      if (action === 'create') {
        const perBox = Math.round(parseFloat(str('value_eur').replace(',', '.') || '44') * 100);
        const newId = await insertShipment(env.DB, {
          ...a,
          course_registration_id: null,
          kind: 'manual',
          status: 'to_ship',
          quantity,
          value_cents: (Number.isFinite(perBox) && perBox >= 0 ? perBox : 4400) * quantity,
          shipping_method: songdeckQuote(1, a.country).shippingMethod,
          note,
        });
        if (!newId) return oneBack('new', 'err', 'Could not add it.');
        if (tracking) {
          await env.DB.prepare(`UPDATE songdeck_shipments SET tracking_code = ? WHERE id = ?`).bind(tracking, newId).run();
        }
        await logEventSafe(env.DB, { registration_id: null, kind: 'songdeck.manual.created', source: 'admin', payload: { by: admin, id: newId } });
        const problems = addressProblems(a);
        return oneBack(newId, 'ok', `Added to "To ship".${problems.length ? ` Still missing before it can go in a file: ${problems.join(', ')}.` : ''}`);
      }
      const id = ids[0];
      if (!id) return listBack('err', 'Parcel not found.');
      const ok = await updateShipment(env.DB, id, { ...a, quantity, note, tracking_code: tracking });
      await logEventSafe(env.DB, { registration_id: null, kind: 'songdeck.shipment.saved', source: 'admin', payload: { by: admin, id } });
      return oneBack(id, ok ? 'ok' : 'err', ok ? 'Saved.' : 'Parcel not found.');
    }

    const id = ids[0];
    const [s] = id ? await getShipmentsByIds(env.DB, [id]) : [];
    if (!s) return listBack('err', 'Parcel not found.');

    if (action === 'to_ship') {
      const ok = await setStatus(env.DB, s.id, ['shipped', 'cancelled'], 'to_ship');
      await logEventSafe(env.DB, { registration_id: null, kind: 'songdeck.shipment.reopened', source: 'admin', payload: { by: admin, id: s.id } });
      return oneBack(s.id, ok ? 'ok' : 'err', ok ? 'Back on "To ship".' : 'It was not shipped or cancelled.');
    }
    if (action === 'cancel') {
      const ok = await setStatus(env.DB, s.id, ['to_ship', 'awaiting_payment'], 'cancelled');
      await logEventSafe(env.DB, { registration_id: null, kind: 'songdeck.shipment.cancelled', source: 'admin', payload: { by: admin, id: s.id } });
      return oneBack(s.id, ok ? 'ok' : 'err', ok ? 'Cancelled — it is off the list. Nothing was refunded.' : 'It can no longer be cancelled.');
    }
    if (action === 'email') {
      if (s.status !== 'shipped') return oneBack(s.id, 'err', 'Only a shipped parcel gets "on its way".');
      await env.DB.prepare(`UPDATE songdeck_shipments SET shipped_email_at = NULL WHERE id = ?`).bind(s.id).run();
      const sent = await sendShippedEmail(env, { ...s, shipped_email_at: null });
      return oneBack(s.id, sent ? 'ok' : 'err', sent ? `"On its way" sent to ${s.email}.` : 'The email did not go — is there an address on the parcel?');
    }
    return listBack('err', 'Unknown action.');
  } catch (err) {
    return listBack('err', `Something went wrong: ${String(err).replace(/^Error:\s*/, '').slice(0, 200)}`);
  }
};

function back(path: string, flash: 'ok' | 'err', msg: string): Response {
  const url = `${path}${path.includes('?') ? '&' : '?'}flash=${flash}&msg=${encodeURIComponent(msg)}`;
  return new Response(null, { status: 303, headers: { Location: url } });
}
