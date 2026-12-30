// Ported from <upstream> scripts/release/lib/gh.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// scripts/release/lib/gh.mjs — malý klient GitHub REST/GraphQL (fetch, bez závislostí). Token z GH_TOKEN, repo z GITHUB_REPOSITORY.
// `fetchImpl` jde vložit pro testy. Chyby nesou `status` a `body`; GET/HEAD se opakují při síti, 5xx a 429 (GitHub občas vrací 500/502/504).
// POUCENI(#1968): neidempotentní požadavek (POST/PUT/PATCH/DELETE) se po 5xx ani chybě sítě neopakuje (první mohl projít) — jen po 429 / vyčerpaném limitu
// nebo s `retryUnsafe`; sloučení po neúspěšném PUT ověří `putMerge` (core/train/put-merge.mjs) GETem na PR (stejná hlava = úspěch).

import { loadProjectConfig } from '#core/config/index.mjs';
import { githubAddresses } from './host.mjs';

const USER_AGENT = 'teamwain-release-train';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function ghClient({ token = process.env.GH_TOKEN, repo = process.env.GITHUB_REPOSITORY || loadProjectConfig().project.repo, fetchImpl = fetch, retries = 3, backoffMs = 2000, host } = {}) {
  const { api: API } = githubAddresses(host);
  if (!token) throw new Error('GH_TOKEN chybí');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) throw new Error('repo (GITHUB_REPOSITORY / config.project.repo) chybí nebo nemá tvar owner/repo');

  async function raw(method, path, body, { retryUnsafe = false } = {}) {
    const safe = retryUnsafe || method === 'GET' || method === 'HEAD';
    if (path.startsWith('http') && !path.startsWith(`${API}/`)) throw new Error('GitHub: an address outside the API is refused, the token goes nowhere else');
    const url = path.startsWith('http') ? path : `${API}${path.startsWith('/repos/') || path === '/graphql' ? path : `/repos/${repo}${path}`}`;
    for (let attempt = 0; ; attempt += 1) {
      let res;
      try {
        res = await fetchImpl(url, {
          method,
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': USER_AGENT, ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch (err) {
        if (safe && attempt < retries) { await sleep(backoffMs * 2 ** attempt); continue; }
        throw err;
      }
      const limited = res.status === 429 || (res.status === 403 && res.headers?.get?.('x-ratelimit-remaining') === '0'); // limit = požadavek neprovedl
      if (((safe && res.status >= 500) || limited) && attempt < retries) { await sleep(backoffMs * 2 ** attempt); continue; }
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      return { status: res.status, ok: res.ok, data, headers: res.headers };
    }
  }

  /** Vrátí JSON, nebo vyhodí chybu se statusem. */
  async function call(method, path, body, opts) {
    const r = await raw(method, path, body, opts);
    if (!r.ok) { const e = new Error(`${method} ${path} → HTTP ${r.status}: ${typeof r.data === 'string' ? r.data : JSON.stringify(r.data)?.slice(0, 300)}`); e.status = r.status; e.body = r.data; throw e; }
    return r.data;
  }

  /**
   * Všechny stránky seznamu (per_page=100), nejvýš 30. Výpis delší než 30 stránek se jinak potichu ořízne; `strict: true` v tom případě
   * vyhodí výjimku (statusy schválení: oříznutý výpis by mohl schovat terminální status — fail closed).
   */
  async function paginate(path, { strict = false } = {}) {
    const out = [];
    for (let page = 1; page <= 30; page += 1) {
      const sep = path.includes('?') ? '&' : '?';
      const data = await call('GET', `${path}${sep}per_page=100&page=${page}`);
      const items = Array.isArray(data) ? data : (data?.workflow_runs ?? data?.jobs ?? data?.files ?? []);
      out.push(...items);
      if (items.length < 100) return out;
    }
    if (strict) throw new Error(`výpis ${path} má víc než 30 stránek`);
    return out;
  }

  const graphql = async (query, variables) => {
    const data = await call('POST', '/graphql', { query, variables }, { retryUnsafe: true }); // dotazy a mutace nastavující stav (draft/ready/auto-merge) jsou idempotentní
    if (data.errors?.length) throw new Error(`GraphQL: ${data.errors.map((e) => e.message).join('; ')}`);
    return data.data;
  };

  return { repo, raw, call, paginate, graphql };
}
