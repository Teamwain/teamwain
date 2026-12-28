// Notion (T105, #1230): a page as text and a database as a table. The office has the key of one connection the company made for it; it sees only what somebody shared with that connection, and here only what an administrator connected.
// Checked in the documentation 27. 12. 2026 (version 2026-12-01), not yet with a real Notion.
import { MOST, allowance } from './drive.mjs';
import { fail, outside } from './microsoft.mjs';
import { open } from './seal.mjs';
import { LIMITS, long, tidy } from './tabular.mjs';

const API = 'https://api.notion.com/v1', VERSION = '2026-12-01', LIMIT_MS = 15_000, PAGE = 100, COLUMNS = 100;
export const NOTION_KEY = /^(?:ntn|secret)_[A-Za-z0-9_-]{20,200}$/;
const ID = /^[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}$/;

/** A sealed key of a suite. One nobody can open any more does not work, one that cannot be opened at all means the desk is not set up. */
export const keyOf = (kind) => async (ctx, conf) => open(ctx.env, String(conf.key ?? ''), `suite:${kind}`).catch((e) => fail(e.name === 'NoSeal' ? 'setup' : 'refused'));

/** `missing` = what a 404 means: Notion says the same about what is not there and what nobody shared. */
async function ask(ctx, key, path, body) {
  const res = await outside(() => ctx.fetch(`${API}${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${key}`, 'Notion-Version': VERSION, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(LIMIT_MS) }));
  if (res.ok) return outside(() => res.json());
  await res.body?.cancel();
  return fail({ 400: 'other', 401: 'refused', 403: 'lost', 404: 'lost', 406: 'many' }[res.status] ?? 'away');
}
/** Does the key work? Throws when it does not. */
export const tryNotion = (ctx, key) => ask(ctx, key, '/users/me');

/** `https://www.notion.so/acme/Prices-2c1f…`, `https://app.notion.com/…`, `?p=` of a page opened over a table: the number of the page or of the database, or null. */
export function notionId(link) {
  const url = URL.parse(String(link ?? ''));
  if (url?.protocol !== 'https:' || url.username || !/(?:^|\.)notion\.(?:so|com|site)$/.test(url.hostname)) return null;
  const said = [url.searchParams.get('p'), /(?:^|[-/])([0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(url.pathname.replace(/\/$/, ''))?.[1]].find((v) => ID.test(v ?? ''));
  return said ? said.replaceAll('-', '').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') : null;
}
const wordsOf = (list) => (Array.isArray(list) ? list.map((r) => r?.plain_text ?? '').join('') : '');
const titleOf = (page) => tidy(wordsOf(Object.values(page.properties ?? {}).find((p) => p?.type === 'title')?.title)) || 'Notion';

/** What the link leads to. A database with more tables in it needs the name of one (`sheet`), or people would read the wrong one. */
export async function findNotion(ctx, key, id, sheet = '') {
  const page = await ask(ctx, key, `/pages/${id}`).catch((e) => (['other', 'lost'].includes(e.why) ? null : Promise.reject(e)));
  if (page) return page.in_trash ? fail('lost') : { what: 'files', name: `${titleOf(page).slice(0, 110)}.md`, place: { item: page.id, folder: false } };
  const base = await ask(ctx, key, `/databases/${id}`).catch((e) => fail(e.why === 'other' ? 'lost' : e.why)), all = Array.isArray(base.data_sources) ? base.data_sources : [];
  const one = sheet ? all.find((s) => tidy(s.name).toLowerCase() === tidy(sheet).toLowerCase()) : all.length === 1 ? all[0] : null;
  if (!all.length || base.in_trash) fail('lost');
  return one ? { what: 'list', name: (tidy(one.name) || tidy(wordsOf(base.title)) || 'Notion').slice(0, 120), place: { list: one.id } } : fail('sheet');
}

const day = (d) => (d?.start ? `${d.start}${d.end ? ` – ${d.end}` : ''}` : null);
/** Somebody whose name the connection may not know is still somebody, so a task given to them does not look like nobody's. */
const nameOf = (v) => (v ? v.name || '…' : null);
/** Notion promises no more than 25 people, pieces of a text or parts of a sum in one answer: from there on the cell says that it may not be all, like every text that was cut. */
const CUT = 25, more = (list, text) => (Array.isArray(list) && list.length >= CUT ? long(`${text ?? ''} […]`.trim()) : text);
const joined = (list) => (Array.isArray(list) ? more(list, long(list.filter((v) => v !== null && v !== '').join(', ')) || null) : null);
/** What Notion computed: a number, a text, yes or no, a date. What it could not finish, or what has no shape here, is said, never left out. */
const computed = (v) => { if (['incomplete', 'unsupported'].includes(v?.type)) return '[…]'; const got = v?.type === 'date' ? day(v.date) : v?.type === 'array' ? joined((v.array ?? []).map(plain)) : v?.[v?.type]; return got === null || got === undefined ? null : typeof got === 'object' ? '[…]' : typeof got === 'string' ? long(got) : got; };
/** A value of a property as people see it in the table. */
function plain(p) {
  const v = p?.[p?.type];
  switch (p?.type) {
    case 'title': case 'rich_text': return more(v, wordsOf(v) ? long(wordsOf(v)) : null);
    case 'number': case 'checkbox': case 'url': case 'email': case 'phone_number': case 'created_time': case 'last_edited_time': return v ?? null;
    case 'select': case 'status': case 'created_by': case 'last_edited_by': return nameOf(v);
    case 'multi_select': case 'people': case 'files': return joined((v ?? []).map(nameOf));
    case 'date': return day(v);
    case 'unique_id': return v ? `${v.prefix ? `${v.prefix}-` : ''}${v.number}` : null;
    case 'formula': case 'rollup': return computed(v);
    default: return v === null || v === undefined || (Array.isArray(v) && !v.length) ? null : '[…]'; // only inside a sum: a relation and the like
  }
}
const SHOWN = new Set(['title', 'rich_text', 'number', 'checkbox', 'url', 'email', 'phone_number', 'created_time', 'last_edited_time', 'select', 'status', 'created_by', 'last_edited_by', 'multi_select', 'people', 'files', 'date', 'unique_id', 'formula', 'rollup']);

/** A database: the columns by the numbers Notion knows them by (`only` = `{ name: number }`), so a name somebody swaps brings no other column. */
export async function notionGrid(ctx, key, { list }, only = null) {
  const count = { asks: 0 }; allowance(ctx, count);
  const about = await ask(ctx, key, `/data_sources/${encodeURIComponent(list)}`); if (about.in_trash) fail('lost');
  const names = new Map(Object.entries(only ?? {}).map(([name, k]) => [k, name])), seen = new Set(), columns = [];
  for (const p of Object.values(about.properties ?? {})) {
    if (!SHOWN.has(p.type) || (only && !names.has(p.id))) continue;
    const said = tidy(p.name).slice(0, LIMITS.name - 6).trim() || p.id;
    let title = names.get(p.id) ?? said; for (let n = 2; !only && seen.has(title.toLowerCase()); n += 1) title = `${said} (${n})`;
    seen.add(title.toLowerCase()); columns.push({ id: p.id, title });
  }
  if (!columns.length) fail('file');
  if (columns.length > COLUMNS) fail('many');
  const rows = [], path = `/data_sources/${encodeURIComponent(list)}/query?${columns.map((c) => `filter_properties=${encodeURIComponent(c.id)}`).join('&')}`;
  for (let cursor; cursor !== null;) {
    allowance(ctx, count);
    const got = await ask(ctx, key, path, { page_size: PAGE, result_type: 'page', ...(cursor ? { start_cursor: cursor } : {}) });
    if (!Array.isArray(got.results)) fail('away');
    if (got.request_status?.type === 'incomplete') fail('many');
    for (const page of got.results) { const by = new Map(Object.values(page.properties ?? {}).map((p) => [p.id, p])); rows.push(columns.map((c) => plain(by.get(c.id)))); }
    cursor = got.has_more ? got.next_cursor || fail('away') : null;
  }
  return { rows: [columns.map((c) => c.title), ...rows], sheets: [], keys: columns.map((c) => c.id) };
}

/** One page in the shape of a folder with one file. */
export async function notionPage(ctx, key, { item }) {
  const page = await ask(ctx, key, `/pages/${encodeURIComponent(item)}`); if (page.in_trash) fail('lost');
  return { page, row: [`${titleOf(page).slice(0, 110)}.md`, '', 'md', 0, String(page.last_edited_time ?? '').slice(0, 16), page.id] };
}
/** The text of the page. `part` = something of it could not be read (a video, a page nobody shared, the end of a very long one), so nobody takes it for the whole. */
export async function notionFile(ctx, key, { item }) {
  const { page, row } = await notionPage(ctx, key, { item }), got = await ask(ctx, key, `/pages/${encodeURIComponent(item)}/markdown?markdown_version=v2`);
  if (typeof got.markdown !== 'string') fail('away');
  return { mark: String(page.last_edited_time ?? ''), name: row[0], bytes: new TextEncoder().encode(got.markdown), part: got.truncated === true || Boolean(got.unknown_block_ids?.length) };
}
/** At most so many rows of a database fit into the questions of one round. */
export const NOTION_ROWS = (MOST.asks - 1) * PAGE;
