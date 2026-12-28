// The pages of the administrator (T103a, #1203): all apps on one page, one page for each app, the settings. Called by admin.mjs only for a person who is an administrator right now.
import { isAud } from '../access-jwt.mjs';
import { LEVELS, allApps, markSeen, messages, notices, oneApp, peopleOf, saveCard, saveSetting, setMessage, setting } from './data.mjs';
import { ask } from './part.mjs';
import { PARTS } from './parts/index.mjs';
import { keepSecret, markGone, secretApps, unmarked } from './shared.mjs';
import { act, button, check, esc, field, form, head, link, page, pageFile, refill, row, rows, safeUrl, section, waiting, when } from './ui.mjs';
import { OFFICE, words } from './words.mjs';

const T = words(OFFICE);
const FORM_MAX = 64 * 1024;
const text = (f, name, max) => { const v = f.get(name); return typeof v === 'string' && v.length <= max ? v.normalize('NFC').replace(/[^\S\n]+/g, ' ').trim() : null; };

/** What an app shows when no part knows more. */
const plainState = (t, app) => (app.state === 'running' ? { state: 'off', text: t('unknown') } : { state: 'off', text: t(app.state) });

async function statesOf(ctx, apps, parts) {
  const known = new Map(apps.map((a) => [a.aud, plainState(T(ctx.lang), a)]));
  for (const p of parts) for (const [aud, s] of await ask(`states-${p.id}`, () => p.states(ctx, apps), new Map())) if (known.has(aud) && apps.find((a) => a.aud === aud).state === 'running') known.set(aud, s);
  return known;
}

function messageCard(t, m) {
  const title = t(m.kind === 'problem' ? 'reports' : 'wishes', { who: m.email, text: m.text });
  const main = m.kind === 'problem' && m.state === 'new' ? act('message', { id: m.id, state: 'work' }, t('repair'), { main: true }) : '';
  return waiting(title, `${m.name ?? ''}${m.state === 'work' ? ` · ${t('inWork')}` : ''}`, `${main}${act('message', { id: m.id, state: 'done' }, t('done'))}${act('message', { id: m.id, state: 'closed' }, t('refuse'))}`)
    + (m.state === 'work' ? `<details><summary>${esc(t('repair'))}</summary><p>${esc(t('repairHow'))}</p><pre>${esc(taskOf(m))}</pre></details>` : '');
}

/** The text an administrator hands to the AI: what a colleague wrote stands apart, as data. */
const taskOf = (m) => JSON.stringify({ app: m.name ?? null, reported: m.at, context: m.context, text: m.text }, null, 1);

/** The sentence for a notice; a part that is not here any more leaves its kind as it is. */
const sentence = (n, lang, parts) => parts.map((p) => p.says(n, lang)).find(Boolean) ?? { title: n.kind, note: '' };
const news = (ctx, list, parts) => rows(list.map((n) => { const s = sentence(n, ctx.lang, parts); return row(n.name ? `${n.name}: ${s.title}` : s.title, `${s.note ? `${s.note} ` : ''}${when(n.at, ctx.lang)}`); }));

async function overviewPage(ctx, parts) {
  const { db, lang } = ctx, t = T(lang), apps = await allApps(db);
  const states = await statesOf(ctx, apps, parts), broken = apps.filter((a) => states.get(a.aud).state === 'bad'), unsure = apps.some((a) => a.state === 'running' && a.level !== 'tool' && states.get(a.aud).state === 'off');
  const waits = [...(await messages(db)).map((m) => messageCard(t, m))];
  for (const p of parts) waits.push(...await ask(`waiting-${p.id}`, () => p.waiting(ctx), []));
  const notes = new Map(apps.map((a) => [a.aud, [states.get(a.aud).text]]));
  for (const p of parts) for (const [aud, note] of await ask(`notes-${p.id}`, () => p.notes(ctx, apps), new Map())) notes.get(aud)?.push(note);
  const fresh = await notices(db, { unseen: true, limit: 20 });
  // "Everything runs" is said only when it is known about every watched app.
  const title = broken.length ? t('broken', { names: broken.map((a) => a.name).join(', ') }) : apps.length && !unsure ? t('allRuns') : t('unsure');
  const list = apps.length ? rows(apps.map((a) => row(a.name, notes.get(a.aud).join(' · '), `<span>${esc(t(a.level))}</span>`, { state: states.get(a.aud).state, href: `/app?id=${a.aud}` }))) : `<p>${esc(t('noApps'))}</p>`;
  return { title: t('overview'), body: head(title, t(waits.length ? 'waits' : 'nothingWaits')) + waits.join('') + (fresh.length ? section(t('news'), news(ctx, fresh, parts) + act('seen', { id: fresh[0].id }, t('seen'))) : '') + section(t('apps'), list) };
}

async function appPage(ctx, parts) {
  const { db, lang, url } = ctx, t = T(lang), aud = url.searchParams.get('id');
  const app = isAud(aud) ? await oneApp(db, aud) : null;
  if (!app) return null;
  const state = (await statesOf(ctx, [app], parts)).get(aud), people = await peopleOf(db, aud), marked = app.sensitive || (await secretApps(db)).has(aud);
  const more = [];
  for (const p of parts) more.push(await ask(`app-${p.id}`, () => p.onApp(ctx, app), ''));
  const past = await notices(db, { aud, limit: 10 });
  return { title: app.name, body: [
    `<div class="head"><h1>${esc(app.name)}</h1><p><i class="dot ${state.state}" aria-hidden="true"></i> ${esc(state.text)}</p></div>`,
    app.url ? `<div class="buttons">${link(safeUrl(app.url), t('open'))}</div>` : '',
    section(t('level'), `<form class="buttons" method="post"><input type="hidden" name="action" value="level"><input type="hidden" name="aud" value="${aud}">${LEVELS.map((l) => button(t(l), { name: 'level', value: l, pressed: app.level === l })).join('')}</form><p>${esc(t(`level-${app.level}`))}</p>`),
    rows([row(t('whoIn'), people.length ? people.slice(0, 5).join(', ') + (people.length > 5 ? ` +${people.length - 5}` : '') : t('nobody'), link('/people', t('change'))),
      row(t(app.state === 'running' ? 'stop' : 'start'), t('stopNote'), act('state', { aud, state: app.state === 'running' ? 'stopped' : 'running' }, t(app.state === 'running' ? 'stop' : 'start')))]),
    ...more,
    past.length ? section(t('news'), news(ctx, past, parts)) : '',
    `<details><summary>${esc(t('card'))}</summary>${form('card', { aud, was: Number(marked) }, [field(t('about'), 'about', { value: app.about, max: 120 }), field(t('url'), 'url', { type: 'url', value: app.url, max: 300 }), field(t('repo'), 'repo', { value: app.repo, max: 140 }), check(t('sensitive'), 'sensitive', marked), button(t('save'), { main: true })].join(''))}</details>`,
  ].join('') };
}

async function settingsPage(ctx, parts) {
  const t = T(ctx.lang), more = [];
  for (const p of parts) more.push(await ask(`settings-${p.id}`, () => p.settings(ctx), ''));
  return { title: t('settings'), body: head(t('settings')) + form('company', {}, field(t('company'), 'name', { value: ctx.look.name ?? '', max: 60 }) + button(t('save'), { main: true })) + more.join('') };
}

const aud = (f) => (isAud(f.get('aud')) ? f.get('aud') : null);
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}(?:_[A-Za-z0-9]{1,38})?\/[A-Za-z0-9._-]{1,100}$/;
/** The changes of these pages; the parts add theirs. */
const ACTIONS = {
  level: { run: async ({ db, me }, f) => { if (!aud(f) || !LEVELS.includes(f.get('level'))) return 'invalid'; await saveCard(db, me, aud(f), { level: f.get('level') }); return null; } },
  state: { run: async ({ db, me }, f) => { if (!aud(f) || !['running', 'stopped'].includes(f.get('state'))) return 'invalid'; await saveCard(db, me, aud(f), { state: f.get('state') }, f.get('state') === 'stopped' ? 'stop-app' : 'start-app'); return null; } },
  card: { run: async ({ db, me }, f) => {
    const card = { about: text(f, 'about', 120), url: text(f, 'url', 300), repo: text(f, 'repo', 140), ...unmarked(f) };
    if (!aud(f) || Object.values(card).includes(null) || (card.url && !safeUrl(card.url)) || (card.repo && !REPO.test(card.repo))) return 'invalid';
    await saveCard(db, me, aud(f), { ...card, url: card.url && safeUrl(card.url) }, 'card', [keepSecret(db, me), ...(card.sensitive === false ? await markGone(db, me, aud(f)) : [])]); // the mark goes off this app only: who has read from it keeps its own
    return null;
  } },
  message: { run: async ({ db, me }, f) => { if (!/^\d{1,12}$/.test(f.get('id')) || !['work', 'done', 'closed'].includes(f.get('state'))) return 'invalid'; await setMessage(db, me, Number(f.get('id')), f.get('state')); return null; } },
  seen: { run: async ({ db, me }, f) => { if (!/^\d{1,12}$/.test(f.get('id'))) return 'invalid'; await markSeen(db, me, Number(f.get('id'))); return null; } },
  company: { run: async ({ db, me, look }, f) => { const name = text(f, 'name', 60); if (name === null) return 'invalid'; await saveSetting(db, me, 'look', { ...look, name }); return null; } },
};
const PAGES = { '/': overviewPage, '/app': appPage, '/settings': settingsPage };

const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);
export const actionOf = (name, parts = PARTS) => own(ACTIONS, name) ?? parts.map((p) => own(p.actions, name)).find(Boolean);
/** The biggest form an administrator may send; only a part with files allows more. */
export const formMax = (parts = PARTS) => Math.max(FORM_MAX, ...parts.flatMap((p) => Object.values(p.actions).map((a) => a.max ?? 0)));

export const menu = (lang, path, parts = PARTS) => [['/', T(lang)('overview')], ['/people', T(lang)('people')], ...parts.filter((p) => p.nav).map((p) => [`/${p.id}`, words({ nav: p.nav })(lang)('nav')]), ['/settings', T(lang)('settings')]]
  .map(([href, label]) => ({ href, label, current: href === path }));

/** @param {{ request: Request, input: Request, env: object, me: string, lang: string, url: URL }} r `input` = the request with its body read @returns {Promise<Response|null>} null = no such address */
export async function office({ request, input, env, me, lang, url }, parts = PARTS) {
  const db = env.DB, look = await setting(db, 'look', {});
  const file = request.method === 'GET' ? await pageFile(url.pathname, env, look) : null;
  if (file) return file;
  const ctx = { db, env, me, lang, look, url, parts, fetch: (...a) => fetch(...a), now: Date.now() };
  const make = own(PAGES, url.pathname) ?? parts.map((p) => own(p.pages, url.pathname)).find(Boolean);
  if (!make) return null;
  let error = null, sent = null;
  if (request.method === 'POST') {
    let data;
    try { data = await input.formData(); } catch { return new Response(null, { status: 400 }); }
    const action = actionOf(data.get('action'), parts);
    if (!action?.max && [...data.values()].reduce((n, v) => n + (typeof v === 'string' ? v.length : v.size), 0) > FORM_MAX) return new Response(null, { status: 413 });
    let done;
    try { done = action ? await action.run(ctx, data) : 'invalid'; } catch (e) { console.log(JSON.stringify({ event: 'change-failed', action: String(data.get('action')).slice(0, 40), error: String(e?.name) })); done = 'failed'; }
    if (done?.file) return done.file;
    if (done === null || done?.go) return new Response(null, { status: 303, headers: { Location: done?.go ?? `${url.pathname}${url.search}` } });
    error = done?.stale ?? done; sent = done?.stale ? null : [...data]; // `stale` = somebody else was faster: the page shows what holds now, not what this person chose over the old one
  }
  const made = await make(ctx, parts);
  if (!made) return null;
  if (made.go) return new Response(null, { status: 303, headers: { Location: made.go } });
  const t = T(lang), said = error && `<p class="fail" role="alert">${esc(Object.hasOwn(OFFICE, error) ? t(error) : error)}</p>`;
  return page({ lang, title: made.title, body: `${said ?? ''}${sent ? refill(made.body, String(new Map(sent).get('action')), sent) : made.body}`, look: ctx.look, nav: menu(lang, url.pathname, parts), status: error ? 400 : 200 });
}
export { aud as audOf, text as textOf };
