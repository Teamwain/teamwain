// Managing people (T84b, #811): locked, administrators only. A separate Worker, so the public one has no code that changes the list.
// Every request: 1. sign-in signed by Cloudflare for THIS app, 2. the person is an administrator in the list right now, 3. a change must come from this very page.
// The form is read whole before step 2, and every change asks once more in its own transaction (people.mjs).
import { readWhole } from './body.mjs';
import { cleanEmail, isAud, signedInEmail } from './access-jwt.mjs';
import { lockedResponse, pickLang, sealed } from './locked.mjs';
import { renderConfirm, renderForeign, renderPage } from './page.mjs';
import { addApp, addPerson, allow, claimFirstAdmin, deny, isAdmin, isForeign, overview, removeApp, removePerson, restorePerson, setClosed, setRole } from './people.mjs';
import { tidy } from './retention.mjs';

const NAME_MAX = 80;
const FORM_MAX = 16 * 1024;
const ROLES = ['admin', 'creator', 'user'];
/** After these the page also shows what the administrator does next: the invitation, or where else to remove the person. */
const WITH_NEXT_STEP = ['add', 'remove'];

/** action -> what must be filled in, and the change itself. */
const ACTIONS = {
  add: [['email', 'role'], (db, me, f) => addPerson(db, me, f.email, f.role)],
  remove: [['email'], (db, me, f) => removePerson(db, me, f.email)],
  restore: [['email'], (db, me, f) => restorePerson(db, me, f.email)],
  'make-admin': [['email'], (db, me, f) => setRole(db, me, f.email, 'admin')],
  'make-creator': [['email'], (db, me, f) => setRole(db, me, f.email, 'creator')],
  'make-user': [['email'], (db, me, f) => setRole(db, me, f.email, 'user')],
  'add-app': [['aud', 'name'], (db, me, f) => addApp(db, me, f.aud, f.name)],
  'remove-app': [['aud'], (db, me, f) => removeApp(db, me, f.aud)],
  allow: [['email', 'aud'], (db, me, f) => allow(db, me, f.email, f.aud)],
  deny: [['email', 'aud'], (db, me, f) => deny(db, me, f.email, f.aud)],
  'close-apps': [[], (db, me) => setClosed(db, me, true)],
  'open-apps': [[], (db, me) => setClosed(db, me, false)],
};

function readFields(form) {
  const text = (k) => { const v = form.get(k); return typeof v === 'string' ? v.trim() : ''; };
  return {
    email: cleanEmail(text('email')),
    role: ROLES.includes(text('role')) ? text('role') : null,
    aud: isAud(text('aud')) ? text('aud') : null,
    // One spelling per name: invisible characters and runs of spaces would make two apps look the same.
    name: text('name').length <= NAME_MAX ? text('name').normalize('NFC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim() : null,
  };
}

/** Runs one change. -> null when done, else the key of the message for the administrator. */
async function change(db, me, form) {
  const action = form.get('action');
  if (!Object.hasOwn(ACTIONS, action)) return 'invalid';
  const [needed, apply] = ACTIONS[action];
  const fields = readFields(form);
  if (needed.some((k) => !fields[k])) return 'invalid';
  try { await apply(db, me, fields); return null; } catch (e) {
    const message = String(e?.message);
    if (message.includes('last-admin')) return 'last-admin';
    if (message.includes('UNIQUE')) return 'exists';
    if (message.includes('FOREIGN KEY')) return 'invalid';
    if (/not-returnable|no such table: removed/.test(message)) return 'not-returnable';
    if (/no such table: stop|CHECK constraint/.test(message)) return 'not-ready';
    throw e;
  }
}

/** The person to be added when the administrator should first be told that they are from another company, else null. */
async function unconfirmedForeigner(db, form) {
  if (form.get('action') !== 'add' || form.get('foreign') === 'yes') return null;
  const { email, role } = readFields(form);
  return email && role && await isForeign(db, email) ? { email, role } : null;
}

/** Optional addresses from the settings; anything but https is left out and the page shows only the text. */
const link = (v) => { const url = URL.parse(v ?? ''); return url?.protocol === 'https:' ? url.href : null; };

/** `email` if it is an administrator now, else null. The first one comes from the settings, only while the list has none. */
async function adminOf(email, env) {
  if (email === cleanEmail(env.FIRST_ADMIN_EMAIL)) await claimFirstAdmin(env.DB, email);
  return (await isAdmin(env.DB, email)) ? email : null;
}

async function handle(request, env) {
  const signed = await signedInEmail(request, env.TEAM_DOMAIN, env.ADMIN_AUD);
  if (!signed) return lockedResponse(request, 'not-an-administrator');
  const url = new URL(request.url);
  // Another site can make the browser of a signed-in administrator send a form here; its Origin gives it away.
  const foreign = request.headers.get('Origin') !== url.origin;
  // The body first, the rights after it: an administrator removed while the form is on the way must not get through.
  const input = request.method === 'POST' && !foreign ? await readWhole(request, FORM_MAX) : request;
  const me = await adminOf(signed, env);
  if (!me) return lockedResponse(request, 'not-an-administrator');
  if (url.pathname !== '/') return new Response(null, { status: 404 });
  const question = url.searchParams.get('confirm');
  if (request.method === 'GET' && ['close-apps', 'open-apps'].includes(question)) return renderConfirm(pickLang(request), question);
  const page = async (options) => renderPage(pickLang(request), await overview(env.DB), { me, members: link(env.GITHUB_MEMBERS_URL), appsUrl: link(env.APPS_URL), ...options });
  if (request.method === 'GET') return page({ next: url.searchParams.has('done') });
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  if (foreign) return lockedResponse(request, 'foreign-origin');
  if (!input) return new Response(null, { status: 413 });
  const form = await input.formData();
  const foreigner = await unconfirmedForeigner(env.DB, form);
  if (foreigner) return renderForeign(pickLang(request), foreigner);
  const error = await change(env.DB, me, form);
  // No name and no e-mail in the address: it stays in the browser and in logs. The page finds the person in the history.
  return error ? page({ error }) : new Response(null, { status: 303, headers: { Location: WITH_NEXT_STEP.includes(form.get('action')) ? '/?done' : '/' } });
}

export default {
  async fetch(request, env) {
    try { return sealed(await handle(request, env)); } catch { return sealed(lockedResponse(request, 'list-unavailable')); }
  },
  /** Once a day (`crons` in wrangler.admin.toml), started by Cloudflare only. A failure is thrown, so that Cloudflare shows the run as failed; the next day does the rest. */
  async scheduled(_event, env) { await tidy(env.DB); },
};
