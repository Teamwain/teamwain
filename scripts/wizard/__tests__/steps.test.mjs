// T153 (#1339): the page says that something is being built only when it is, and one press lets go exactly the steps the person saw. Made-up GitHub; every point has a mutation that has to be noticed. In a browser: steps-browser.test.mjs.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_VERSION_MARK, IDEA_DONE_MARK, IDEA_LABEL, IDEA_SOURCE_PREFIX, WAITING_LABEL } from '#core/human/constants.mjs';
import { ideaSourceOf } from '#core/dispatch/dispatch-zadavatel.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { renderQuestion } from '#core/connections/format.mjs';
import { MERGED_MARKER } from '../../../adapters/deploy-pages/lib/app-link.mjs';
import { PHONE_MARK, SAVES_MARK } from '../../../adapters/deploy-pages/lib/save-page.mjs';
import { json, mutant, renderWith, wiz } from './helpers.mjs';

const ST = wiz('steps'), CH = wiz('change'), PL = wiz('plan'), PD = wiz('plan-desk'), M = wiz('model'), R = wiz('render'), LANGS = wiz('langs').LANGS;
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...json('wizard/config.json'), backendUrl: 'https://worker.example.test', loginUrl: '/api/login' };
const AT = '2026-12-28T08:00:00Z', me = { user: { login: 'jana', type: 'User' }, author_association: 'OWNER' }, NAMES = ['Přihlášení', 'Seznam <b>místností</b>', 'Přehled'];
const issue = (number, label, over = {}) => ({ ...me, number, title: NAMES[number - 6] ?? `Krok ${number}`, body: `text ${number}\n${IDEA_SOURCE_PREFIX}5 -->\n`, state: 'open', labels: [{ name: 'prompt' }, { name: 'muj-stitek' }, ...(label ? [{ name: label }] : [])], html_url: `https://github.com/jana/proj/issues/${number}`, updated_at: new Date().toISOString(), ...over });
const step = (state, number = 6, over = {}) => ({ number, title: NAMES[number - 6], text: `t${number}`, url: `https://github.com/jana/proj/issues/${number}`, since: 0, state, ...over }), STEPS = (at, list = [step(at === 'late' ? 'ready' : at === 'unsure' ? 'unknown' : at)], more = {}) => ({ at, list, why: '', change: '', ...more });
const page = (steps, plan = {}, more = {}) => { const s = { ...M.initialState('cs'), screen: 'building', login: 'jana', handover: true, ai: { choice: 'claude', window: 'always' }, ...more }; Object.assign(s.project, { name: 'proj', finished: 'proj', lookup: { exists: true, private: more.isPrivate !== false } }); s.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: more.pulpitUrl ?? '' }; s.plan = { ...PL.fresh('proj'), at: 'done', number: 5, steps, ...plan }; return s; };
const show = (s, lang = 'cs', render = R) => render.render({ ...s, lang }, cat[lang], cfg), count = (html, part) => html.split(part).length - 1, has = (html, lang, key) => html.includes(R.esc(cat[lang][key]));
/** The page with another steps.js in it. */
const withSteps = (st) => { const plan = mutant('plan', "'use strict';", "'use strict';", { steps: st }); return renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { plan, steps: st }) }); };
const noticed = async (check, name, from, to, wrap = (x) => x) => assert.rejects(async () => check(wrap(mutant(name, from, to))), assert.AssertionError, from);

describe('how far the steps are', () => {
  const NOW = Date.parse(AT);
  test('the same marks as in the project, Czech and English; whose step it is', () => {
    const ID = { waiting: 'navrh', ready: 'pripraveno', queued: 'veFronte', running: 'bezi', review: 'review', merged: 'slouceno', blocked: 'blokovano' };
    for (const [k, id] of Object.entries(ID)) assert.deepEqual(ST.LABELS[k], [...new Set(['cs', 'en'].map((l) => emit(`label.${id}`, l)))], k);
    assert.deepEqual([ST.SOURCE, ST.ASKS], [IDEA_SOURCE_PREFIX, WAITING_LABEL]);
    for (const body of [`${IDEA_SOURCE_PREFIX}5 -->`, `x\n${IDEA_SOURCE_PREFIX}12 --> ${IDEA_SOURCE_PREFIX}5 -->`, `${IDEA_SOURCE_PREFIX}5x -->`, '', null]) assert.equal(ST.sourceOf(body), ideaSourceOf(body), String(body));
  });
  test('one step by its marks: what is running keeps "ready" beside it, a closed one is finished or given up', () => {
    for (const lang of [0, 1]) for (const [k, want] of [['waiting', 'waiting'], ['ready', 'ready'], ['queued', 'ready'], ['running', 'running'], ['review', 'review'], ['merged', 'done'], ['blocked', 'stuck']]) assert.equal(ST.stateOf(issue(6, ST.LABELS[k][lang] ?? ST.LABELS[k][0])), want, k);
    const two = (...l) => ST.stateOf({ state: 'open', labels: l }); assert.equal(two('prompt:pripraveno', 'prompt:bezi'), 'running'); assert.equal(two('prompt:ready', WAITING_LABEL), 'stuck'); assert.equal(two('prompt'), 'unknown'); assert.equal(two('prompt:navrh', 'prompt:pripraveno'), 'ready');
    assert.deepEqual(['completed', null, 'not_planned', 'duplicate'].map((state_reason) => ST.stateOf(issue(6, 'prompt:navrh', { state: 'closed', state_reason }))), ['done', 'done', '', '']);
  });
  test('"being built" only when a step was really taken; what waits for the person goes first; nothing known is said to be unknown', async () => {
    const check = (st) => {
      const at = (...states) => st.groupOf(states.map((s, n) => ({ ...step(s, 6 + n), since: NOW })), NOW);
      assert.deepEqual([at('waiting', 'waiting'), at('running', 'waiting'), at('review', 'waiting'), at('review', 'ready'), at('stuck', 'review'), at('running', 'ready'), at('done', 'ready'), at('ready'), at('done', 'done'), at(), at('unknown'), at('done', 'unknown')], ['waiting', 'waiting', 'waiting', 'review', 'stuck', 'running', 'ready', 'ready', 'done', 'unsure', 'unsure', 'unsure']);
      const both = ['waiting', 'stuck', 'review'].map((s, n) => ({ ...step(s, 6 + n), since: NOW })), about = (state) => st.groupOf(both, NOW, state && { state }); assert.deepEqual([undefined, 'ready', 'sent', 'checking', 'help'].map(about), ['waiting', 'review', 'review', 'waiting', 'waiting'], 'a step one press lets go on is not hidden');
      const old = { ...step('ready'), since: NOW - ST.LATE_MS }; assert.equal(st.groupOf([old], NOW), 'late'); assert.equal(st.groupOf([old, { ...old, since: NOW }], NOW), 'ready');
      assert.equal(st.groupOf([{ ...step('done'), since: NOW - 6e5 }, { ...step('ready', 7), since: NOW - 6 * 36e5 }, { ...step('ready', 8), since: NOW - 6 * 36e5 }], NOW), 'ready', 'they are taken one by one: the first was finished ten minutes ago');
      const run = (hours) => st.groupOf([{ ...step('running'), since: NOW - hours * 36e5 }, { ...step('ready', 7), since: NOW }], NOW); assert.deepEqual([run(3), run(5)], ['running', 'unsure'], 'a task that died is not being built for ever');
    };
    assert.equal(ST.RUN_MS, json('templates/starter/work-queue.json').limits.stuckAfterHours * 36e5);
    check(ST); for (const [a, b] of [["for (const s of ['waiting', 'stuck', 'review'])", "for (const s of ['running', 'waiting', 'stuck', 'review'])"], ["list.some((x) => fresh(x, LATE_MS))", "list.some((x) => x.state === 'ready' && fresh(x, LATE_MS))"], [" && fresh(x, RUN_MS)", ""], ["if (!list.length) return 'unsure';", "if (!list.length) return 'running';"], ["? 'ready' : 'late'", "? 'ready' : 'running'"]]) await noticed(check, 'steps', a, b);
  });
  test('a task that builds the whole first version is known by its line, in the same words as in the project', () => {
    assert.equal(ST.FIRST, FIRST_VERSION_MARK); assert.equal(ST.stepOf(issue(6, 'prompt:review', { body: `x\r\n${FIRST_VERSION_MARK}\r\ny` })).first, true);
    for (const body of ['', `text ${FIRST_VERSION_MARK}`, null]) assert.equal(ST.stepOf(issue(6, 'prompt:review', { body })).first, undefined, String(body));
  });
  test('why they wait: one sentence of the project as plain text, without the part about labels; nothing useful = nothing', async () => {
    const check = (st) => {
      const why = (...lines) => st.whyOf([IDEA_DONE_MARK, 'Rozdělil jsem to na 2 kroky:', '- #6 Čeká na nic', ...lines, '', '---', '_Generated by [Claude Code](https://claude.ai/code)_'].join('\n'));
      assert.equal(why('Krok #6 čeká na vás, protože sahá na **přihlašování**. Ostatní potom.'), 'Krok #6 čeká na vás, protože sahá na přihlašování.');
      assert.equal(why('Čeká na vaše ano, sahá na přihlašování, schválíte ho štítkem `prompt:pripraveno`.'), 'Čeká na vaše ano, sahá na přihlašování.');
      assert.equal(why('Čeká, až mu dáte štítek prompt:pripraveno.'), ''); assert.equal(why('Odhad: nemám.'), ''); assert.equal(st.whyOf(null), '');
      assert.equal(why('It waits for you: it is about signing in.'), 'It waits for you: it is about signing in.'); assert.equal(why('Er wartet auf Sie, weil es um die Anmeldung geht.'), 'Er wartet auf Sie, weil es um die Anmeldung geht.');
      assert.ok(why(`Čeká ${'x'.repeat(900)}`).length <= 240); assert.ok(!/[\u202e\u200b]/.test(why('Čeká na vás \u202e\u200bprotože jde o údaje.')));
    };
    check(ST); await noticed(check, 'steps', 'at < 0 ? one : end < 0', 'true ? one : end < 0'); await noticed(check, 'steps', "replace(/[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+/gu, ' ')", "replace(/\\n/g, ' ')");
  });
});

describe('the page', () => {
  test('steps that wait: said in the heading, their names, one main button, no "it is being built"; everything of the project is escaped', async () => {
    const steps = STEPS('waiting', [step('waiting', 6), step('waiting', 7), step('done', 8)], { why: '<img src=x onerror=1> čeká' });
    const check = (render) => { for (const l of LANGS) {
      const out = show(page(steps), l, render); assert.ok(has(out, l, 'building.steps.title') && has(out, l, 'building.steps.why') && has(out, l, 'building.steps.yes'), l); for (const k of ['building.plan.done', 'building.done.title']) assert.ok(!has(out, l, k), `${l}: ${k}`);
      assert.equal(count(out, 'class="btn main'), 1, l); assert.match(out, /class="btn main" data-action="steps-yes">/); assert.ok([6, 7].every((n) => out.includes(`<li><a class="link" href="https://github.com/jana/proj/issues/${n}" `)) && out.includes('>Přihlášení</a></li>') && out.includes('>Seznam &lt;b&gt;místností&lt;/b&gt;</a></li></ol>') && !out.includes('Přehled</') && !out.includes('<img') && out.includes('&lt;img src=x'), l);
    } };
    check(R); const odd = (render) => { const out = show(page(STEPS('waiting', [step('waiting', 7, { url: 'https://evil.example/x' })])), 'cs', render); assert.ok(out.includes('<li>Seznam &lt;b&gt;místností&lt;/b&gt;</li>') && !out.includes('evil')); }; odd(R); await noticed(odd, 'steps', ': esc(x.title)}</li>', ': x.title}</li>', withSteps); await noticed(odd, 'steps', "o.github(x.url) ? o.link(o.github(x.url), 'link'", "x.url ? o.link(x.url, 'link'", withSteps); await noticed(check, 'steps', "esc(tr('building.steps.said', { text: s.why }))", "tr('building.steps.said', { text: s.why })", withSteps); await noticed(check, 'steps', "waiting: 'building.steps.title', ", '', withSteps);
  });
  test('each state has its own words: "it is being built" stands only beside a step that is, and nothing else claims it', async () => {
    const check = (render) => { for (const l of LANGS) for (const at of ['waiting', 'ready', 'late', 'running', 'review', 'stuck', 'done', 'unsure', null]) {
      const out = show(page(at && STEPS(at)), l, render); assert.equal(has(out, l, 'building.plan.done'), at === 'running', `${l} ${at}`); assert.equal(out.includes(`<b>${R.esc(cat[l]['building.done.now'])}</b>`), at === 'running', `${l} ${at}: now`);
      assert.doesNotMatch(out, />building\.[a-z.]+</); if (!at) assert.ok(has(out, l, 'building.steps.unsure'), l);
    } };
    check(R); await noticed(check, 'steps', "s.at === 'running' ? ['running', 'now']", "s.at !== 'done' ? ['running', 'now']", withSteps); await noticed(check, 'steps', "unsure: 'building.steps.unsure'", "unsure: 'building.plan.done'", withSteps);
  });
  test('the big sentence beside the page does not say that the team works either, unless it does', async () => {
    const check = (sky) => { for (const at of ['waiting', 'ready', 'late', 'running', 'review', 'stuck', 'done', 'unsure']) assert.equal(sky.place(page(STEPS(at))).say, { waiting: 'plan', running: 'built' }[at] ?? 'steps', at); };
    check(wiz('sky')); await noticed(check, 'sky', "steps && steps !== 'waiting'", "false && steps !== 'waiting'");
  });
  test('a finished change: one main button to where it is approved: the overview, else the change on GitHub; never another address', async () => {
    const pull = 'https://github.com/jana/proj/pull/9', main = (s, render) => /<a class="btn main" href="([^"]+)"/.exec(show(s, 'cs', render))?.[1];
    const check = (render) => {
      assert.equal(main(page(STEPS('review', undefined, { change: pull })), render), pull); const over = page(STEPS('review', undefined, { change: pull }), {}, { isPrivate: false, pulpitUrl: 'https://jana.github.io/proj/teamwain/' }); assert.equal(main(over, render), 'https://jana.github.io/proj/teamwain/'); assert.equal(count(show(over, 'cs', render), 'href="https://jana.github.io/proj/teamwain/"'), 1, 'one way there, not two');
      assert.equal(main(page(STEPS('review', undefined, { change: pull }), {}, { pulpitUrl: 'https://jana.github.io/proj/teamwain/' }), render), pull, 'a private project has no overview'); assert.equal(main(page(STEPS('review', undefined, { change: 'https://evil.example/x' })), render), 'https://github.com/jana/proj/issues');
      const both = show(page(STEPS('waiting', [step('review', 6), step('waiting', 7)], { change: pull })), 'cs', render); assert.ok(both.includes('data-action="steps-yes"') && both.includes(`class="btn" href="${pull}"`)); for (const l of LANGS) assert.ok(has(show(page(STEPS('review')), l, render), l, 'building.steps.ready.title'));
    };
    check(R); await noticed(check, 'steps', '(!direct(s) && o.overview) || o.github(s.change)', 'o.github(s.change)', withSteps); await noticed(check, 'steps', 'o.github(s.change)', 's.change', withSteps);
  });
  test('T261: an older project is approved on GitHub: straight to the change, also past the overview, and what to press there; no address of a change = as before', async () => {
    const pull = 'https://github.com/jana/proj/pull/9', web = { isPrivate: false, pulpitUrl: 'https://jana.github.io/proj/teamwain/' }, at = (change, older, l, render) => show(page(STEPS('review', undefined, { change, older }), {}, web), l, render);
    const check = (render) => { for (const l of LANGS) { const out = at(pull, true, l, render); assert.ok(has(out, l, 'building.steps.github') && out.includes(`class="btn main" href="${pull}"`) && out.includes(`href="${web.pulpitUrl}"`), l); } for (const [change, older] of [[pull, false], [pull, undefined], ['https://github.com/jana/proj/pulls', true]]) assert.ok(!has(at(change, older, 'cs', render), 'cs', 'building.steps.github')); };
    check(R); await noticed(check, 'steps', '(!direct(s) && o.overview)', 'o.overview', withSteps); await noticed(check, 'steps', 's.older === true && ', '', withSteps);
  });
  test('what happened to the press is said exactly, with "try again"; an ended sign-in too, also while a step is being built', () => {
    for (const l of LANGS) {
      const part = show(page(STEPS('waiting', undefined, { note: 'part', done: 2, all: 3 })), l); assert.ok(part.includes(R.esc(cat[l]['building.steps.part'].replace('{done}', 2).replace('{all}', 3))) && part.includes(`data-action="steps-yes">${R.esc(cat[l]['project.check.retry'])}<`), l);
      assert.ok(has(show(page(STEPS('waiting', undefined, { note: 'changed' })), l), l, 'building.steps.changed')); assert.ok(has(show(page(STEPS('waiting'), { said: 'failed' }), l), l, 'building.plan.failed'));
      for (const at of ['waiting', 'running', 'review']) { const out = show(page(STEPS(at), { said: 'signin' }), l); assert.ok(has(out, l, 'notoken.copilot.signin') && out.includes('data-action="plan-look"') && !out.includes('steps-yes'), `${l} ${at}`); }
    }
    assert.match(show(page(STEPS('waiting'), { busy: true })), /data-action="steps-yes" disabled/);
  });
  test('a private project: one sentence under "the app is running", the rest is folded and stays open once opened; no file named in plain sight', async () => {
    const check = (finish) => { for (const l of LANGS) {
      const s = page(STEPS('running')); s.build = { ...s.build, kind: 'web' }; const out = show(s, l, renderWith({ finish })), last = out.slice(out.indexOf('<ol class="progress plan">'), out.indexOf('</ol>')), sentence = cat[l]['building.done.4.private'];
      assert.ok(last.includes(`<p>${R.esc(sentence)}</p><details class="help" id="app-open"><summary class="link">${R.esc(cat[l]['building.open.how'])}</summary><p>${R.esc(cat[l]['building.done.4.how'])}</p></details>`), l); assert.equal((sentence.match(/[.。](?=\s|$)/g) ?? []).length, 1, `${l}: one sentence`);
      const plain = out.replace(/<details class="help" id="(?:app-open|pages-how)".*?<\/details>/g, ''); assert.ok(!plain.includes('README') && has(plain, l, 'building.pages.private.short'), l); assert.ok(show({ ...s, howOpen: true }, l, renderWith({ finish })).includes('id="app-open" open'));
    } };
    check(wiz('finish')); await noticed(check, 'finish', "(i === 3 && inside ? '<details", "(i === 9 ? '<details");
  });
});

/** GitHub with one agreed idea (#5) and its steps. `fail` = (method, path, n-th write) -> a status or 'lost' (written, but the answer never came). `open` = the open ideas, { number: comments }. */
function desk({ tasks = [6, 7, 8].map((n) => issue(n, 'prompt:navrh')), pulls = [], fail = () => 0, from = PD, open = {}, comments = {}, onWrite = () => {} } = {}) {
  const seen = { lent: 0, given: 0, writes: [], gets: [] }, by = (n) => tasks.find((i) => i.number === n); let writes = 0;
  const said = (id, body, over = {}) => ({ ...me, id, body, performed_via_github_app: null, created_at: `2026-12-28T07:0${id}:00Z`, updated_at: `2026-12-28T07:0${id}:00Z`, html_url: `https://github.com/jana/proj/issues/5#issuecomment-${id}`, ...over });
  const ask = renderQuestion({ plan: { does: ['Rezervace.'], who: 'Šest lidí.', data: 'Jména.', undo: 'Týden.', check: 'Test.', flows: 'Nic nečte odjinud a nic neposílá.', steps: ['Seznam'], not: ['Platby'] }, links: [], questions: [] }, { files: 0, lang: 'cs' }), talk = [said(1, ask), said(2, 'Ano, postavit'), said(3, `${IDEA_DONE_MARK}\n- #6 Přihlášení\n\nČeká na vás, protože jde o přihlášení.`)];
  const fetch = async (url, init) => {
    const u = new URL(url), path = u.pathname.replace('/repos/jana/proj/issues', ''), n = Number(/^\/(\d+)/.exec(path)?.[1]), last = Number(u.searchParams.get('page') ?? 1) > 1, reply = (d) => Response.json(last ? [] : structuredClone(d));
    assert.equal(init.headers.Authorization, 'Bearer lent'); if (init.method !== 'GET') writes += 1; const bad = fail(init.method, path, writes); if (bad && bad !== 'lost') return new Response('{}', { status: bad });
    if (init.method === 'PUT') { const { labels } = JSON.parse(init.body); seen.writes.push([n, labels]); by(n).labels = labels.map((name) => ({ name })); onWrite(tasks, n); if (bad === 'lost') throw new TypeError('network'); return Response.json(by(n).labels); }
    assert.equal(init.method, 'GET', 'only labels are ever written'); seen.gets.push(path + u.search);
    if (path === '/comments') return reply([{ ...talk[2], issue_url: 'https://api.github.com/repos/jana/proj/issues/5' }]);
    if (path === '/5/comments') return reply(talk); if (path === `/${n}/comments` && comments[n]) return reply(comments[n]); if (open[n]) return reply(open[n]); if (n) return reply(by(n));
    const wanted = u.searchParams.get('labels'); return reply(wanted === IDEA_LABEL ? Object.keys(open).map((k) => ({ ...me, number: Number(k), html_url: `https://github.com/jana/proj/issues/${k}` })) : wanted === 'prompt' ? [...tasks].reverse() : [...pulls, ...tasks]);
  };
  const api = { handover: async () => { seen.lent += 1; return { token: 'lent' }; }, endHandover: async () => { seen.given += 1; } }, d = from.createDesk({ api: () => api, repo: () => 'jana/proj', login: () => 'jana', fetch, page: { addEventListener() {}, removeEventListener() {} } });
  const shown = async () => { const r = await d.plan('proj'); return { number: r.number, shown: ST.waiting(r.steps).map(({ number, text }) => ({ number, text })) }; };
  return { ...d, seen, tasks, shown, talk };
}

describe('reading the steps', () => {
  test('all of them in their order, with the reason; looking writes nothing and gives the access back', async () => {
    const d = desk(), { steps, state } = await d.plan('proj'); assert.deepEqual([state, steps.at, steps.list.map((s) => [s.number, s.title]), steps.why], ['done', 'waiting', NAMES.map((t, n) => [6 + n, t]), 'Čeká na vás, protože jde o přihlášení.']); assert.ok(ST.valid(steps)); assert.deepEqual([d.seen.writes, d.seen.lent, d.seen.given], [[], 1, 1]);
  });
  test('only the steps of this idea, written by somebody from the project; a list too long to read is "we cannot tell"', async () => {
    const stranger = { user: { login: 'cizi', type: 'User' }, author_association: 'NONE' }, tasks = [issue(6, 'prompt:navrh'), issue(7, 'prompt:navrh', stranger), issue(8, 'prompt:navrh', { body: `${IDEA_SOURCE_PREFIX}4 -->` }), issue(9, 'prompt:navrh', { pull_request: {} })];
    const check = async (from) => assert.deepEqual((await desk({ tasks, from }).plan('proj')).steps.list.map((s) => s.number), [6]); await check(PD); await noticed(check, 'plan-desk', 'ST.sourceOf(i.body) === idea.number && PT.isTheirs(i, me)', 'ST.sourceOf(i.body) === idea.number'); await noticed(check, 'plan-desk', 'ST.sourceOf(i.body) === idea.number && ', '');
    assert.equal((await desk({ tasks: [] }).plan('proj')).steps.at, 'unsure');
    const many = Array.from({ length: 100 }, (_, n) => issue(700 + n, 'prompt:bezi')), long = desk({ tasks: many }), endless = PD.createDesk({ api: () => ({ handover: async () => ({ token: 'lent' }), endHandover: async () => {} }), repo: () => 'jana/proj', login: () => 'jana', page: null, fetch: async (url) => { const u = new URL(url); if (u.searchParams.get('labels') === 'prompt') return Response.json(many); const n = u.pathname.endsWith('/5/comments') || u.pathname.endsWith('/issues/comments'); return Response.json(n ? [{ ...me, id: 1, body: IDEA_DONE_MARK, issue_url: 'x/issues/5', created_at: AT, updated_at: AT }] : []); } });
    assert.equal((await long.plan('proj')).steps.at, 'running'); assert.equal((await endless.plan('proj')).steps.at, 'unsure');
  });
  test('the change of a finished step; one we cannot see, or of a stranger, leads to the list of changes', async () => {
    const pull = (over = {}) => ({ ...me, number: 9, pull_request: {}, body: 'Refs #6', html_url: 'https://github.com/jana/proj/pull/9', ...over }), of = async (pulls) => (await desk({ tasks: [issue(6, 'prompt:review'), issue(7, 'prompt:pripraveno')], pulls }).plan('proj')).steps;
    assert.deepEqual([(await of([pull()])).at, (await of([pull()])).change], ['review', 'https://github.com/jana/proj/pull/9']); for (const p of [[], [pull({ body: 'Refs #66' })], [pull({ author_association: 'NONE', user: { login: 'cizi' } })]]) assert.equal((await of(p)).change, 'https://github.com/jana/proj/pulls');
    assert.deepEqual([(await of([pull()])).older, (await of([])).older], [true, false], 'T261: the installation has not said that it takes an approval from the page');
  });
});

describe('a newer idea beside the agreed one', () => {
  const by = (label, over) => [issue(6, label, over), issue(7, label, over)], old = { updated_at: '2026-12-01T08:00:00Z' }, asked = () => desk().talk.slice(0, 1);
  test('one that wants nothing does not hide steps that wait, are finished or stand still; one that asks goes first', async () => {
    const check = async (from) => {
      const at = async (tasks, talk) => { const { number, state, steps } = await desk({ from, tasks, open: { 20: talk } }).plan('proj'); return [number, state, steps?.at]; }, answered = desk().talk.slice(0, 2);
      for (const talk of [[], answered]) for (const [tasks, want] of [[by('prompt:navrh'), 'waiting'], [by('prompt:review'), 'review'], [by('prompt:blokovano'), 'stuck'], [by('prompt:pripraveno', old), 'late'], [by('prompt:bezi', old), 'unsure']]) assert.deepEqual(await at(tasks, talk), [5, 'done', want], want);
      for (const tasks of [by('prompt:bezi'), by('prompt:pripraveno'), by('prompt:slouceno'), []]) assert.deepEqual(await at(tasks, []), [20, 'none', undefined]);
      assert.deepEqual(await at(by('prompt:navrh'), asked()), [20, 'waiting', undefined]);
    };
    await check(PD); await noticed(check, 'plan-desk', "!['none', 'answered'].includes(best.state)", "!['answered'].includes(best.state)"); await noticed(check, 'plan-desk', "!['none', 'answered'].includes(best.state)", "!['none'].includes(best.state)"); await noticed(check, 'plan-desk', 'ST.first(past.steps)', 'true'); await noticed(check, 'plan-desk', "!['none', 'answered'].includes(best.state)", 'false');
  });
  test('the press lets go the steps that were shown, of the older idea too', async () => {
    const check = async (from) => { const d = desk({ from, tasks: by('prompt:navrh'), open: { 20: [] } }), { steps } = await d.releaseSteps('proj', { ...(await d.shown()), number: 5 }).catch((err) => assert.fail(String(err))); assert.deepEqual([d.seen.writes.map(([n]) => n), steps.at], [[6, 7], 'ready']); };
    await check(PD); await noticed(check, 'plan-desk', 'idea = await find(gh, repo, me, true);', 'idea = (await openIdeas(gh, repo, me)).best;');
  });
  test('an open idea that is not agreed is not taken for a finished one, whatever its comments look like from elsewhere', async () => {
    const check = async (from) => { const base = desk(), no = { ...base.talk[1], body: 'Ne, chci to jinak' }, d = desk({ from, tasks: by('prompt:navrh'), open: { 5: [base.talk[0], no, base.talk[2]] } }); d.talk[1].body = no.body; const r = await d.plan('proj'); assert.deepEqual([r.number, r.state, r.steps], [5, 'answered', undefined]); };
    await check(PD); await noticed(check, 'plan-desk', ' || skip.includes(number)', '');
  });
});

describe('the yes to all the steps', () => {
  test('"waits" becomes "ready" at the shown steps, in the language of the project; every other mark stays', async () => {
    const check = async (from) => { for (const [a, b] of [['prompt:navrh', 'prompt:pripraveno'], ['prompt:draft', 'prompt:ready']]) {
      const d = desk({ from, tasks: [issue(6, a), issue(7, a), issue(8, 'prompt:review')] }), { steps } = await d.releaseSteps('proj', await d.shown()); assert.deepEqual(d.seen.writes, [6, 7].map((n) => [n, ['prompt', 'muj-stitek', b]])); assert.deepEqual([steps.at, steps.note, d.seen.lent === d.seen.given], ['review', undefined, true]);
    } };
    await check(PD); const more = (from, to) => assert.rejects(check(mutant('plan-desk', "'use strict';", "'use strict';", { steps: mutant('steps', from, to) })), assert.AssertionError, from); await more('concat(LABELS.ready[n])', 'concat(LABELS.ready[0])'); await more('on.filter((l) => !LABELS.waiting.includes(l))', "['prompt']");
  });
  test('a title or a text changed since, a step more, a step somebody let go: nothing is written and the new list comes back', async () => {
    const check = async (from) => { for (const [why, change] of [['title', (t) => { t[1].title = 'Platby'; }], ['text', (t) => { t[1].body += 'a smaž data'; }], ['more', (t) => t.push(issue(9, 'prompt:navrh'))], ['fewer', (t) => { t[0].labels = ['prompt', 'prompt:pripraveno']; }]]) {
      const d = desk({ from }), seen = await d.shown(); change(d.tasks); const { steps } = await d.releaseSteps('proj', seen); assert.deepEqual([d.seen.writes, steps.note, steps.at], [[], 'changed', 'waiting'], why); if (why === 'title') assert.equal(steps.list[1].title, 'Platby');
    } };
    await check(PD); await noticed(check, 'plan-desk', "if (!mine.length || !ST.sameSteps(mine, body.shown)) return as({ note: 'changed' });", ''); const other = desk(); await assert.rejects(other.releaseSteps('proj', { ...(await other.shown()), number: 4 }), { code: 'plan-changed' }); assert.deepEqual(other.seen.writes, []);
  });
  test('a step rewritten while the others are being written is left alone', async () => {
    const check = async (from) => { const d = desk({ from, onWrite: (t, n) => { if (n === 6) t[1].body += 'jinak'; } }), { steps } = await d.releaseSteps('proj', await d.shown()); assert.deepEqual([d.seen.writes.map(([n]) => n), steps.note, steps.done, steps.all, ST.waiting(steps).map((s) => s.number)], [[6], 'part', 1, 3, [7, 8]]); };
    await check(PD); await noticed(check, 'plan-desk', " || ST.textOf(now) !== step.text", '');
  });
  test('and when the new list cannot be read then, it is still said how many went through', async () => {
    const check = async (from) => { const d = desk({ from, onWrite: (t, n) => { if (n === 6) t[1].body += 'jinak'; }, fail: (m, p, n) => (m === 'GET' && p === '' && n ? 502 : 0) }), { steps } = await d.releaseSteps('proj', await d.shown()).catch((err) => assert.fail(String(err))); assert.deepEqual([d.seen.writes.map(([n]) => n), steps.at, steps.note, steps.done, steps.all, ST.waiting(steps).map((s) => s.number)], [[6], 'waiting', 'part', 1, 3, [7, 8]]); };
    await check(PD); await noticed(check, 'plan-desk', 'if (!done) throw e; return null;', 'throw e;');
  });
  test('it fails in the middle: how many went through and which wait; the next press does the rest; nothing at all = a failure', async () => {
    let broken = true; const d = desk({ fail: (m, p, n) => (broken && m === 'PUT' && n === 2 ? 502 : 0) }), { steps } = await d.releaseSteps('proj', await d.shown()); assert.deepEqual([steps.at, steps.note, steps.done, steps.all, ST.waiting(steps).map((s) => s.number)], ['waiting', 'part', 1, 3, [7, 8]]);
    broken = false; const again = await d.releaseSteps('proj', { number: 5, shown: ST.waiting(steps) }); assert.deepEqual([again.steps.at, d.seen.writes.map(([n]) => n)], ['ready', [6, 7, 8]]);
    const none = desk({ fail: (m) => (m === 'PUT' ? 403 : 0) }); await assert.rejects(none.releaseSteps('proj', await none.shown())); assert.equal(none.seen.lent, none.seen.given);
    const lost = desk({ fail: (m, p, n) => (m === 'PUT' && n === 2 ? 'lost' : 0) }), all = await lost.releaseSteps('proj', await lost.shown()); assert.deepEqual([all.steps.at, all.steps.note, lost.seen.writes.length], ['ready', undefined, 3], 'the answer got lost, the step did not');
  });
});

const running = [];
afterEach(() => { for (const p of running.splice(0)) p.stop(); });
function glue(answers, { release = async () => ({ steps: STEPS('ready') }), everyMs = 1e6, from = PL, over } = {}) {
  const seen = { asked: 0, sent: [], logins: 0, signed: true }, state = page(null), doc = { on: {}, addEventListener: (k, fn) => { doc.on[k] = fn; } }, now = { visible: true }; state.plan = PL.fresh();
  const p = from.create({ state, api: () => ({ plan: async () => { seen.asked += 1; return answers.length > 1 ? answers.shift() : answers[0]; }, releaseSteps: async (ref, body) => { seen.sent.push(body); return release(); } }), ref: () => 'proj', paint: () => {}, signedIn: () => seen.signed, signedOut: () => { seen.signed = false; }, login: () => { seen.logins += 1; }, visible: () => now.visible, everyMs, ...(over ? { over: () => over(seen) } : {}) });
  running.push(p); p.attach({ addEventListener() {}, ownerDocument: doc }); return { p, state, seen, doc, now };
}
const DONE = (steps) => ({ state: 'done', number: 5, url: '', steps }), sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

describe('looking and pressing', () => {
  test('nothing is let go without a press, two taps are one, and what was shown is what is sent', async () => {
    const list = [step('waiting', 6), step('waiting', 7), step('running', 8)], g = glue([DONE(STEPS('waiting', list))], { everyMs: 5 }); await g.p.look(); await sleep(40); assert.ok(g.seen.asked > 1); assert.deepEqual(g.seen.sent, []);
    await Promise.all([g.p.release(), g.p.actions['steps-yes']()]); assert.deepEqual(g.seen.sent, [{ number: 5, shown: [{ number: 6, text: 't6' }, { number: 7, text: 't7' }] }]); assert.equal(g.state.plan.steps.at, 'ready'); const none = glue([DONE(STEPS('running'))]); await none.p.look(); await none.p.release(); assert.deepEqual(none.seen.sent, []);
  });
  test('after the yes the page goes on looking by itself, only while it is seen, and stops when all is finished', async () => {
    const check = async (from) => {
      const g = glue([DONE(STEPS('waiting')), DONE(STEPS('running')), DONE(STEPS('review')), DONE(STEPS('done'))], { everyMs: 10, from }); await g.p.look(); g.now.visible = false; await g.p.release(); await sleep(40); assert.deepEqual([g.seen.asked, g.state.plan.steps.at], [1, 'ready']);
      g.now.visible = true; for (let i = 0; i < 100 && g.state.plan.steps.at !== 'done'; i += 1) await sleep(5); assert.equal(g.state.plan.steps.at, 'done'); const { asked } = g.seen; await sleep(40); assert.equal(g.seen.asked, asked);
    };
    await check(PL); await noticed(check, 'plan', "if (at === 'done' && ST.over(state.plan.steps) && !moving(state)) stop();", "if (at === 'done') stop();"); await noticed(check, 'plan', 'else if (o.visible()) look();', 'else look();');
  });
  test('the press starts the counting of looks anew, and the page looks clearly longer than it takes to say that nobody takes the steps', async (t) => {
    assert.ok(PL.MAX_LOOKS * PL.EVERY_MS >= 1.5 * ST.LATE_MS); t.mock.timers.enable({ apis: ['setInterval'] }); const quiet = () => new Promise((r) => { setImmediate(r); });
    const pass = async (n) => { for (let i = 0; i < n; i += 1) { t.mock.timers.tick(1000); await quiet(); } };
    const check = async (from) => { const g = glue([DONE(STEPS('waiting'))], { everyMs: 1000, from }); await g.p.look(); await pass(PL.MAX_LOOKS - 5); await g.p.release(); const { asked } = g.seen; await pass(50); assert.equal(g.seen.asked - asked, 50); g.p.stop(); };
    await check(PL); await noticed(check, 'plan', 'stop(); watch(); } }', 'watch(); } }');
  });
  test('the page is seen again after a long while: it looks at once, not when it was just asked', async () => {
    const check = async (from) => { const g = glue([DONE(STEPS('running')), DONE(STEPS('review'))], { everyMs: 60, from }); await g.p.look(); g.p.stop(); g.doc.on.visibilitychange?.(); await sleep(5); assert.equal(g.seen.asked, 1); await sleep(70); g.doc.on.visibilitychange?.(); await sleep(5); assert.deepEqual([g.seen.asked, g.state.plan.steps.at], [2, 'review']); };
    await check(PL); await noticed(check, 'plan', ' && Date.now() - last >= (o.wakeMs || Math.min(o.everyMs || EVERY_MS, WAKE_MS))) look();', ') look();'); await noticed(check, 'plan', "addEventListener('visibilitychange', wake)", "addEventListener('x', wake)");
  });
  test('a failure keeps the steps and can be tried again; an ended sign-in leads to it; a strange answer is "we cannot tell"', async () => {
    const err = (status, code = '') => Object.assign(new Error(code), { status, code }), go = async (e) => { const g = glue([DONE(STEPS('waiting'))], { release: async () => { throw e; } }); await g.p.look(); await g.p.release(); return g; };
    for (const [e, said] of [[err(0), 'failed'], [err(401), 'signin'], [err(404), 'gone']]) { const g = await go(e); assert.deepEqual([g.state.plan.said, g.state.plan.busy, g.state.plan.steps.at], [said, false, 'waiting']); }
    const moved = await go(err(409, 'plan-changed')); assert.equal(moved.seen.asked, 2); const odd = glue([DONE({ at: 'running' })]); await odd.p.look(); assert.equal(odd.state.plan.steps.at, 'unsure');
  });
  test('"2 of 3" stays through the next look at the same steps and goes away with others', async () => {
    const left = STEPS('waiting', [step('waiting', 8)]), g = glue([DONE(STEPS('waiting')), DONE(left), DONE(STEPS('running'))], { release: async () => ({ steps: { ...left, note: 'part', done: 2, all: 3 } }) }); await g.p.look(); await g.p.release(); await g.p.look(); assert.deepEqual([g.state.plan.steps.note, g.state.plan.steps.done], ['part', 2]); await g.p.look(); assert.equal(g.state.plan.steps.note, undefined);
  });
});

describe('CH42: the finished app is one press away', () => {
  const URL1 = 'https://github.com/jana/proj/actions/runs/11/artifacts/22', BOT = { user: { login: 'github-actions[bot]', type: 'Bot' } };
  const says = (body, over = {}) => ({ ...BOT, id: 9, body, created_at: AT, updated_at: AT, ...over }), LINK = `${MERGED_MARKER}\n**[Otevřít appku](${URL1})**\n\n- Platí do 30. března.`;
  const SAVED = says(`${CH.PREVIEW}\n${CH.APP}${'a'.repeat(40)} -->\n**[x](${URL1})**`), merged = (number, stepNo, at, over = {}) => ({ ...issue(number, ''), title: 'x', body: `Closes #${stepNo}`, state: 'closed', pull_request: { merged_at: at }, ...over }), ago = (ms) => new Date(Date.now() - ms).toISOString();
  const done = [issue(6, 'prompt:slouceno', { state: 'closed', state_reason: 'completed' })];
  test('only the link the project itself wrote, to a file of this very project', () => {
    assert.equal(CH.OPEN, MERGED_MARKER); assert.equal(CH.openOf([says(LINK)], 'Jana/proj'), URL1); assert.equal(CH.openOf([], 'jana/proj'), null); assert.equal(CH.openOf([says(`${MERGED_MARKER}\nOdkaz tu není.`)], 'jana/proj'), '');
    assert.equal(CH.openOf([says(LINK, { user: { login: 'eva', type: 'User' } })], 'jana/proj'), null, 'somebody else wrote it'); assert.equal(CH.openOf([says(LINK)], 'jana/other'), ''); assert.equal(CH.openOf([says(`> ${LINK}`)], 'jana/proj'), null);
    for (const app of ['javascript:alert(1)', 'https://evil.example/actions/runs/1/artifacts/2', `${URL1}/x`, undefined]) assert.equal(ST.appOf({ at: 'done', app }), ''); assert.equal(ST.appOf({ at: 'running', app: URL1 }), '');
  });
  test('it comes from the newest merged change of these steps; while it is being made the page waits, but not for ever', async () => {
    const at = async (pulls, talk, from = PD, fail) => { const { steps } = await desk({ tasks: done, pulls, comments: talk, from, fail }).plan('proj'); assert.equal(steps.at, 'done'); return [steps.app, steps.soon]; };
    const check = async (from) => {
      assert.deepEqual(await at([merged(7, 6, ago(9e6)), merged(8, 6, ago(1e3))], { 8: [says(LINK)] }, from), [URL1, undefined]);
      assert.deepEqual(await at([merged(8, 6, ago(1e3))], { 8: [SAVED] }, from), [undefined, true]); assert.deepEqual(await at([merged(8, 6, ago(ST.APP_MS + 1e3))], { 8: [SAVED] }, from), [undefined, undefined]); assert.deepEqual(await at([merged(8, 6, ago(1e3))], { 8: [] }, from), [undefined, undefined], 'a project that saves no file: no link is promised');
      assert.deepEqual(await at([merged(8, 6, ago(1e3))], { 8: [says(`${MERGED_MARKER}\nNení.`)] }, from), [undefined, undefined], 'the project says that there is none');
      assert.deepEqual(await at([merged(8, 99, ago(1e3)), merged(9, 6, null)], { 8: [says(LINK)], 9: [says(LINK)] }, from), [undefined, undefined], 'of another step, or thrown away');
    };
    await check(PD); await noticed(check, 'plan-desk', 'merged(b) - merged(a)', 'merged(a) - merged(b)'); await noticed(check, 'plan-desk', '< ST.APP_MS', '< Infinity'); await noticed(check, 'plan-desk', 'numbers.includes(taskOf(i))', 'true'); await noticed(check, 'plan-desk', ' && CH.savesApp(talk)', '');
    assert.deepEqual(await at([merged(8, 6, ago(1e3))], { 8: [says(LINK)] }, PD, (m, p) => (p === '/8/comments' ? 502 : 0)), [undefined, undefined], 'a trouble does not hide that all is finished');
  });
  test('the last page says that the app is ready and opens it with the main button; without a link it is as before', () => {
    for (const l of LANGS) {
      const out = show(page(STEPS('done', undefined, { app: URL1 }), {}, { isPrivate: true }), l); assert.ok(out.includes(`href="${URL1}"`) && /class="btn main"[^>]*artifacts\/22"|artifacts\/22"[^>]*class="btn main"/.test(out), l);
      for (const k of ['building.app.title', 'building.app.lead', 'building.app.note', 'building.change.app', 'building.done.idea']) assert.ok(has(out, l, k), `${l} ${k}`); assert.ok(!out.includes('<ol class="progress plan">') && !has(out, l, 'building.steps.over'), l);
      const soon = show(page(STEPS('done', undefined, { soon: true })), l); assert.ok(has(soon, l, 'building.app.soon') && !has(soon, l, 'building.app.lead') && !soon.includes('artifacts'), l);
      const none = show(page(STEPS('done')), l); assert.ok(has(none, l, 'building.steps.over') && !has(none, l, 'building.app.title'), l);
    }
  });
  test('CH43: a project that can save the app asks where it will be used; the phone is honestly not there yet; an older project looks as before', async () => {
    const KEEP = `${MERGED_MARKER}\n${CH.SAVES}\n**[Otevřít appku](${URL1})**`; assert.equal(CH.SAVES, SAVES_MARK);
    assert.equal(CH.keeps([says(KEEP)]), true); assert.equal(CH.openOf([says(KEEP)], 'jana/proj'), URL1); for (const no of [[], [says(LINK)], [says(KEEP, { user: { login: 'eva', type: 'User' } })], [says(KEEP), says(LINK)], [says(`${MERGED_MARKER}\nx\n${CH.SAVES}`)]]) assert.equal(CH.keeps(no), false);
    const { steps } = await desk({ tasks: done, pulls: [merged(8, 6, ago(1e3))], comments: { 8: [says(KEEP)] } }).plan('proj'); assert.deepEqual([steps.app, steps.keep], [URL1, true]);
    for (const l of LANGS) {
      const out = show(page(STEPS('done', undefined, { app: URL1, keep: true }), {}, { isPrivate: true }), l); for (const k of ['building.app.title', 'building.where', 'building.where.computer', 'building.where.computer.text', 'building.where.computer.go', 'building.where.computer.note', 'building.where.phone', 'building.where.phone.soon', 'building.done.idea']) assert.ok(has(out, l, k), `${l} ${k}`);
      assert.equal((out.match(/btn main/g) || []).length, 1, l); assert.ok(out.includes(`href="${URL1}"`) && !has(out, l, 'building.app.note'), l); const before = show(page(STEPS('done', undefined, { app: URL1 }), {}, { isPrivate: true }), l); assert.ok(!has(before, l, 'building.where') && has(before, l, 'building.app.note'), l);
    }
  });
  test('CH43: the way to the phone is shown only to a person whose project has the settings for it; the name of the project is in it, a company and an older project see that it is not there yet', async () => {
    const BOTH = `${MERGED_MARKER}\n${CH.SAVES}\n${CH.PHONE}\n**[Otevřít appku](${URL1})**`; assert.equal(CH.PHONE, PHONE_MARK);
    assert.equal(CH.phones([says(BOTH)]), true); assert.equal(CH.openOf([says(BOTH)], 'jana/proj'), URL1); for (const no of [[], [says(`${MERGED_MARKER}\n${CH.SAVES}\nx`)], [says(`${MERGED_MARKER}\n${CH.PHONE}`)], [says(BOTH, { user: { login: 'eva', type: 'User' } })]]) assert.equal(CH.phones(no), false);
    const { steps } = await desk({ tasks: done, pulls: [merged(8, 6, ago(1e3))], comments: { 8: [says(BOTH)] } }).plan('proj'); assert.deepEqual([steps.app, steps.keep, steps.phone], [URL1, true, true]);
    for (const l of LANGS) {
      const out = show(page(STEPS('done', undefined, { app: URL1, keep: true, phone: true }), {}, { isPrivate: true }), l);
      for (const k of ['text', 'note', 'how', '1', '4', '5', 'go', 'iphone']) assert.ok(has(out, l, `building.phone.${k}`), `${l} ${k}`); assert.ok(!has(out, l, 'building.where.phone.soon') && !out.includes('{repo}') && out.includes('dash.cloudflare.com/?to=/:account/workers-and-pages/create') && /proj/.test(out.split('where-phone-how')[1]), l); assert.equal((out.match(/btn main/g) || []).length, 1, l);
    }
  });
  test('a sign-in that is to end with the last step stays until the link is there', async () => {
    const check = async (from) => { let ends = 0; const g = glue([DONE(STEPS('done', undefined, { soon: true })), DONE(STEPS('done', undefined, { app: URL1 }))], { everyMs: 5, from, over: (seen) => { ends += 1; seen.signed = false; } }); await g.p.look(); assert.equal(ends, 0); for (let i = 0; i < 40 && !g.state.plan.steps.app; i += 1) await sleep(5); assert.deepEqual([g.state.plan.steps.app, ends], [URL1, 1]); };
    await check(PL); await noticed(check, 'plan', "state.plan.steps.at === 'running' || ST.over(state.plan.steps)", "['running', 'done'].includes(state.plan.steps.at)");
  });
  test('the page goes on looking until the link is there', async () => {
    const check = async (from) => { const g = glue([DONE(STEPS('done', undefined, { soon: true })), DONE(STEPS('done', undefined, { app: URL1 }))], { everyMs: 5, from }); await g.p.look(); for (let i = 0; i < 40 && !g.state.plan.steps.app; i += 1) await sleep(5); assert.equal(g.state.plan.steps.app, URL1); const { asked } = g.seen; await sleep(40); assert.equal(g.seen.asked, asked); };
    await check(PL); await noticed(check, 'plan', "ST.over(state.plan.steps) && !moving(state)) stop();", "!moving(state)) stop();");
  });
});
