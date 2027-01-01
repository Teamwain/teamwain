// T183 (#1389): the pictures of the built app: which screens, what `publish` lets through, where the pictures live on the branch, and what a bad app can do to the browser (with a real Chrome when there is one).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { crc32, deflateSync } from 'node:zlib';
import { LIMITS, MAX_PICTURES, NONE_FILE, SIZES, STAGED, cleanMessage, cleanPng, photograph, pictureName, picturesStep, readPictures, screensOf, takePictures } from '../lib/pictures.mjs';
import { STAGE_DIR, PREVIEW_BRANCH } from '../lib/preview.mjs';
import { publishPreview, realGit, removePreviews, settlePictures } from '../lib/preview-publish.mjs';
import { main, settleClosed } from '../lib/preview-run.mjs';

const tmp = (p = 'pics-') => mkdtempSync(join(tmpdir(), p));
const put = (r, rel, data = 'x') => { mkdirSync(join(r, rel, '..'), { recursive: true }); writeFileSync(join(r, rel), data); };
const chunk = (type, data) => { const b = Buffer.concat([Buffer.alloc(4), Buffer.from(type), data, Buffer.alloc(4)]); b.writeUInt32BE(data.length); b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4); return b; };
/** A real PNG; `shade` = the colour, `dot` = one pixel of another colour. */
function png({ width, height } = SIZES[0], { shade = 255, dot = true, extra = [], raw } = {}) {
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  const rows = raw ?? Buffer.alloc((width * 3 + 1) * height, shade);
  if (!raw) { for (let y = 0; y < height; y += 1) rows[y * (width * 3 + 1)] = 0; if (dot) rows[500] = shade ^ 1; }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), ...extra, chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const [PHONE, DESK] = SIZES;
const sha = (n) => String(n).padStart(40, '0');
const site = (pictures = {}, files = { 'index.html': 'v1' }) => { const s = tmp('site-'); for (const [k, v] of Object.entries(files)) put(s, k, v); for (const [k, v] of Object.entries(pictures)) put(s, `${STAGED}/${k}`, v); return s; };
const git = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const remote = () => { const d = tmp('remote-'); git(d, 'init', '-q', '--bare', '-b', 'main'); return d; };
const files = (bare) => git(bare, 'ls-tree', '-r', '--name-only', PREVIEW_BRANCH).split('\n').filter(Boolean);

describe('which screens', () => {
  test('without the line only the first page; the line adds at most three; both spellings and simple Markdown are read', () => {
    assert.deepEqual(screensOf('Refs #1'), { screens: ['/'], refused: 0 });
    assert.deepEqual(screensOf(undefined).screens, ['/']);
    assert.deepEqual(screensOf('a\r\nObrazovky: /, /sklad\r\nb').screens, ['/', '/sklad']);
    assert.deepEqual(screensOf('- **Screens:** `/stock`, /stock/new/').screens, ['/', '/stock', '/stock/new/']);
    assert.deepEqual(screensOf('Obrazovky: /a, /b, /c, /d, /a'), { screens: ['/', '/a', '/b', '/c'], refused: 1 });
  });
  test('two addresses with the same picture name: the second one is counted as left out, the same screen again is not (T230)', () => {
    assert.deepEqual(screensOf('Obrazovky: /sklad_nova, /sklad/nova'), { screens: ['/', '/sklad_nova'], refused: 1 });
    assert.deepEqual(screensOf('Obrazovky: /, /sklad/nova, /sklad/nova/, /sklad/nova'), { screens: ['/', '/sklad/nova'], refused: 0 });
  });
  test('only plain paths inside the app', () => {
    for (const bad of ['//evil.test', 'https://evil.test/', '/../x', '/a/../b', '/.git', '/a?b=1', '/a#b', '/%2e%2e/x', '/a b', '/a;x', '/a\\b', 'a', '/$(x)', '/a..b', '/a/b..', `/${'a'.repeat(90)}`]) assert.deepEqual(screensOf(`Obrazovky: ${bad}`), { screens: ['/'], refused: 1 }, bad);
  });
  test('the name is stable and never leaves the folder', () => {
    assert.deepEqual(['/', '/sklad', '/a/b/'].map((s) => pictureName(s, 390)), ['_-390.png', '_sklad-390.png', '_a_b-390.png']);
  });
  test('a console message loses addresses and data, stays one line and at most 200 characters', () => {
    const m = cleanMessage('Failed\n::error::https://x.test/a?k=1 jan@example.test "Jan Vzor" 603 123 456 status 404');
    assert.equal(m, 'Failed : :error: :<address> <e-mail> <text> <data> status 404');
    assert.equal(cleanMessage('x '.repeat(500)).length, 200);
  });
});

describe('what publish lets through', () => {
  test('a good picture is written again from its pixels: a hidden text does not survive; one colour = blank', () => {
    const r = cleanPng(png(PHONE, { extra: [chunk('tEXt', Buffer.from('Comment\0SECRET-NOTE'))] }), PHONE);
    assert.ok(!r.data.includes('SECRET-NOTE')); assert.equal(r.blank, false);
    assert.equal(cleanPng(png(PHONE, { dot: false }), PHONE).blank, true);
    assert.deepEqual(cleanPng(r.data, PHONE).data, r.data, 'cleaning twice changes nothing');
  });
  test('refused: other content, another size, something after the picture, a wrong checksum, too many pixels, a link, a path, another file, the ninth picture, too many bytes', () => {
    const good = png(); const broken = Buffer.from(good); broken[40] ^= 1;
    const bad = { text: Buffer.from('<html>'.repeat(20)), size: png({ width: 391, height: 844 }), tail: Buffer.concat([good, Buffer.from('x')]), sum: broken, short: good.subarray(0, 80), bomb: png(PHONE, { raw: Buffer.alloc(9_000_000) }), few: png(PHONE, { raw: Buffer.alloc(100) }) };
    for (const [k, v] of Object.entries(bad)) assert.throws(() => cleanPng(v, PHONE), /not a clean picture/, k);
    const refused = (s, re, why) => { const r = takePictures(s); assert.equal(r.pictures.length, 0, why); assert.match(r.refused, re, why); assert.ok(!existsSync(join(s, STAGED)), `${why}: taken out of the site`); };
    refused(site({ '_-390.png': bad.text }), /no PNG/, 'content');
    refused(site({ '_-390.png': good, 'x.svg': '<svg/>' }), /only plain picture/, 'one bad file = no picture at all');
    for (const name of ['_..-390.png', '_a/b-390.png', '..-390.png', '_-500.png']) refused(site({ [name]: good }), /only plain picture/, name);
    const link = site({ '_-390.png': good }); symlinkSync('/etc/passwd', join(link, STAGED, '_a-390.png')); refused(link, /only plain picture/, 'link');
    const folder = site(); symlinkSync(tmp(), join(folder, STAGED)); refused(folder, /not a folder/, 'the folder is a link');
    const nine = Object.fromEntries(Array.from({ length: MAX_PICTURES + 1 }, (_, i) => [`_${i}-390.png`, good])); refused(site(nine), /more than 8/, 'nine');
    refused(site({ '_-390.png': Buffer.alloc(3 * 1024 * 1024 + 1) }), /more than 3 MB/, 'bytes');
    const ok = takePictures(site({ '_-390.png': good, '_-1280.png': png(DESK) }));
    assert.deepEqual([ok.pictures.length, ok.refused, ok.staged], [2, '', true]);
    assert.deepEqual(takePictures(site()), { staged: false, pictures: [], refused: '' });
  });
});

describe('the branch teamwain-previews (a real local bare repository)', () => {
  const at = (n) => ({ number: String(n), mergedAt: `2026-12-${n}T10:00:00Z`, head: sha(n) });
  test('the pictures are next to the preview; two pull requests at once keep their own; a bad picture never stops the preview', () => {
    const bare = remote(); let raced = false;
    const racing = (args, o) => { if (args[0] === 'push' && !raced) { raced = true; publishPreview({ site: site({ '_-390.png': png(PHONE, { shade: 9 }) }), number: '12', url: bare }); } return realGit(args, o); };
    const r = publishPreview({ site: site({ '_-390.png': png() }), number: '11', url: bare, git: racing });
    assert.deepEqual([r.pictures, r.files, r.onlyPictures], [1, 1, false]);
    assert.deepEqual(files(bare), ['pr-11/index.html', 'pr-11/pictures/_-390.png', 'pr-12/index.html', 'pr-12/pictures/_-390.png']);
    assert.notEqual(git(bare, 'rev-parse', `${PREVIEW_BRANCH}:pr-11/pictures/_-390.png`), git(bare, 'rev-parse', `${PREVIEW_BRANCH}:pr-12/pictures/_-390.png`));
    const bad = publishPreview({ site: site({ '_-390.png': 'no' }, { 'index.html': 'v2' }), number: '11', url: bare });
    assert.deepEqual([bad.status, bad.pictures], ['published', 0]); assert.match(bad.noPictures, /no PNG/);
    assert.ok(!files(bare).includes('pr-11/pictures/_-390.png'), 'an old picture is never shown for a new build');
  });
  test('an app with its own folder `pictures` keeps it untouched', () => {
    const bare = remote();
    const r = publishPreview({ site: site({ '_-390.png': png() }, { 'index.html': 'a', 'pictures/cat.jpg': 'c' }), number: '1', url: bare });
    assert.match(r.noPictures, /own folder/); assert.deepEqual(files(bare), ['pr-1/index.html', 'pr-1/pictures/cat.jpg']);
    settlePictures({ closed: [at(11)].map((c) => ({ ...c, number: '1' })), url: bare });
    assert.deepEqual(files(bare), ['pr-1/index.html', 'pr-1/pictures/cat.jpg'], 'and they never become the current state');
  });
  test('a private project: only pictures; "none this time" removes the older ones; without the branch nothing is created', () => {
    const bare = remote();
    const none = () => site({ [NONE_FILE]: '' }, {});
    assert.deepEqual([publishPreview({ site: none(), number: '3', url: bare })].map((r) => [r.status, r.sha, r.onlyPictures]), [['unchanged', '', true]]);
    assert.equal(publishPreview({ site: site({ '_-390.png': png() }, {}), number: '3', url: bare }).onlyPictures, true);
    assert.equal(publishPreview({ site: site({ '_-390.png': png() }, {}), number: '4', url: bare }).status, 'published');
    assert.equal(publishPreview({ site: none(), number: '3', url: bare }).status, 'published');
    assert.deepEqual(files(bare), ['pr-4/pictures/_-390.png']);
    assert.throws(() => publishPreview({ site: site({}, { 'a.js': 'a' }), number: '3', url: bare }), /index\.html/);
  });
  test('after the merge the pictures are the current state; an older or an unmerged one never replaces them; nothing of a closed pull request stays', () => {
    const bare = remote();
    for (const n of [11, 12, 13]) publishPreview({ site: site({ '_-390.png': png(PHONE, { shade: n }) }), number: String(n), head: sha(n), url: bare });
    publishPreview({ site: site({ '_-390.png': png() }, {}), number: '14', url: bare });
    const blob = (n) => git(bare, 'rev-parse', `${PREVIEW_BRANCH}:${n}/pictures/_-390.png`);
    const twelve = blob('pr-12');
    assert.equal(settlePictures({ closed: [at(11), at(12), { number: '13', mergedAt: null, head: sha(13) }, { number: '14', mergedAt: null, head: '' }], url: bare }).current, '12');
    assert.equal(blob('current'), twelve);
    assert.equal(JSON.parse(git(bare, 'show', `${PREVIEW_BRANCH}:current/source.json`)).number, 12);
    assert.equal(settlePictures({ closed: [at(11)], url: bare }).status, 'unchanged');
    assert.ok(!files(bare).some((f) => f.startsWith('pr-14/')), 'a folder with only pictures ends here, so no deploy is started for it');
    removePreviews({ numbers: ['11', '12', '13'], url: bare });
    assert.deepEqual(files(bare), ['current/pictures/_-390.png', 'current/source.json']);
    assert.equal(settlePictures({ closed: [at(11)], url: remote() }).status, 'unchanged', 'no branch = nothing to do');
  });
  test('the pictures say which commit they show; those of an older push, or of no known commit, never become the current state', () => {
    const bare = remote(); const only = (shade) => site({ '_-390.png': png(PHONE, { shade }) }, {});
    publishPreview({ site: only(1), number: '20', head: sha(1), url: bare });
    assert.deepEqual(JSON.parse(git(bare, 'show', `${PREVIEW_BRANCH}:pr-20/pictures/source.json`)), { head: sha(1) });
    publishPreview({ site: only(2), number: '21', head: 'x', url: bare }); assert.ok(!files(bare).includes('pr-21/pictures/source.json'));
    const r = settlePictures({ closed: [{ ...at(20), head: sha(2) }, { ...at(21), head: 'x' }], url: bare }); // the last push of PR 20 saved no picture
    assert.deepEqual([r.current, r.status], [null, 'published']); assert.ok(!files(bare).some((f) => f.startsWith('current/') || f.startsWith('pr-2')));
    publishPreview({ site: only(3), number: '22', head: sha(3), url: bare });
    assert.equal(settlePictures({ closed: [{ ...at(22), head: sha(3) }], url: bare }).current, '22');
    assert.equal(JSON.parse(git(bare, 'show', `${PREVIEW_BRANCH}:current/source.json`)).head, sha(3));
    const fake = takePictures(site({ '_-390.png': png(), 'source.json': '{}' })); assert.match(fake.refused, /only plain picture/, 'the artifact cannot bring its own');
  });
  test('a push that changes nothing to see saves the new commit, but asks for no new deploy', () => {
    const bare = remote(); const go = (n, v = 'v1') => publishPreview({ site: site({ '_-390.png': png() }, { 'index.html': v }), number: '5', head: sha(n), url: bare });
    assert.deepEqual([go(1), go(2), go(3, 'v2')].map((r) => [r.status, r.sameSite]), [['published', false], ['published', true], ['published', false]]);
    assert.equal(JSON.parse(git(bare, 'show', `${PREVIEW_BRANCH}:pr-5/pictures/source.json`)).head, sha(3));
  });
});

describe('the steps', () => {
  const project = (extra = {}) => { const r = tmp(); put(r, 'teamwain.config.json', JSON.stringify({ schemaVersion: 1, project: { repo: 'o/app', defaultBranch: 'main', timezone: 'Europe/Prague' }, app: { profile: 'web-pwa', ...extra } })); put(r, 'dist/index.html', '<h1>x</h1>'); return r; };
  const io = (env = {}) => { const lines = []; const facts = {}; return { lines, facts, io: { env, log: (l) => lines.push(l), out: (f) => Object.assign(facts, f) } }; };
  const step = (root, c, take) => picturesStep({ root, config: JSON.parse(readFileSync(join(root, 'teamwain.config.json'), 'utf8')), ...c.io, take });
  test('the screens come from the description of the pull request; the pictures go into the folder of the preview; findings are warnings', async () => {
    const root = project(); put(root, 'event.json', JSON.stringify({ pull_request: { body: 'Obrazovky: /sklad, /../x' } }));
    const c = io({ GITHUB_EVENT_PATH: join(root, 'event.json') }); let asked;
    await step(root, c, async (o) => { asked = o; return o.screens.map((screen) => ({ screen, size: PHONE, name: pictureName(screen, 390), data: png(), notes: [], errors: screen === '/' ? 2 : 0, first: 'boom' })); });
    assert.deepEqual([asked.screens, asked.base, asked.language], [['/', '/sklad'], '/', 'cs']);
    assert.deepEqual(readPictures(join(root, STAGE_DIR, STAGED)).map((p) => p.name), ['_-390.png', '_sklad-390.png']);
    assert.equal(c.facts.ok, 'true');
    assert.ok(c.lines.some((l) => /^::warning::.*1 address/.test(l)) && c.lines.some((l) => /^::warning::.*2 error\(s\).*boom/.test(l)));
  });
  test('the run says that an address with the same picture name was left out (T230)', async () => {
    const root = project(); put(root, 'event.json', JSON.stringify({ pull_request: { body: 'Obrazovky: /sklad_nova, /sklad/nova' } }));
    const c = io({ GITHUB_EVENT_PATH: join(root, 'event.json') });
    await step(root, c, async () => []);
    assert.ok(c.lines.some((l) => /^::warning::.*1 address.*same picture name/.test(l)), c.lines.join('\n'));
  });
  test('no picture = said so and green, never "taken"; an older one of the folder is gone', async () => {
    const root = project(); put(root, `${STAGE_DIR}/${STAGED}/_-390.png`, png()); const c = io();
    assert.equal(await step(root, c, async () => { throw new Error('no Chrome on this machine'); }), 0);
    assert.deepEqual(readdirSync(join(root, STAGE_DIR, STAGED)), [NONE_FILE]);
    assert.match(c.lines[0], /^::warning::pictures: no picture was taken: no Chrome/); assert.ok(!c.lines.some((l) => /: taken/.test(l)));
  });
  test('previews off, or a project without a web: nothing is opened', () => {
    for (const app of [{ previews: false }, { profile: 'expo' }]) {
      const root = project(app); const out = join(root, 'o.txt'); writeFileSync(out, '');
      assert.equal(main(['--which=pictures', `--config=${join(root, 'teamwain.config.json')}`, '--github-output'], { env: { GITHUB_OUTPUT: out }, log: () => {}, err: assert.fail }), 0);
      assert.equal(readFileSync(out, 'utf8').trim(), 'ok=false'); assert.ok(!existsSync(join(root, STAGE_DIR)));
    }
  });
  test('publish tells the workflow that there is no site to deploy', () => {
    const out = join(tmp(), 'o.txt'); writeFileSync(out, '');
    const env = { GH_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', GITHUB_SERVER_URL: 'https://github.com', GITHUB_OUTPUT: out };
    assert.equal(main(['--which=publish', '--number=4', '--site=s', '--github-output'], { env, log: () => {}, err: assert.fail, publish: () => ({ status: 'published', sha: 'a'.repeat(40), path: 'pr-4', files: 0, pictures: 2, noPictures: '', onlyPictures: true }) }), 0);
    assert.match(readFileSync(out, 'utf8'), /^status=pictures$/m);
    put(out, '../e.json', JSON.stringify({ pull_request: { head: { sha: sha(8) } } })); writeFileSync(out, ''); let seen;
    main(['--which=publish', '--number=4', '--site=s', '--github-output'], { env: { ...env, GITHUB_EVENT_PATH: join(out, '../e.json') }, log: () => {}, err: assert.fail, publish: (o) => { seen = o.head; return { status: 'published', sha: 'a'.repeat(40), path: 'pr-4', files: 1, pictures: 1, noPictures: '', onlyPictures: false, sameSite: true }; } });
    assert.equal(seen, sha(8)); assert.match(readFileSync(out, 'utf8'), /^status=unchanged$/m);
  });
  test('closed: the event decides, only a merge into the default branch counts; the weekly sweep asks GitHub; a failure only warns', async () => {
    const root = tmp(); const env = { GH_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', GITHUB_SERVER_URL: 'https://github.com', GITHUB_EVENT_PATH: join(root, 'e.json') };
    const seen = async (ref) => { put(root, 'e.json', JSON.stringify({ pull_request: { number: 7, merged_at: '2026-12-01T00:00:00Z', base: { ref }, head: { sha: sha(7) } }, repository: { default_branch: 'main' } })); let got; await settleClosed('remove', { env, log: () => {}, number: '7', settle: (o) => { got = o.closed; return { status: 'unchanged' }; } }); return got; };
    assert.deepEqual(await seen('main'), [{ number: '7', mergedAt: '2026-12-01T00:00:00Z', head: sha(7) }]);
    assert.deepEqual(await seen('side'), [{ number: '7', mergedAt: null, head: sha(7) }]);
    const bare = remote(); for (const n of ['7', '8']) publishPreview({ site: site({ '_-390.png': png() }), number: n, url: bare });
    const local = (args, o) => realGit(args.map((a) => (a === 'https://github.com/o/r.git' ? bare : a)), o); let got;
    const gh = { call: async (_, path) => (path === '/pulls/7' ? { number: 7, state: 'closed', merged_at: '2026-12-01T00:00:00Z', head: { sha: sha(7) }, base: { ref: 'main', repo: { default_branch: 'main' } } } : { number: 8, state: 'open' }) };
    await settleClosed('sweep', { env, log: () => {}, git: local, makeClient: () => gh, settle: (o) => { got = o.closed; return { status: 'unchanged' }; } });
    assert.deepEqual(got, [{ number: '7', mergedAt: '2026-12-01T00:00:00Z', head: sha(7) }]);
    const lines = []; await settleClosed('sweep', { env, log: (l) => lines.push(l), git: local, makeClient: () => ({ call: async () => { throw new Error('HTTP 500'); } }) });
    assert.match(lines.at(-1), /^::warning::.*were not kept: HTTP 500/);
  });
});

const chrome = ['/usr/bin/google-chrome', '/usr/bin/chromium'].find((f) => existsSync(f));
describe('a real Chrome', { skip: chrome ? false : 'no Chrome on this machine', concurrency: 2 }, () => {
  const app = (body) => site({}, { 'index.html': `<!doctype html><meta name="viewport" content="width=device-width">${body}` });
  const CALM = { ...LIMITS, total: 120_000, start: 60_000, shot: 45_000, load: 30_000 }; // these tests are about the pictures, not about the speed of a machine that runs thousands of tests beside them
  const shoot = (body, screens = ['/'], limits = CALM) => photograph({ site: app(body), screens, chrome, limits });
  test('both sizes of each screen, the errors of the console, an empty page', async () => {
    const r = await shoot('<body><h1>App</h1><script>if (location.pathname === "/empty") document.body.remove(); console.error("bad https://x.test/a")</script>', ['/', '/empty']);
    assert.deepEqual(r.map((s) => s.name), ['_-390.png', '_-1280.png', '_empty-390.png', '_empty-1280.png']);
    for (const s of r) { assert.ok(cleanPng(s.data, s.size)); assert.deepEqual([s.errors, s.first], [1, 'bad <address>']); }
    assert.deepEqual(r.map((s) => s.notes.join()), ['', '', 'the page is empty (one colour)', 'the page is empty (one colour)']);
  });
  test('CH20: the app is photographed in the language of the project: its own texts, numbers and the fields for a date and a time', async () => {
    const page = '<body style="margin:0"><input type="time" value="14:30" style="font-size:40px"><script>console.error([navigator.language, Intl.DateTimeFormat().resolvedOptions().locale, document.querySelector("input").offsetWidth].join(" "))</script>';
    const said = async (language) => (await photograph({ site: app(page), screens: ['/'], chrome, language, limits: CALM }))[1].first.split(' ');
    const [cs, en] = [await said('cs'), await said('en')];
    assert.deepEqual([cs.slice(0, 2), en.slice(0, 2)], [['cs', 'cs'], ['en', 'en']]);
    assert.ok(Number(cs[2]) < Number(en[2]), `14:30 is shorter than 02:30 PM: ${cs[2]} and ${en[2]}`);
  });
  test('a loop of redirects, a dialog window, a way out of the app and a frozen page all end; no picture is claimed', async () => {
    const why = (r) => { assert.ok(r.every((s) => !s.data)); return r[0].notes[0]; };
    assert.match(why(await shoot('<script>location.reload()</script>')), /keeps opening itself/);
    assert.match(why(await shoot('<script>location = "http://example.test/"</script>')), /outside itself/);
    const dialog = await shoot('<h1>x</h1><script>alert(1)</script>'); assert.ok(dialog.every((s) => s.data && s.notes.includes('the app opened a dialog window')));
    const started = Date.now();
    why(await shoot('<h1>x</h1><script>for (;;);</script>', ['/', '/a', '/b', '/c'], { ...LIMITS, total: 3000 }));
    assert.ok(Date.now() - started < 10_000, 'the limit of everything together ends it');
    assert.ok(LIMITS.total + 10_000 < 60_000, 'and the real one fits into the 60 s of the step');
  });
});
