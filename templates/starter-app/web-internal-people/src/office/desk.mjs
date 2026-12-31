// The desk (T103a, #1203): the one address a colleague needs. They see the apps they may enter, two buttons, and the names of apps an administrator offers to be asked for (T139, #1295). A Worker of its own: the code that changes the list of people is not in it.
// The same lock as in every app of the company (../../../web-internal/src/index.mjs): the sign-in is signed by Cloudflare for this desk and the list says yes on every request.
import { isAud, signInToken, signedInEmail } from '../access-jwt.mjs';
import { readWhole } from '../body.mjs';
import { APPS_CLOSED, lockedResponse, pickLang, sealed } from '../locked.mjs';
import { isAdmin } from '../people.mjs';
import { REMOVED_DAYS } from '../retention.mjs';
import { aboutPage } from './about.mjs';
import { alike } from './alike.mjs';
import { MESSAGE_MAX, PER_DAY, addMessage, appsOf, confirmRepair, messages, reopenRepair, setting, toConfirm, unanswered } from './data.mjs';
import { askLink, askPage, askedOf } from './parts/ask.mjs';
import { ASKS_A_DAY, askAgain, askFor, others, takeBack, waitingFor } from './requests.mjs';
import { act, button, esc, field, form, head, link, page, pageFile, refill, row, rows, safeUrl, section, waiting, when } from './ui.mjs';
import { DESK, words } from './words.mjs';

const FORM_MAX = 32 * 1024;
const T = words(DESK);

const tile = (t, a, more = '') => { const url = safeUrl(a.url), inner = `<i class="icon" aria-hidden="true">${esc([...a.name][0]?.toUpperCase())}</i><div><strong>${esc(a.name)}</strong><span>${esc(a.about)}</span></div>`; return `<li class="stack">${url ? `<a class="tile card" href="${esc(url)}">${inner}</a>` : `<div class="tile card">${inner}</div>`}<a class="btn quiet" href="/about?app=${a.aud}" aria-label="${esc(`${t('aboutApp')}: ${a.name}`)}">${esc(t('aboutApp'))}</a>${more}</li>`; };

/** Colleagues who want to enter an app this person is responsible for. Without the connection to the core no button could work. */
const asked = (t, list, core) => (list.length ? section(t('forYou'), list.map((r) => waiting(t('wants', { who: r.email, name: r.name }), t(core ? 'wantsNote' : 'wantsAdmin'), !core ? '' : act('let-in', { id: r.id }, t('letIn'), { main: true }) + act('refuse', { id: r.id }, t('refuse')))).join('')) : '');
const other = (t, a) => row(a.name, [a.about, a.state === 'asked' ? t('asked') : a.state === 'refused' ? t('refused', { n: REMOVED_DAYS }) : ''].filter(Boolean).join(' · '), a.state === 'refused' ? '' : act(a.state ? 'unask' : 'ask', { aud: a.aud }, t(a.state ? 'unask' : 'ask')));

const SENTENCE_MAX = 300;
/** One sentence on one line, '' = none; null = too long. */
const sentenceOf = (data) => { const said = String(data.get('text') ?? '').replace(/\s+/g, ' ').trim(); return said.length > SENTENCE_MAX ? null : said; };
/** "Does it work now?" (T205, #1416). Two forms, so that Enter in the sentence never says yes. */
const askRepair = (t, m, lang) => waiting(m.text, [m.name, `${t('state-done')} ${when(m.done_at, lang)}`].filter(Boolean).join(' · '), act('works', { id: m.id, done: m.done_at }, t('worksYes')) + form('still', { id: m.id, done: m.done_at }, field(t('worksMore'), 'text', { max: SENTENCE_MAX }) + button(t('worksNo'))));
const stateOf = (t, m) => t(`state-${m.state}`) + (m.state !== 'done' ? '' : m.works === 'yes' ? ` · ${t('worksSaid')}` : m.kind === 'problem' && unanswered(m) ? ` · ${t('worksSilent')}` : '');

/** The buttons of the front page. @returns {Promise<boolean>} done */
async function press({ db, email, env, request }, data) {
  const action = data.get('action'), aud = data.get('aud'), id = data.get('id');
  if (action === 'ask' || action === 'unask') return isAud(aud) && (action === 'ask' ? askFor : takeBack)(db, email, aud);
  if (action === 'works' || action === 'still') {
    const said = sentenceOf(data), done = String(data.get('done') ?? '');
    return /^\d{1,12}$/.test(id) && said !== null && (action === 'works' ? confirmRepair(db, email, Number(id), done) : reopenRepair(db, email, Number(id), done, said));
  }
  if (action !== 'let-in' && action !== 'refuse') return false;
  try { return /^\d{1,12}$/.test(id) && await env.CORE.answer(signInToken(request), Number(id), action === 'let-in') === true; } catch { console.log(JSON.stringify({ event: 'answer-failed' })); return false; }
}

/** The question a "still not" that was not written belongs to; undefined = it is not there any more. What was written stays in its form. */
const stillAsked = async ({ db, email }, data) => (data.get('action') === 'still' ? (await toConfirm(db, email)).find((m) => String(m.id) === data.get('id')) : undefined);
/** Why it did not work: the limit for a day is said with the time it ends, or a new colleague would try on and on. */
async function whyNot({ db, email, lang }, data) {
  const asks = await stillAsked({ db, email }, data);
  if (asks && asks.done_at === data.get('done')) return T(lang)(sentenceOf(data) === null ? 'worksLong' : 'fullDay', { n: sentenceOf(data) === null ? SENTENCE_MAX : PER_DAY });
  const again = data.get('action') === 'ask' && isAud(data.get('aud')) ? await askAgain(db, email, data.get('aud')) : null;
  return again ? T(lang)('tooMany', { n: ASKS_A_DAY, at: when(again, lang) }) : T(lang)('notDone');
}

async function desk({ db, email, lang, env, sent }) {
  const t = T(lang), apps = await appsOf(db, email), mine = await messages(db, { state: ['new', 'work', 'done'], email, limit: 5 }), more = await others(db, email), repaired = await toConfirm(db, email), byAi = await askedOf(db);
  const admin = safeUrl(env.ADMIN_URL) && await isAdmin(db, email) ? link(safeUrl(env.ADMIN_URL), t('office')) : '';
  return (sent ? `<p class="wait" role="status">${esc(t('sent'))}</p>` : '') + asked(t, await waitingFor(db, email), env.CORE) + (repaired.length ? section(t('works'), repaired.map((m) => askRepair(t, m, lang)).join('')) : '') + head(t('title'), apps.length ? '' : t('none')) + (apps.length ? `<ul class="tiles">${apps.map((a) => tile(t, a, byAi.has(a.aud) ? askLink(lang, a) : '')).join('')}</ul>` : '')
    + `<div class="buttons">${link('/missing', t('miss'))}${link('/problem', t('broken'))}${admin}</div>`
    + (more.length ? section(t('others'), rows(more.map((a) => other(t, a))), t('othersNote')) : '')
    + (mine.length ? section(t('yours'), rows(mine.map((m) => row(m.text, `${stateOf(t, m)} · ${when(m.at, lang)}${m.answer ? ` · ${m.answer}` : ''}`)))) : '');
}

async function write({ db, email, lang, url }, kind) {
  const t = T(lang), apps = kind === 'problem' ? await appsOf(db, email) : [], wanted = url.searchParams.get('app');
  const pick = apps.length ? `<label>${esc(t('where'))}<select name="aud">${apps.map((a) => `<option value="${a.aud}"${a.aud === wanted ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}<option value="">${esc(t('elsewhere'))}</option></select></label>` : '';
  return head(t(kind === 'problem' ? 'whatBroken' : 'whatMiss')) + form(kind, {}, `${pick}${field(t(kind === 'problem' ? 'whatBroken' : 'whatMiss'), 'text', { type: 'area', max: MESSAGE_MAX, required: true })}<div class="buttons">${button(t('send'), { main: true })}${link('/', t('back'))}</div>`) + `<p><small>${esc(t('goes'))}</small></p>`;
}
const KINDS = { '/problem': 'problem', '/missing': 'wish' };

const fits = (text) => text.length >= 3 && text.length <= MESSAGE_MAX;
async function save({ db, email }, kind, data) {
  const words = String(data.get('text') ?? '').trim(), aud = data.get('aud') || null;
  if (!fits(words) || (aud !== null && !isAud(aud))) return false;
  return addMessage(db, { kind, aud: kind === 'problem' ? aud : null, email, text: words });
}

/** Apps like the one somebody wishes for (T193, #1399), only among those they see on the front page. Whatever goes wrong here, the wish is sent as if nothing was found. */
async function similar({ db, email }, text) {
  try { return alike(text, [...(await appsOf(db, email)).map((a) => ({ ...a, mine: true })), ...await others(db, email)]); } catch { console.log(JSON.stringify({ event: 'alike-failed' })); return []; }
}
/** Every button carries the wish along, so it is never lost. */
function suggest({ lang }, text, found) {
  const t = T(lang), state = (a) => (a.mine ? t('haveIt') : a.state === 'asked' ? t('asked') : a.state === 'refused' ? t('refused', { n: REMOVED_DAYS }) : '');
  const go = (a) => (a.mine ? safeUrl(a.url) && link(safeUrl(a.url), t('open')) : a.state ? '' : act('ask', { aud: a.aud, text }, t('ask')));
  return head(t('alike'), t('alikeNote')) + rows(found.map((a) => row(a.name, [a.about, state(a)].filter(Boolean).join(' · '), go(a)))) + act('wish', { sure: 'yes', text }, t('noneOfThem'), { main: true });
}

/** What was sent from "I miss an app" or "Something does not work". */
async function receive(ctx, kind, data, look) {
  const { lang } = ctx, t = T(lang), text = String(data.get('text') ?? '').trim(), asks = kind === 'wish' && data.get('action') === 'ask';
  const show = (body, fail) => page({ lang, title: t('title'), look, status: fail ? 400 : 200, body: (fail ? `<p class="fail" role="alert">${esc(fail)}</p>` : '') + body });
  if (asks && await press(ctx, data)) return new Response(null, { status: 303, headers: { Location: '/' } });
  const found = asks || (kind === 'wish' && data.get('sure') !== 'yes' && fits(text)) ? await similar(ctx, text) : [];
  if (found.length) return show(suggest(ctx, text, found), asks ? await whyNot(ctx, data) : '');
  if (!asks && await save(ctx, kind, data)) return new Response(null, { status: 303, headers: { Location: '/?sent' } });
  return show(refill(await write(ctx, kind), kind, [...data]), asks ? await whyNot(ctx, data) : t('notSent'));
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
  const ctx = { db, email, lang, url, env, request, sent: url.searchParams.has('sent') };
  const file = request.method === 'GET' ? await pageFile(url.pathname, env, look) : null;
  if (file) return file;
  const about = request.method === 'GET' && url.pathname === '/about' ? await aboutPage(ctx) : request.method === 'GET' && url.pathname === '/ask' ? await askPage(ctx) : null;
  if (about) return page({ lang, title: about.title, look, body: about.body });
  if (!kind && url.pathname !== '/') return new Response(null, { status: 404 });
  if (request.method === 'POST') {
    const data = await input.formData();
    if (!kind && await press(ctx, data)) return new Response(null, { status: 303, headers: { Location: data.get('action') === 'still' ? '/?sent' : '/' } });
    if (!kind) return page({ lang, title: T(lang)('title'), look, status: 400, body: `<p class="fail" role="alert">${esc(await whyNot(ctx, data))}</p>${await stillAsked(ctx, data) ? refill(await desk(ctx), 'still', [...data], data.get('id')) : await desk(ctx)}` });
    return receive(ctx, kind, data, look);
  }
  return page({ lang, title: T(lang)('title'), look, body: kind ? await write(ctx, kind) : await desk(ctx) });
}

export default {
  async fetch(request, env) {
    try { return sealed(await handle(request, env)); } catch { return sealed(lockedResponse(request, 'list-unavailable')); }
  },
};
