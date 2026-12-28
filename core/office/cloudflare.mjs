// core/office/cloudflare.mjs - T103j (#1203): the few calls to Cloudflare that set up the office of a company. The key comes from the environment or a hidden question, it is never printed and never written to a file.
const API = 'https://api.cloudflare.com/client/v4', LIMIT_MS = 30_000, ID = /^[0-9a-f]{32}$/;

/** What the key must be allowed to do. The link opens the page of Cloudflare with everything chosen; the short names are from its guide "API token template URLs". */
const RIGHTS = [['workers_scripts', 'edit'], ['d1', 'edit'], ['workers_r2', 'edit'], ['teams', 'edit'], ['access', 'edit'], ['access_acct', 'edit'], ['account_api_tokens', 'edit'], ['workers_ci', 'edit'], ['account_settings', 'read']];
export const keyPage = (rights, name, account = '*') => `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${encodeURIComponent(JSON.stringify(rights.map(([key, type]) => ({ key, type }))))}&accountId=${account}&zoneId=all&name=${encodeURIComponent(name)}`;
export const KEY_PAGE = keyPage(RIGHTS, 'Teamwain setup');
export const KEYS_LIST = 'https://dash.cloudflare.com/profile/api-tokens';

export class CloudflareError extends Error {
  constructor(status, code, path) { super(`Cloudflare ${status}${code ? ` (${code})` : ''}: ${path.replace(/[0-9a-f]{32}/g, '…')}`); this.status = status; this.code = code; } // the text of the answer may quote what was sent
}

/** A client of one account. `call(method, path, body)` -> `result`; `list(path)` -> every page of it. */
export function cloudflare({ key, account, fetchImpl = fetch }) {
  const call = async (method, path, body, { headers = {}, whole = false } = {}) => {
    const res = await fetchImpl(`${API}${path.startsWith('/accounts') ? path : `/accounts/${account}${path}`}`, { method, redirect: 'error', headers: { Authorization: `Bearer ${key}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(LIMIT_MS) });
    const said = await res.json().catch(() => null);
    if (!res.ok || said?.success !== true) throw new CloudflareError(res.status, said?.errors?.[0]?.code, path.split('?')[0]);
    return whole ? said : said.result;
  };
  const list = async (path, options) => {
    const out = [];
    for (let page = 1; page <= 50; page += 1) {
      const said = await call('GET', `${path}${path.includes('?') ? '&' : '?'}page=${page}&per_page=50`, undefined, { ...options, whole: true }), rows = [said.result?.buckets ?? said.result ?? []].flat();
      out.push(...rows);
      const { total_pages: pages, total_count: total } = said.result_info ?? {};
      if (!rows.length || !(pages > page || total > out.length)) break;
    }
    return out;
  };
  const sql = async (database, text, params = []) => (await call('POST', `/d1/database/${database}/query`, { sql: text, params }))[0]?.results ?? [];
  /** Several changes in one request: Cloudflare runs them as a batch, all of them or none. `list` = [text, params] */
  const batch = (database, list) => call('POST', `/d1/database/${database}/query`, { batch: list.map(([text, params = []]) => ({ sql: text, params })) });
  return { account, call, list, sql, batch };
}

/** The account the key belongs to. More of them = the person has to say which one, nothing is guessed. */
export async function findAccount({ key, wanted, fetchImpl }) {
  const all = await cloudflare({ key, account: '', fetchImpl }).list('/accounts');
  const mine = wanted ? all.filter((a) => a.id === wanted) : all;
  if (mine.length !== 1 || !ID.test(mine[0].id)) throw Object.assign(new Error('account'), { accounts: all.map((a) => ({ id: a.id, name: String(a.name) })) });
  return { id: mine[0].id, name: String(mine[0].name) };
}
