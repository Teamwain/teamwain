// The desk (T103a, #1203): the one address a colleague needs. They see only the apps they may enter, and two buttons. A Worker of its own: the code that changes the list of people is not in it.
// The same lock as in every app of the company (../../../web-internal/src/index.mjs): the sign-in is signed by Cloudflare for this desk and the list says yes on every request.
import { isAud, signInToken, signedInEmail } from '../access-jwt.mjs';
import { readWhole } from '../body.mjs';
import { APPS_CLOSED, lockedResponse, pickLang, sealed } from '../locked.mjs';
import { isAdmin } from '../people.mjs';
import { MESSAGE_MAX, addMessage, appsOf, messages, setting } from './data.mjs';
import { button, esc, field, form, head, link, page, pageFile, refill, row, rows, safeUrl, section, when } from './ui.mjs';
import { DESK, words } from './words.mjs';

const FORM_MAX = 32 * 1024;
const T = words(DESK);

const tile = (a) => { const url = safeUrl(a.url), inner = `<i class="icon" aria-hidden="true">${esc([...a.name][0]?.toUpperCase())}</i><div><strong>${esc(a.name)}</strong><span>${esc(a.about)}</span></div>`; return `<li>${url ? `<a class="tile" href="${esc(url)}">${inner}</a>` : `<div class="tile">${inner}</div>`}</li>`; };

async function desk({ db, email, lang, env, sent }) {
  const t = T(lang), apps = await appsOf(db, email), mine = await messages(db, { state: ['new', 'work', 'done'], email, limit: 5 });
  const admin = safeUrl(env.ADMIN_URL) && await isAdmin(db, email) ? link(safeUrl(env.ADMIN_URL), t('office')) : '';
  return (sent ? `<p class="wait" role="status">${esc(t('sent'))}</p>` : '') + head(t('title'), apps.length ? '' : t('none')) + (apps.length ? `<ul class="tiles">${apps.map(tile).join('')}</ul>` : '')
    + `<div class="buttons">${link('/missing', t('miss'))}${link('/problem', t('broken'))}${admin}</div>`
    + (mine.length ? section(t('yours'), rows(mine.map((m) => row(m.text, `${t(`state-${m.state}`)} · ${when(m.at, lang)}${m.answer ? ` · ${m.answer}` : ''}`)))) : '');
}

async function write({ db, email, lang, url }, kind) {
  const t = T(lang), apps = kind === 'problem' ? await appsOf(db, email) : [], wanted = url.searchParams.get('app');
  const pick = apps.length ? `<label>${esc(t('where'))}<select name="aud">${apps.map((a) => `<option value="${a.aud}"${a.aud === wanted ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}<option value="">${esc(t('elsewhere'))}</option></select></label>` : '';
  return head(t(kind === 'problem' ? 'whatBroken' : 'whatMiss')) + form(kind, {}, `${pick}${field(t(kind === 'problem' ? 'whatBroken' : 'whatMiss'), 'text', { type: 'area', max: MESSAGE_MAX, required: true })}<div class="buttons">${button(t('send'), { main: true })}${link('/', t('back'))}</div>`) + `<p><small>${esc(t('goes'))}</small></p>`;
}
const KINDS = { '/problem': 'problem', '/missing': 'wish' };

async function save({ db, email }, kind, data) {
  const words = String(data.get('text') ?? '').trim(), aud = data.get('aud') || null;
  if (words.length < 3 || words.length > MESSAGE_MAX || (aud !== null && !isAud(aud))) return false;
  return addMessage(db, { kind, aud: kind === 'problem' ? aud : null, email, text: words });
}

async function handle(request, env) {
  const email = await signedInEmail(request, env.TEAM_DOMAIN, env.DESK_AUD);
  if (!email) return lockedResponse(request, 'no-valid-sign-in');
  const url = new URL(request.url);
  let input = request;
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin) return lockedResponse(request, 'foreign-origin');
    input = await readWhole(request, FORM_MAX);
    if (!input) return new Response(null, { status: 413 });
  } else if (request.method !== 'GET') return new Response(null, { status: 405 });
  // After the whole body: somebody removed while it is on the way must not get through.
  if (await env.PEOPLE.mayEnter(signInToken(request)) !== true) return lockedResponse(request, await env.PEOPLE.appsClosed(signInToken(request)) === true ? APPS_CLOSED : 'not-on-the-list');
  const db = env.DB, lang = pickLang(request), look = await setting(db, 'look', {}), kind = Object.hasOwn(KINDS, url.pathname) ? KINDS[url.pathname] : null;
  const ctx = { db, email, lang, url, env, sent: url.searchParams.has('sent') };
  const file = request.method === 'GET' ? await pageFile(url.pathname, env, look) : null;
  if (file) return file;
  if (!kind && url.pathname !== '/') return new Response(null, { status: 404 });
  if (request.method === 'POST') {
    if (!kind) return new Response(null, { status: 405 });
    const data = await input.formData();
    if (await save(ctx, kind, data)) return new Response(null, { status: 303, headers: { Location: '/?sent' } });
    return page({ lang, title: T(lang)('title'), look, status: 400, body: `<p class="fail" role="alert">${esc(T(lang)('notSent'))}</p>${refill(await write(ctx, kind), kind, [...data])}` });
  }
  return page({ lang, title: T(lang)('title'), look, body: kind ? await write(ctx, kind) : await desk(ctx) });
}

export default {
  async fetch(request, env) {
    try { return sealed(await handle(request, env)); } catch { return sealed(lockedResponse(request, 'list-unavailable')); }
  },
};
