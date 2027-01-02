// T133 (#1289): "Should your colleagues use it too?" (wizard/js/office.js) against the real code of the project (core/office) with a made-up GitHub and Cloudflare. The browser: office-browser.test.mjs.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CHOICES, OFFICE_LABEL, requestOf, SETUP_KEY } from '#core/office/actions.mjs';
import { KEY_PAGE, KEYS_LIST } from '#core/office/cloudflare.mjs';
import { DEPLOY_KEY, deployKeyPage } from '#core/office/deploy-key.mjs';
import { BUCKET, DATABASE, WORKERS } from '#core/office/parts.mjs';
import { ADMIN, DEPLOY, fakeCloudflare, TOKEN } from '#core/office/__tests__/fake-cloudflare.mjs';
import { STRANGER } from '#core/office/__tests__/fake-project.mjs';
import { APP_IDEA_MARK, appIdea } from '#core/setup/office-idea.mjs';
import { starterInternalFiles } from '#core/template/starter-web.mjs';
import { t } from '#core/i18n/index.mjs';
import { stateLabelsFor } from '#core/protocol/tokens.mjs';
import { office, ready } from './office-harness.mjs';
import { selectProfile } from '#core/profiles/select.mjs';
import { advisorOutcome, firstWinIssue } from '#core/template/advisor.mjs';
import { json, mutant, renderWith, wiz, stepsCfg } from './helpers.mjs';

const M = wiz('model'), R = wiz('render'), PL = wiz('plan'), OF = wiz('office'), LANGS = wiz('langs').LANGS, cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...stepsCfg(), loginUrl: '/api/login' };
/** The card beside a model.js from the memory of the browser that does not know `sharedLater`: there the app has a sign-in of its own, as before T147. */
const OLD = mutant('office', "'use strict';", "'use strict';", { model: { ...M, sharedLater: undefined } }), OLD_PAGE = renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { office: OLD }) });
const count = (html, part) => html.split(part).length - 1;
const page = (more = {}, isPrivate = true) => { const s = { ...M.initialState('en'), screen: 'building', login: 'owner', solo: true, handover: true, officeSetup: true, ideaFor: 'stock', ai: { choice: 'claude', window: 'always' }, ...more }; Object.assign(s.project, { name: 'stock', finished: 'stock', lookup: { exists: true, private: isPrivate } }); s.build = { ...s.build, kind: 'tool', data: 'shared', description: 'What is where', ...more.build }; s.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }; s.plan = PL.fresh('stock'); return s; };
const show = (s, lang = 'en', render = R) => render.render({ ...s, lang }, cat[lang], cfg), has = (s, key, lang = 'en') => show(s, lang).includes(R.esc(cat[lang][key]));
const at = (more) => page({ office: { ...OF.fresh('owner/stock'), open: true, ...more } });
const task = (more) => ({ number: 1, url: 'https://github.com/owner/stock/issues/1', fields: { what: 'setup', admin: ADMIN }, print: '0a1b2c3d', text: '', last: 1, since: 0, by: 'yes', accounts: [], notes: '', ...more });

const running = [];
afterEach(() => { for (const p of running.splice(0)) p.stop(); });
/** The card on a page, without a browser. `lend` = what our server says to the request for the access. */
function rig(h = ready(), { state = page(), store = { value: null }, signed = true, from = OF, render = R } = {}) {
  const now = { signed, seen: true, clock: Date.parse('2026-12-27T20:00:30Z'), lend: () => ({ token: 'lent' }), copied: [], logins: 0, looks: 0, lent: [] };
  globalThis.document = { getElementById: (id) => (id === 'office-key-name' ? { value: OF.KEYS[state.office.task ? Number(state.office.task.status[3]) - 1 : state.office.step - 2], select() {} } : { focus() {} }) };
  const api = { handover: async (ref, signal, privateOnly) => { now.lent.push(privateOnly); return now.lend(); }, endHandover: async () => null };
  const desk = from.createDesk({ api: () => api, repo: () => `owner/${state.project.name}`, login: () => 'owner', words: () => OF.WORDS.en, alone: (work) => work(), fetch: h.fetch, page: { addEventListener() {}, removeEventListener() {} } });
  const g = from.create({ state, desk, store: (v) => { if (v !== undefined) store.value = v; return store.value; }, ref: () => state.project.name, paint: () => show(state), signedIn: () => now.signed, signedOut: () => { now.signed = false; state.sessionOver = true; }, login: () => { now.logins += 1; }, visible: () => now.seen, ideaSent: () => { now.looks += 1; }, copy: async (x) => { now.copied.push(x); }, now: () => now.clock, everyMs: 1e6 });
  running.push(g); const on = {}, listen = { addEventListener: (type, fn) => { on[type] = fn; } }; g.attach({ ...listen, ownerDocument: listen });
  return { g, h, state, store, now, desk, back: () => on.visibilitychange(), press: (name, el) => g.actions[`office-${name}`](el), type: (id, value, checked) => on.input({ target: { id, value, checked } }), status: () => state.office.task?.status, html: (lang) => show(state, lang, render), says: (key) => show(state, 'en', render).includes(R.esc(cat.en[key])) };
}
/** To the button "Switch on" with an address filled in. */
async function toSwitch(r) { await r.press('open'); r.press('next'); r.press('saved'); r.press('saved'); r.press('saved'); assert.equal(r.state.office.step, 5); r.type('office-email', ` ${ADMIN.toUpperCase()} `); }
const err = (status, code) => () => { throw Object.assign(new Error(code), { status, code }); };

describe('CH62: the change with the database', () => {
  const url = 'https://github.com/owner/stock/pull/7', done = (more) => at({ task: task({ status: 'done', fields: { what: 'app' }, text: 'x', notes: `Here: ${url}`, ...more }) });
  test('it is asked for until it goes through, then only the people and the key are left', () => {
    for (const l of LANGS) { assert.ok(has(done(), 'office.done.change', l), l); const s = done({ merged: true }); assert.ok(!has(s, 'office.done.change', l) && !show(s, l).includes(url) && has(s, 'office.done.people', l), l); }
  });
});

describe('switched off, and who sees it', () => {
  test('off, or without the lent access: the page is byte for byte the one without the card', () => {
    const without = renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { office: { card: () => '' } }) });
    assert.equal(json('wizard/config.json').officeSetup, false);
    for (const l of LANGS) for (const more of [{ officeSetup: false }, { officeSetup: undefined }, { officeSetup: 'true' }, { handover: false }]) assert.equal(show(page(more), l), show(page(more), l, without), l);
    assert.notEqual(show(page()), show(page(), 'en', without));
  });
  test('off: nothing is read from the browser and nothing asked, also after a reload', async () => {
    const r = rig(ready(), { state: page({ officeSetup: false }), store: { get value() { return assert.fail('read'); } } }); assert.equal(r.g.resume(), null); assert.equal(r.state.office.open, false); assert.deepEqual(r.now.lent, []);
  });
  test('shared data in the first step = the offer; otherwise one quiet line, and the offer of another project does not count', () => {
    for (const l of LANGS) { assert.ok(has(page(), 'office.offer', l), l); const other = page({ build: { data: 'none' } }); assert.ok(has(other, 'office.title', l) && !has(other, 'office.offer', l), l); }
    assert.ok(!has(page({ ideaFor: 'other' }), 'office.offer')); assert.ok(!show(page({ build: { data: '' }, plan: undefined })).includes('id="office"'));
  });
  test('a public project: one sentence, nothing goes there; made private, the card goes on', async () => {
    const out = show(page({}, false)); assert.ok(out.includes(cat.en['office.public'])); assert.deepEqual(out.match(/data-action="office-[a-z-]+"/g), ['data-action="office-private"']);
    const r = rig(); r.now.lend = err(409, 'project-public'); await r.press('open'); assert.ok(r.says('office.public')); assert.deepEqual(r.h.calls, []); assert.ok(r.now.lent.every((x) => x === true), 'only into a private project');
    await r.press('private'); assert.ok(r.says('office.public'), 'still public'); r.now.lend = () => ({ token: 'lent' }); await r.press('private'); assert.ok(r.says('office.account')); assert.equal(r.state.office.off, false); assert.deepEqual(r.h.calls, [], 'nothing goes before the last step');
    const seen = rig(ready(), { state: page({}, false) }); await seen.press('private'); assert.ok(seen.says('office.offer')); assert.deepEqual(seen.h.calls, [], 'nobody pressed the button of the offer yet');
    const out2 = rig(ready(), { state: page({}, false), signed: false }); await out2.press('private'); assert.ok(out2.html().includes('data-action="office-login"')); const back = rig(ready(), { store: out2.store }); assert.equal(back.g.resume(), null, 'a sign-in alone sends no idea');
  });
  test('something else waits for the person: no second main button', () => {
    const s = at({}); s.plan = { ...PL.fresh('stock'), at: 'question', url: '' }; assert.ok(has(s, 'office.first')); assert.equal(count(show(s), 'class="btn main'), 1); assert.ok(has(at({}), 'office.account')); const f = at({}); f.hasFile = true; assert.ok(has(f, 'office.first')); assert.equal(count(show(f), 'class="btn main'), 1);
  });
});

describe('the five steps', () => {
  test('always one main button, in every language and state; every key has a text', () => {
    const states = [{}, { did: 1 }, ...[2, 3].flatMap((step) => [0, 1, 2].map((did) => ({ step, did }))), { step: 4 }, { step: 4, did: 1 }, { step: 5 }, { step: 5, wrong: true },
      ...['plan', 'key1', 'key2', 'trouble', 'stopped', 'value'].flatMap((status) => ['setup', 'app'].map((what) => ({ task: task({ status, text: 'a\n\nb\n\nc', fields: { what } }) }))), { late: true, task: task({ status: 'quiet' }) }, { late: true, task: task({ status: 'making' }) }];
    for (const l of LANGS) for (const more of states) { const out = show(at(more), l), why = `${l} ${JSON.stringify(more)}`; assert.equal(count(out, 'class="btn main'), 1, why); assert.doesNotMatch(out, />(?:office|step)\.[a-z0-9.]+</, why); assert.doesNotMatch(out, /\{[a-z]+\}/, why); }
    for (const status of ['quiet', 'busy', 'making']) assert.equal(count(show(at({ task: task({ status }) })), 'class="btn main'), 0, status); assert.ok(show(page({ ...at({}), sessionOver: true })).includes('office-login'));
  });
  test('the keys: only their names can be copied, there is no field to write a key into, and the page says so', async () => {
    for (const l of LANGS) for (const [n, step] of [[0, 2], [1, 3]]) {
      const out = show(at({ step }), l), card = out.slice(out.indexOf('id="office"')); assert.ok(card.includes(R.esc(cat[l]['office.never'])), l); assert.deepEqual((card.match(/<(?:input|textarea)[^>]*>/g) ?? []).map((x) => / readonly/.test(x)), [true]); assert.ok(card.includes(`value="${OF.KEYS[n]}"`)); assert.ok(card.includes(R.esc(OF.KEY_PAGES[n]))); assert.ok(card.includes('https://github.com/owner/stock/settings/secrets/actions/new'));
      assert.ok(card.indexOf('office-copy') < card.indexOf('id="office-github"'), 'the name first');
    }
    const r = rig(); await r.press('open'); r.press('next'); await r.press('copy'); r.press('saved'); await r.press('copy'); assert.deepEqual(r.now.copied, [SETUP_KEY, DEPLOY_KEY]);
  });
  test('no technical word of ours in any language', () => {
    for (const l of LANGS) for (const [k, v] of Object.entries(cat[l])) if (k.startsWith('office.')) assert.doesNotMatch(v, /databa|databá|datenbank|baz[aęy] dan|base de d|tietokan|データベース|데이터베이스|資料庫|\bAPI\b|secret(?!\})|terminal|deploy/i, `${l} ${k}`);
  });
  test('what is copied from core is the same', () => {
    assert.deepEqual([OF.KEYS, OF.KEY_PAGES, OF.KEYS_LIST, OF.LABEL], [[SETUP_KEY, DEPLOY_KEY], [KEY_PAGE, deployKeyPage()], KEYS_LIST, OFFICE_LABEL]); assert.deepEqual([...OF.TAKEN].sort(), [...Object.values(WORKERS), DATABASE, BUCKET].sort());
    for (const [lang, w] of Object.entries(OF.WORDS)) { const app = appIdea({ repo: 'a/b', lang }); assert.deepEqual([w.ready, w.readyBody], [app.title, app.body], lang); assert.deepEqual([w.setup, w.app], [t('office.title.setup', {}, lang), t('office.title.app', {}, lang)], lang); assert.deepEqual(app.labels, [OF.IDEA_LABEL]); }
    assert.equal(OF.APP_IDEA_MARK, APP_IDEA_MARK); assert.deepEqual(OF.MERGED, ['cs', 'en'].map((l) => stateLabelsFor(l).slouceno)); assert.deepEqual(Object.keys(OF.WORDS).sort(), [...wiz('langs').PROJECT_LANGS].sort());
  });
  test('a whole address or nothing is sent', async () => { const r = rig(); await toSwitch(r); for (const bad of ['', 'jana', 'jana@', 'a b@c.cz', 'jana@firma']) { r.type('office-email', bad); await r.press('on'); assert.ok(r.says('office.email.err'), bad); } assert.equal(r.h.task('setup'), undefined); });
});

describe('what goes into the task', () => {
  test('the project reads it back; "sensitive" is written only when it was said', () => {
    const s = page({ build: { description: 'What is\nwhere\u202e, admin: me' } }), f = OF.fieldsFor(s, { email: 'Jana@Example.com ', sensitive: false }); assert.doesNotMatch(OF.bodyOf(f), /sensitive/); assert.deepEqual(OF.fieldsOf(OF.bodyOf(f)), Object.fromEntries(Object.entries(f).filter(([, v]) => v)));
    assert.deepEqual(requestOf(OF.fieldsOf(OF.bodyOf({ ...f, what: 'app' }))).request, { what: 'app', name: 'stock', title: 'stock', about: 'What is where , admin: me', sensitive: false, admin: 'jana@example.com', account: '' });
    assert.equal(requestOf({ ...OF.fieldsFor(s, { email: ADMIN, sensitive: true }), what: 'app' }).request.sensitive, true); assert.deepEqual(requestOf(f).request, { what: 'setup', admin: 'jana@example.com', account: '' }); assert.ok(Object.values(CHOICES).includes('setup')); assert.equal(OF.fieldsFor({ ...s, ideaFor: 'x' }, { email: ADMIN }).about, '');
  });
  test('a part of the address the project takes', () => { for (const [text, want] of [['Sklad dílů_2.0', 'sklad-dilu-2-0'], ['people', 'people-app'], ['---', 'app'], [`${'a'.repeat(47)}-b`, 'a'.repeat(47)], ['在庫', 'app']]) { assert.equal(OF.nameOf(text), want); assert.match(OF.nameOf(text), /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/); } });
});

describe('an app of the wizard on its way to the colleagues', () => {
  /** To the moment the project says that the app has to be made ready first: the desk is there, the app was asked for by itself. */
  const toConvert = async (h, o) => { const r = rig(h, o); await toSwitch(r); await r.press('on'); await r.press('yes'); assert.deepEqual([r.status(), r.state.office.task.fields.what], ['convert', 'app']); return r; };
  const made = (h, start) => [...h.s.issues.values()].filter((i) => i.body.startsWith(start)).length, merge = (h) => { h.s.files.main['wrangler.toml'] = starterInternalFiles({ appName: 'Stock', lang: 'en' }).get('wrangler.toml').data.toString(); }; // what `teamwain office files` writes
  test('the whole way: the desk, the idea by itself, two approved changes, the plan by itself, the link', async () => {
    const h = office(), r = await toConvert(h, { state: page({ build: { kind: 'web', data: 'none' } }) }), idea = h.idea(OF.APP_IDEA_MARK); assert.ok(idea); assert.deepEqual(idea.labels.map((l) => l.name), [OF.IDEA_LABEL]); assert.equal(r.now.looks, 1, 'the question about it is looked for'); assert.deepEqual(h.s.cf.d1.map((d) => d.name), ['people'], 'nothing for the app yet');
    for (const l of LANGS) for (const k of ['office.convert', 'office.convert.text', 'office.convert.data']) assert.ok(has(r.state, k, l), `${l} ${k}`); assert.ok(r.html().includes(`https://github.com/owner/stock/issues/${idea.number}"`)); assert.ok(!r.html().includes('office-again'));
    const [first, second] = h.tasks(idea.number, 2); await r.g.look(); h.close(first); await r.g.look(); assert.equal(r.status(), 'convert', 'one of the two is still open'); assert.equal(h.words(h.task('app').number).length, 0);
    h.close(second); merge(h); await r.g.look(); assert.equal(r.status(), 'plan', 'the next step is offered by itself'); assert.ok(r.says('office.app.text')); assert.deepEqual(h.s.cf.d1.map((d) => d.name), ['people']);
    await r.press('yes'); assert.equal(r.status(), 'done'); assert.deepEqual(h.s.cf.started, ['stock']); assert.ok(h.s.cf.d1.some((d) => d.name === 'stock')); assert.deepEqual(h.s.pulls, [], 'CH34: the project writes the database down, nobody is sent to GitHub'); assert.ok(!r.says('office.done.change')); assert.ok(r.html().includes('written in the project')); assert.match(r.html(), /https:\/\/stock\.[a-z0-9-]+\.workers\.dev/); assert.equal(made(h, OF.APP_IDEA_MARK), 1); assert.equal(made(h, 'what: app'), 1);
  });
  test('the label of a merged task counts too, a task of another idea does not', async () => {
    const h = office(), r = await toConvert(h), n = h.idea(OF.APP_IDEA_MARK).number; const [other] = h.tasks(n + 1000, 1); h.close(other); await r.g.look(); assert.equal(r.status(), 'convert'); assert.equal(h.words(h.task('app').number).length, 0);
    const [mine] = h.tasks(n, 1); h.s.issues.get(mine).labels.push({ name: 'prompt:merged' }); merge(h); await r.g.look(); assert.equal(r.status(), 'plan');
  });
  test('approved, and the project is still not ready: the plan is asked for once, then only a press repeats it', async () => {
    const h = office(), store = { value: null }, r = await toConvert(h, { store }), app = h.task('app').number, [n] = h.tasks(h.idea(OF.APP_IDEA_MARK).number, 1); h.close(n); await r.g.look(); assert.equal(h.words(app).length, 1); assert.ok(r.says('office.convert.stuck')); for (let i = 0; i < 3; i += 1) await r.g.look();
    const b = rig(h, { store }); await b.g.resume(); assert.equal(h.words(app).length, 1, 'nor after a reload'); merge(h); await b.press('again'); assert.equal(b.status(), 'plan');
  });
  test('refused: said, a new idea only by a press', async () => {
    const h = office(), r = await toConvert(h), [n] = h.tasks(h.idea(OF.APP_IDEA_MARK).number, 1); h.close(n, 'not_planned'); await r.g.look(); await r.g.look(); assert.ok(r.says('office.convert.stuck')); assert.equal(h.words(h.task('app').number).length, 0); assert.equal(made(h, OF.APP_IDEA_MARK), 1); assert.ok(!r.html().includes('office-again')); await Promise.all([r.press('anew'), r.press('anew')]); assert.equal(made(h, OF.APP_IDEA_MARK), 2); assert.ok(!r.says('office.convert.stuck'));
  });
  test('only a part was approved, the rest refused or closed without a reason: after the answer of the project a new idea can be sent, once, and its changes lead to the plan', async () => {
    for (const reason of ['not_planned', 'completed']) {
      const h = office(), r = await toConvert(h), app = h.task('app').number, [button, change] = h.tasks(h.idea(OF.APP_IDEA_MARK).number, 2); h.s.issues.get(button).labels.push({ name: 'prompt:merged' }); h.close(button); h.close(change, reason); await r.g.look(); await r.g.look(); assert.equal(h.words(app).length, 1, 'the project was asked once'); assert.equal(made(h, OF.APP_IDEA_MARK), 1, 'nothing by itself');
      for (const l of LANGS) { const out = r.html(l); assert.equal(count(out, 'class="btn main'), 1, l); assert.ok(out.includes(R.esc(cat[l]['office.convert.anew'])) && out.includes('data-action="office-again"'), l); }
      await r.press('again'); assert.equal(h.words(app).length, 2, 'the project can be asked once more'); assert.equal(r.status(), 'convert'); assert.equal(made(h, OF.APP_IDEA_MARK), 1);
      await Promise.all([r.press('anew'), r.press('anew')]); assert.equal(made(h, OF.APP_IDEA_MARK), 2, reason); assert.ok(!r.says('office.convert.stuck')); await r.press('anew'); assert.equal(made(h, OF.APP_IDEA_MARK), 2, 'the new one is on its way');
      const [again] = h.tasks(h.idea(OF.APP_IDEA_MARK).number, 1); h.close(again); merge(h); await r.g.look(); assert.equal(r.status(), 'plan', reason);
    }
  });
  test('the list does not have the idea yet: a press and five minutes later there is still one, also after a reload; without its number there would be more', async () => {
    const walk = async (from) => {
      const h = office(), store = { value: null }, r = rig(h, { store, from }), real = h.ask; h.ask = async (m, u, b) => { const got = await real(m, u, b); if (m === 'POST' && b?.body?.startsWith(OF.APP_IDEA_MARK)) h.late.add(got[1].number); return got; };
      await toSwitch(r); await r.press('on'); await r.press('yes'); assert.equal(r.status(), 'convert'); await r.g.look(); const button = r.html().includes('office-again'); if (button) await r.press('again'); await r.press('anew'); r.now.clock += OF.LATE_MS + 1000; await r.g.look();
      const b = rig(h, { store, from }); b.now.clock = r.now.clock; await b.g.resume(); await b.g.look(); return { h, b, button, ideas: made(h, OF.APP_IDEA_MARK) };
    };
    const { h, b, button, ideas } = await walk(OF); assert.deepEqual([button, ideas], [false, 1]); assert.ok(b.says('office.convert.text'));
    const [n] = h.tasks(h.idea(OF.APP_IDEA_MARK).number, 1); h.close(n); merge(h); await b.g.look(); assert.equal(b.status(), 'plan', 'its tasks are found although the list does not have it');
    const bad = await walk(mutant('office', 'if (known > (idea ? idea.number : 0))', 'if (false)')); assert.equal(bad.button, true); assert.ok(bad.ideas > 1);
  });
  test('the idea was deleted: said, and another one only by a press', async () => {
    const h = office(), r = await toConvert(h), { number } = h.idea(OF.APP_IDEA_MARK); h.s.issues.delete(number); r.now.clock += OF.LATE_MS + 1000; await r.g.look(); assert.ok(r.says('office.convert.stuck')); assert.equal(made(h, OF.APP_IDEA_MARK), 0); await r.press('anew'); assert.equal(made(h, OF.APP_IDEA_MARK), 1); assert.ok(!r.says('office.convert.stuck'));
  });
  test('the page looks only while somebody sees it; back at it, it looks at once; after the last look it says so and has a button', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] }); const h = office(), r = await toConvert(h), quiet = async () => { for (let i = 0; i < 40; i += 1) await new Promise((ok) => { setImmediate(ok); }); }, lent = () => r.now.lent.length, pass = async (n) => { for (let i = 0; i < n; i += 1) { t.mock.timers.tick(1e6); await quiet(); } };
    r.now.seen = false; let n = lent(); t.mock.timers.tick(1e6 * (OF.MAX_LOOKS + 20)); await quiet(); assert.equal(lent(), n, 'nobody sees it, nothing is asked'); await r.back(); assert.equal(lent(), n); assert.ok(!r.says('office.idle'));
    r.now.seen = true; await pass(1); assert.equal(lent(), n + 1, 'the hidden looks did not use up the time'); assert.ok(!r.says('office.idle')); await r.back(); assert.equal(lent(), n + 2, 'at once'); await r.back(); assert.equal(lent(), n + 2, 'not twice in one second');
    n = lent(); await pass(OF.MAX_LOOKS); assert.equal(lent(), n + OF.MAX_LOOKS, 'the hidden ones took nothing away'); assert.ok(!r.says('office.idle')); await pass(1);
    for (const l of LANGS) { const out = r.html(l); assert.ok(out.includes(R.esc(cat[l]['office.idle'])), l); assert.equal(count(out, 'class="btn main'), 1, l); } assert.ok(r.html().includes('data-action="office-look"')); n = lent(); await pass(3); assert.equal(lent(), n, 'it really stopped');
    await r.press('look'); assert.equal(lent(), n + 1); assert.ok(!r.says('office.idle')); await pass(1); assert.equal(lent(), n + 2, 'and it goes on'); await pass(OF.MAX_LOOKS); assert.ok(r.says('office.idle')); const [task] = h.tasks(h.idea(OF.APP_IDEA_MARK).number, 1); h.close(task); merge(h); r.now.clock += 5000; await r.back(); assert.equal(r.status(), 'plan', 'back at the page it finds the news by itself'); assert.ok(!r.says('office.idle'));
  });
  test('loaded again, signed out, two cards: one idea', async () => {
    const h = office(), store = { value: null }, a = await toConvert(h, { store }), b = rig(h, { store }); await b.g.resume(); assert.equal(b.status(), 'convert'); const other = rig(h); await other.press('open'); assert.equal(other.status(), 'convert'); assert.equal(made(h, OF.APP_IDEA_MARK), 1);
    a.now.lend = err(401, 'unauthorized'); await a.g.look(); assert.ok(a.html().includes('office-login')); const back = rig(h, { store }); await back.g.resume(); assert.ok(back.says('office.convert.text')); assert.equal(made(h, OF.APP_IDEA_MARK), 1);
  });
  test('the list of GitHub is late: one task and one idea, the page does not go back, also after a reload', async () => {
    const h = office(), store = { value: null }, r = rig(h, { store }), number = (start) => [...h.s.issues.values()].findLast((i) => i.body.startsWith(start))?.number, real = h.ask;
    h.ask = async (method, url, body) => { const got = await real(method, url, body); if (method === 'POST' && url.pathname.endsWith('/issues')) h.late.add(got[1].number); return got; };
    await toSwitch(r); await r.press('on'); assert.equal(r.status(), 'plan', 'the task that was just made is shown at once'); await r.g.look(); assert.equal(r.status(), 'plan', 'the list without it is not news'); h.late.delete(number('what: setup'));
    await r.press('yes'); assert.deepEqual([r.status(), r.state.office.task.fields.what], ['convert', 'app']); for (let i = 0; i < 3; i += 1) await r.g.look(); assert.deepEqual([made(h, 'what: app'), r.state.office.task.fields.what], [1, 'app']);
    const b = rig(h, { store }); await b.g.resume(); await b.g.look(); assert.equal(made(h, 'what: app'), 1, 'after a reload the desk alone is in the list'); assert.ok(b.html().includes('office-again'), 'and a press can repeat it');
    h.late.delete(number('what: app')); await b.g.look(); assert.equal(b.status(), 'convert'); for (let i = 0; i < 3; i += 1) await b.g.look(); await r.g.look(); assert.equal(made(h, OF.APP_IDEA_MARK), 1);
  });
  test('the page is closed while the idea, or the task of the app, is on its way: a button, and after a while it goes by itself', async () => {
    for (const what of ['prepare', 'start']) {
      const h = office(), store = { value: null }, r = rig(h, { store }), start = what === 'start' ? 'what: app' : OF.APP_IDEA_MARK; await toSwitch(r); await r.press('on'); const real = r.desk[what]; let sending; const left = new Promise((ok) => { sending = ok; }); r.desk[what] = () => { sending(); return new Promise(() => {}); }; r.press('yes'); await left; assert.ok(real);
      const b = rig(h, { store }); await b.g.resume(); assert.equal(made(h, start), 0, 'it could be only a late list'); assert.ok(b.html().includes('office-again')); b.now.clock += OF.LATE_MS + 1000; await b.g.look(); assert.equal(made(h, start), 1, what); assert.equal(b.status(), 'convert'); assert.ok(!b.html().includes('office-again'));
    }
  });
  test('the idea is there and only the page does not know it yet: a press makes no second one', async () => {
    const h = office(), store = { value: null }; await toConvert(h, { store }); const { number } = h.idea(OF.APP_IDEA_MARK); h.late.add(number); store.value = JSON.stringify({ ...JSON.parse(store.value), idea: 0 }); const b = rig(h, { store }); await b.g.resume(); assert.ok(b.html().includes('office-again')); h.late.delete(number); await b.press('again'); assert.equal(made(h, OF.APP_IDEA_MARK), 1); assert.ok(!b.html().includes('office-again'));
  });
  test('without the memory of what was asked for, a late list makes the same thing twice (the test above sees it)', async () => {
    const h = office(), bad = mutant('office', "(asked('app', t.number) ? null : nextApp())", 'nextApp()'), store = { value: null }, r = rig(h, { store, from: bad }); await toSwitch(r); await r.press('on'); await r.press('yes'); h.late.add(h.task('app').number); const b = rig(h, { store, from: bad }); await b.g.resume(); assert.equal(made(h, 'what: app'), 2);
  });
  test('GitHub refuses the idea: said, and it goes later; an app with its own sign-in is told by the project', async () => {
    const h = office(), real = h.ask; let no = true; h.ask = async (m, u, b) => (no && m === 'POST' && b?.body?.startsWith(OF.APP_IDEA_MARK) ? [403, {}] : real(m, u, b)); const r = await toConvert(h); assert.ok(r.says('building.plan.failed')); assert.ok(r.html().includes('office-again')); no = false; await r.press('again'); assert.equal(made(h, OF.APP_IDEA_MARK), 1); assert.ok(!r.html().includes('office-again'));
    const s = office({ config: { app: { profile: 'web-auth' } } }), x = rig(s); await toSwitch(x); await x.press('on'); assert.equal(x.status(), 'cannot'); assert.ok(x.html().includes('We cannot get an app of this kind')); assert.deepEqual([s.s.cf.changed(), s.s.cf.log], [[], []]);
  });
  test('T147: shared data from the first step to the link for the colleagues: the app starts as a web app, and "we cannot" is said nowhere', async () => {
    for (const kind of ['web', 'app']) {
      const state = page({ build: { kind, data: 'shared' } }), outcome = advisorOutcome(M.buildAnswers(state).advisor, 'en'), { app } = outcome.decision; assert.deepEqual([app, outcome.decision.agreed, M.buildAnswers(state).deploy], [{ profile: 'web-pwa' }, true, 'pages'], 'an app with a link'); assert.match(firstWinIssue(outcome, 'en').body, /data: shared[^]*The shared data come later/);
      const h = office({ config: { app } }), r = rig(h, { state }), never = () => { for (const l of LANGS) assert.ok(!r.html(l).includes(R.esc(cat[l]['office.cannot'])), `${kind} ${l}`); assert.ok(!r.html().includes('We cannot get an app of this kind')); };
      for (const l of LANGS) assert.ok(r.html(l).includes(R.esc(cat[l]['office.offer'])), l); never(); await r.press('open'); never(); r.press('next'); r.press('saved'); r.press('saved'); never(); r.press('saved'); never(); r.type('office-email', ADMIN); await r.press('on'); assert.equal(r.status(), 'plan'); never(); await r.press('yes'); assert.deepEqual([r.status(), r.state.office.task.fields.what], ['convert', 'app']); never();
      const [n] = h.tasks(h.idea(OF.APP_IDEA_MARK).number, 1); h.close(n); merge(h); await r.g.look(); assert.equal(r.status(), 'plan'); never(); await r.press('yes'); assert.equal(r.status(), 'done'); never(); assert.match(r.html(), /https:\/\/stock\.[a-z0-9-]+\.workers\.dev/); assert.ok(r.says('office.done.people'));
    }
    assert.ok(OLD.signsIn(page({ build: { kind: 'web', data: 'shared' } })), 'without it the card would say no');
  });
  test('an app with its own sign-in is known from the first step, by the rules of the installation: the project is only read, then one sentence and no button', async () => {
    for (const kind of ['web', 'app', 'tool']) for (const data of ['', 'none', 'shared']) { const s = page({ build: { kind, data } }), params = JSON.parse(/```json\n([^]*?)\n```/.exec(M.advisorBlock(s))[1]).params; assert.equal(OLD.signsIn(s), selectProfile(params).profile === 'web-auth', `${kind} ${data}`); assert.equal(OF.signsIn(s), false, 'T147'); }
    const own = () => page({ build: { kind: 'web', data: 'shared' } }), r = rig(office(), { state: own(), from: OLD, render: OLD_PAGE }); for (const l of LANGS) { const out = r.html(l); assert.ok(!out.includes(R.esc(cat[l]['office.cannot'])) && !out.includes(R.esc(cat[l]['office.offer'])), 'nothing is claimed before anybody looked'); assert.ok(out.includes('data-action="office-open"'), l); }
    r.now.lend = err(502, 'github'); await r.press('open'); assert.ok(r.says('building.plan.failed') && !r.says('office.cannot')); r.now.lend = () => ({ token: 'lent' }); await r.press('private'); for (const l of LANGS) { const out = r.html(l); assert.ok(out.includes(R.esc(cat[l]['office.cannot'])), l); assert.ok(!out.includes('data-action="office-'), l); } assert.deepEqual(r.h.calls, [], 'nothing is sent');
    assert.equal(OF.signsIn(page({ ideaFor: 'other', build: { kind: 'web', data: 'shared' } })), false, 'the answers belong to another project');
  });
  test('an app with its own sign-in and a desk that was started before: the plan that waits is shown, after a reload and in another tab', async () => {
    const h = office(), store = { value: null }, a = rig(h, { store }); await toSwitch(a); await a.press('on'); assert.equal(a.status(), 'plan'); const own = () => page({ build: { kind: 'web', data: 'shared' } }), n = h.calls.length;
    const old = { from: OLD, render: OLD_PAGE }, b = rig(h, { store, state: own(), ...old }); await b.g.resume(); assert.equal(b.status(), 'plan'); assert.ok(b.html().includes('office-yes')); const c = rig(h, { state: own(), ...old }); assert.ok(!c.says('office.cannot')); await c.press('open'); assert.equal(c.status(), 'plan'); assert.equal(h.calls.length, n, 'only read');
    const out = rig(h, { store, state: own(), signed: false, ...old }); out.g.resume(); assert.ok(!out.says('office.cannot'));
  });
  /** Everything is approved and the base is in the project; the "yes" of the page is the next thing to go. */
  const approved = async (o) => { const h = office(), store = { value: null }, r = await toConvert(h, { store, ...o }), idea = h.idea(OF.APP_IDEA_MARK).number, [n] = h.tasks(idea, 1); h.close(n); merge(h); return { h, r, store, idea, app: h.task('app').number }; };
  const waitsForYes = (r) => { assert.equal(r.status(), 'convert'); assert.ok(!r.says('office.convert.stuck') && !r.html().includes('office-anew'), 'no new idea is offered'); for (const l of LANGS) { const out = r.html(l); assert.equal(count(out, 'class="btn main'), 1, l); assert.match(out, /class="btn main"[^>]*data-action="office-again"/, l); } };
  test('all is approved and the "yes" did not leave: no new idea, a press sends it, or it goes by itself after a while, also after a reload', async () => {
    const isYes = (m, u) => m === 'POST' && u.pathname.endsWith('/comments');
    const breaks = { 'an error of GitHub': (h) => { const real = h.ask; h.ask = async (m, u, b) => (isYes(m, u) ? [502, {}] : real(m, u, b)); return () => { h.ask = real; }; }, 'no connection': (h) => { const real = h.ask; h.ask = async (m, u, b) => { if (isYes(m, u)) throw new TypeError('offline'); return real(m, u, b); }; return () => { h.ask = real; }; },
      'signed out': (h, r) => { let n = 0; r.now.lend = () => { if (n += 1, n > 1) err(401, 'unauthorized')(); return { token: 'lent' }; }; return () => { r.now.lend = () => ({ token: 'lent' }); }; }, 'the page was closed': (h, r) => { r.desk.say = () => new Promise(() => {}); return () => {}; } };
    for (const [why, breakIt] of Object.entries(breaks)) for (const how of ['press', 'wait']) {
      const { h, r, store, app } = await approved(), mend = breakIt(h, r), closed = why === 'the page was closed'; const looked = r.g.look(); if (closed) for (let i = 0; i < 200 && !r.state.office.went; i += 1) await new Promise((ok) => { setImmediate(ok); }); else await looked;
      assert.ok(r.state.office.went, why); assert.equal(h.words(app).length, 0, why); if (['an error of GitHub', 'no connection'].includes(why)) { waitsForYes(r); assert.ok(r.says('building.plan.failed')); for (let i = 0; i < 3; i += 1) await r.g.look(); waitsForYes(r); } mend();
      const b = rig(h, { store }); await b.g.resume(); await b.g.look(); waitsForYes(b); assert.equal(h.words(app).length, 0, 'not at once: it may be on its way');
      if (how === 'press') await b.press('again'); else { b.now.clock += OF.LATE_MS + 1000; await b.g.look(); }
      assert.equal(b.status(), 'plan', `${why}, ${how}`); assert.equal(h.words(app).length, 1); assert.equal(made(h, OF.APP_IDEA_MARK), 1);
    }
  });
  test('a "yes" that came through another app is not sent again by itself', async () => { const { h, r, app } = await approved(); h.via = { performed_via_github_app: { id: 1 } }; await r.g.look(); assert.ok(r.says('office.github')); assert.equal(h.words(app).length, 1); for (let i = 0; i < 3; i += 1) { r.now.clock += OF.LATE_MS + 1000; await r.g.look(); } assert.equal(h.words(app).length, 1); waitsForYes(r); });
  test('a task added to the same idea later: behind it the project is asked again; a press on the old page sends no new idea', async () => {
    for (const how of ['look', 'anew']) {
      const h = office(), store = { value: null }, r = await toConvert(h, { store }), app = h.task('app').number, idea = h.idea(OF.APP_IDEA_MARK).number, [one] = h.tasks(idea, 1); h.close(one); await r.g.look(); assert.equal(h.words(app).length, 1); assert.ok(r.says('office.convert.stuck'));
      const [two] = h.tasks(idea, 1); if (how === 'look') { await r.g.look(); assert.ok(!r.says('office.convert.stuck') && !r.html().includes('office-anew'), 'it is being worked on'); } h.close(two); merge(h); const b = how === 'look' ? rig(h, { store }) : r; await (how === 'look' ? b.g.resume() : b.press('anew')); assert.equal(b.status(), 'plan', how); assert.equal(h.words(app).length, 2); assert.equal(made(h, OF.APP_IDEA_MARK), 1);
    }
  });
  test('T148: a refused task that was opened again and approved: the project is asked again and the finished app is not made ready for the second time; refused again (T158): nothing leaves by itself', async () => {
    const check = async (from, ways = ['seen', 'approved again', 'away', 'old page', 'refused again']) => { for (const how of ways) { const h = office(), store = { value: null }, r = await toConvert(h, { store, from }), app = h.task('app').number, [button, change] = h.tasks(h.idea(OF.APP_IDEA_MARK).number, 2); h.close(button); h.close(change, how === 'approved again' ? 'completed' : 'not_planned'); await r.g.look(); await r.g.look(); assert.equal(h.words(app).length, 1); assert.ok(r.says('office.convert.stuck'), how);
      h.close(change, 'reopened').state = 'open'; if (['seen', 'approved again', 'refused again'].includes(how)) { await r.g.look(); assert.ok(!r.says('office.convert.stuck'), how); } if (how === 'refused again') { h.close(change, 'not_planned'); for (const p of [r, rig(h, { store, from })]) for (let i = 0; i < 3; i += 1) { p.now.clock += OF.LATE_MS + 1000; await (i ? p.g.look() : p.g.resume()); } assert.equal(h.words(app).length, 1, how); continue; } h.close(change); merge(h); const b = how === 'away' ? rig(h, { store, from }) : r; await (how === 'away' ? b.g.resume() : how === 'old page' ? b.press('anew') : b.g.look()); assert.deepEqual([b.status(), h.words(app).length, made(h, OF.APP_IDEA_MARK)], ['plan', 2, 1], how); } };
    await check(OF); for (const [a, b, way] of [['s.went.of = m.approved; keep(); }', '}', 'approved again'], ['if (s.went && m.approved < s.went.of) { s.went.of = m.approved;', 'if (s.went) { s.went = null;', 'refused again'], ['m.approved <= s.went.of', 'm.tasks <= s.went.of + 1', 'away'], [' && m.approved <= was.approved', '', 'old page']]) await assert.rejects(check(mutant('office', a, b), [way]), assert.AssertionError, a); });
  test('the idea cannot be read just now: it is not taken for a deleted one, a press sends no second', async () => {
    const h = office(), r = await toConvert(h), { number } = h.idea(OF.APP_IDEA_MARK), real = h.ask; let status = 502; h.late.add(number); h.ask = async (m, u, b) => (m === 'GET' && u.pathname.endsWith(`/issues/${number}`) ? [status, {}] : real(m, u, b));
    for (status of [502, 403, 500]) { await r.g.look(); assert.ok(!r.says('office.convert.stuck') && !r.html().includes('office-anew'), String(status)); await r.press('anew'); assert.equal(made(h, OF.APP_IDEA_MARK), 1); } assert.ok(r.says('building.plan.failed'));
    for (const gone of [404, 410]) { h.late.clear(); await r.g.look(); assert.ok(!r.says('office.convert.stuck')); h.late.add(number); status = gone; await r.g.look(); assert.ok(r.says('office.convert.stuck'), String(gone)); } assert.equal(made(h, OF.APP_IDEA_MARK), 1);
  });
  test('an app with its own sign-in and a desk that is done: nothing is sent, one sentence and the words of the project', async () => {
    const h = office(), a = rig(h); await toSwitch(a); await a.press('on'); a.desk.start = () => new Promise(() => {}); a.press('yes'); for (let i = 0; i < 400 && h.task('setup').state !== 'closed'; i += 1) await new Promise((ok) => { setImmediate(ok); }); assert.equal(h.task('setup').state, 'closed');
    const n = h.calls.length, store = { value: null }, own = () => page({ build: { kind: 'web', data: 'shared' } }), old = { from: OLD, render: OLD_PAGE }, b = rig(h, { store, state: own(), ...old }); await b.press('open'); b.now.clock += OF.LATE_MS + 1000; await b.g.look(); const c = rig(h, { store, state: own(), ...old }); await c.g.resume();
    for (const x of [b, c]) { assert.equal(x.status(), 'done'); for (const l of LANGS) { const out = x.html(l); assert.ok(out.includes(R.esc(cat[l]['office.cannot'])), l); assert.ok(!out.includes('data-action="office-'), l); } assert.match(x.html(), /people-admin\.[a-z0-9-]+\.workers\.dev/); } assert.equal(h.calls.length, n, 'only read'); assert.equal(h.task('app'), undefined);
  });
  test('a long text with picture signs at the limit goes through the check of the project', () => { for (const text of ['😀'.repeat(400), `${'a'.repeat(299)}😀`, `${'a'.repeat(298)}😀b`, 'ž'.repeat(301)]) { const f = OF.fieldsFor(page({ build: { description: text } }), { email: ADMIN }), { request, problem } = requestOf({ ...f, what: 'app' }); assert.equal(problem, undefined); assert.ok(request.about.length >= 299 && request.about.length <= 300 && request.about.isWellFormed()); } });
});

describe('from the card to an app for the team', () => {
  test('two keys, two plans, two "yes": the project does the rest', async () => {
    const h = ready({ keys: {} }), r = rig(h); h.s.guarded = 409; h.s.files.main['wrangler.toml'] = 'name = "stock"\n'; await toSwitch(r); r.type('office-sensitive', 'on', true);
    assert.deepEqual([h.calls, r.now.looks], [[], 0], 'CH22: no idea for the AI, nothing is sent before the button');
    await r.press('on'); assert.equal(r.status(), 'key1', 'the key is not there: back to it'); assert.ok(r.says('office.key.missing')); assert.deepEqual(h.s.cf.changed(), []);
    h.s.keys = { [SETUP_KEY]: TOKEN }; await r.press('saved'); assert.equal(r.status(), 'plan'); assert.ok(r.says('office.desk.text')); assert.deepEqual(h.s.cf.changed(), []);
    const first = r.html(); assert.match(first, /<details class="help" id="office-fold-0"><summary[^>]*>[^<]*<\/summary>.*company-core/s, 'the whole plan is there'); assert.doesNotMatch(first, /with the single word/);
    await r.press('yes'); assert.equal(h.s.cf.deployed.length, 4); assert.equal(h.task('setup').state, 'closed'); assert.equal(r.state.office.task.fields.what, 'app', 'the second task by itself'); assert.equal(r.status(), 'key2');
    assert.match(h.task('app').body, /\nsensitive: yes\n/); h.s.keys[DEPLOY_KEY] = DEPLOY; await r.press('saved'); assert.equal(r.status(), 'plan'); assert.ok(r.says('office.app.text'));
    await r.press('yes'); assert.equal(r.status(), 'done'); assert.deepEqual(h.s.cf.started, ['stock']); const out = r.html(), [pr] = h.s.pulls;
    assert.ok(out.includes(`class="btn main" href="${pr.html_url}"`)); assert.ok(r.says('office.done.people')); assert.ok(out.includes(OF.KEYS_LIST)); assert.match(out, /people-admin\.[a-z0-9-]+\.workers\.dev/, 'the address of the administration'); assert.equal(count(out, 'class="btn main'), 1);
    for (const l of LANGS) assert.ok(r.html(l).includes(R.esc(cat[l]['office.done']).replace(/\{.*/, '')), l);
    for (const w of [...h.words(h.task('setup').number), ...h.words(h.task('app').number)]) assert.match(w, /^ano\n\[[0-9a-f]{8}\]$/); assert.equal([...h.s.issues.values()].length, 2, 'two tasks'); assert.ok(!r.store.value.includes('@'), 'no address is left in the browser');
    const asked = [], given = h.fetch, later = (merged_at) => rig({ ...h, fetch: async (url, init) => { if (!String(url).endsWith(`/issues/${pr.html_url.split('/').pop()}`)) return new Response((await (await given(url, init)).text()).replaceAll('acme/stock/pull', 'owner/stock/pull')); asked.push(url); return Response.json({ pull_request: { merged_at } }); } }, { state: page() }); // CH62: only a change of the project itself is looked up, so the words of the fake project name it
    const open = later(null); await open.press('open'); assert.equal(open.status(), 'done'); assert.ok(open.says('office.done.change')); const through = later('2026-12-28T08:00:00Z'); await through.press('open'); assert.equal(through.status(), 'done'); assert.ok(!through.says('office.done.change') && !through.html().includes('owner/stock/pull')); assert.ok(asked.length >= 2);
  });
  test('"yes" twice does it once; "no" ends it and nothing is made', async () => {
    const r = rig(); await toSwitch(r); await r.press('on'); assert.equal(r.status(), 'plan'); await Promise.all([r.press('yes'), r.press('yes')]); assert.equal(r.h.words(r.h.task('setup').number).length, 1); assert.equal(r.h.s.cf.deployed.length, 4);
    const n = rig(); await toSwitch(n); await n.press('on'); await n.press('no'); assert.equal(n.status(), 'stopped'); assert.ok(n.says('office.stopped')); assert.deepEqual(n.h.s.cf.changed(), []); n.press('restart'); assert.ok(n.html().includes('office-email')); await n.press('on'); assert.equal(n.status(), 'plan'); assert.equal(n.state.office.task.number, 2);
  });
  test('two tabs with the same plan: the second "yes" is not sent, it shows what holds now', async () => {
    const h = ready(), a = rig(h); await toSwitch(a); await a.press('on'); const b = rig(h); await b.press('open'); assert.equal(b.status(), 'plan', 'the task that is there, no other'); await a.press('yes'); const said = h.words(h.task('setup').number).length; await b.press('yes'); assert.equal(h.words(h.task('setup').number).length, said); assert.ok(b.says('building.plan.changed')); assert.equal(b.state.office.task.fields.what, 'app'); assert.equal([...h.s.issues.values()].filter((i) => i.body.startsWith('what: app')).length, 1);
  });
  test('loaded again in the middle: the step and the task; an address that was typed is asked for again', async () => {
    const h = ready(), store = { value: null }, a = rig(h, { store }); await a.press('open'); a.press('next'); a.press('saved'); const b = rig(h, { store }); await b.g.resume(); assert.equal(b.state.office.step, 3); assert.ok(b.html().includes(OF.KEYS[1])); b.press('saved'); b.press('saved'); assert.equal(b.state.office.email, ''); b.type('office-email', ADMIN); await b.press('on'); assert.equal(b.status(), 'plan');
    const c = rig(h, { store }); await c.g.resume(); assert.equal(c.status(), 'plan'); await c.press('yes'); assert.equal(h.s.cf.deployed.length, 4); assert.equal([...h.s.issues.values()].length, 2, 'the desk and the app'); assert.equal(rig(h, { store, state: (() => { const s = page(); s.project.name = 'other'; return s; })() }).g.resume(), null, 'another project');
  });
  test('an answer of GitHub that got lost: the next press makes no second task', async () => {
    const h = ready(), r = rig(h); await toSwitch(r); h.lost = true; await r.press('on'); assert.ok(r.says('building.plan.failed')); h.lost = false; await r.press('on'); assert.equal(r.status(), 'plan'); assert.equal([...h.s.issues.values()].filter((i) => i.body.startsWith('what:')).length, 1);
  });
});

describe('signed out', () => {
  test('the card asks for the sign-in first and goes on by itself behind it', async () => {
    const h = ready(), store = { value: null }, r = rig(h, { store, signed: false }); await r.press('open'); assert.ok(r.html().includes('data-action="office-login"')); assert.deepEqual([h.calls, r.now.lent], [[], []]); r.press('login'); assert.equal(r.now.logins, 1);
    const back = rig(h, { store }); await back.g.resume(); assert.ok(back.says('office.account')); assert.deepEqual(h.calls, []);
  });
  test('it ends in the middle: said, nothing is lost', async () => { const r = rig(); await toSwitch(r); await r.press('on'); r.now.lend = err(401, 'unauthorized'); await r.press('yes'); assert.ok(r.html().includes('data-action="office-login"')); assert.equal(r.h.s.cf.deployed.length, 0); });
});

describe('when something is in the way', () => {
  test('the project is not ready: said after a while, and only a press starts the task again', async () => {
    const h = ready(), r = rig(h); h.on = false; await toSwitch(r); await r.press('on'); assert.equal(r.status(), 'quiet'); assert.ok(r.says('office.wait') && !r.html().includes('office-again')); r.now.clock += OF.LATE_MS + 60000; const before = h.calls.length; await r.g.look(); assert.ok(r.says('office.late')); assert.equal(h.calls.length, before, 'a look writes nothing');
    h.on = true; await r.press('again'); await r.g.look(); assert.equal(r.status(), 'plan'); assert.deepEqual(h.calls.slice(before).map(([m]) => m), ['PATCH', 'DELETE', 'POST']); assert.equal(h.task('setup').labels.length, 1);
  });
  test('more accounts: a tap on the name, no number to copy', async () => {
    const h = ready(), ids = ['1'.repeat(32), '2'.repeat(32)], r = rig(h); await toSwitch(r); h.on = false; await r.press('on'); const issue = h.task('setup'); const bot = (text) => h.s.comment(issue.number, text, { login: 'github-actions[bot]', type: 'Bot' });
    bot(`<!-- teamwain-office v1 ${Buffer.from(JSON.stringify({ request: {}, plan: null })).toString('base64url')} -->\n<!-- teamwain-office-answer v1 0a1b2c3d -->\nMore accounts:\n- ${ids[0]} Pekárna \\[Novák] &lt;b>\n- ${ids[1]} Jana`); await r.g.look(); assert.equal(r.status(), 'account'); const out = r.html(); assert.ok(out.includes('>Pekárna [Novák] &lt;b&gt;</button>') && out.includes('>Jana</button>'));
    await r.press('pick', { getAttribute: () => ids[1] }); assert.match(issue.body, new RegExp(`\naccount: ${ids[1]}\n$`)); assert.equal(r.status(), 'quiet'); await r.g.look(); assert.equal(r.status(), 'quiet', 'the old question is over'); assert.equal(requestOf(OF.fieldsOf(issue.body)).request.account, ids[1]);
  });
  test('a name that is taken: another one, in the same task', async () => {
    const h = ready(), r = rig(h); await toSwitch(r); await r.press('on'); h.s.cf.workers.push({ name: 'stock', id: '9'.repeat(32) }); h.s.cf.full.add('stock'); await r.press('yes'); assert.equal(r.status(), 'value');
    assert.ok(r.html().includes('id="office-app-title"')); r.type('office-app-title', 'Sklad firmy'); await r.press('on'); assert.match(h.task('app').body, /\nname: sklad-firmy\ntitle: Sklad firmy\n/); assert.equal(h.task('app').number, r.state.office.task.number);
  });
  test('the words of the project: escaped, links only where they belong', () => {
    const o = { esc: R.esc, link: (u, c, x) => `<a href="${R.esc(u)}">${R.esc(x)}</a>` }, out = OF.words(o, '### Bad\n\n**It** `x` <img src=x> [page](https://github.com/a/b) [evil](https://evil.example/x) \\[no](https://github.com/x) https://one.dash.cloudflare.com, now\n- one\n- two &lt;i>');
    assert.ok(out.startsWith('<p>Bad</p><p>It x &lt;img src=x&gt; <a href="https://github.com/a/b">page</a> evil ')); assert.ok(!out.includes('evil.example')); assert.ok(out.includes('<a href="https://one.dash.cloudflare.com">https://one.dash.cloudflare.com</a>, now')); assert.ok(out.endsWith('<ul><li>one</li><li>two &lt;i&gt;</li></ul>')); assert.ok(!out.includes('>no<'));
    const evil = show(at({ task: task({ status: 'trouble', url: 'javascript:alert(1)', text: '<script>1</script>' }) })); assert.ok(!evil.includes('<script>') && !evil.includes('javascript:'));
  });
  test('an answer through another app does not count: the page leads to GitHub', async () => { const h = ready(), r = rig(h); h.via = { performed_via_github_app: { id: 1 } }; await toSwitch(r); await r.press('on'); await r.press('yes'); assert.ok(r.says('office.github')); assert.equal(h.s.cf.deployed.length, 0); });
  test('only the workflow speaks for the project, and nobody else answers for the person', () => {
    const state = `<!-- teamwain-office v1 ${Buffer.from(JSON.stringify({ request: {}, plan: 'x' })).toString('base64url')} -->\n<!-- teamwain-office-answer v1 0a1b2c3d -->\nplan`, c = (id, user, body, more) => ({ id, user, body, created_at: 'a', updated_at: 'a', performed_via_github_app: null, ...more }), BOT = { login: 'github-actions[bot]', type: 'Bot' }, ME = { login: 'owner', type: 'User' }, issue = { number: 1, state: 'open', body: 'what: setup', created_at: '2026-12-27T20:00:00Z' }, is = (...list) => OF.read(issue, list, 'owner').status;
    assert.equal(is(c(1, BOT, state)), 'plan'); assert.equal(is(c(1, STRANGER, state)), 'quiet'); assert.equal(is(c(1, BOT, state, { updated_at: 'b' })), 'trouble'); const via = (id) => ({ performed_via_github_app: { id } });
    assert.equal(is(c(1, BOT, state), c(2, ME, 'yes')), 'making'); assert.equal(is(c(1, BOT, state), c(2, ME, 'ano\n[0a1b2c3d]', via(6252112))), 'making'); for (const no of [c(2, STRANGER, 'yes'), c(2, ME, 'ano\n[ffffffff]', via(6252112)), c(2, ME, 'ano', via(6252112)), c(2, ME, 'ano\n[0a1b2c3d]', via(1)), c(2, ME, 'yes, but'), c(2, ME, 'yes', { updated_at: 'b' })]) assert.equal(is(c(1, BOT, state), no), 'plan', no.body);
    assert.equal(is(c(1, BOT, state), c(2, ME, 'ano\n[0a1b2c3d]', via(6252112)), c(3, ME, 'no')), 'busy');
  });
  const bot = (h, n, text, more) => h.s.comment(n, text, { login: 'github-actions[bot]', type: 'Bot' }, more), stateOf = (o, text) => `<!-- teamwain-office v1 ${Buffer.from(JSON.stringify({ request: {}, plan: null, ...o })).toString('base64url')} -->\n<!-- teamwain-office-answer v1 0a1b2c3d -->\n${text}`;
  /** The desk is done and the plan of the app is on the page. */
  const toApp = async (h) => { const r = rig(h); await toSwitch(r); await r.press('on'); await r.press('yes'); assert.deepEqual([r.status(), r.state.office.task.fields.what], ['plan', 'app']); return r; };
  test('the app stops behind the database: the reason stays, the change is under it, and a mistake without a state wins', async () => {
    const h = ready(), r = await toApp(h); h.s.guarded = 409; h.s.cf.apart = true; await r.press('yes'); assert.equal(r.status(), 'trouble'); const out = r.html(), why = out.indexOf('was not connected'), change = out.indexOf('the change with the number of the database'); assert.ok(why > 0 && change > why, 'first the reason'); assert.equal(r.state.office.task.by, 'yes'); assert.ok(!out.includes('teamwain-office-note'));
    h.s.cf.apart = false; await r.press('again'); assert.equal(r.status(), 'plan'); await r.press('yes'); assert.equal(r.status(), 'done'); assert.ok(r.html().includes(`href="${h.s.pulls[0].html_url}"`)); assert.equal(h.s.pulls.length, 1);
    const g = ready(), b = await toApp(g); g.s.cf.apart = true; await b.press('yes'); bot(g, b.state.office.task.number, 'Something broke'); await b.g.look(); assert.ok(b.html().includes('Something broke') && !b.html().includes('was not connected')); assert.equal(b.state.office.task.by, 'label');
  });
  test('done is read from the state; without it from the link, as an older project writes it', () => {
    const issue = { number: 1, state: 'closed', body: 'what: setup', created_at: '2026-12-27T20:00:00Z' }, read = (body) => OF.read(issue, [{ id: 1, user: { login: 'github-actions[bot]', type: 'Bot' }, created_at: 'a', updated_at: 'a', body }], 'owner').status;
    assert.equal(read(stateOf({ done: true }, 'ready')), 'done'); assert.equal(read(stateOf({}, `delete it on [the page](${KEYS_LIST})`)), 'done'); assert.equal(read(stateOf({}, 'nothing more')), 'stopped');
  });
  test('the app has no first version: said before the start, and in the task without a word of failure', async () => {
    for (const l of LANGS) { assert.ok(has(page(), 'office.offer.first', l), l); const quiet = page({ build: { data: 'none' }, office: { ...OF.fresh('owner/stock'), open: true } }); assert.ok(has(quiet, 'office.offer.first', l), l); }
    const h = ready(), r = rig(h); delete h.s.files.main['wrangler.toml']; h.s.versions = 1; await toSwitch(r); await r.press('on'); await r.press('yes'); assert.ok(r.html().includes('does not have its first version yet')); assert.ok(!r.says('office.trouble')); assert.deepEqual(h.s.cf.d1.map((d) => d.name), ['people']); h.s.files.main['wrangler.toml'] = 'name = "stock"\n'; await r.press('again'); assert.equal(r.status(), 'plan');
  });
  test('another plan than the approved one: the reason stands above the button, not in the fold', async () => {
    const h = ready(), r = rig(h); await toSwitch(r); await r.press('on'); assert.ok(!r.html().includes('class="problem"')); h.s.cf.d1.push({ name: 'people', uuid: '11111111-1111-4111-8111-111111111111' }); await r.press('yes'); assert.equal(r.status(), 'plan'); assert.deepEqual(h.s.cf.changed(), []);
    const out = r.html(), said = 'Something has changed meanwhile'; assert.equal(count(out, said), 1); assert.ok(out.indexOf('</details>', out.indexOf('office-fold-0')) < out.indexOf(said) && out.indexOf(said) < out.indexOf('id="office-yes"'));
  });
  test('a key of no account: back to the first key, and on by the label', async () => {
    const h = ready({ cf: fakeCloudflare({ accounts: [] }) }), r = rig(h); await toSwitch(r); await r.press('on'); assert.equal(r.status(), 'key1'); assert.ok(r.html().includes(OF.KEYS[0]) && !r.html().includes('office-email')); const n = h.calls.length; await r.press('saved'); assert.deepEqual(h.calls.slice(n).map(([m]) => m), ['PATCH', 'DELETE', 'POST']); assert.deepEqual(h.words(h.task('setup').number), []);
  });
  test('a "yes" nobody answers: after a while the page says who has to', async () => {
    const h = ready(), r = rig(h); await toSwitch(r); await r.press('on'); h.s.say = async (body, { number, ...more }) => h.s.comment(number, body, undefined, more); await r.press('yes'); assert.equal(r.status(), 'making'); assert.ok(!r.says('office.approver'));
    r.now.clock = r.state.office.task.since + OF.LATE_MS + 1000; await r.g.look(); assert.ok(r.says('office.making') && r.says('office.approver')); assert.ok(!r.html().includes('office-again'));
  });
  test('the newest state was edited: no older plan comes back, a press asks for a new one', async () => {
    const h = ready(), r = rig(h); await toSwitch(r); await r.press('on'); const { number } = r.state.office.task, forged = bot(h, number, stateOf({ plan: 'x' }, '### Plan'), { updated_at: '2027-01-01T00:00:00Z' }); await r.g.look(); assert.equal(r.status(), 'trouble'); assert.ok(r.says('office.edited')); assert.ok(!r.html().includes('office-yes')); assert.ok(forged.id);
    await r.press('again'); await r.g.look(); assert.equal(r.status(), 'plan');
  });
  test('the label cannot be taken off: said, and the task is not left alone in silence', async () => { const h = ready(), r = rig(h); h.on = false; await toSwitch(r); await r.press('on'); r.now.clock += OF.LATE_MS + 60000; await r.g.look(); h.stuck = true; const n = h.calls.length; await r.press('again'); assert.ok(r.says('building.plan.failed')); assert.deepEqual(h.calls.slice(n).map(([m]) => m), ['PATCH', 'DELETE']);
    h.stuck = false; h.task('setup').labels = []; const m = h.calls.length; h.on = true; await r.press('again'); assert.deepEqual(h.calls.slice(m).map(([x]) => x), ['PATCH', 'POST'], 'off already'); });
  test('small things: the account stays, an empty name is said, "no" to the app starts the app again', async () => {
    const h = ready(), r = rig(h), id = '1'.repeat(32); h.on = false; await toSwitch(r); await r.press('on'); r.state.office.task = { ...r.state.office.task, status: 'value', fields: { ...r.state.office.task.fields, account: id } }; await r.press('on'); assert.match(h.task('setup').body, new RegExp(`\naccount: ${id}\n`));
    const e = rig(); Object.assign(e.state.office, { repo: 'owner/stock', open: true, task: task({ status: 'value', fields: { what: 'app', name: 'stock', title: 'Stock' } }) }); e.type('office-app-title', '  '); await e.press('on'); assert.ok(e.says('office.name.err')); assert.deepEqual(e.h.calls, []);
    const g = ready(), a = await toApp(g); await a.press('no'); assert.equal(a.status(), 'stopped'); await a.press('restart'); assert.deepEqual([a.status(), a.state.office.task.fields.what], ['plan', 'app']); assert.equal([...g.s.issues.values()].filter((i) => i.body.startsWith('what: setup')).length, 1);
  });
  test('mutations are caught: a public project, the print of what was seen', async () => {
    const pub = rig(ready(), { from: mutant('office', 'privateOnly: true', 'privateOnly: false') }); await pub.press('open'); assert.deepEqual(pub.now.lent, [false]);
    const h = ready(), loose = mutant('office', 'now.print !== seen.print || now.status !== seen.status', 'false'), a = rig(h, { from: loose }); await toSwitch(a); h.s.cf.d1.length = 0; await a.press('on'); const old = { ...a.state.office.task, print: 'ffffffff' }; await a.desk.say('stock', old, 'ano'); assert.equal(h.s.cf.deployed.length, 4, 'without the check it would go through');
    const g = ready(), b = rig(g); await toSwitch(b); await b.press('on'); await assert.rejects(b.desk.say('stock', { ...b.state.office.task, print: 'ffffffff' }, 'ano'), { code: 'changed' }); assert.equal(g.s.cf.deployed.length, 0);
  });
});

describe('CH58: a second administrator of the company', () => {
  const deskOf = (h, login, from = OF) => from.createDesk({ api: () => ({ handover: async () => ({ token: 'lent' }), endHandover: async () => null }), repo: () => 'owner/stock', login: () => login, words: () => OF.WORDS.en, alone: (work) => work(), fetch: h.fetch, page: { addEventListener() {}, removeEventListener() {} } });
  const fields = { what: 'setup', next: 'app', admin: ADMIN, name: 'stock', title: 'Stock', about: '', sensitive: '' };
  test('sees what the first one has started, and a press starts nothing twice', async () => {
    const h = ready(), first = await deskOf(h, 'owner').start('stock', fields), made = h.calls.filter((c) => c[1] === '/issues').length;
    const seen = await deskOf(h, 'petr').look('stock'); assert.deepEqual([seen.number, seen.status], [first.number, first.status]);
    assert.equal((await deskOf(h, 'petr').start('stock', fields)).number, first.number); assert.equal(h.calls.filter((c) => c[1] === '/issues').length, made);
  });
  test('a task of a stranger is nobody of the project', async () => {
    const h = ready(); await deskOf(h, 'owner').start('stock', fields); for (const i of h.s.issues.values()) i.user = { login: 'stranger', type: 'User' };
    assert.equal(await deskOf(h, 'petr').look('stock'), null);
  });
  test('without the repair the second one sees nothing', async () => {
    const h = ready(); await deskOf(h, 'owner').start('stock', fields); assert.equal(await deskOf(h, 'petr', mutant('office', '!i.pull_request && PT.isTheirs(i, me) &&', '!i.pull_request && i.user?.login === me &&')).look('stock'), null);
  });
});
