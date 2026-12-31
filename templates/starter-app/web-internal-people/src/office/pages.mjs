// The pages of the administrator (T103a, #1203): all apps on one page, one page for each app, the settings. Called by admin.mjs only for a person who is an administrator right now.
import { isAud } from '../access-jwt.mjs';
import { COPY_DAYS } from '../retention.mjs';
import { LEVELS, allApps, allTrials, markSeen, messages, notices, oneApp, peopleOf, repairsOf, saveCard, saveSetting, setMessage, setting, startApp, startNeeds, WHY } from './data.mjs';
import { RULES, addRule, readRules, ruleText } from './files.mjs';
import { appShort, appTable, appsElsewhere, appsFile, builderField, builderOk, readApps, saveBuilder } from './overview.mjs';
import { ask } from './part.mjs';
import { endSecret } from './parts/ask.mjs';
import { PARTS } from './parts/index.mjs';
import { allOutside, readOutside } from './parts/outside.mjs';
import { isRepo, repairText, repairUrl } from './repair.mjs';
import { keepSecret, markGone, markOff, unmarked } from './shared.mjs';
import { tries } from './stranger.mjs';
import { act, button, check, esc, field, form, head, link, page, pageFile, refill, row, rows, safeUrl, section, waiting, when } from './ui.mjs';
import { OFFICE, words } from './words.mjs';

const T = words({ ...OFFICE,
  stopOpen: ['Při zkoušce se otevřela i bez přihlášení, takže se do ní může dostat kdokoli, i když je zavřená. Zkontrolujte v Cloudflare Access, že má pravidlo. Data zůstanou.', 'At the try it opened without a sign-in too, so anybody may get in even when it is closed. Check in Cloudflare Access that it has a rule. The data stay.', 'Beim Versuch ließ sie sich auch ohne Anmeldung öffnen, also kann jeder hineinkommen, auch wenn sie geschlossen ist. Prüfen Sie in Cloudflare Access, dass sie eine Regel hat. Die Daten bleiben.'],
  trial: ['Zkušební místo', 'Trial', 'Testumgebung'], trialNote: ['Změna se tu dá vyzkoušet před schválením, na vymyšlených datech. Smí sem správci, vlastník appky a zástupce.', 'A change can be tried here before it is approved, on made-up data. Administrators, the owner of the app and the deputy may enter.', 'Hier lässt sich eine Änderung vor der Freigabe mit erfundenen Daten testen. Hinein dürfen Administratoren, der Besitzer der App und die Vertretung.'],
});
const FORM_MAX = 64 * 1024;
const text = (f, name, max) => { const v = f.get(name); return typeof v === 'string' && v.length <= max ? v.normalize('NFC').replace(/[^\S\n]+/g, ' ').trim() : null; };

/** What an app shows when no part knows more. */
const plainState = (t, app) => (app.state === 'running' ? { state: 'off', text: t('unknown') } : { state: 'off', text: t(app.state) });

/** Our apps that let a stranger in at an address they still have, the same ones as in the card "Opened without a sign-in too" (a test compares them) and also one whose address somebody deleted from its page: the old one at workers.dev is as open as before. null = it could not be read, so nobody may say that none did. */
const letIn = ({ db }, apps) => ask('let-in', async () => {
  const known = await tries(db), listOf = (s) => (s ? s.split(' ') : []);
  return apps.filter((a) => { const last = known?.ours.get(a.aud), now = safeUrl(a.url); return listOf(last?.open).some((u) => u === now || listOf(last.dev).includes(u)); });
}, null);

async function statesOf(ctx, apps, parts) {
  const known = new Map(apps.map((a) => [a.aud, plainState(T(ctx.lang), a)]));
  for (const p of parts) for (const [aud, s] of await ask(`states-${p.id}`, () => p.states(ctx, apps), new Map())) if (known.has(aud) && apps.find((a) => a.aud === aud).state === 'running') known.set(aud, s);
  return known;
}

function messageCard(t, m, version) {
  const problem = m.kind === 'problem', work = m.state === 'work', url = problem && work ? repairUrl(m, m.repo, version, t) : '';
  const main = url ? openRepair(t, url) : problem && m.state === 'new' ? act('message', { id: m.id, state: 'work' }, t('repair'), { main: true }) : '';
  const again = m.again > 0 ? t(m.again === 1 ? 'againOnce' : 'againMore', { n: m.again + 1 }) : '';
  const note = `${[m.name, again].filter(Boolean).join(' · ')}${work ? ` · ${t('inWork')}` : ''}${url ? `. ${t('repairRead')}` : ''}`;
  const card = waiting(t(problem ? 'reports' : 'wishes', { who: m.email, text: m.text }), note, `${main}${act('message', { id: m.id, state: 'done' }, t('done'))}${act('message', { id: m.id, state: 'closed' }, t('refuse'))}`);
  return work && !url ? `<div>${card}${copyRepair(t, m, version)}</div>` : card;
}

/** A filled-in idea in the project of the app, which the administrator sends. The office itself writes nothing to GitHub. */
const openRepair = (t, url) => `<a class="btn main" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(t('repairOpen'))}</a>`;
/** Without the project of the app: the same text to copy, and where the project is filled in. */
const copyRepair = (t, m, version) => `<details><summary>${esc(t('repair'))}</summary><p>${esc(t('repairHow'))}</p>${m.aud ? `<p>${esc(t('repairWhere'))} <a href="/app?id=${esc(m.aud)}">${esc(m.name)}</a></p>` : ''}<pre>${esc(repairText(m, version, t))}</pre></details>`;

/** The sentence for a notice; a part that is not here any more leaves its kind as it is. */
const sentence = (n, lang, parts) => (n.kind === 'confirmed' ? { title: T(lang)('confirmed'), note: T(lang)('confirmedNote') } : null) ?? parts.map((p) => p.says(n, lang)).find(Boolean) ?? { title: n.kind, note: '' };
const news = (ctx, list, parts) => rows(list.map((n) => { const s = sentence(n, ctx.lang, parts); return row(n.name ? `${n.name}: ${s.title}` : s.title, `${s.note ? `${s.note} ` : ''}${when(n.at, ctx.lang)}`); }));

/** How many repairs were confirmed by whoever reported the fault (T205, #1416): only numbers, never who. */
const repairs = (t, r) => (r ? section(t('repairs'), rows([row(t('repairsSum', { n: r.confirmed, all: r.done }), [r.open ? t('repairsOpen', { n: r.open }) : '', r.silent ? t('repairsSilent', { n: r.silent }) : ''].filter(Boolean).join(' · '))])) : '');

/** A report of a fault that is done; its app is read here, never taken from the page. */
const doneReport = async (db, id) => (/^\d{1,12}$/.test(id ?? '') ? db.prepare("SELECT m.id, COALESCE(a.name, '') AS app FROM messages m LEFT JOIN apps a ON a.aud = m.aud WHERE m.id = ? AND m.kind = 'problem' AND m.state = 'done'").bind(Number(id)).first() : null);
/** After "Done" (T173, #1375): may the repair become a rule of the company? The field is empty on purpose: words of a colleague must not become an instruction for the AI. */
async function afterRepair({ db, url }, t) {
  if (url.searchParams.has('saved')) return `<p>${esc(t('ruleSaved'))}${(await readRules(db)).rules.length >= RULES.many ? ` ${esc(t('ruleMany'))}` : ''}</p><div class="buttons">${link('/library', t('ruleShow'))}</div>`;
  const report = await doneReport(db, url.searchParams.get('done'));
  return report ? form('rule', { id: report.id }, field(t('ruleAsk'), 'rule', { max: RULES.long, hint: `${report.app ? `${report.app}. ` : ''}${t('ruleHint')}` }) + button(t('save'))) : '';
}

async function overviewPage(ctx, parts) {
  const { db, lang } = ctx, t = T(lang), apps = await allApps(db);
  const states = await statesOf(ctx, apps, parts), broken = apps.filter((a) => states.get(a.aud).state === 'bad'), unsure = apps.some((a) => a.state === 'running' && a.level !== 'tool' && states.get(a.aud).state === 'off');
  const short = await readApps(ctx, apps, states), versions = new Map(short.map((a) => [a.aud, a.version]));
  const waits = (await messages(db)).map((m) => messageCard(t, m, versions.get(m.aud)));
  let all = true; // a part that did not answer = "nothing waits" must not be said
  for (const p of parts) { const more = await ask(`waiting-${p.id}`, () => p.waiting(ctx), null); if (more) waits.push(...more); else all = false; }
  const fresh = await notices(db, { unseen: true, limit: 20 });
  // "Everything runs" is said only when it is known about every watched app and none of them lets a stranger in.
  const opened = await letIn(ctx, apps);
  const title = broken.length ? t('broken', { names: broken.map((a) => a.name).join(', ') }) : apps.length && !unsure && opened?.length === 0 ? t('allRuns') : t('unsure');
  const outside = await readOutside(ctx), list = (apps.length ? appTable(ctx, short, outside !== null) : `<p>${esc(t('noApps'))}</p>`) + appsElsewhere(ctx, apps, outside);
  return { title: t('overview'), wide: true, body: head(title, t(waits.length ? 'waits' : all ? 'nothingWaits' : 'notAll')) + await ask('after-repair', () => afterRepair(ctx, t), '') + (waits.length && !all ? `<p>${esc(t('notAll'))}</p>` : '') + (waits.length ? `<div class="waits">${waits.join('')}</div>` : '') + (fresh.length ? section(t('news'), news(ctx, fresh, parts) + act('seen', { id: fresh[0].id }, t('seen'))) : '') + list };
}

const FEW = 5, some = (people) => people.slice(0, FEW).join(', ') + (people.length > FEW ? ` +${people.length - FEW}` : '');
async function appPage(ctx, parts) {
  const { db, lang, url } = ctx, t = T(lang), aud = url.searchParams.get('id');
  const app = isAud(aud) ? await oneApp(db, aud) : null;
  if (!app) return null;
  const state = (await statesOf(ctx, [app], parts)).get(aud), people = await peopleOf(db, aud), [short] = await readApps(ctx, [app], new Map([[aud, state]])), marked = short.secret === true, opened = await letIn(ctx, [app]);
  const more = [];
  for (const p of parts) more.push(await ask(`app-${p.id}`, () => p.onApp(ctx, app), ''));
  const past = await notices(db, { aud, limit: 10 }), trial = (await allTrials(db)).find((x) => x.live === aud);
  return { title: app.name, body: [
    `<div class="head"><h1>${esc(app.name)}</h1><p><i class="dot ${state.state}" aria-hidden="true"></i> ${esc(state.text)}</p></div>`,
    app.url ? `<div class="buttons">${link(safeUrl(app.url), t('open'))}</div>` : '',
    rows([row(t('whoIn'), people.length ? some(people) : t('nobody'), link('/people', t('change'))), ...(trial ? [row(t('trial'), t('trialNote'), link(safeUrl(trial.url), t('open')))] : []),
      row(t(app.state === 'running' ? 'stop' : 'start'), opened && t(opened.length ? 'stopOpen' : marked ? 'stopSecret' : 'stopNote'), app.state !== 'running' && marked ? link(`/start?id=${aud}`, t('start')) : act('state', { aud, state: app.state === 'running' ? 'stopped' : 'running' }, t(app.state === 'running' ? 'stop' : 'start')))]),
    appShort(ctx, short),
    section(t('level'), `<form class="buttons" method="post"><input type="hidden" name="action" value="level"><input type="hidden" name="aud" value="${aud}">${LEVELS.map((l) => button(t(l), { name: 'level', value: l, pressed: app.level === l })).join('')}</form><p>${esc(t(`level-${app.level}`))}</p>`),
    repairs(t, await repairsOf(db, aud)),
    ...more,
    past.length ? section(t('news'), news(ctx, past, parts)) : '',
    `<details><summary>${esc(t('card'))}</summary>${form('card', { aud, was: Number(marked) }, [field(t('about'), 'about', { value: app.about, max: 120 }), field(t('url'), 'url', { type: 'url', value: app.url, max: 300 }), field(t('repo'), 'repo', { value: app.repo, max: 140 }), check(t('sensitive'), 'sensitive', marked), builderField(ctx, short), button(t('save'), { main: true })].join(''))}</details>`,
  ].join('') };
}

/** Where each thing an app needs before its start is filled in (T192, #1398). */
const FILLS = { owner: ({ aud }) => `/app?id=${aud}`, copy: () => '/settings', people: () => '/people' };
/** "Before you start it": only for an app with sensitive data that does not run. */
async function startPage({ db, lang, url }) {
  const t = T(lang), id = url.searchParams.get('id'), app = isAud(id) ? await oneApp(db, id) : null;
  if (!app) return null;
  const { secret, needs } = await startNeeds(db, id), missing = needs.filter((n) => n.state !== 'ok'), back = `/app?id=${id}`;
  if (!secret || app.state === 'running') return { go: back };
  const said = (n) => (n.state === 'off' ? t('needUnknown') : n.state === 'bad' ? t(`no-${n.id}`, { n: COPY_DAYS }) : n.what === null ? t('noBase') : t('needDone', { what: n.id === 'copy' ? when(n.what, lang) : n.id === 'people' ? some(n.what) : n.what }));
  const fix = (n, options) => link(FILLS[n.id](app), t(`fill-${n.id}`), options), hidden = { aud: id, state: 'running', seen: missing.map((n) => n.id).join(' ') };
  return { title: t('beforeStart'), body: head(t('beforeStart'), t('beforeNote', { name: app.name })) + rows(needs.map((n) => row(t(`need-${n.id}`), said(n), n.state === 'ok' ? '' : fix(n))))
    + (missing.length ? `<div class="buttons">${fix(missing[0], { main: true })}${link(back, t('notYet'))}</div>${section(t('startAnyway'), form('state', hidden, field(t('why'), 'why', { max: WHY.max, required: true, hint: t('whyHint') }) + button(t('startAnyway'))))}`
      : `<div class="buttons">${act('state', hidden, t('start'), { main: true })}${link(back, t('notYet'))}</div>`) };
}

async function settingsPage(ctx, parts) {
  const t = T(ctx.lang), more = [];
  for (const p of parts) more.push(await ask(`settings-${p.id}`, () => p.settings(ctx), ''));
  return { title: t('settings'), body: head(t('settings')) + form('company', {}, field(t('company'), 'name', { value: ctx.look.name ?? '', max: 60 }) + button(t('save'), { main: true })) + more.join('') };
}

/** A sentence for the history: one line, no invisible characters. */
const oneLine = (v) => (typeof v === 'string' ? v.normalize('NFC').replace(/\p{Cf}/gu, '').replace(/[\s\p{Cc}]+/gu, ' ').trim() : '');
const aud = (f) => (isAud(f.get('aud')) ? f.get('aud') : null);
/** Where a change goes back to: the same page, but the question after a repair and "saved" belong to the change before and must not stay (T173). */
function sameAgain(url) {
  const to = new URL(url);
  if (to.pathname === '/') for (const key of ['done', 'saved']) to.searchParams.delete(key);
  return `${to.pathname}${to.search}`;
}
/** The changes of these pages; the parts add theirs. */
const ACTIONS = {
  level: { run: async ({ db, me }, f) => { if (!aud(f) || !LEVELS.includes(f.get('level'))) return 'invalid'; await saveCard(db, me, aud(f), { level: f.get('level') }); return null; } },
  state: { run: async ({ db, me, url }, f) => {
    if (!aud(f) || !['running', 'stopped'].includes(f.get('state'))) return 'invalid';
    if (f.get('state') === 'stopped') { await saveCard(db, me, aud(f), { state: 'stopped' }, 'stop-app'); return null; } // nothing is asked before stopping
    const why = oneLine(f.get('why')), here = url.pathname === '/start';
    if (why && (why.length < WHY.min || why.length > WHY.max)) return 'whyShort';
    if (await startApp(db, me, aud(f), { why, seen: String(f.get('seen') ?? '').split(' ') })) return here ? { go: `/app?id=${aud(f)}` } : null;
    return !here || (await oneApp(db, aud(f)))?.state === 'running' ? { go: `/start?id=${aud(f)}` } : why ? 'startHeld' : 'whyShort'; // the page says what is missing now
  } },
  card: { run: async ({ db, me }, f) => {
    const builder = f.get('builder'), card = { about: text(f, 'about', 120), url: text(f, 'url', 300), repo: text(f, 'repo', 140), ...unmarked(f) };
    if (!aud(f) || !builderOk(builder) || Object.values(card).includes(null) || (card.url && !safeUrl(card.url)) || (card.repo && !isRepo(card.repo))) return 'invalid';
    await saveCard(db, me, aud(f), { ...card, url: card.url && safeUrl(card.url) }, 'card', [keepSecret(db, me), ...saveBuilder(db, me, aud(f), builder, f.get('builder-was')), ...(card.sensitive === false ? [markOff(db, me, aud(f)), ...await markGone(db, me, aud(f))] : [])]); // the mark goes off this app only: who has read from it keeps its own
    return null;
  } },
  message: { run: async ({ db, me }, f) => { if (!/^\d{1,12}$/.test(f.get('id')) || !['work', 'done', 'closed'].includes(f.get('state'))) return 'invalid'; await setMessage(db, me, Number(f.get('id')), f.get('state')); return f.get('state') === 'done' && await doneReport(db, f.get('id')) ? { go: `/?done=${f.get('id')}` } : null; } },
  rule: { run: async ({ db, me, now }, f) => {
    const report = await doneReport(db, f.get('id'));
    if (!report || typeof f.get('rule') !== 'string') return 'invalid';
    if (!ruleText(f.get('rule'))) return { go: '/' };
    try { return (await addRule(db, me, { text: f.get('rule'), app: report.app, at: now })) ?? { go: '/?saved' }; } catch (e) { if (e.name === 'OtherKind') return 'ruleTaken'; throw e; }
  } },
  'apps-file': { run: async (ctx) => { const apps = await allApps(ctx.db); return { file: appsFile(ctx, await readApps(ctx, apps, await statesOf(ctx, apps, ctx.parts)), await allOutside(ctx.db)) }; } },
  seen: { run: async ({ db, me }, f) => { if (!/^\d{1,12}$/.test(f.get('id'))) return 'invalid'; await markSeen(db, me, Number(f.get('id'))); return null; } },
  company: { run: async ({ db, me, look }, f) => { const name = text(f, 'name', 60); if (name === null) return 'invalid'; await saveSetting(db, me, 'look', { ...look, name }); return null; } },
};
const PAGES = { '/': overviewPage, '/app': appPage, '/settings': settingsPage, '/start': startPage };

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
    await ask('ask-secret', () => endSecret(db), null); // any change here may give an app sensitive data, also through a connection: its AI questions end now, not at the next round of the core
    if (done?.file) return done.file;
    if (done === null || done?.go) return new Response(null, { status: 303, headers: { Location: done?.go ?? sameAgain(url) } });
    error = done?.stale ?? done; sent = done?.stale ? null : [...data]; // `stale` = somebody else was faster: the page shows what holds now, not what this person chose over the old one
  }
  const made = await make(ctx, parts);
  if (!made) return null;
  if (made.go) return new Response(null, { status: 303, headers: { Location: made.go } });
  const t = T(lang), said = error && `<p class="fail" role="alert">${esc(Object.hasOwn(OFFICE, error) ? t(error) : error)}</p>`;
  return page({ lang, title: made.title, body: `${said ?? ''}${sent ? refill(made.body, String(new Map(sent).get('action')), sent) : made.body}`, look: ctx.look, nav: menu(lang, url.pathname, parts), wide: made.wide, status: error ? 400 : 200 });
}
export { aud as audOf, text as textOf };
