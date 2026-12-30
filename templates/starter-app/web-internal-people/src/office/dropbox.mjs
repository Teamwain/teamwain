// Dropbox (T105, #1230): one folder that belongs to the desk (Apps / the name of the app) and everything in it; nothing else of Dropbox can be seen, Dropbox itself makes sure of that. An administrator signs in once.
// The desk keeps a sealed access that can be ended from both sides. No password and no secret of the app: the sign-in is proved by a number made for it (PKCE). Checked in the description of the interface 27. 12. 2026, not yet with a real Dropbox.
import { FILE_COLUMNS, MOST, allowance, typeOf } from './drive.mjs';
import { fail, outside, random } from './microsoft.mjs';
import { open, seal } from './seal.mjs';

const API = 'https://api.dropboxapi.com', CONTENT = 'https://content.dropboxapi.com', LIMIT_MS = 15_000, FILE_MAX = 20 * 1024 * 1024, PURPOSE = 'suite:dropbox', SCOPE = 'files.metadata.read files.content.read';
export const DROPBOX_APP = /^[a-z0-9]{10,30}$/;
export const dropboxBack = (env) => { const url = URL.parse(env.ADMIN_URL ?? ''); return url?.protocol === 'https:' ? `${url.origin}/dropbox` : ''; };

async function token(ctx, fields) {
  const res = await outside(() => ctx.fetch(`${API}/oauth2/token`, { method: 'POST', body: new URLSearchParams(fields), signal: AbortSignal.timeout(LIMIT_MS) }));
  if (res.status >= 500 || res.status === 429) fail('away');
  const said = await res.json().catch(() => null);
  return res.ok && typeof said?.access_token === 'string' ? said : fail('refused');
}
/** The access for a few hours and whose Dropbox it leads to. */
export const dropboxKey = async (ctx, conf) => ({ account: conf.account, access: (await token(ctx, { grant_type: 'refresh_token', client_id: conf.app, refresh_token: await open(ctx.env, String(conf.key ?? ''), PURPOSE).catch((e) => fail(e.name === 'NoSeal' ? 'setup' : 'refused')) })).access_token });

/** Has the access the desk keeps ended? Only what Dropbox refuses has; no answer says nothing. */
export const dropboxDead = (ctx, conf) => dropboxKey(ctx, conf).then(() => false, (e) => { if (e.name !== 'Outside') throw e; return e.why === 'refused'; });

/** The way to the sign-in at Dropbox. @returns {Promise<string>} its address */
export async function startDropbox(ctx, app) {
  const state = random(), verifier = random(), challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  await ctx.db.batch([ctx.db.prepare('DELETE FROM sign_ins WHERE at < ?').bind(new Date(ctx.now - 10 * 60_000).toISOString()), ctx.db.prepare('INSERT INTO sign_ins (state, verifier, wants, actor, at) VALUES (?, ?, ?, ?, ?)').bind(state, verifier, JSON.stringify({ dropbox: app }), ctx.me, new Date(ctx.now).toISOString())]);
  const url = new URL('https://www.dropbox.com/oauth2/authorize');
  for (const [k, v] of Object.entries({ client_id: app, response_type: 'code', redirect_uri: dropboxBack(ctx.env) || fail('setup'), token_access_type: 'offline', scope: SCOPE, state, code_challenge: challenge, code_challenge_method: 'S256' })) url.searchParams.set(k, v);
  return url.href;
}
/** The administrator came back. @returns {Promise<{ app: string, account: string, key: string }>} what the desk keeps, the access sealed */
export async function finishDropbox(ctx, { state, code }) {
  const row = await ctx.db.prepare("DELETE FROM sign_ins WHERE state = ? AND actor = ? AND at > ? AND json_extract(wants, '$.dropbox') IS NOT NULL RETURNING verifier, wants").bind(String(state ?? ''), ctx.me, new Date(ctx.now - 10 * 60_000).toISOString()).first();
  if (!row || typeof code !== 'string' || !code) fail('again');
  const app = JSON.parse(row.wants).dropbox, said = await token(ctx, { grant_type: 'authorization_code', code, code_verifier: row.verifier, client_id: app, redirect_uri: dropboxBack(ctx.env) });
  const more = String(said.scope ?? '').split(' ').filter((s) => s && !SCOPE.split(' ').includes(s) && s !== 'account_info.read');
  return typeof said.refresh_token === 'string' && typeof said.account_id === 'string' ? { app, account: said.account_id, key: await seal(ctx.env, said.refresh_token, PURPOSE), more } : fail('refused');
}
/** Ends the access at Dropbox too. @returns {Promise<boolean>} false = it did not work, a person has to do it there */
export async function endDropbox(ctx, conf) { try { const res = await ctx.fetch(`${API}/2/auth/token/revoke`, { method: 'POST', headers: { Authorization: `Bearer ${(await dropboxKey(ctx, conf)).access}` }, signal: AbortSignal.timeout(LIMIT_MS) }); await res.body?.cancel(); return res.ok; } catch { return false; } }

async function ask(ctx, key, path, body) {
  const res = await outside(() => ctx.fetch(`${API}/2/files/${path}`, { method: 'POST', headers: { Authorization: `Bearer ${key.access}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(LIMIT_MS) }));
  if (res.ok) return outside(() => res.json());
  if (res.status === 409) { const said = await res.json().catch(() => null); return fail(/^reset\b/.test(said?.error_summary ?? '') ? 'away' : 'lost'); } // `reset` = the list has to be read from the beginning, the next round does it
  await res.body?.cancel();
  return fail(res.status === 401 || res.status === 403 ? 'refused' : 'away');
}
/** The folder the file stands in, as people see it, without the name of the file. */
const folderOf = (f) => String(f.path_display ?? '').split('/').slice(1, -1).join('/');
/** What an administrator confirmed holds for one Dropbox, never for the one somebody signs in to after it. */
const same = (key, place) => (place.account && place.account === key.account ? undefined : fail('lost'));
export async function dropboxFiles(ctx, key, place) {
  same(key, place);
  const count = { asks: 0 }, rows = [];
  for (let next = { path: '', recursive: true, limit: 1000 }, way = 'list_folder'; next; way = 'list_folder/continue') {
    allowance(ctx, count);
    const got = await ask(ctx, key, way, next); if (!Array.isArray(got.entries)) fail('away');
    for (const f of got.entries) if (f['.tag'] === 'file' && rows.push([String(f.name), folderOf(f), typeOf(String(f.name)), Number(f.size) || 0, String(f.server_modified ?? '').slice(0, 16), f.is_downloadable === false ? null : String(f.id)]) > MOST.files) fail('many');
    next = got.has_more ? { cursor: got.cursor || fail('away') } : null;
  }
  rows.sort((a, b) => `${a[1]}/${a[0]}`.localeCompare(`${b[1]}/${b[0]}`));
  return { rows: [[...FILE_COLUMNS], ...rows], sheets: [] };
}
/** The access sees nothing but this folder, so what it finds by its number stands there; a deleted file is not found. */
export async function dropboxHas(ctx, key, place, ticket) { same(key, place); if (!/^id:[\w-]{1,200}$/.test(ticket) || (await ask(ctx, key, 'get_metadata', { path: ticket }))['.tag'] !== 'file') fail('lost'); }
export async function dropboxFile(ctx, key, { item }) {
  const res = await outside(() => ctx.fetch(`${CONTENT}/2/files/download`, { method: 'POST', headers: { Authorization: `Bearer ${key.access}`, 'Dropbox-API-Arg': JSON.stringify({ path: item }) }, signal: AbortSignal.timeout(LIMIT_MS) }));
  if (!res.ok) { await res.body?.cancel(); fail(res.status === 409 ? 'lost' : res.status === 401 ? 'refused' : 'away'); }
  let about; try { about = JSON.parse(res.headers.get('dropbox-api-result') ?? ''); } catch { return fail('away'); }
  if (about.size > FILE_MAX) { await res.body?.cancel(); fail('big'); }
  const bytes = new Uint8Array(await outside(() => res.arrayBuffer()));
  return bytes.length > FILE_MAX ? fail('big') : { mark: String(about.rev ?? ''), name: String(about.name), bytes };
}
