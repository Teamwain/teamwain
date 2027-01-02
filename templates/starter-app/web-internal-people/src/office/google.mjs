// Google Drive (T103r, #1226; Filip 27. 12. 2026). The company gets one address, like a colleague. Whoever wants an app to read a document, a table or a folder shares it with that address as a viewer; nothing else can be seen.
// No password and no right to the whole company (no key of the service account, no domain-wide delegation): the office proves who it is with its own short-lived token (the same as for Microsoft), Google lends it ten minutes of the address, only for reading (files, and since T116 events of calendars shared with it).
import { FILE_COLUMNS, MOST, allowance, typeOf } from './drive.mjs';
import { fail, outside, proof, SUBJECT } from './microsoft.mjs';

const DRIVE = 'https://www.googleapis.com/drive/v3', LIMIT_MS = 20_000, FILE_MAX = 20 * 1024 * 1024, NAME = 'company-office', FOLDER = 'application/vnd.google-apps.folder';
/** What documents of Google come out as; everything else in the Drive is a file and stays as it is. A form, a map or a shortcut is no file. */
const OUT = { 'application/vnd.google-apps.document': ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'], 'application/vnd.google-apps.spreadsheet': ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], 'application/vnd.google-apps.presentation': ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'], 'application/vnd.google-apps.drawing': ['pdf', 'application/pdf'] };
const isFile = (f) => Boolean(OUT[f.mimeType]) || !String(f.mimeType).startsWith('application/vnd.google-apps.');
const nameOf = (f) => (OUT[f.mimeType] ? `${f.name}.${OUT[f.mimeType][0]}` : String(f.name));

export const NUMBER = /^\d{6,20}$/, ADDRESS = /^[a-z0-9-]{6,30}@[a-z0-9-]{6,30}\.iam\.gserviceaccount\.com$/;
const pool = (number) => `//iam.googleapis.com/projects/${number}/locations/global/workloadIdentityPools/${NAME}/providers/${NAME}`;

const json = (body, key) => ({ method: 'POST', signal: AbortSignal.timeout(LIMIT_MS), headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) });
/** Ten minutes of the address, only for reading files and events. What Google says about an error stays in the log only as its status: the text could hold a name. */
export async function googleToken(ctx, { number, address }) {
  const ask = async (step, url, init, field) => {
    const res = await outside(() => ctx.fetch(url, init));
    if (res.status >= 500 || res.status === 429) fail('away');
    const got = (await res.json().catch(() => null))?.[field];
    if (!res.ok || typeof got !== 'string') { console.log(JSON.stringify({ event: 'google-refused', step, status: res.status })); fail('refused'); }
    return got;
  };
  const mine = await ask('sts', 'https://sts.googleapis.com/v1/token', json({ grantType: 'urn:ietf:params:oauth:grant-type:token-exchange', audience: pool(number), scope: 'https://www.googleapis.com/auth/cloud-platform', requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token', subjectToken: await proof(ctx, `https:${pool(number)}`), subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt' }), 'access_token');
  return ask('address', `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(address)}:generateAccessToken`, json({ scope: ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/calendar.events.readonly'], lifetime: '600s' }, mine), 'accessToken');
}

const get = async (ctx, key, path) => {
  const res = await outside(() => ctx.fetch(`${DRIVE}${path}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(LIMIT_MS) }));
  if (res.ok) return res;
  if (res.status !== 403) return fail(res.status === 404 ? 'lost' : 'away');
  const why = (await res.json().catch(() => null))?.error?.errors?.[0]?.reason ?? '';
  return fail(why === 'exportSizeLimitExceeded' ? 'big' : /^cannot(?:Download|Export|Copy)/.test(why) ? 'closed' : /rateLimit|Quota|accessNotConfigured/i.test(why) ? 'away' : 'lost'); // `closed` = we see it, but its owner lets nobody download it
};
/** The same, read to the end: an answer that breaks off on the way is no answer. */
const said = async (...what) => { const res = await get(...what); return outside(() => res.json()); };
const ABOUT = 'id,name,mimeType,size,modifiedTime,trashed,driveId,capabilities(canListChildren)';
async function about(ctx, key, id) { const f = await said(ctx, key, `/files/${encodeURIComponent(id)}?fields=${ABOUT}&supportsAllDrives=true`); return f.trashed ? fail('lost') : f; }
/** A folder with limited access: we see that it is there, and the list of what is in it comes back empty instead of refused. */
const isShut = (f) => f.capabilities?.canListChildren === false;

/** `https://docs.google.com/spreadsheets/d/<id>/edit`, `https://drive.google.com/drive/folders/<id>`…: the number of the file, or null. */
export function idIn(link) {
  const url = URL.parse(String(link ?? ''));
  if (url?.protocol !== 'https:' || !['docs.google.com', 'drive.google.com'].includes(url.hostname) || url.username) return null;
  const id = /\/(?:d|folders)\/([\w-]{10,100})(?:\/|$)/.exec(url.pathname)?.[1] ?? url.searchParams.get('id');
  return /^[\w-]{10,100}$/.test(id ?? '') ? id : null;
}
/** The link leads to one sheet of a table and not to the first one: its name is not in the link, so the person has to write it. */
export const oneSheet = (link) => /[#?&]gid=(?!0(?:\D|$))\d/.test(String(link));
/** What the link leads to, as the connections keep it. `lost` = nobody has shared it with the address. */
export async function findGoogle(ctx, key, id) {
  const f = await about(ctx, key, id), folder = f.mimeType === FOLDER;
  if (!folder && !isFile(f)) fail('file');
  if (folder && isShut(f)) fail('lost'); // said now, not after it was connected
  if (folder && f.driveId === f.id) f.name = (await said(ctx, key, `/drives/${encodeURIComponent(id)}?fields=name`)).name ?? f.name; // the top folder of every shared drive is called the same, the drive is not
  return { what: !folder && /\.(?:xlsx|xlsm|csv)$/i.test(nameOf(f)) ? 'table' : 'files', name: (folder ? String(f.name) : nameOf(f)).slice(0, 120), place: { item: f.id, folder } };
}

const row = (f, folder) => [nameOf(f), folder, typeOf(nameOf(f)), Number(f.size) || 0, String(f.modifiedTime ?? '').slice(0, 16), String(f.id)];
/** Every file of a folder and of the folders in it, or the one file. */
export async function googleFiles(ctx, key, place) {
  if (!place.folder) return { rows: [[...FILE_COLUMNS], row(await about(ctx, key, place.item), '')], sheets: [] };
  const waiting = [[place.item, '']], seen = new Set([place.item]), rows = [];
  const top = await about(ctx, key, place.item);
  if (top.mimeType !== FOLDER || isShut(top)) fail('lost'); // the list of a folder nobody shares any more is empty, not refused
  const count = { asks: 1 };
  while (waiting.length) {
    const [id, path] = waiting.shift();
    for (let next = ''; next !== null;) {
      allowance(ctx, count);
      const q = new URLSearchParams({ q: `'${id}' in parents and trashed = false`, fields: `nextPageToken,incompleteSearch,files(${ABOUT})`, pageSize: String(MOST.items), supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', ...(next ? { pageToken: next } : {}) });
      const got = await said(ctx, key, `/files?${q}`);
      if (!Array.isArray(got.files) || got.incompleteSearch) fail('away');
      for (const f of got.files) {
        if (f.mimeType === FOLDER && !isShut(f)) { if (!seen.has(f.id)) { seen.add(f.id); waiting.push([f.id, path ? `${path}/${f.name}` : String(f.name)]); } } else if (rows.push(isFile(f) ? row(f, path) : [String(f.name), path, String(f.mimeType).split('.').at(-1), 0, String(f.modifiedTime ?? '').slice(0, 16), null]) > MOST.files) fail('many'); // a form, a map, a shortcut, a folder closed to us: it is there, but it cannot be opened
      }
      next = got.nextPageToken || null;
    }
  }
  rows.sort((a, b) => `${a[1]}/${a[0]}`.localeCompare(`${b[1]}/${b[0]}`));
  return { rows: [[...FILE_COLUMNS], ...rows], sheets: [] };
}
/** Does the file stand in this folder right now? Asked step by step upwards, as with Microsoft: the last list may be old and the file may have moved where this app must not look. */
export async function googleStandsIn(ctx, key, { item }, ticket) {
  for (let id = ticket, n = 0; n < MOST.deep; n += 1) {
    const f = await said(ctx, key, `/files/${encodeURIComponent(id)}?fields=id,parents,trashed&supportsAllDrives=true`);
    if (f.trashed || !f.parents?.[0]) fail('lost');
    if (f.parents.includes(item)) return;
    id = f.parents[0];
  }
  fail('lost');
}
/** One file when it changed since `mark`; a document of Google as Word, Excel or PowerPoint. @returns {Promise<{ same: true }|{ mark: string, name: string, bytes: Uint8Array }>} */
export async function googleFile(ctx, key, id, mark = '') {
  const f = await about(ctx, key, id), now = `${f.modifiedTime ?? ''} ${f.size ?? ''}`;
  if (mark && mark === now) return { same: true };
  if (!isFile(f)) fail('lost');
  if (Number(f.size) > FILE_MAX && !OUT[f.mimeType]) fail('big');
  const path = `/files/${encodeURIComponent(id)}`, res = await get(ctx, key, OUT[f.mimeType] ? `${path}/export?mimeType=${encodeURIComponent(OUT[f.mimeType][1])}` : `${path}?alt=media&supportsAllDrives=true`);
  const bytes = new Uint8Array(await outside(() => res.arrayBuffer()));
  return bytes.length > FILE_MAX ? fail('big') : { mark: now, name: nameOf(f), bytes };
}

/** One text for the person who looks after Google in the company: they paste it into https://shell.cloud.google.com and it prints a number and an address; the first thing that fails stops it, so nothing is made in another project (that is why no line joins two commands: `set -e` does not see the first of them). It gives the office no access to any file. */
/** `full` = what is said when Google allows no new project (an ordinary account may have only a few, and a deleted one counts for another month): then one that is there already does. No quotes in it. */
export const googleScript = (issuer, full) => `(set -e
PROJECT="office-$(date +%s)"
gcloud projects create "$PROJECT" --name="Company office" || { echo; echo '${full}'; gcloud projects list --format="value(projectId,name)"; read -r PROJECT; [ -n "$PROJECT" ]; }
gcloud config set project "$PROJECT"
gcloud services enable iam.googleapis.com sts.googleapis.com iamcredentials.googleapis.com drive.googleapis.com calendar-json.googleapis.com
NUMBER=$(gcloud projects describe "$PROJECT" --format="value(projectNumber)")
ADDRESS="${NAME}@$PROJECT.iam.gserviceaccount.com"
gcloud iam service-accounts describe "$ADDRESS" >/dev/null 2>&1 || gcloud iam service-accounts create ${NAME} --display-name="Company office"
gcloud iam workload-identity-pools describe ${NAME} --location=global >/dev/null 2>&1 || gcloud iam workload-identity-pools create ${NAME} --location=global
gcloud iam workload-identity-pools providers describe ${NAME} --location=global --workload-identity-pool=${NAME} >/dev/null 2>&1 && HOW=update-oidc || HOW=create-oidc
gcloud iam workload-identity-pools providers "$HOW" ${NAME} --location=global --workload-identity-pool=${NAME} --issuer-uri="${issuer}" --attribute-mapping="google.subject=assertion.sub" --attribute-condition="assertion.sub == '${SUBJECT}'"
sleep 20
gcloud iam service-accounts add-iam-policy-binding "$ADDRESS" --role=roles/iam.workloadIdentityUser --member="principal://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/${NAME}/subject/${SUBJECT}" --format=none
echo "Number: $NUMBER"
echo "Address: $ADDRESS")`;
