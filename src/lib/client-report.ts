// What a page reports when a checkout form was submitted and no script took
// it (src/components/BrowserFallbacks.astro): which form, on which page, the
// address typed if any. Pure, so `npm test` reads it directly. The endpoint is
// public and unauthenticated, so everything is checked and cut to size, and
// the browser it came from is read from the request, never from the body.

export type ClientReport = { form: string; page: string; email: string | null };

export function parseClientReport(raw: unknown): ClientReport | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const form = typeof r.form === 'string' ? r.form.trim() : '';
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(form)) return null;
  // A path only: a query string can carry an address or a discount.
  const pageRaw = typeof r.page === 'string' ? r.page.split(/[?#]/)[0].trim() : '';
  const page = /^\/[A-Za-z0-9/_\-.[\]]{0,120}$/.test(pageRaw) ? pageRaw : '';
  const emailRaw = typeof r.email === 'string' ? r.email.trim().toLowerCase() : '';
  const email = emailRaw.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw) ? emailRaw : null;
  return { form, page, email };
}
