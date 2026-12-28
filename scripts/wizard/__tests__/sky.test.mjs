// T100a (#1116): the sky beside the wizard and the light look, without a browser. In a browser: look-browser.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { SKIP_IN_SNAPSHOT } from '../../release/__tests__/dev-repo.mjs';
import { json, mutant, ROOT, source, wiz } from './helpers.mjs';

const M = wiz('model'), R = wiz('render'), SK = wiz('sky');
const { LANGS } = wiz('langs');
const cs = json('locales/cs/wizard.json');
const at = (screen, o = {}) => ({ ...M.initialState('cs'), solo: true, screen, login: 'jana', ...o });
const progress = (ai) => ({ steps: ['install', 'ai'].map((id) => ({ id, state: id === 'ai' ? ai : 'done' })) });
const draw = (state, dict = cs) => SK.render(state, R.makeTr(dict), R.esc);
const file = (...p) => readFileSync(join(ROOT, ...p), 'utf8');

describe('where the person is in the sky', () => {
  const check = (sky) => {
    const place = (...a) => { const p = sky.place(at(...a)); return [p.say, p.now, p.done.join('+'), p.step]; };
    assert.deepEqual(place('build'), ['idea', 'idea', '', 1]);
    assert.deepEqual(place('project'), ['project', 'project', 'idea', 2]);
    assert.deepEqual(place('ai'), ['ai', 'ai', 'idea+project', 3]);
    assert.deepEqual(place('building', { progress: null }), ['ai', 'ai', 'idea+project', 3]);
    assert.deepEqual(place('building', { progress: progress('running') }), ['ai', 'ai', 'idea+project', 3], 'the part of the person is not over before the AI is connected');
    assert.deepEqual(place('building', { progress: progress('done') }), ['built', '', 'idea+project+ai', 4]);
    for (const hasFile of [false, true]) assert.deepEqual(place('building', { progress: progress('done'), handover: true, hasFile, plan: { ref: M.initialState('en').project.name, at: 'waiting', plan: {} } }), ['plan', '', 'idea+project+ai', 0], 'a plan that waits');
    assert.deepEqual(place('building', { progress: progress('done'), handover: true, hasFile: true }), ['idea', 'idea', 'project+ai', 3], 'the team waits for the file');
    for (const s of M.ADD_SCREENS) assert.deepEqual(place(s), ['idea', 'idea', 'project+ai', 0]);
    assert.deepEqual(place('project', { gate: 'only' }), ['project', '', '', 0]);
    assert.deepEqual(place('project', { gate: 'only', build: { description: 'Sklad' } }), ['project', 'project', 'idea', 0]);
  };
  test('a lit star never goes out: on the way through every page, also a gate, a promised file and a wish at the end', () => {
    const build = { ...M.initialState('cs').build, description: 'Sklad' }, end = { build, handover: true, progress: progress('done') };
    for (const way of [
      [at('build'), at('project', { build }), at('project', { build, gate: 'only' })],
      [at('build', { build }), at('project', { build }), at('building', { build, progress: null }), at('ai', { build }), at('building', { build, progress: progress('running') }), at('building', end), at('wish', end), at('building', end)],
      [at('building', { build, progress: progress('running') }), at('building', { ...end, hasFile: true }), at('file', { ...end, hasFile: true })],
    ]) {
      let before = [];
      for (const st of way) { const p = SK.place(st), lit = [...p.done, p.now].filter(Boolean); assert.deepEqual(before.filter((s) => !lit.includes(s)), [], `${st.screen} ${st.gate}`); before = lit; }
    }
  });
  test('back from the permission of Copilot the sky speaks about Copilot, whatever this tab remembers', () => {
    for (const copilotReturn of ['ok', 'off']) for (const l of LANGS) {
      const out = draw(at('build', { copilotReturn }), json(`locales/${l}/wizard.json`));
      assert.equal(out.match(/Copilot/g).length, 2, l); assert.doesNotMatch(out, /Claude/, l);
    }
  });
  test('every screen has its star, sentence and number', () => check(SK));
  test('mutation: "your part is done" said before the AI is connected is caught', () => {
    assert.throws(() => check(mutant('sky', "state.screen === 'building' && IV.connected(", "state.screen === 'building' && (", { model: M, invite: wiz('invite') })), assert.AssertionError);
  });
  test('in every language: no key instead of a text, the name of the AI in the sentence and at its star, one orange star', () => {
    for (const l of LANGS) for (const st of [at('build'), at('ai'), at('building', { progress: progress('done') }), at('ai', { ai: { choice: 'copilot', window: '' } })]) {
      const out = draw(st, json(`locales/${l}/wizard.json`));
      assert.doesNotMatch(out, />[^<]*(sky\.|\{)/, l);
      assert.equal(out.match(/class="star app"/g).length, 1);
      if (st.screen === 'ai') assert.equal(out.match(st.ai.choice === 'copilot' ? /Copilot/g : /Claude/g).length, 2, l);
    }
  });
  test('a screen reader hears the number of finished steps, never the picture', () => {
    const out = draw(at('ai'));
    assert.ok(out.includes('<p class="sr">Hotovo 2 ze 3 vašich kroků, pak staví tým.</p>'));
    assert.match(out, /<svg class="map" aria-hidden="true"/); assert.match(out, /<div class="dashes" aria-hidden="true">/);
    assert.equal(out.match(/<span class="on">/g).length, 3);
    assert.doesNotMatch(draw(at('project', { gate: 'only' })), /class="sr"/);
  });
  test('a repaint with nothing new leaves the sky alone, so the star is not lit again and again', () => {
    const nodes = {}, doc = { getElementById: (id) => nodes[id] ??= { set innerHTML(v) { this.writes = (this.writes ?? 0) + 1; }, textContent: '' } };
    for (const s of ['build', 'build', 'project']) SK.paint(doc, at(s), R.makeTr(cs), R.esc);
    assert.equal(nodes.sky.writes, 2);
    assert.equal(nodes.count.textContent, '2 ze 3'); assert.equal(nodes.look.textContent, cs['look.dark']);
  });
});

describe('light unless the person says otherwise', () => {
  const PAGES = [['wizard/index.html', source('index.html')], ['wizard/soubor.html', source('soubor.html')], ['ui', file('ui', 'index.html')], ['prehled', file('deploy', 'start', 'prehled', 'index.html')]];
  test('every page starts light and only the frame of the file has no switch of its own', () => {
    for (const [name, html] of PAGES) {
      assert.match(html, /<html lang="en" data-theme="light">/, name); assert.match(html, /name="color-scheme" content="light"/, name);
      if (name === 'wizard/soubor.html') continue;
      assert.match(html, /<button [^>]*id="look" data-look-switch aria-pressed="false">/, name);
      assert.ok(html.indexOf('brand/theme.js') < html.indexOf('</head>') && html.includes('brand/theme.js'), `${name}: before the first paint`);
    }
  });
  test('the administration has no `data-theme` and no script of ours in its pages', { skip: SKIP_IN_SNAPSHOT }, () => assert.doesNotMatch(file('admin', 'src', 'pages.mjs'), /data-theme|theme\.js/));
  test('a page without `data-theme` keeps following the device, as the administration does', () => {
    assert.match(file('brand', 'theme.css'), /@media \(prefers-color-scheme: dark\) \{\n {2}:root:not\(\[data-theme\]\) \{/);
    assert.equal(file('brand', 'theme.css').match(/prefers-color-scheme/g).length, 1);
    for (const css of [source('app.css'), file('ui', 'app.css'), file('deploy', 'start', 'prehled', 'page.css')]) assert.doesNotMatch(css, /prefers-color-scheme/);
  });
  function page(storage) {
    const on = {}, attrs = {}, button = { setAttribute: (k, v) => { button[k] = v; } };
    const window = { get localStorage() { if (!storage) throw new Error('SecurityError'); return storage; }, dispatchEvent: () => {} };
    runInNewContext(file('brand', 'theme.js'), { window, Event, document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] }, querySelectorAll: () => [button], addEventListener: (k, f) => { on[k] = f; } } });
    return { look: () => [attrs['data-theme'], button['aria-pressed']], click: (hit = true) => on.click({ target: { closest: () => (hit ? button : null) } }) };
  }
  test('the choice is remembered; a blocked storage breaks nothing', () => {
    const kept = {}, storage = { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } };
    const p = page(storage);
    assert.deepEqual(p.look(), ['light', 'false']);
    p.click(false); assert.deepEqual(p.look(), ['light', 'false']);
    p.click(); assert.deepEqual(p.look(), ['dark', 'true']);
    assert.deepEqual(page(storage).look(), ['dark', 'true'], 'after a reload');
    p.click(); assert.deepEqual(page(storage).look(), ['light', 'false']);
    const blocked = page(null);
    blocked.click(); assert.deepEqual(blocked.look(), ['dark', 'true']);
  });
});

test('the font of the brand is the one of the web, served by us', { skip: !existsSync(join(ROOT, 'site', 'public', 'fonts')) && 'site/ is not part of this copy' }, () => {
  const used = [...source('app.css').matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
  assert.deepEqual(used, ['brand/fonts/grenze-latin-600-normal.woff2', 'brand/fonts/grenze-latin-ext-600-normal.woff2']);
  for (const f of used) assert.deepEqual(readFileSync(join(ROOT, f)), readFileSync(join(ROOT, 'site', 'public', 'fonts', f.split('/').pop())), f);
});
