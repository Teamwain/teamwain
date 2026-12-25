// Custom domain of the `pages` deploy adapter (T18c, #358): the name check, the file `CNAME` and the read-only look at DNS + the Pages settings (used by doctor and by the dashboard card).
// Nothing here writes to GitHub or to DNS. DNS is read through an injected resolver (`{ resolveCname, resolve4, resolve6 }`, the shape of `node:dns/promises`), so tests open no socket.
// Addresses: the official page "Managing a custom domain for your GitHub Pages site" (docs.github.com), see docs/domena.md for the date they were checked.
import { Resolver } from 'node:dns/promises';

// The key is repeated here (options.mjs imports this file; a cycle would be worse than one literal).
const OPTIONS_KEY = 'deploy-pages';
/** File name the site root gets when `adapterOptions.deploy-pages.domain` is set. */
export const CNAME_FILE = 'CNAME';
/** Apex-domain records of GitHub Pages (A / AAAA). One source: doctor, the dashboard and docs/domena.md all read these. */
export const PAGES_IPV4 = Object.freeze(['185.199.108.153', '185.199.109.153', '185.199.110.153', '185.199.111.153']);
export const PAGES_IPV6 = Object.freeze(['2606:50c0:8000::153', '2606:50c0:8001::153', '2606:50c0:8002::153', '2606:50c0:8003::153']);
/** Everything that may be said about the state of a domain (dashboard card, `domain.state` of status.json). */
export const DOMAIN_STATES = Object.freeze(['ok', 'dns', 'settings', 'https', 'dns-ok', 'unknown']);
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
const MAX_HOPS = 5;
const EMPTY_CODES = new Set(['ENODATA', 'ENOTFOUND']);

/** `null` = fine, else the reason (a short English sentence with the key). A plain lowercase host name with at least two labels; no scheme, path, port, wildcard, address or the default `*.github.io` name. */
export function domainProblem(value) {
  const at = `adapterOptions.${OPTIONS_KEY}.domain`;
  if (typeof value !== 'string' || value === '') return `${at}: a domain name such as example.com is required`;
  if (value.length > 253) return `${at}: a domain name is at most 253 characters`;
  if (value !== value.toLowerCase()) return `${at}: write the domain in lowercase letters`;
  const labels = value.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL_RE.test(l)) || !TLD_RE.test(labels.at(-1))) return `${at}: a plain domain name such as example.com or www.example.com (letters, digits and "-", no scheme, no "/", no port, no wildcard)`;
  if (value.endsWith('.github.io')) return `${at}: a .github.io name is the default address of the site, not a custom domain`;
  return null;
}

/** The name a `www` / subdomain CNAME record must point at: the owner of the repository, never the repository name. */
export const cnameTargetOf = (repo) => `${String(repo).split('/')[0].toLowerCase()}.github.io`;

const norm = (s) => String(s).toLowerCase().replace(/\.$/, '');
const safe = async (fn) => { try { return { list: (await fn()) ?? [] }; } catch (e) { return { code: e?.code ?? 'ERROR' }; } };

/**
 * Does the name lead to GitHub Pages? Follows a CNAME chain (at most 5 hops), else looks at A and AAAA.
 * @returns {Promise<{ state: 'ok'|'missing'|'wrong'|'unreadable', found: string[] }>}
 *   missing = no record at all (the domain may be new: DNS can take a while); wrong = it points somewhere else; unreadable = the resolver failed (never a pass).
 */
export async function checkDns({ domain, repo, resolver }) {
  const target = cnameTargetOf(repo);
  let name = domain;
  const chain = [];
  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    const c = await safe(() => resolver.resolveCname(name));
    if (c.code && !EMPTY_CODES.has(c.code)) return { state: 'unreadable', found: [] };
    const next = (c.list ?? []).map(norm)[0];
    if (!next) break;
    chain.push(next);
    if (next === target) return { state: 'ok', found: chain };
    name = next;
  }
  if (chain.length) return { state: 'wrong', found: chain };
  const [v4, v6] = [await safe(() => resolver.resolve4(name)), await safe(() => resolver.resolve6(name))];
  if ((v4.code && !EMPTY_CODES.has(v4.code)) || (v6.code && !EMPTY_CODES.has(v6.code))) return { state: 'unreadable', found: [] };
  const found = [...(v4.list ?? []), ...(v6.list ?? [])].map(norm);
  if (!found.length) return { state: 'missing', found: [] };
  const foreign = found.filter((a) => !PAGES_IPV4.includes(a) && !PAGES_IPV6.includes(a));
  return foreign.length ? { state: 'wrong', found: foreign } : { state: 'ok', found };
}

/** Read-only look at the Pages settings: the domain GitHub has for the site and whether HTTPS is enforced. `gh.call` is the injected client (GET only). */
export async function pagesDomainSettings(gh, repo) {
  try {
    const cur = await gh.call('GET', `/repos/${repo}/pages`);
    return { readable: true, cname: typeof cur?.cname === 'string' ? cur.cname.toLowerCase() : null, httpsEnforced: cur?.https_enforced === true };
  } catch (e) { return { readable: false, status: e?.status ?? 'error' }; }
}

/** The one word that sums the situation up (the card of the dashboard). `dns` / `settings` are the results above (`settings` may be `null` = not asked). */
export function stateOf({ domain, dns, settings }) {
  if (!dns) return 'unknown';
  if (dns.state === 'unreadable') return 'unknown';
  if (dns.state !== 'ok') return 'dns';
  if (!settings?.readable) return 'dns-ok';
  if (settings.cname !== domain) return 'settings';
  return settings.httpsEnforced ? 'ok' : 'https';
}

/** DNS + settings of the domain and the state. Either source may be missing (`resolver` / `gh` = `null`): the state is then the honest `unknown` / `dns-ok`, never a pass. */
export async function inspectDomain({ domain, repo, resolver = null, gh = null }) {
  const dns = resolver ? await checkDns({ domain, repo, resolver }) : null;
  const settings = gh && dns?.state === 'ok' ? await pagesDomainSettings(gh, repo) : null;
  return { dns, settings, state: stateOf({ domain, dns, settings }) };
}

/** Resolver of the real network (node:dns), short timeouts. Used by `doctor --online` and the dashboard task; tests never call it. */
export function defaultResolver() {
  const r = new Resolver({ timeout: 4000, tries: 2 });
  return { resolveCname: (n) => r.resolveCname(n), resolve4: (n) => r.resolve4(n), resolve6: (n) => r.resolve6(n) };
}
