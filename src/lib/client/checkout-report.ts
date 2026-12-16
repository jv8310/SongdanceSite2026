// Tells the site that a checkout's own script broke while a buyer pressed pay
// (December 2026). Same report as the safety net in BrowserFallbacks.astro:
// POST /api/client-report, logged as `client.checkout.blocked` with the
// browser, so "the button did nothing" can be found in `events`. Best effort:
// it never throws and nothing waits for it.

export function reportCheckoutProblem(form: string, email?: string | null): void {
  try {
    const body = JSON.stringify({
      form,
      page: location.pathname,
      email: String(email ?? '').slice(0, 254),
    });
    if (navigator.sendBeacon) {
      navigator.sendBeacon('/api/client-report', new Blob([body], { type: 'application/json' }));
      return;
    }
    void fetch('/api/client-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Reporting must never be the thing that breaks.
  }
}
