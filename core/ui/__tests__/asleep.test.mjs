// T41g (#864): the overview shows a card when GitHub switched off the regular jobs after two months without a change. OFFLINE (fake read-only api).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { MAX_ASLEEP, buildPulpit } from '../pulpit.mjs';
import { validateStatus } from '../status.mjs';
import { SCHED_FILES } from '#core/init/sched-trigger.mjs';
import { STRINGS, render } from '../render.mjs';
import { sampleStatus, samplePulpit } from './fixture.mjs';

const wf = (file, state = 'disabled_inactivity') => ({ path: `.github/workflows/${file}`, state });
const build = async (workflows, config = {}, root = '/nonexistent') => {
  const api = async (m, p) => { assert.equal(m, 'GET'); if (p.includes('/actions/workflows')) { if (workflows instanceof Error) throw workflows; return { workflows }; } throw new Error('404'); };
  return (await buildPulpit({ api, repo: 'acme/demo', root, config, activity: [], lang: 'cs' })).asleep;
};
const doc = (asleep) => ({ ...sampleStatus(), pulpit: { ...samplePulpit(), asleep } });

test('switched-off jobs = one card, the database job first; the document is valid', async () => {
  const card = await build([wf('night-summary.yml'), wf('pr-tests.yml', 'active'), wf('backend-keepalive.yml')]);
  assert.deepEqual(card.items.map((i) => i.name), ['backend-keepalive', 'night-summary']);
  assert.match(card.text.cs.text, /Databáze zdarma/);
  assert.deepEqual(validateStatus(doc(card)), []);
  assert.doesNotMatch((await build([wf('night-summary.yml')])).text.cs.text, /Databáze/);
  assert.doesNotMatch((await build([wf('backend-keepalive.yml')], { app: { profile: 'expo' } })).text.cs.text, /Databáze/);
});

test('no card: all active, switched off by hand, an unreadable list', async () => {
  assert.equal(await build([wf('a.yml', 'active'), wf('b.yml', 'disabled_manually')]), undefined);
  assert.equal(await build(new Error('403')), undefined);
});

test('the Worker starts only SCHED_FILES: they are left out, the other jobs are shown; no other job = GitHub is not asked', async () => {
  const worker = { schedules: { trigger: 'worker' } };
  assert.equal(await build(SCHED_FILES.map((f) => wf(f)), worker), undefined);
  const card = await build([...SCHED_FILES.map((f) => wf(f)), wf('night-summary.yml')], worker);
  assert.deepEqual(card.items.map((i) => i.name), ['night-summary']);
  assert.doesNotMatch(card.text.cs.text, /Databáze/);
  const root = mkdtempSync(join(tmpdir(), 'asleep-'));
  try {
    const dir = join(root, '.github/workflows');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'backend-keepalive.yml'), 'on:\n  workflow_dispatch:\n');
    const calls = [];
    const api = async (m, p) => { calls.push(p); throw new Error('404'); };
    const ask = () => buildPulpit({ api, repo: 'acme/demo', root, config: worker, activity: [], lang: 'cs' });
    await ask();
    assert.ok(!calls.some((p) => p.includes('/actions/workflows')));
    writeFileSync(join(dir, 'night-summary.yml'), "on:\n  schedule:\n    - cron: '1 1 * * *'\n");
    await ask();
    assert.ok(calls.some((p) => p.includes('/actions/workflows')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a file name that looks like a token is left out: the document stays valid; only such names = no card', async () => {
  const card = await build([wf('trig_nightly.yml'), wf('night-summary.yml')]);
  assert.deepEqual(card.items.map((i) => i.name), ['night-summary']);
  assert.deepEqual(validateStatus(doc(card)), []);
  assert.equal(await build([wf('trig_nightly.yml')]), undefined);
});

test('many jobs are cut and an over-long name is left out: the document stays valid', async () => {
  const card = await build([wf(`${'x'.repeat(240)}.yml`), ...Array.from({ length: 15 }, (_, i) => wf(`job-${i}.yml`))]);
  assert.equal(card.items.length, MAX_ASLEEP);
  assert.deepEqual(validateStatus(doc(card)), []);
});

test('validation refuses an extra field, an empty list and a link outside GitHub', async () => {
  const card = await build([wf('night-summary.yml')]);
  for (const bad of [{ ...card, extra: 1 }, { ...card, items: [] }, { ...card, items: [{ name: 'a', url: 'https://evil.example/' }] }, { ...card, text: { cs: card.text.cs } }]) assert.ok(validateStatus(doc(bad)).length);
});

test('the page shows the sentence and the link in every language, escaped; without the card nothing', async () => {
  const card = await build([wf('backend-keepalive.yml')]);
  for (const lang of LANGUAGES) {
    const html = render(doc(card), lang).match(/<div class="card error" id="asleep"[\s\S]*?<\/ul><\/div>/)[0];
    assert.ok(html.includes('GitHub') && html.includes('href="https://github.com/acme/demo/actions/workflows/backend-keepalive.yml"'), lang);
  }
  assert.ok(!render(doc({ ...card, items: [{ name: '<img src=x>', url: card.items[0].url }] }), 'en').includes('<img src=x>'));
  assert.doesNotMatch(render(sampleStatus(), 'en'), /id="asleep"/);
});

const js = (name) => fileURLToPath(new URL(`../../../ui/js/${name}`, import.meta.url));
const D = createRequire(import.meta.url)(js('render-desk.js'));
const part = (html, id) => { const from = html.indexOf(`<section id="screen-${id}"`); return html.slice(from, html.indexOf('<section id="screen-', from + 1)); };
/** a document in which nothing else waits for the person */
const quiet = (asleep, over = {}) => ({ ...sampleStatus(), items: [], pulpit: { ...samplePulpit(), approvals: [], ...(asleep ? { asleep } : {}), ...over } });

test('the main screen shows the switched-off jobs, every one reachable, and does not say that nothing is needed', async () => {
  const one = await build([wf('backend-keepalive.yml')]);
  const two = await build([wf('backend-keepalive.yml'), wf('night-summary.yml')]);
  for (const lang of LANGUAGES) {
    const single = part(render(quiet(one), lang), 'desk');
    assert.match(single, /id="desk-asleep" role="alert"/);
    assert.ok(single.includes(STRINGS[lang]['err.failure.heading']) && single.includes('supabase.com') && !single.includes(STRINGS[lang]['need.empty']), lang);
    assert.match(single, /class="button primary big" href="[^"]*backend-keepalive\.yml"/);
    const both = part(render(quiet(two), lang), 'desk');
    for (const i of two.items) assert.ok(both.includes(`href="${i.url}"`), `${lang} ${i.name}`);
  }
  const failure = { number: 31, url: 'https://github.com/acme/demo/issues/31' };
  const order = part(render({ ...quiet(two, { failure, approvals: samplePulpit().approvals }) }, 'en'), 'desk');
  assert.ok(order.indexOf('id="failure"') < order.indexOf('id="desk-asleep"') && order.indexOf('id="desk-asleep"') < order.indexOf('id="approval-13"'));
  const without = part(render(quiet(), 'cs'), 'desk');
  assert.ok(without.includes(STRINGS.cs['need.empty']) && !without.includes('asleep'));
});

test('both screens escape the sentence and the name and leave out a job with a bad link', async () => {
  const card = await build([wf('night-summary.yml')]);
  const evil = '<img src=x>';
  const text = Object.fromEntries(LANGUAGES.map((l) => [l, { text: evil }]));
  const html = render(quiet({ text, items: [{ name: evil, url: card.items[0].url }, { name: 'bad-job', url: 'javascript:alert(1)' }] }), 'en');
  for (const id of ['desk', 'now']) {
    const s = part(html, id);
    assert.equal(s.split('&lt;img src=x&gt;').length - 1, 2, id);
    assert.ok(!s.includes(evil) && !s.includes('bad-job') && !s.includes('javascript:'), id);
  }
  const none = render(quiet({ text, items: [{ name: 'bad-job', url: 'javascript:alert(1)' }] }), 'en');
  assert.doesNotMatch(none, /asleep"|bad-job/);
});

test('mutation: the item of waits() is dropped -> the main screen says again that nothing is needed', async () => {
  const src = readFileSync(js('render-desk.js'), 'utf8');
  const target = 'if (off.length) out.push(';
  assert.ok(src.includes(target));
  const load = (code) => { const m = { exports: {} }; new Function('module', 'self', 'require', code)(m, undefined, createRequire(js('render-desk.js'))); return m.exports; };
  const h = { esc: String, safeUrl: String, tr: (l, k) => STRINGS[l][k] ?? k, link: (u) => u, pick: (x, l) => x[l], act: () => '' };
  const s = quiet(await build([wf('backend-keepalive.yml')]));
  assert.ok(!load(src).desk(s, 'cs', h).includes(STRINGS.cs['need.empty']));
  assert.ok(load(src.replace(target, 'if (false) out.push(')).desk(s, 'cs', h).includes(STRINGS.cs['need.empty']));
  assert.equal(D.asleepItems(sampleStatus(), h).length, 0);
});
