// T28e (#471): the part `pulpit` of status.json (core/ui/pulpit.mjs) and the screens Desk / Settings / "Waiting for you" (ui/js/render-desk.js). OFFLINE: a fake API, no network, no clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { MAX_APPROVALS, buildPulpit, pulpitProblems, testsState } from '../pulpit.mjs';
import { validateStatus } from '../status.mjs';
import { render, STRINGS } from '../render.mjs';
import { sampleStatus, samplePulpit } from './fixture.mjs';

const require = createRequire(import.meta.url);
const UI = fileURLToPath(new URL('../../../ui/js/', import.meta.url));
const SHA = 'a'.repeat(40);
const withPulpit = (mut) => { const s = { ...sampleStatus(), pulpit: samplePulpit() }; if (mut) mut(s); return s; };
/** a fake GitHub API: the first route whose pattern matches answers (an Error is thrown) */
const fakeApi = (routes) => async (m, p) => { for (const [re, v] of routes) if (re.test(p)) { if (v instanceof Error) throw v; return v; } throw new Error(`no route ${m} ${p}`); };
const ACTIVITY = [{ kind: 'pr', number: 13, url: 'https://github.com/acme/demo/pull/13', status: 'review', text: {} }, { kind: 'issue', number: 12, url: 'https://github.com/acme/demo/issues/12', status: 'running', text: {} }];
const PR = { html_url: 'https://github.com/acme/demo/pull/13', title: 'SECRET TITLE of the change', head: { sha: SHA }, changed_files: 3 };
const routes = (over = []) => [...over, [/\/pulls\/13$/, PR], [/check-runs/, { check_runs: [{ status: 'completed', conclusion: 'success' }] }], [/\/issues\/13\/comments/, [{ user: { login: 'owner' }, body: `## RECENZE — OK\n<!-- chat-ok:${SHA} -->`, created_at: '2026-12-22T10:00:00Z', updated_at: '2026-12-22T10:00:00Z' }]], [/labels=teamwain%3Afailure/, []]];
const tmp = () => mkdtempSync(join(tmpdir(), 'desk-'));

test('testsState: nothing known is never a green tick; a failure wins; a running check is pending', () => {
  assert.equal(testsState([]), 'unknown');
  assert.equal(testsState(undefined), 'unknown');
  assert.equal(testsState([{ status: 'completed', conclusion: 'skipped' }, { status: 'completed', conclusion: 'neutral' }]), 'unknown'); // nothing was tried
  assert.equal(testsState([{ status: 'completed', conclusion: 'success' }, { status: 'completed', conclusion: 'skipped' }]), 'ok');
  assert.equal(testsState([{ status: 'completed', conclusion: 'success' }, { status: 'in_progress', conclusion: null }]), 'pending');
  assert.equal(testsState([{ status: 'completed', conclusion: 'failure' }, { status: 'in_progress', conclusion: null }]), 'fail');
});

test('buildPulpit: the approval of a PR in review carries numbers, links, checks and sentences, never a title', async () => {
  const root = tmp();
  const p = await buildPulpit({ api: fakeApi(routes()), repo: 'acme/demo', root, config: { trust: { actors: ['owner'] }, app: { profile: 'web-pwa' }, commands: { enabled: true, issue: 7 } }, activity: ACTIVITY, lang: 'en' });
  assert.equal(p.approvals.length, 1); // the issue in the state `running` is not an approval
  assert.deepEqual(p.approvals[0].checks, { tests: 'ok', review: 'ok' });
  assert.equal(p.approvals[0].changes.en.text, 'This change touches 3 files.');
  assert.match(p.approvals[0].changes.cs.text, /3 souborů/);
  assert.equal(p.settings.pause.url, 'https://github.com/acme/demo/issues/7');
  assert.match(p.idea.url, /issues\/new\?labels=teamwain%3Aidea/); // the project has no idea form file: a new issue with the label
  assert.match(p.ask.summary.en.text, /demo \(app type: web-pwa\)/);
  assert.ok(!JSON.stringify(p).includes('SECRET TITLE'));
  assert.deepEqual(validateStatus({ ...sampleStatus(), pulpit: p }), []);
  mkdirSync(join(root, '.github/ISSUE_TEMPLATE'), { recursive: true });
  writeFileSync(join(root, '.github/ISSUE_TEMPLATE/new-idea.yml'), 'name: x\n');
  assert.equal((await buildPulpit({ api: fakeApi(routes()), repo: 'acme/demo', root, config: {}, activity: [], lang: 'cs' })).idea.url, 'https://github.com/acme/demo/issues/new?template=new-idea.yml');
  rmSync(root, { recursive: true, force: true });
});

test('buildPulpit: an API that fails makes the checks `unknown` (never a false tick) and never throws; no pause switch = null; a failure issue is a number + link', async () => {
  const root = tmp();
  const failing = fakeApi([[/\/pulls\/13$/, PR], [/check-runs/, new Error('403')], [/comments/, new Error('403')], [/labels=teamwain%3Afailure/, [{ number: 31, html_url: 'https://github.com/acme/demo/issues/31', title: 'Boom' }]]]);
  const p = await buildPulpit({ api: failing, repo: 'acme/demo', root, config: {}, activity: ACTIVITY, lang: 'en' });
  assert.deepEqual(p.approvals[0].checks, { tests: 'unknown', review: 'unknown' });
  assert.equal(p.settings.pause, null);
  assert.deepEqual(p.failure, { number: 31, url: 'https://github.com/acme/demo/issues/31' });
  const gone = await buildPulpit({ api: fakeApi([[/pulls\/13/, new Error('404')], [/failure/, new Error('x')]]), repo: 'acme/demo', root, config: {}, activity: ACTIVITY, lang: 'en' });
  assert.deepEqual(gone.approvals, []); // a PR that cannot be read is not offered
  assert.equal(gone.failure, undefined);
  const many = Array.from({ length: 9 }, (_, i) => ({ kind: 'pr', number: 13 + i * 0, url: 'https://github.com/acme/demo/pull/13', status: 'review', text: {} }));
  assert.equal((await buildPulpit({ api: fakeApi(routes()), repo: 'acme/demo', root, config: {}, activity: many, lang: 'en' })).approvals.length, MAX_APPROVALS);
  rmSync(root, { recursive: true, force: true });
});

test('validateStatus: the part pulpit is a closed set (a new field, a title, a bad state, a plain http link, a wrong number of looks are problems)', () => {
  assert.deepEqual(validateStatus(withPulpit()), []);
  assert.deepEqual(validateStatus(sampleStatus()), []); // an older document without pulpit stays valid
  const bad = (fn) => validateStatus(withPulpit(fn)).join('\n');
  assert.match(bad((s) => { s.pulpit.owner = 'x'; }), /unknown field owner/);
  assert.match(bad((s) => { s.pulpit.approvals[0].title = 'Secret plan'; }), /unknown field title/);
  assert.match(bad((s) => { s.pulpit.approvals[0].changes.en.html = '<b>'; }), /unknown field html/);
  assert.match(bad((s) => { s.pulpit.approvals[0].checks.tests = 'green'; }), /checks\.tests/);
  assert.match(bad((s) => { s.pulpit.approvals[0].checks.login = 'x'; }), /unknown field login/);
  assert.match(bad((s) => { s.pulpit.approvals[0].url = 'http://github.com/acme/demo/pull/13'; }), /approvals\[0\]\.url/);
  assert.match(bad((s) => { s.pulpit.approvals[0].url = 'https://evil.example/pull/13'; }), /a github\.com URL/);
  assert.match(bad((s) => { s.pulpit.approvals[0].changes.de = undefined; }), /changes\.de/);
  assert.match(bad((s) => { s.pulpit.approvals = Array(MAX_APPROVALS + 1).fill(s.pulpit.approvals[0]); }), /at most/);
  assert.match(bad((s) => { s.pulpit.settings.codex.url = 'javascript:alert(1)'; }), /settings\.codex/);
  assert.match(bad((s) => { s.pulpit.settings.pause = { url: 'x' }; }), /settings\.pause\.url/);
  assert.match(bad((s) => { s.pulpit.ask.url = 'https://evil.example/x'; }), /only the advisor prompt/);
  assert.match(bad((s) => { s.pulpit.settings.codex.url = 'https://evil.example/codex'; }), /only the Codex page/);
  assert.match(bad((s) => { s.pulpit.looks = [{ id: 'a', url: 'https://github.com/acme/demo/issues/1' }]; }), /exactly 2/);
  assert.match(bad((s) => { s.pulpit = 'x'; }), /not an object/);
  assert.match(bad((s) => { s.pulpit.approvals[0].changes.en.text = 'sk-ant-abcdef'; }), /token or a key/);
});

test('render: the strip "Waiting for you" is on top and lists what waits; nothing waiting = a calm sentence; no status = no strip', () => {
  const html = render(withPulpit((s) => { s.waiting = { items: [{ number: 40, url: 'https://github.com/acme/demo/issues/40' }] }; }), 'en');
  assert.match(html, /<section id="need" class="need wait"/);
  assert.match(html, /A change of your app is ready/);
  assert.match(html, /The AI has a question for you[\s\S]*once you answer\.[\s\S]*issues\/40/);
  const calm = render(withPulpit((s) => { s.pulpit.approvals = []; s.items = []; }), 'cs');
  assert.match(calm, /id="need" class="need calm"/);
  assert.match(calm, /Teď od vás nic nepotřebujeme\./);
  assert.doesNotMatch(render(null, 'en'), /id="need"/);
});

test('render: the Desk shows the checks, the two ways out and the links; a failed check warns; a looks card appears only with exactly two proposals', () => {
  const html = render(withPulpit(), 'cs');
  const desk = html.slice(html.indexOf('id="screen-desk"'), html.indexOf('id="screen-guide"'));
  assert.match(desk, /Úprava vaší appky je připravená/);
  assert.match(desk, /Změna č\. 13\./);
  assert.match(desk, /Tahle změna se týká 3 souborů/);
  assert.match(desk, /Testy: <strong>prošlo<\/strong>/);
  assert.match(desk, /Druhý pohled \(recenze\): <strong>tady se neví<\/strong>/); // unknown is said, never a tick
  assert.match(desk, /href="https:\/\/github\.com\/acme\/demo\/pull\/13"[^>]*>Schválit na GitHubu/);
  assert.doesNotMatch(desk, /Schválit a zveřejnit|Vyzkoušeno a zkontrolováno/); // the review is unknown
  assert.match(desk, /href="https:\/\/github\.com\/acme\/demo\/pull\/13\/files"/);
  assert.match(desk, /Chci to jinak/);
  assert.match(desk, /<textarea id="note-13"/);
  assert.match(desk, /href="https:\/\/github\.com\/acme\/demo\/issues\/new\?template=new-idea\.yml"[^>]*>Pokračovat na GitHubu/);
  assert.match(desk, /Zeptat se poradce/);
  assert.doesNotMatch(desk, /id="looks"|Vyber vzhled/);
  assert.doesNotMatch(desk, /class="problem"/);
  assert.match(render(withPulpit((s) => { s.pulpit.approvals[0].checks.tests = 'fail'; }), 'en'), /class="problem" role="alert">A check failed/);
  const two = withPulpit((s) => { s.pulpit.looks = [{ id: 'a', url: 'https://github.com/acme/demo/issues/50' }, { id: 'b', url: 'https://github.com/acme/demo/issues/51' }]; });
  assert.match(render(two, 'en'), /id="looks"[\s\S]*Look 1[\s\S]*Look 2/);
  assert.match(render(two, 'en'), /Pick a look for your app/);
  assert.doesNotMatch(render(withPulpit((s) => { s.pulpit.approvals = []; }), 'en'), /class="card main-card approval"/);
});

test('render: a failure issue is explained (what happened + what to do) with the link and Help; Settings opens only existing places', () => {
  const html = render(withPulpit((s) => { s.pulpit.failure = { number: 31, url: 'https://github.com/acme/demo/issues/31' }; }), 'en');
  assert.match(html, /id="failure" role="alert"[\s\S]*Something went wrong[\s\S]*A step of the factory failed[\s\S]*Open the issue[\s\S]*issues\/31/);
  const set = html.slice(html.indexOf('id="screen-settings"'), html.indexOf('id="screen-secret"'));
  for (const id of ['steps', 'state', 'code', 'second', 'cap', 'people', 'pause']) assert.match(set, new RegExp(`id="set-${id}"`));
  assert.match(set, /href="#secret"/);
  assert.match(set, /href="#now"/);
  assert.match(set, /value="\/teamwain pauza"/);
  assert.doesNotMatch(set, /chatgpt\.com|id="set-codex"/); // T243: the card has no link any more (second-look.test.mjs)
  assert.match(render(withPulpit((s) => { s.pulpit.settings.pause = null; }), 'de'), /Der Pausenschalter ist in diesem Projekt nicht eingerichtet/);
  assert.doesNotMatch(html, /My projects|Moje projekty/); // "My projects" needs the backend (#468): without it nothing is drawn
});

test('render: every value is escaped and only plain https links are drawn', () => {
  const html = render(withPulpit((s) => {
    s.pulpit.approvals[0].changes.en.text = '<img src=x onerror=alert(1)>';
    s.pulpit.approvals[0].url = 'javascript:alert(1)';
    s.pulpit.ask.summary.en.text = '</textarea><script>alert(2)</script>';
  }), 'en');
  assert.doesNotMatch(html, /<img src=x|<script>alert|javascript:/);
  assert.match(html, /&lt;img src=x/);
});

test('the catalogs: en / cs / de of the Desk have the same keys and no empty text; no key of the Desk is missing for a language', () => {
  const D = require(join(UI, 'strings-desk.js'));
  assert.deepEqual(Object.keys(D.en).sort(), Object.keys(D.cs).sort());
  assert.deepEqual(Object.keys(D.en).sort(), Object.keys(D.de).sort());
  for (const l of ['en', 'cs', 'de']) for (const [k, v] of Object.entries(D[l])) { assert.ok(v.length > 0, `${l}.${k}`); assert.equal(STRINGS[l][k], v, `${l}.${k} is merged into the page catalog`); }
  assert.notEqual(D.en['approve.yes'], D.cs['approve.yes']);
  assert.notEqual(D.en['approve.yes'], D.de['approve.yes']);
  const used = [...readFileSync(join(UI, 'render-desk.js'), 'utf8').matchAll(/'((?:need|desk|approve|check|look|idea|ask|settings|set|err|tab)\.[A-Za-z.]+)'/g)].map((m) => m[1]);
  for (const k of used) assert.ok(k in D.en || /^set\.\w+\.(heading|text|open)$/.test(k) || k.startsWith('check.') || k.startsWith('tab.'), `unknown key ${k}`);
  for (const k of ['check.ok', 'check.fail', 'check.pending', 'check.unknown', 'tab.help']) assert.ok(STRINGS.en[k], k);
  for (const l of LANGUAGES) assert.ok(STRINGS[l]['tab.desk'] && STRINGS[l]['tab.settings'], l);
});

test('the page of the Desk writes nothing and stores nothing: no network call, no storage, no eval in render-desk.js', () => {
  const code = readFileSync(join(UI, 'render-desk.js'), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(code, /\bfetch\b|XMLHttpRequest|localStorage|sessionStorage|document\.cookie|\beval\b|new Function|https?:\/\//);
});

/** MUTATIONS: a protection switched off must break a test above (a green test that cannot fail is no test). */
function mutantRender(from, to) { // render-desk.js is a classic script: evaluate a mutated copy in memory
  const src = readFileSync(join(UI, 'render-desk.js'), 'utf8');
  assert.ok(src.includes(from), `the mutation target moved: ${from}`);
  const m = { exports: {} }; new Function('module', 'require', src.replace(from, to))(m, createRequire(join(UI, 'render-desk.js')));
  const R = require(join(UI, 'render.js')); // the real helpers (esc, link, ...) come from the real render.js
  const h = { esc: R.esc, safeUrl: R.safeUrl, tr: R.tr, link: (u, l, c) => (R.safeUrl(u) ? `<a class="${c}" href="${R.esc(u)}">${R.esc(l)}</a>` : ''), pick: (t, lang) => (t && (t[lang] || t.en)) || {}, none: () => '' };
  return { desk: (s, lang) => m.exports.desk({ items: [], activity: [], ...s }, lang, { ...h, act: () => '' }) };
}
test('mutation: the changes sentence is not escaped -> the escaping test notices', () => {
  const evil = withPulpit((s) => { s.pulpit.approvals[0].changes.en.text = '<img src=x onerror=1>'; });
  const real = "h.esc(h.pick(a.changes, lang).text || '')";
  assert.doesNotMatch(mutantRender(real, real).desk(evil, 'en'), /<img/); // the real code escapes
  assert.match(mutantRender(real, "(h.pick(a.changes, lang).text || '')").desk(evil, 'en'), /<img src=x onerror=1>/); // the mutant leaks: the test above would fail
});
test('mutation: the warning of a failed check is dropped -> the failed-check test notices', () => {
  const failed = withPulpit((s) => { s.pulpit.approvals[0].checks.tests = 'fail'; });
  const real = "(bad ? '<p class=\"problem";
  assert.match(mutantRender(real, real).desk(failed, 'en'), /A check failed/);
  assert.doesNotMatch(mutantRender(real, '(false ? \'<p class="problem').desk(failed, 'en'), /A check failed/);
});
test('mutation: pulpitProblems stops checking the closed set -> the schema test notices', async () => {
  const file = fileURLToPath(new URL('../pulpit.mjs', import.meta.url));
  const src = readFileSync(file, 'utf8');
  const target = "const out = only(p, ['project', 'approvals', 'idea', 'ask', 'settings', 'looks', 'failure', 'rules', 'asleep']);";
  assert.ok(src.includes(target));
  const mut = fileURLToPath(new URL(`../pulpit.mut-${process.pid}.mjs`, import.meta.url));
  writeFileSync(mut, src.replace(target, "const out = only(p, Object.keys(p ?? {}));"));
  try {
    const m = await import(`${mut}?${Date.now()}`);
    const s = withPulpit((x) => { x.pulpit.owner = 'x'; });
    assert.deepEqual(m.pulpitProblems(s), []); // the mutant lets the extra field through ...
    assert.match(pulpitProblems(s).join(), /unknown field owner/); // ... the real one does not
  } finally { rmSync(mut, { force: true }); }
});

test('T86b5 (#978): the way to the signed-in overview is drawn only with `pulpit.signed`, which no valid document carries yet', () => {
  const on = (over) => withPulpit((s) => { Object.assign(s.pulpit, { signed: { url: 'https://start.teamwain.app/prehled/' } }, over); });
  for (const lang of LANGUAGES) {
    assert.doesNotMatch(render(withPulpit(), lang), /start\.teamwain\.app/);
    assert.ok(render(on(), lang).includes(`href="https://start.teamwain.app/prehled/#repo=demo" target="_blank" rel="noopener noreferrer">${STRINGS[lang]['home.signed']}<`), lang);
  }
  for (const over of [{ signed: true }, { signed: { url: 'http://start.teamwain.app/prehled/' } }, { project: { name: 'a"b', doneUrl: '' } }]) assert.doesNotMatch(render(on(over), 'en'), /start\.teamwain\.app/);
  assert.match(pulpitProblems(on()).join(), /unknown field signed/);
});
