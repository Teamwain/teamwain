// T185 (#1391): the page "before and after": what gets into it, what it says, and the second link of the comment. In a real browser: scripts/wizard/__tests__/before-after-browser.test.mjs.
import { previewNotes } from '../lib/preview-announce.mjs';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { crc32, deflateSync } from 'node:zlib';
import { LANGUAGES, missingKeys, t } from '#core/i18n/index.mjs';
import { appMark } from '../lib/app-link.mjs';
import { COMPARE_FILE, CSP, compareMark, compareNote, comparePage } from '../lib/before-after.mjs';
import { SIZES, STAGED, cleanPng } from '../lib/pictures.mjs';
import { publishPreview, realGit, settlePictures } from '../lib/preview-publish.mjs';
import { main } from '../lib/preview-run.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'before-after-')), sha = (n) => String(n).padStart(40, '0');
const put = (r, rel, data) => { mkdirSync(join(r, rel, '..'), { recursive: true }); writeFileSync(join(r, rel), data); };
const chunk = (type, data) => { const b = Buffer.concat([Buffer.alloc(4), Buffer.from(type), data, Buffer.alloc(4)]); b.writeUInt32BE(data.length); b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4); return b; };
function png({ width, height }, shade) {
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height, shade); for (let y = 0; y < height; y += 1) rows[y * (width * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const [PHONE, DESK] = SIZES, made = new Map();
const pic = (name, shade) => { const size = name.endsWith('-390.png') ? PHONE : DESK, key = `${size.width}/${shade}`; if (!made.has(key)) made.set(key, cleanPng(png(size, shade), size).data); return { name, data: made.get(key) }; };
const both = (screen, shade) => [pic(`${screen}-390.png`, shade), pic(`${screen}-1280.png`, shade)];
const page = (o) => comparePage({ before: [], after: [], screens: ['/'], lang: 'en', ...o });
const images = (html) => html.split('<img ').length - 1, says = (html, key, vars) => html.split(`>${t(`cli.before.${key}`, vars, 'en')}<`).length - 1;

describe('the page', () => {
  test('each screen by its name, now and after side by side, phone first; it says that only these screens were photographed', () => {
    const html = page({ before: [...both('_', 1), ...both('_stock', 1)], after: [...both('_', 2), ...both('_stock', 1)], screens: ['/', '/stock'] });
    assert.deepEqual([...html.matchAll(/<h2>(.*?)<\/h2>/g)].map((m) => m[1]), ['/', '/stock']); assert.equal(images(html), 8);
    assert.deepEqual([...html.split('<section>')[1].matchAll(/<(?:h3|figcaption)>(.*?)</g)].map((m) => m[1]), ['Phone', 'Now', 'After the change', 'Computer', 'Now', 'After the change']);
    assert.equal(says(html, 'only'), 1); assert.equal(says(html, 'same'), 1); assert.ok(html.split('<section>')[2].includes(t('cli.before.same', {}, 'en')), 'only the screen that is the same');
  });
  test('"looks the same as the last saved picture" only when both widths are the same byte by byte', () => {
    const [phone, desk] = both('_', 1);
    for (const [before, after, want] of [[[phone, desk], [phone, desk], 1], [[phone, desk], [phone, pic('_-1280.png', 2)], 0], [[phone, desk], [pic('_-390.png', 2), desk], 0], [[phone], [phone, desk], 0], [[phone, desk], [phone], 0], [[], [phone, desk], 0]]) assert.equal(says(page({ before, after }), 'same'), want);
  });
  test('it says from which day "now" is, that it may be older, and that only the top part is in the picture', () => {
    const o = { before: both('_', 1), after: both('_', 1), beforeAt: '2026-12-21T23:30:00Z' }, html = page(o); assert.equal(says(html, 'since', { date: 'December 21, 2026' }), 1); assert.ok(html.indexOf('December 21') < html.indexOf('<section>'));
    assert.match(html, /only the top part/); assert.doesNotMatch(html, /[Nn]othing has changed/); assert.match(page({ ...o, lang: 'cs' }), /po změně z 21\. prosince 2026.*horní|horní.*po změně z 21\. prosince 2026/s);
    for (const beforeAt of [undefined, '', 'undefined', '<b>x</b>']) { const bad = page({ ...o, beforeAt }); assert.equal(says(bad, 'sinceUnknown'), 1); assert.doesNotMatch(bad, /<b>|Invalid/); }
    const none = page({ after: both('_', 1), beforeAt: o.beforeAt }); assert.doesNotMatch(none, /December/); assert.equal(says(none, 'sinceUnknown'), 0);
  });
  test('without "now" only "after" and it says so; a picture that could not be taken is said; nothing to show = no page', () => {
    const html = page({ after: both('_', 1) }); assert.deepEqual([images(html), says(html, 'unknown'), says(html, 'now'), says(html, 'failed')], [2, 1, 0, 0]);
    const half = page({ before: both('_', 1), after: [pic('_-390.png', 2)] }); assert.deepEqual([images(half), says(half, 'failed'), says(half, 'unknown')], [3, 1, 0]);
    const once = page({ before: [pic('_-390.png', 1)], after: both('_', 2) }); assert.deepEqual([images(once), says(once, 'unknown')], [3, 1]); assert.ok(once.indexOf(t('cli.before.unknown', {}, 'en')) > once.indexOf(`<h3>${t('cli.before.computer', {}, 'en')}`), 'said at the width whose older picture is missing');
    assert.equal(page({ before: both('_', 1) }), ''); assert.equal(page({}), '');
  });
  test('a screen the change did not list is left out: its name comes from the code of the change', () => {
    const html = page({ before: both('_hidden', 1), after: [...both('_', 1), ...both('_secret', 2)] }); assert.equal(images(html), 2); assert.doesNotMatch(html, /secret|hidden/); assert.equal(page({ after: both('_secret', 2) }), '');
  });
  test('one file: no script, no address outside, everything refused but pictures and styles inside; names are text; all languages have the words', () => {
    for (const lang of LANGUAGES) {
      const html = page({ before: both('_', 1), after: both('_', 2), screens: ['/', '/<img src=x onerror=alert(1)>"'], lang });
      assert.ok(html.indexOf(CSP) > 0 && html.indexOf(CSP) < html.indexOf('<style>')); assert.doesNotMatch(html, /<script|<img src=x|<link|<a |https?:|cli\.before|\{\w+\}/); assert.ok(html.includes('/&#60;img src=x'));
    }
    assert.deepEqual(missingKeys().filter((k) => k.startsWith('cli.before')), []);
  });
});

describe('from the artifact to the page (a real local bare repository)', () => {
  const git = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const remote = () => { const d = tmp(); git(d, 'init', '-q', '--bare', '-b', 'main'); return d; };
  const site = (pictures) => { const s = tmp(); for (const [k, v] of Object.entries(pictures)) put(s, `${STAGED}/${k}`, v); return s; };
  const good = (shade) => ({ '_-390.png': png(PHONE, shade), '_-1280.png': png(DESK, shade) });
  const publish = (bare, pictures, { args = ['--lang=en'], body = '', n = 9 } = {}) => {
    const root = tmp(), out = join(root, 'out.txt'), log = []; writeFileSync(out, ''); put(root, 'e.json', JSON.stringify({ pull_request: { body, head: { sha: sha(n) } } }));
    const local = (a, o) => realGit(a.map((x) => (x === 'https://github.com/o/r.git' ? bare : x)), o);
    const code = main(['--which=publish', `--number=${n}`, `--site=${site(pictures)}`, '--github-output', ...args], { root, git: local, log: (l) => log.push(l), err: (l) => log.push(l), env: { GH_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', GITHUB_SERVER_URL: 'https://github.com', GITHUB_OUTPUT: out, GITHUB_EVENT_PATH: join(root, 'e.json') } });
    assert.equal(code, 0, log.join('\n')); const file = join(root, COMPARE_FILE); return { target: /^target=(.*)$/m.exec(readFileSync(out, 'utf8'))?.[1], html: existsSync(file) ? readFileSync(file, 'utf8') : '' };
  };
  test('"now" are the pictures of the last merge; the first change has none; the same pictures again = the same as the last saved one', () => {
    const bare = remote(), first = publish(bare, good(1), { n: 8 }); assert.deepEqual([first.target, images(first.html), says(first.html, 'unknown')], [COMPARE_FILE, 2, 1]);
    assert.equal(settlePictures({ closed: [{ number: '8', mergedAt: '2026-12-28T10:00:00Z', head: sha(8) }], url: bare }).current, '8');
    const next = publish(bare, good(2)); assert.deepEqual([images(next.html), says(next.html, 'same'), says(next.html, 'since', { date: 'December 28, 2026' })], [4, 0, 1]); const same = publish(bare, good(1), { n: 10 }); assert.deepEqual([images(same.html), says(same.html, 'same')], [4, 1]);
  });
  test('the screens are those of the description; a workflow of an older version gets no page', () => {
    const more = { ...good(1), '_stock-390.png': png(PHONE, 3), '_other-390.png': png(PHONE, 4) }, r = publish(remote(), more, { body: 'Obrazovky: /, /stock' });
    assert.deepEqual([...r.html.matchAll(/<h2>(.*?)<\/h2>/g)].map((m) => m[1]), ['/', '/stock']); assert.equal(images(r.html), 3);
    assert.deepEqual(publish(remote(), good(1), { args: [] }), { target: undefined, html: '' });
  });
  test('a forged file never gets in: SVG, HTML, 20 MB, a name with `..` or with markup', () => {
    const bad = { svg: { '_-390.png': '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>' }, html: { '_-390.png': '<html><script>alert(1)</script>'.repeat(9) }, big: { '_-390.png': Buffer.concat([png(PHONE, 1), Buffer.alloc(20 * 1024 * 1024)]) }, path: { '_..-390.png': png(PHONE, 1) }, markup: { '_<img src=x onerror=alert(1)>-390.png': png(PHONE, 1) }, other: { 'x.svg': '<svg/>' } };
    for (const [k, v] of Object.entries(bad)) for (const all of [v, { '_-1280.png': png(DESK, 1), ...v }]) assert.deepEqual(publish(remote(), all), { target: '', html: '' }, k);
  });
  test('pictures of `current/` that somebody else has put on the branch are not trusted', () => {
    const bare = remote(); publishPreview({ site: site(good(1)), number: '8', head: sha(8), url: bare }); const work = tmp(); git(work, 'clone', '-q', '-b', 'teamwain-previews', bare, 'w');
    const w = join(work, 'w'); put(w, 'current/pictures/_-390.png', '<svg onload="alert(1)"/>'); git(w, 'add', '-A'); git(w, '-c', 'user.name=x', '-c', 'user.email=x@example.test', 'commit', '-qm', 'x'); git(w, 'push', '-q');
    const r = publish(bare, good(2)); assert.deepEqual([images(r.html), says(r.html, 'unknown')], [2, 1]); assert.doesNotMatch(r.html, /svg/);
  });
});

describe('the second link of the comment', () => {
  const URL_OK = 'https://github.com/acme/demo/actions/runs/77/artifacts/6', env = { GITHUB_REPOSITORY: 'acme/demo', GITHUB_SERVER_URL: 'https://github.com', GITHUB_RUN_ID: '77', COMPARE_URL: URL_OK }, now = new Date('2026-12-28T10:00:00Z');
  const note = (o = {}, language = 'en', s = sha(1)) => compareNote({ config: { project: { language } }, env: { ...env, ...o }, sha: s, now });
  test('the version it shows, the link and until when; only a file of this very run, only a known version', () => {
    for (const lang of LANGUAGES) { const text = note({}, lang); assert.ok(text.startsWith(`\n\n${compareMark(sha(1))}\n**[`) && text.includes(`](${URL_OK})`) && /28.*2027|2027.*28/.test(text), text); assert.doesNotMatch(text, /cli\.|\{\w+\}/); }
    for (const bad of ['', undefined, 'javascript:alert(1)', URL_OK.replace('/77/', '/78/'), URL_OK.replace('demo', 'other'), `${URL_OK})[x](https://evil.example`]) assert.equal(note({ COMPARE_URL: bad }), '', String(bad));
    for (const bad of ['', 'x', undefined, `${sha(1)} -->`]) assert.equal(compareNote({ config: {}, env, sha: bad, now }), '');
  });
  test('both comments get it: of the site and of the one file; without it they are as before', async () => {
    const root = tmp(); put(root, 'teamwain.config.json', JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', language: 'en', defaultBranch: 'main' }, adapters: { deploy: 'pages' } })); put(root, 'e.json', JSON.stringify({ pull_request: { head: { sha: sha(3) } } }));
    for (const which of ['comment', 'open']) for (const COMPARE_URL of [URL_OK, '']) {
      let body = ''; const gh = { paginate: async () => [], call: async (m, p, b) => { body = b.body; } };
      assert.equal(await main([`--which=${which}`, '--number=9', `--config=${join(root, 'teamwain.config.json')}`], { env: { ...env, COMPARE_URL, GH_TOKEN: 't', APP_URL: URL_OK.replace(/6$/, '5'), GITHUB_EVENT_PATH: join(root, 'e.json') }, log: () => {}, err: assert.fail, makeClient: () => gh }), 0);
      assert.ok(body.startsWith('<!-- teamwain-pr-preview -->\n')); assert.equal(body.includes(`${compareMark(sha(3))}\n**[Before and after](${URL_OK})`), !!COMPARE_URL, which); assert.equal(body.split('teamwain-before-after').length, COMPARE_URL ? 2 : 1);
      assert.equal(body.includes(appMark(sha(3))), which === 'open', 'T229: the comment of the site has no mark of a saved app');
      if (which === 'comment') assert.equal(body, `<!-- teamwain-pr-preview -->\n${t('cli.preview.comment', { url: 'https://acme.github.io/demo/preview/pr-9/' }, 'en')}${previewNotes({ config: { project: { language: 'en' } }, env })}${compareNote({ config: { project: { language: 'en' } }, env: { ...env, COMPARE_URL }, sha: sha(3) })}`);
    }
  });
});
