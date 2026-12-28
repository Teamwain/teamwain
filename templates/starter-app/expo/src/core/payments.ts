// Stripe Payment Link (T18b, issue #369). Pure: no browser, no network, no framework (the UI layer passes everything in).
// The app holds ONLY a public link `https://buy.stripe.com/…` created in the Stripe dashboard. It never holds a Stripe secret key.
// Keep this file identical in the web and the Expo starter (a test of teamwain compares them).

/** Limits and the only hosts a payment link may point to (one source). */
export const PAYMENT_LIMITS = Object.freeze({ hosts: ['buy.stripe.com', 'checkout.stripe.com'] as readonly string[], pathMax: 200, queryMax: 300, returnParam: 'paid', returnValue: '1' });

/**
 * The link when it is a safe Stripe Payment Link, else an empty string (= the button is not shown).
 * Accepts only `https://` + an allowed host + a plain path (+ an optional plain query). Rejects other hosts, `http:`, `javascript:`,
 * user info (`https://buy.stripe.com@evil.example/`), a port, a backslash, white space and anything else outside the plain character set.
 * No `URL` class (not complete in every runtime).
 */
export function paymentLink(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const link = raw.trim();
  const m = link.match(/^https:\/\/([a-z0-9.-]+)\/([A-Za-z0-9_\-./]+)(?:\?([A-Za-z0-9_\-.=&%+~]*))?$/);
  if (!m) return '';
  const [, host, path, query = ''] = m;
  if (!PAYMENT_LIMITS.hosts.includes(host)) return '';
  if (path.length > PAYMENT_LIMITS.pathMax || query.length > PAYMENT_LIMITS.queryMax) return '';
  return link;
}

/** True when the address the person came back to (`location.search` or a whole URL) carries `paid=1`: the redirect set in the Payment Link. */
export function isPaidReturn(address: unknown): boolean {
  if (typeof address !== 'string') return false;
  const q = address.includes('?') ? address.slice(address.indexOf('?') + 1).split('#')[0] : address.replace(/^#.*/, '');
  return q.split('&').some((p) => p === `${PAYMENT_LIMITS.returnParam}=${PAYMENT_LIMITS.returnValue}`);
}
