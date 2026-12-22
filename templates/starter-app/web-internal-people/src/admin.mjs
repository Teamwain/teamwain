// Managing people (T84b, #811): locked, administrators only. A separate Worker, so the public one has no code that changes the list.
// Every request: 1. sign-in signed by Cloudflare for THIS app, 2. the person is an administrator in the list right now, 3. a change must come from this very page.
// The form is read whole before step 2, and every change asks once more in its own transaction (people.mjs).
import { readWhole } from './body.mjs';
import { cleanEmail, isAud, signedInEmail } from './access-jwt.mjs';
import { lockedResponse, pickLang } from './locked.mjs';
import { renderPage } from './page.mjs';
import { addApp, addPerson, allow, claimFirstAdmin, deny, isAdmin, overview, removeApp, removePerson, setRole } from './people.mjs';

const NAME_MAX = 80;
const FORM_MAX = 16 * 1024;

/** action -> what must be filled in, and the change itself. */
const ACTIONS = {
  add: [['email', 'role'], (db, me, f) => addPerson(db, me, f.email, f.role)],
  remove: [['email'], (db, me, f) => removePerson(db, me, f.email)],
  'make-admin': [['email'], (db, me, f) => setRole(db, me, f.email, 'admin')],
  'make-user': [['email'], (db, me, f) => setRole(db, me, f.email, 'user')],
  'add-app': [['aud', 'name'], (db, me, f) => addApp(db, me, f.aud, f.name)],
  'remove-app': [['aud'], (db, me, f) => removeApp(db, me, f.aud)],
  allow: [['email', 'aud'], (db, me, f) => allow(db, me, f.email, f.aud)],
  deny: [['email', 'aud'], (db, me, f) => deny(db, me, f.email, f.aud)],
};

function readFields(form) {
  const text = (k) => { const v = form.get(k); return typeof v === 'string' ? v.trim() : ''; };
  return {
    email: cleanEmail(text('email')),
    role: ['admin', 'user'].includes(text('role')) ? text('role') : null,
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
    throw e;
  }
}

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
  if (request.method === 'GET') return renderPage(pickLang(request), await overview(env.DB));
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  if (foreign) return lockedResponse(request, 'foreign-origin');
  if (!input) return new Response(null, { status: 413 });
  const error = await change(env.DB, me, await input.formData());
  return error ? renderPage(pickLang(request), await overview(env.DB), error) : new Response(null, { status: 303, headers: { Location: '/' } });
}

export default {
  async fetch(request, env) {
    try { return await handle(request, env); } catch { return lockedResponse(request, 'list-unavailable'); }
  },
};
