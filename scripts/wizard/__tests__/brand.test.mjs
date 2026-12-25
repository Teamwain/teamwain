// T85b (#776): the look of Teamwain - one source of colours (brand/theme.css), contrast in both modes, own fonts, the progress indicator and at most one orange button per screen.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { stageWizard } from '../stage.mjs';
import { wiz, json, source, ROOT, WIZ } from './helpers.mjs';

const M = wiz('model');
const R = wiz('render');
const theme = readFileSync(join(ROOT, 'brand', 'theme.css'), 'utf8');
const cfg = json('wizard/config.json');

/** A colour written by hand (comments of code do not count): hex, rgb()/hsl(), or a named colour as a CSS value. */
const handColours = (text) => text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(^|\s)\/\/.*$/gm, '$1')
  .match(/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|\b(?:rgb|hsl)a?\(|(?:color|background|border(?:-color)?|outline)\s*:[^;}]*\b(?:white|black|red|green|blue|gr[ae]y|orange|purple)\b/gi) ?? [];

const vars = (block) => Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
const dark = vars(/\n:root \{[\s\S]*?\n\}/.exec(theme)[0]);
const light = { ...dark, ...vars(/prefers-color-scheme: light\) \{[\s\S]*?\n\}/.exec(theme)[0]) };
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const SURFACES = ['bg', 'card', 'panel', 'raised', 'wait-bg'];
const TEXTS = ['text', 'muted', 'accent-text', 'link', 'ok', 'warn', 'error'];
const weak = (t) => [
  ...TEXTS.flatMap((fg) => SURFACES.map((bg) => [fg, bg, 4.5])), ['on-accent', 'accent', 4.5],
  ...['bg', 'card', 'wait-bg'].flatMap((bg) => [['field-line', bg, 3], ['bar', bg, 3]]),
].filter(([fg, bg, min]) => !(ratio(t[fg], t[bg]) >= min)).map(([fg, bg]) => `${fg} on ${bg}`);

describe('one source of the look', () => {
  test('no colour is written by hand anywhere in wizard/', () => {
    const files = ['index.html', 'soubor.html', 'app.css', 'config.json', ...readdirSync(join(WIZ, 'js')).map((n) => `js/${n}`)];
    for (const f of files) assert.deepEqual(handColours(source(f)), [], f);
  });
  test('mutation: a hand-written colour is found in CSS and in a script', () => {
    assert.equal(handColours(`${source('app.css')}\n.x { color: #6b9080; }`).length, 1);
    assert.equal(handColours(".x { background: white; }").length, 1);
    assert.equal(handColours("var c = '#F6F4E8'; // T1, #467").length, 1);
  });
  test('every variable the page uses is defined in the theme; the device decides between light and dark', () => {
    for (const m of source('app.css').matchAll(/var\(--([a-z0-9-]+)/g)) assert.ok(theme.includes(`--${m[1]}:`), m[1]);
    assert.match(theme, /color-scheme: dark light;/);
    assert.equal(dark.bg, '#0d1b27'); assert.equal(light.bg, '#ffffff');
    assert.doesNotMatch(source('app.css') + theme, /gradient|box-shadow/);
  });
  test('contrast: text on its surfaces reaches 4.5:1 and the field border 3:1 in both modes', () => {
    assert.ok(Object.keys(dark).length >= 14);
    assert.deepEqual(weak(dark), [], 'dark');
    assert.deepEqual(weak(light), [], 'light');
  });
  test('mutation: the orange as text on the light background is caught', () => {
    assert.ok(weak({ ...light, 'accent-text': light.accent }).includes('accent-text on bg'));
  });
});

describe('the staged site', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wiz-brand-'));
  const names = stageWizard(dir);
  test('the theme, the mark, the fonts with latin and latin-ext, and their licences are published; every font the theme names is there', () => {
    assert.ok(names.includes('brand/theme.css') && names.includes('brand/mark.svg'));
    const fonts = [...theme.matchAll(/url\((fonts\/[a-z0-9-]+\.woff2)\)/g)].map((m) => `brand/${m[1]}`);
    assert.equal(fonts.length, 6);
    for (const f of [...fonts, 'brand/fonts/OFL-figtree.txt']) assert.ok(names.includes(f) && existsSync(join(dir, f)), f);
    for (const f of fonts) assert.equal(readFileSync(join(dir, f)).subarray(0, 4).toString(), 'wOF2', f);
    assert.equal(fonts.filter((f) => f.includes('latin-ext')).length, 3);
    assert.deepEqual([...new Set([...theme.matchAll(/font-family: "([^"]+)"/g)].map((m) => m[1]))], ['Figtree'], 'one font');
    assert.match(theme, /U\+0100-/, 'the range with the Czech letters');
    assert.doesNotMatch(theme + source('index.html'), /fonts\.g(oogleapis|static)/);
    assert.match(source('index.html'), /href="brand\/theme\.css"/);
  });
  const favicon = join(ROOT, 'site', 'public', 'favicon.svg');
  test('the mark is the one of the web', { skip: !existsSync(favicon) && 'site/ is not part of this copy' }, () => {
    assert.equal(readFileSync(join(ROOT, 'brand', 'mark.svg'), 'utf8'), readFileSync(favicon, 'utf8'));
  });
});

const PROJECT = { name: 'muj-obchod', lookup: null, waiting: false, failures: 0, reason: '', expired: false };
const signed = (o = {}) => ({ ...M.initialState('en'), hours: true, ai: { choice: 'claude', window: '8-18' }, login: 'jana', project: PROJECT, ...o });
const html = (state, lang = 'en') => R.render(state, json(`locales/${lang}/wizard.json`), { ...cfg, loginUrl: '/api/login', aiSoon: [] }); // T83a: ChatGPT / Copilot states of the kept paths
const orange = (out) => [...out.matchAll(/<(a|button)\b[^>]*class="[^"]*\bprimary\b[^"]*"[^>]*>/g)].filter((m) => !/ disabled/.test(m[0])).length;
const READY = { exists: true, appInstalled: true, scope: 'selected', installUrl: 'https://github.com/apps/x', installationId: 7 };
const proj = (o) => signed({ screen: 'project', project: { ...PROJECT, ...o } });
const steps = (ai) => ({ steps: [{ id: 'install', state: 'done' }, { id: 'ai', state: ai }], pulpitUrl: 'https://x.github.io/a/' });

describe('the real last step (T83a): no override of the "coming soon" list', () => {
  const real = (o) => R.render(signed({ screen: 'ai', ...o }), json('locales/en/wizard.json'), { ...cfg, loginUrl: '/api/login' });
  const disabled = (out) => [...out.matchAll(/<label class="card choice soon"><input type="radio" name="ai" value="([a-z]+)" disabled>/g)].map((m) => m[1]);
  test('Claude: three muted cards and one orange button', () => {
    const out = real({});
    assert.deepEqual(disabled(out), ['chatgpt', 'copilot', 'google']);
    assert.equal(orange(out), 1);
    assert.equal(orange(real({ ai: { choice: 'claude', window: '' } })), 0, 'T50h: it waits for the hours');
  });
  test('an unfinished draft with another AI: the same cards and no orange button (the page waits for the choice)', () => {
    for (const choice of ['chatgpt', 'copilot']) {
      const out = real({ ai: { choice, window: 'day' } });
      assert.equal(disabled(out).length, 3, choice);
      assert.equal(orange(out), 0, choice);
    }
  });
  test('a project already started with another AI: one orange button, the way to a new project', () => {
    const out = real({ problem: 'err.otherAi' });
    assert.equal(orange(out), 1);
    assert.match(out, /data-action="new-project"/);
  });
  test('the "coming soon" card looks inactive: muted title, plain cursor on card and input, no surface', () => {
    const css = source('app.css');
    assert.match(css, /\.choice\.soon, \.choice\.soon input \{ cursor: default; \}/);
    assert.match(css, /\.choice\.soon \{ background: transparent; \}/);
    assert.match(css, /\.choice\.soon \.ct \{ color: var\(--muted\); \}/);
  });
});

describe('one orange button per screen', () => {
  const states = {
    intro: signed({ screen: 'intro' }), unsigned: signed({ screen: 'project', login: null }), create: proj({}),
    install: proj({ waiting: true, lookup: { ...READY, exists: false, appInstalled: false } }), installSeen: proj({ lookup: { ...READY, appInstalled: false } }),
    scope: proj({ waiting: true, lookup: { ...READY, scope: 'all' } }), ready: proj({ lookup: READY }), expired: proj({ lookup: READY, expired: true }),
    retry: proj({ waiting: true, lookup: { ...READY, appInstalled: false }, failures: 3, reason: 'network' }), build: signed({ screen: 'build' }),
    claude: signed({ screen: 'ai', hasServer: 'yes' }), runner: signed({ screen: 'ai', hasServer: 'yes', runnerToken: { kind: 'token', token: 'demo', expiresAt: '' } }), chatgpt: signed({ screen: 'ai', ai: { choice: 'chatgpt', window: 'day' } }), copilot: signed({ screen: 'ai', ai: { choice: 'copilot', window: 'day' } }),
    failedStart: signed({ screen: 'ai', problem: 'err.network' }), waiting: signed({ screen: 'building', progress: steps('running') }), done: signed({ screen: 'building', progress: steps('done') }),
  };
  test('every state of every screen has exactly one (none only while the page just waits)', () => {
    for (const [id, st] of Object.entries(states)) assert.equal(orange(html(st)), 1, id);
  });
  test('the welcome screen has no step indicator; the others say "Step n of 4" in every language', () => {
    for (const l of LANGUAGES) {
      assert.doesNotMatch(html({ ...states.intro, lang: l }, l), /class="track"/);
      for (const [screen, n] of [['project', 1], ['build', 2], ['ai', 3], ['building', 4]]) {
        const out = html(signed({ screen, lang: l, progress: { steps: [] } }), l);
        assert.ok(out.includes(json(`locales/${l}/wizard.json`)['step.of'].replace('{n}', n).replace('{total}', 4)), `${l}/${screen}`);
        assert.equal(out.match(/<span class="on">/g)?.length ?? 0, n, `${l}/${screen}`);
      }
    }
  });
});
