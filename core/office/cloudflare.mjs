// core/office/cloudflare.mjs - T103j (#1203): the few calls to Cloudflare that set up the office of a company. The key comes from the environment or a hidden question, it is never printed and never written to a file.
const API = 'https://api.cloudflare.com/client/v4', LIMIT_MS = 30_000, ROWS = 50, PAGES = 50, ID = /^[0-9a-f]{32}$/;

/** What the key must be allowed to do. The link opens the page of Cloudflare with everything chosen; the short names are from its guide "API token template URLs". */
const RIGHTS = [['workers_scripts', 'edit'], ['d1', 'edit'], ['workers_r2', 'edit'], ['teams', 'edit'], ['access', 'edit'], ['access_acct', 'edit'], ['account_api_tokens', 'edit'], ['workers_ci', 'edit'], ['account_settings', 'read']];
export const keyPage = (rights, name, account = '*') => `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${encodeURIComponent(JSON.stringify(rights.map(([key, type]) => ({ key, type }))))}&accountId=${account}&zoneId=all&name=${encodeURIComponent(name)}`;
export const KEY_PAGE = keyPage(RIGHTS, 'Teamwain setup');
export const KEYS_LIST = 'https://dash.cloudflare.com/profile/api-tokens';

/** What makes a thing of a list the same one again: its number, also when something else in it has changed meanwhile. */
const same = (row) => row?.id ?? row?.uuid ?? row?.build_token_uuid ?? JSON.stringify(row);

export class CloudflareError extends Error {
  constructor(status, code, path) { super(`Cloudflare ${status}${code ? ` (${code})` : ''}: ${path.replace(/[0-9a-f]{32}/g, '…')}`); this.status = status; this.code = code; } // the text of the answer may quote what was sent
}

/** A client of one account. `call(method, path, body)` -> `result`; `list(path)` -> every page of it, or an error: half a list would look like "it is not there" (`counted: false` = the total of this one is not to be trusted). */
export function cloudflare({ key, account, fetchImpl = fetch }) {
  const call = async (method, path, body, { headers = {}, whole = false } = {}) => {
    const res = await fetchImpl(`${API}${path.startsWith('/accounts') ? path : `/accounts/${account}${path}`}`, { method, redirect: 'error', headers: { Authorization: `Bearer ${key}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(LIMIT_MS) });
    const said = await res.json().catch(() => null);
    if (!res.ok || said?.success !== true) throw new CloudflareError(res.status, said?.errors?.[0]?.code, path.split('?')[0]);
    return whole ? said : said.result;
  };
  const list = async (path, options) => {
    const found = new Map(), short = (why) => new Error(`Cloudflare: ${path.split('?')[0]} ${why}, the list is not whole`);
    for (let page = 1; page <= PAGES; page += 1) {
      const said = await call('GET', `${path}${path.includes('?') ? '&' : '?'}page=${page}&per_page=${ROWS}`, undefined, { ...options, whole: true }), rows = [said.result?.buckets ?? said.result ?? []].flat(), { total_pages: pages, total_count: total } = said.result_info ?? {};
      const had = found.size; for (const row of rows) if (!found.has(same(row))) found.set(same(row), row);
      const silent = pages === undefined && total === undefined, more = silent ? rows.length === ROWS : pages > page || total > found.size; // T285: nobody said how many there are, so a full page means there may be more; a longer one than asked for is everything at once
      if (rows.length && more && found.size === had) { if (total > had && options?.counted !== false) throw short(`gives the same page again, ${had} of ${total} items`); return [...found.values()]; } // it does not know pages and gave the same again, perhaps in another order
      if (!rows.length || !more) return [...found.values()];
    }
    throw short(`has more than ${PAGES * ROWS} items`);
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
