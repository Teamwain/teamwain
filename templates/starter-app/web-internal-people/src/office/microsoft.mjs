// Microsoft 365 (T103e, #1203; T103p, #1224). The office reads only the files, folders and lists an administrator chose, one by one, and it cannot write into them:
// - It has no password at Microsoft. It proves who it is with a short-lived token signed by its own key; Microsoft reads the public part at the address of the gate (`/m365/keys`).
// - By itself it sees nothing (`Files.SelectedOperations.Selected`, `Lists.SelectedOperations.Selected`). An administrator signs in once for each of them, that sign-in lets the office READ that one thing, and it is thrown away.
import { signOffice } from './office-key.mjs';

export const SUBJECT = 'company-office';
export const GRAPH = 'https://graph.microsoft.com/v1.0';
const AUDIENCE = 'api://AzureADTokenExchange', LOGIN = 'https://login.microsoftonline.com';
const LIMIT_MS = 15_000, FILE_MAX = 20 * 1024 * 1024;
export const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const fail = (why) => { throw Object.assign(new Error(why), { name: 'Outside', why }); };
export const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

export const issuerOf = (env) => { const url = URL.parse(env.GATE_URL ?? ''); return url?.protocol === 'https:' ? `${url.origin}/m365` : ''; };
export const backOf = (env) => { const url = URL.parse(env.ADMIN_URL ?? ''); return url?.protocol === 'https:' ? `${url.origin}/microsoft` : ''; };

/** Who the office is, signed by itself, for one reader only (`aud`): a token for Microsoft is worth nothing at Google. */
export async function proof(ctx, aud = AUDIENCE) {
  const iss = issuerOf(ctx.env), now = Math.floor(Date.now() / 1000);
  if (!iss) fail('setup');
  try { return await signOffice(ctx, { iss, sub: SUBJECT, aud, iat: now - 30, nbf: now - 30, exp: now + 300, jti: crypto.randomUUID() }); } catch (e) { return e.name === 'NoSeal' ? fail('setup') : Promise.reject(e); }
}
/** No answer (a broken line, too late) is not a bad file: `away`, the last data stay for a while. */
export const outside = async (work) => { try { return await work(); } catch { return fail('away'); } };
/** A token from Microsoft. What it says about an error stays in the log only as its number: the text could hold a name. */
async function token(ctx, { tenant, client }, fields) {
  const body = new URLSearchParams({ client_id: client, client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: await proof(ctx), ...fields });
  const res = await outside(() => ctx.fetch(`${LOGIN}/${tenant}/oauth2/v2.0/token`, { method: 'POST', signal: AbortSignal.timeout(LIMIT_MS), body }));
  if (res.status >= 500) fail('away');
  const said = await res.json().catch(() => null);
  if (!res.ok || typeof said?.access_token !== 'string') { console.log(JSON.stringify({ event: 'microsoft-refused', codes: [said?.error_codes].flat().filter(Number.isInteger).slice(0, 5) })); fail('refused'); }
  return said.access_token;
}
export const officeToken = (ctx, m365) => token(ctx, m365, { grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' });

export const graph = async (ctx, key, path, init = {}) => outside(() => ctx.fetch(`${GRAPH}${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, ...init.headers }, signal: AbortSignal.timeout(LIMIT_MS) }));

/** What the sign-in of the administrator may do for the one moment: give the office the right to read a file or a folder, or a list. */
const scopeOf = (wants) => `https://graph.microsoft.com/${wants.what === 'list' ? 'Sites' : 'Files'}.ReadWrite.All`;
/** Starts the sign-in of the administrator. @returns {Promise<string>} the address at Microsoft */
export async function startSignIn(ctx, m365, wants) {
  const state = random(), verifier = random(), challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  const at = new Date(ctx.now).toISOString(), old = new Date(ctx.now - 10 * 60_000).toISOString();
  await ctx.db.batch([ctx.db.prepare('DELETE FROM sign_ins WHERE at < ?').bind(old), ctx.db.prepare('INSERT INTO sign_ins (state, verifier, wants, actor, at) VALUES (?, ?, ?, ?, ?)').bind(state, verifier, JSON.stringify(wants), ctx.me, at)]);
  const url = new URL(`${LOGIN}/${m365.tenant}/oauth2/v2.0/authorize`);
  for (const [k, v] of Object.entries({ client_id: m365.client, response_type: 'code', redirect_uri: backOf(ctx.env) || fail('setup'), response_mode: 'query', scope: scopeOf(wants), state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' })) url.searchParams.set(k, v);
  return url.href;
}

/** `https://firma.sharepoint.com/…` as Graph wants it (https://learn.microsoft.com/graph/api/shares-get). */
const shareId = (link) => `u!${btoa(String.fromCharCode(...new TextEncoder().encode(link))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`;
export const isFileLink = (link) => { const url = URL.parse(String(link ?? '')); return url?.protocol === 'https:' && /(?:^|\.)sharepoint\.com$/.test(url.hostname) && !url.username; };

/** `https://acme.sharepoint.com/sites/team/Lists/Orders/AllItems.aspx` or a shared link to one: a list, not a file. */
export const isListLink = (link) => { const path = URL.parse(String(link))?.pathname ?? ''; return /^\/:l:\//.test(path) || (!/^\/:/.test(path) && /\/Lists\/(?:[^/.]+\/?|[^/]+\/[^/]+\.aspx)$/i.test(path)); }; // a file in a folder called Lists is a file
/** Which list the link leads to, asked with the sign-in of the administrator. */
async function findList(ctx, key, link) {
  const url = URL.parse(link), direct = /^(.*?)\/Lists\/([^/]+)/.exec(url.pathname), ask = async (path) => { const res = await graph(ctx, key, path); return res.ok ? res.json() : fail(res.status >= 500 ? 'away' : 'file'); };
  if (!direct) { const l = await ask(`/shares/${shareId(link)}/list?$select=id,displayName,parentReference`), site = l.parentReference?.siteId; return site ? { site, list: l.id, name: l.displayName } : fail('file'); }
  const site = (await ask(`/sites/${url.hostname}${direct[1] ? `:${direct[1]}` : ''}?$select=id`)).id, want = `${url.origin}${direct[1]}/Lists/${direct[2]}/`.toLowerCase();
  for (let next = `/sites/${encodeURIComponent(site)}/lists?$select=id,displayName,webUrl&$top=200`, n = 0; next && n < 20; n += 1) {
    const got = await ask(next), found = got.value?.find((l) => `${String(l.webUrl).toLowerCase()}/`.startsWith(want)), more = String(got['@odata.nextLink'] ?? '');
    if (found) return { site, list: found.id, name: found.displayName };
    next = more.startsWith(`${GRAPH}/`) ? more.slice(GRAPH.length) : '';
  }
  return fail('file');
}
/** Which file or folder. An Excel or CSV file is read as a table, everything else as it is. */
async function findItem(ctx, key, link) {
  const found = await graph(ctx, key, `/shares/${shareId(link)}/driveItem?$select=id,name,file,folder,parentReference`), item = found.ok ? await found.json() : fail('file'), drive = item.parentReference?.driveId;
  if (!(item.file || item.folder) || typeof item.id !== 'string' || typeof drive !== 'string') fail('file');
  return { what: item.file && /\.(?:xlsx|xlsm|csv)$/i.test(item.name) ? 'table' : 'files', name: item.name, drive, item: item.id, folder: Boolean(item.folder) };
}

/** The administrator came back from Microsoft: the office gets the right to read that one thing, the sign-in is used once and forgotten. */
export async function finishSignIn(ctx, m365, { state, code }) {
  const row = await ctx.db.prepare('DELETE FROM sign_ins WHERE state = ? AND actor = ? AND at > ? RETURNING verifier, wants').bind(String(state ?? ''), ctx.me, new Date(ctx.now - 10 * 60_000).toISOString()).first();
  if (!row || typeof code !== 'string' || !code) fail('again');
  const wants = JSON.parse(row.wants), key = await token(ctx, m365, { grant_type: 'authorization_code', code, redirect_uri: backOf(ctx.env), code_verifier: row.verifier, scope: scopeOf(wants) });
  const isList = wants.what === 'list', { name, what = 'list', ...place } = await (isList ? findList : findItem)(ctx, key, wants.link);
  const path = isList ? `/sites/${encodeURIComponent(place.site)}/lists/${encodeURIComponent(place.list)}` : `/drives/${encodeURIComponent(place.drive)}/items/${encodeURIComponent(place.item)}`;
  const given = await graph(ctx, key, `${path}/permissions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roles: ['read'], grantedToV2: { application: { id: m365.client } } }) });
  if (!given.ok) fail('right');
  return { ...wants, what, name: String(name).slice(0, 120), place };
}

/** Reads the file when it changed since `mark`. @returns {Promise<{ same: true }|{ mark: string, name: string, bytes: Uint8Array }>} */
export async function readFileOf(ctx, key, { drive, item }, mark) {
  const path = `/drives/${encodeURIComponent(drive)}/items/${encodeURIComponent(item)}`, res = await graph(ctx, key, `${path}?$select=id,name,size,cTag`);
  if (res.status === 403 || res.status === 404) fail('lost');
  const about = res.ok ? await outside(() => res.json()) : fail('away');
  if (mark && about.cTag === mark) return { same: true };
  if (about.size > FILE_MAX) fail('big');
  if (ctx.spent) ctx.spent.n += 1; // Microsoft sends us on to another address, and Cloudflare counts that question too
  const file = await graph(ctx, key, `${path}/content`);
  if (!file.ok) fail('away');
  const bytes = new Uint8Array(await outside(() => file.arrayBuffer()));
  return bytes.length > FILE_MAX ? fail('big') : { mark: String(about.cTag ?? ''), name: about.name, bytes };
}

/** One text for the person who looks after Microsoft 365: they paste it into https://shell.azure.com and it prints two numbers. It gives the office no access to any file. */
export const setupScript = (env) => `NAME="Company office"
APP=$(az ad app create --display-name "$NAME" --sign-in-audience AzureADMyOrg --web-redirect-uris "${backOf(env)}" --required-resource-accesses '[{"resourceAppId":"00000003-0000-0000-c000-000000000000","resourceAccess":[{"id":"bd61925e-3bf4-4d62-bc0b-06b06c96d95c","type":"Role"},{"id":"863451e7-0667-486c-a5d6-d135439485f0","type":"Scope"}]}]' --query appId -o tsv)
az ad sp create --id "$APP" -o none
az ad app federated-credential create --id "$APP" --parameters '{"name":"company-office","issuer":"${issuerOf(env)}","subject":"${SUBJECT}","audiences":["${AUDIENCE}"]}' -o none
sleep 30
az ad app permission admin-consent --id "$APP"
echo "Tenant: $(az account show --query tenantId -o tsv)"
echo "Application: $APP"`;
/** The second text, only for a company that wants lists too: whoever does not run it gives nothing more. It gives the office no access to any list by itself. */
export const listsScript = (m365) => `APP="${m365.client}"
az ad app permission add --id "$APP" --api 00000003-0000-0000-c000-000000000000 --api-permissions 23c5a9bd-d900-4ecf-be26-a0689755d9e5=Role 89fe6a52-be36-487e-b7d8-d061c450a026=Scope
sleep 30
az ad app permission admin-consent --id "$APP"`;
