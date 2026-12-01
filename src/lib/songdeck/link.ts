// The course gift's claim link: /music/songdeck/claim?t=<order id>.<sig>
// A buyer whose course came with the free Songdeck but who gave no address at
// checkout gets it by email; the page asks where to send the deck. It used to
// be a Shopify discount link (SVH-BONUS) into songdeck.shop.
//
// HMAC over ADMIN_SESSION_SECRET, domain-separated `sd-deck:` so it can never
// stand in for any other signed link on the site. No heavy imports.

export const CLAIM_PATH = '/music/songdeck/claim';
const SIG_CHARS = 24;

export async function signClaimToken(secret: string, regId: number): Promise<string> {
  return `${regId}.${(await mac(secret, `claim.${regId}`)).slice(0, SIG_CHARS)}`;
}

export async function verifyClaimToken(secret: string, token: string | null | undefined): Promise<number | null> {
  const parts = (token ?? '').trim().split('.');
  if (parts.length !== 2) return null;
  const [idRaw, sig] = parts;
  if (!/^\d+$/.test(idRaw) || !sig) return null;
  const id = parseInt(idRaw, 10);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  try {
    const expected = (await mac(secret, `claim.${id}`)).slice(0, SIG_CHARS);
    if (expected.length !== sig.length) return null;
    let diff = 0;
    for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0 ? id : null;
  } catch {
    return null;
  }
}

export async function claimUrl(secret: string, base: string, regId: number): Promise<string> {
  return `${base.replace(/\/+$/, '')}${CLAIM_PATH}?t=${encodeURIComponent(await signClaimToken(secret, regId))}`;
}

async function mac(secret: string, msg: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`sd-deck:${msg}`));
  const bytes = new Uint8Array(sig);
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}
