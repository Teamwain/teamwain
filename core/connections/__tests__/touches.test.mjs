// CH29: seen live on 0.10.0: the second step of "Get the app ready for the colleagues" named whole folders, `claim` refused it for ever, and the person was sent to the labels. The same header here, with made-up words.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { protectedProjectPaths } from '#core/config/index.mjs';
import { main as claimInput } from '#core/dispatch/bin/claim-input.mjs';
import { runInit } from '#core/init/init.mjs';
import { conversionFiles } from '#core/office/touches.mjs';
import { controlTouches, correctedTouches } from '#core/queue/control-touches.mjs';
import { APP_IDEA_MARK } from '#core/setup/office-idea.mjs';
import { main as queue } from '#core/queue/bin/prompt-queue.mjs';
import { loadWorkQueue, parseMeta } from '#core/queue/prompt-issue.mjs';
import { starterInternalFiles } from '#core/template/starter-web.mjs';
import { main as command } from '../bin/connections.mjs';
import { claimStart } from '../start.mjs';
import { TOUCHES_MARK, heldTouches } from '../touches.mjs';
import { TEAMWAIN_APP_ID } from '../wizard-app.mjs';
import { ACTORS, OWNER, comment, idea, question } from './fixture.mjs';

const dir = mkdtempSync(join(tmpdir(), 'touches-')), ROOT = join(dir, 'p'), PIN = new URL('../../..', import.meta.url).pathname;
after(() => rmSync(dir, { recursive: true, force: true }));
execFileSync('git', ['init', '-q', ROOT]);
assert.equal(runInit({ repo: `${OWNER}/sklad`, owner: OWNER, deploy: 'pages', sessions: 'claude-routines', dir: ROOT, teamwainDir: PIN, aiMode: 'chat-task', language: 'cs' }).code, 0);
cpSync(join(PIN, 'templates', 'starter-app', 'web'), ROOT, { recursive: true });
for (const a of [['add', '-A'], ['commit', '-qm', 'x'], ['update-ref', 'refs/remotes/origin/main', 'HEAD']]) execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: ROOT });
process.env.TEAMWAIN_PROJECT_ROOT = ROOT;
const wq = loadWorkQueue(ROOT), project = JSON.parse(readFileSync(join(ROOT, 'teamwain.config.json'), 'utf8')), PROTECTED = protectedProjectPaths(ROOT), { pripraveno: READY, navrh: DRAFT, bezi: RUNNING } = wq.labels.state;
const repoFiles = execFileSync('git', ['ls-tree', '-r', '--name-only', 'origin/main'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);

const PLAN = { does: ['Uvidí ji kolegové'], who: 'Lidé z firmy, po přihlášení.', data: 'Vymyšlené nářadí. Nikam se neposílá.', undo: 'Smazané je 30 dní v koši.', check: 'Přihlášení a údaje.', flows: 'Nic nečte odjinud a nic neposílá.', steps: ['Uložení do souboru', 'Společná data'], not: ['Nic nového'] };
const LIVE = 'src/**, public/**, +tests/**, index.html, package.json, vite.config.ts, tsconfig.json, scripts/check-starter.mjs, +wrangler.toml';
function step({ touches = LIVE, labels = ['prompt', READY], context = 'Spusť `teamwain office files`, obrazovky přenes do `public/` a data do `src/app.mjs`.', source = '<!-- teamwain-idea-source: #5 -->\n', number = 20, ...over } = {}) {
  const sections = wq.sections.required.map((h) => `${h}\n${h === '## KONTEXT' ? context : '- [ ] Data vidí všichni (test).'}\n`);
  return { number, title: 'Appka pro kolegy', state: 'open', html_url: `https://github.com/${OWNER}/sklad/issues/${number}`, user: { login: OWNER, type: 'User' }, author_association: 'OWNER', performed_via_github_app: { id: 1, slug: 'claude' }, labels: labels.map((name) => ({ name })), body: `<!-- prompt-meta v1\nlabel: IDEA-5-2\nmodel: sonnet\npriority: 2\nrisk: B\ntouches: ${touches}\nbudget: 45\n-->\nMODEL: sonnet\n${source}${sections.join('\n')}`, ...over };
}
const OFFICE = { number: 5, user: { login: OWNER, type: 'User' }, body: `${APP_IDEA_MARK}\n\nx` };
const event = (app) => ({ event: 'labeled', label: { name: READY }, actor: { login: OWNER, type: 'User' }, performed_via_github_app: app, created_at: '2026-12-30T09:00:00Z' }), BY_WIZARD = event({ id: TEAMWAIN_APP_ID, slug: 'teamwain' }), BY_AI = event({ id: 1, slug: 'claude' });
async function claim(task, events, comments = []) {
  const d = mkdtempSync(join(dir, 'c-')), put = (n, x) => writeFileSync(join(d, n), JSON.stringify(x)), out = [];
  put('raw.json', [task]); put('idea-5.json', idea({ body: 'x' })); put('idea-comments-5.json', [question(1, {}, { plan: PLAN, links: [], questions: [] }), comment(2, 'Ano, postavit'), comment(3, '<!-- teamwain-idea v1 done -->')]); put(`history-${task.number}.json`, { comments, events });
  claimInput(['--raw', join(d, 'raw.json'), '--deps', d, '--ideas', 'yes', '--out', join(d, 'in.json')]);
  const code = await queue(['claim', '--day', 'sonnet', '--issues-json', join(d, 'in.json'), '--now', '2026-12-30T12:00:00Z'], { root: ROOT, write: (s) => out.push(s) });
  return { taken: code === 0 ? Number(out.at(-1)) : null, out: out.join('\n') };
}
async function check(task, n = 0) { const f = join(mkdtempSync(join(dir, 'k-')), 'i.json'), out = []; writeFileSync(f, JSON.stringify({ number: n, body: task.body, labels: ['prompt'], state: 'open', dependencies: {} })); return [await queue(['check', String(n), '--repo', '--issue-json', f], { root: ROOT, write: (s) => out.push(s) }), out.join('\n')]; }
const held = async (issues, over = {}) => { const out = []; const code = await command(['touches', '--repo', `${OWNER}/sklad`], { write: (s) => out.push(s), client: { call: async (_, path) => (/^\/issues\/\d+$/.test(path) ? OFFICE : issues) }, ...over }); assert.equal(code, 0, out.join('\n')); return out[0] === 'none' ? [] : JSON.parse(out[0]); };
/** What the instructions say: only the one line, "ready" becomes "draft". */
const apply = (task, { touches }) => ({ ...task, body: task.body.replace(/^touches:.*$/m, touches), labels: [{ name: 'prompt' }, { name: DRAFT }] });
const press = (task) => ({ ...task, labels: [{ name: 'prompt' }, { name: READY }] });

test('the live dead end: claim refuses the step also after the button; corrected and confirmed again it is taken, without the second "yes" never', async () => {
  const task = step(), before = await claim(task, [BY_WIZARD]);
  assert.equal(before.taken, null); assert.match(before.out, /řídicí soubory Teamwain/);
  const [fix] = await held([task]); assert.equal(fix.number, 20); for (const p of ['src/main.tsx', '+src/index.mjs', '+public/index.html', '+tests/items.test.mjs']) assert.ok(fix.touches.includes(p), p);
  assert.ok(fix.comment.startsWith(`${TOUCHES_MARK}\n`) && fix.comment.endsWith(`https://start.teamwain.app/#project=${OWNER}/sklad`)); assert.doesNotMatch(fix.comment, /štít|claude\.ai|label|touches:/i);
  const now = apply(task, fix); assert.deepEqual(await held([now]), [], 'once is enough');
  assert.equal((await claim(now, [BY_WIZARD])).taken, null, 'it waits for the person');
  assert.equal((await claim(press(now), [BY_AI])).taken, null, 'an AI may not confirm it');
  const after = await claim(press(now), [BY_WIZARD, BY_WIZARD]); assert.equal(after.taken, 20, after.out);
  assert.deepEqual(controlTouches(parseMeta(now.body, wq).meta.touches, PROTECTED, repoFiles), { wide: [], own: [] });
});

test('S2: the run ends in the middle: whatever was done by then, the old "yes" does not start the step, a new one by a person does', async () => {
  const task = step(), [fix] = await held([task]), body = apply(task, fix).body, note = (over = {}) => ({ id: 9, user: { login: OWNER, type: 'User' }, performed_via_github_app: { id: 1, slug: 'claude' }, created_at: '2026-12-30T10:00:00Z', updated_at: '2026-12-30T10:00:00Z', body: fix.comment, ...over });
  const later = { ...BY_WIZARD, created_at: '2026-12-30T11:00:00Z' }, corrected = { ...task, body };
  assert.equal((await claim(corrected, [BY_WIZARD])).taken, 20, 'what the comment is good for');
  const old = await claim(corrected, [BY_WIZARD], [note()]); assert.equal(old.taken, null); assert.match(old.out, /po vašem „ano“ opravoval/);
  assert.equal((await claim(corrected, [BY_WIZARD, { ...BY_AI, created_at: '2026-12-30T11:00:00Z' }], [note()])).taken, null, 'an AI puts the label back');
  assert.equal((await claim(corrected, [BY_WIZARD, later], [note()])).taken, 20); assert.equal((await claim(corrected, [BY_WIZARD], [note({ user: { login: 'cizi', type: 'User' } })])).taken, 20, 'the mark of a stranger holds nothing');
  assert.deepEqual((await held([{ ...task, labels: [{ name: 'prompt' }, { name: DRAFT }] }])).map((x) => x.number), [20], 'the label is changed, the text not yet: the next run goes on');
});

test('N4: the history of a step cannot be read: it is held for this run, also with a confirmed plan; a readable one is not', async () => {
  const lines = [], start = async (history, more = {}) => { const got = await claimStart([step()], { ideaOf: async () => null, historyOf: async () => history, first: false, hourly: true, wq, actors: [OWNER], riskCfg: {}, lang: 'cs', ...more }); lines.push(...got.lines); return got.issues[0].labels.some((l) => (l.name ?? l) === READY); };
  for (const history of [null, {}, { comments: [] }, { events: [] }, { comments: null, events: [] }]) assert.equal(await start(history), false, JSON.stringify(history));
  assert.match(lines[0], /GitHub teď neukázal/); assert.equal(await start({ comments: [], events: [] }), true);
});

test('S3: the words "office files" alone never widen a step: only the idea of the office does, and only a header that names src/', async () => {
  const names = async (task, source) => (await held([task], { client: { call: async (_, path) => { if (!/^\/issues\/\d+$/.test(path)) return [task]; if (source instanceof Error) throw source; return source; } } }))[0]?.touches ?? '';
  const narrow = step({ touches: 'src/core/**' }), all = await names(narrow, OFFICE); assert.match(all, /src\/main\.tsx/);
  for (const [name, source] of [['another idea', { ...OFFICE, body: 'x' }], ['the mark quoted further down', { ...OFFICE, body: `x ${APP_IDEA_MARK}` }], ['the idea of a stranger', { ...OFFICE, user: { login: 'cizi', type: 'User' } }], ['a deleted idea', Object.assign(new Error('x'), { status: 404 })]]) { const got = await names(narrow, source); assert.match(got, /src\/core\/items\.ts/, name); assert.doesNotMatch(got, /src\/main\.tsx|public\//, name); }
  assert.doesNotMatch(await names(step({ touches: 'scripts/**' }), OFFICE), /src\//, 'the header does not name the app');
  const out = []; assert.equal(await command(['touches', '--repo', `${OWNER}/sklad`], { write: (s) => out.push(s), client: { call: async (_, path) => { if (path.startsWith('/issues?')) return [narrow]; throw Object.assign(new Error('x'), { status: 502 }); } } }), 1);
  const [fix] = await held([step()]); assert.ok(fix.comment.includes(`(celkem ${fix.touches.split(',').length})`) && fix.comment.includes('Vaše potvrzení platí pro ně'));
});

test('the draft of the role: whole folders, patterns and control files are refused with what to do; exact files pass', async () => {
  for (const touches of [LIVE, 'src/', '+tests/**', 'src/*.ts', 'src']) { const [code, out] = await check(step({ touches })); assert.equal(code, 1, touches); assert.match(out, /Vypiš jednotlivé soubory.*office files --touches/, touches); }
  const [own, said] = await check(step({ touches: 'src/main.tsx, teamwain.config.json' })); assert.equal(own, 1); assert.match(said, /teamwain\.config\.json: řídicí soubor/);
  assert.equal((await check(step({ touches: 'src/main.tsx, +src/a.ts' })))[0], 2, 'valid, only without the label');
  const [code, out] = await check(step(), 20); assert.equal(code, 2, `a task that is there may be the work of a person: said, not refused\n${out}`); assert.match(out, /Vypiš jednotlivé soubory/);
  const start = (touches) => { const d = mkdtempSync(join(dir, 's-')), f = (n, x) => { writeFileSync(join(d, n), JSON.stringify(x)); return join(d, n); }, lines = []; command(['start', '--issue', f('i', idea({})), '--comments', f('c', []), '--task', f('t', { title: 'x', body: step({ touches }).body })], { write: (s) => lines.push(s) }); return lines.join('\n').split('\n'); };
  assert.equal(start(LIVE)[0], 'fix'); assert.match(start(LIVE)[1], /jednotlivé soubory/); assert.equal(start('src/main.tsx, package.json')[0], 'ask', 'the second "yes" stays');
});

test('the line for the conversion: everything of the old app, the base and the usual new files; valid, and nothing protected in it', async () => {
  const out = []; const { main: office } = await import(new URL('../../../bin/commands/office.mjs', import.meta.url).href);
  const cwd = process.cwd(); process.chdir(ROOT); try { assert.equal(await office(['files', '--touches'], { write: (s) => out.push(s) }), 0, out.join('\n')); } finally { process.chdir(cwd); }
  const line = out[0], paths = line.replace(/^touches: /, '').split(', '), bare = paths.map((p) => p.replace(/^\+/, ''));
  assert.match(line, /^touches: [^\n]+$/);
  for (const f of [...repoFiles.filter((x) => /^(?:src|public)\//.test(x)), 'index.html', 'vite.config.ts', 'tsconfig.json', 'package.json', 'scripts/check-starter.mjs', ...starterInternalFiles({ appName: 'x', lang: 'cs' }).keys(), 'tests/app.test.mjs', 'tests/items.test.mjs']) assert.ok(bare.includes(f), f);
  for (const p of paths) assert.equal(p.startsWith('+'), !repoFiles.includes(p.replace(/^\+/, '')), p);
  assert.deepEqual(controlTouches(bare, PROTECTED, repoFiles), { wide: [], own: [] }); assert.equal((await check(step({ touches: line.slice(9) })))[0], 2);
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }), '', 'it only prints');
  assert.ok(!conversionFiles(['src/.semgrepignore', 'src/a,b.js', 'src/a.js'], PROTECTED).some((p) => /semgrepignore|,/.test(p)));
});

test('another step: the files that are there and the new ones it names, never a protected one or one outside its folders; the rest of the text stays to the letter', () => {
  const opts = { wq, protectedPaths: PROTECTED, repoFiles: [...repoFiles, 'src/core/.semgrepignore', 'src/s p.js'] }, body = step({ touches: 'src/core/**, +tests/, index.html', context: 'Přidej `src/core/new.ts`, `tests/new.test.mjs`, `src/ui/New.tsx`, `src/core/.semgrepignore`, `src/core/../../x.js`. touches: src/**' }).body;
  const { line, body: now } = correctedTouches(body, opts), got = line.slice(9).split(', ');
  assert.deepEqual(got.filter((p) => p.startsWith('+')), ['+src/core/new.ts', '+tests/new.test.mjs']); assert.ok(got.includes('index.html') && got.includes('src/core/items.ts') && !got.includes('src/main.tsx')); assert.doesNotMatch(line, /semgrepignore|\.\.|app\.mjs/);
  assert.equal(now, body.replace('touches: src/core/**, +tests/, index.html', line));
  for (const [name, touches] of [['nothing to correct', 'src/main.tsx'], ['a control file beside it', 'src/**, teamwain.config.json'], ['a folder with nothing in it', 'nic/**']]) assert.equal(correctedTouches(step({ touches, context: 'x' }).body, opts), null, name);
  assert.equal(correctedTouches(step({ touches: 'src/**' }).body, { ...opts, repoFiles: Array.from({ length: 401 }, (_, i) => `src/${i}.js`) }), null, 'too many files are left to a person');
});

test('which steps: only waiting ones made from an idea by a trusted account; no wizard = no link', async () => {
  const yes = [step(), step({ number: 21, labels: ['prompt', DRAFT] })], no = [step({ number: 1, source: '' }), step({ number: 2, labels: ['prompt', READY, RUNNING] }), step({ number: 3, user: { login: 'cizi', type: 'User' } }), step({ number: 4, pull_request: {} }), step({ number: 5, state: 'closed' }), step({ number: 6, labels: ['prompt'] })];
  assert.deepEqual((await held([...no, ...yes])).map((x) => x.number), [20, 21]);
  const of = (over) => heldTouches([step()], { wq, project: { ...project, ...over }, protectedPaths: PROTECTED, repoFiles, queued: 'q', lang: 'en' })[0]?.comment;
  assert.doesNotMatch(of({ ai: { mode: 'routines-api' } }), /https?:/); assert.match(of({ trust: { actors: ACTORS } }), /wizard: https:\/\/start\.teamwain\.app\//);
  assert.match(heldTouches([step({ html_url: 'https://github.com/firma/sklad/issues/20' })], { wq, project, protectedPaths: PROTECTED, repoFiles, queued: 'q', lang: 'cs' })[0].comment, /v průvodci: https:\/\/start\.teamwain\.app\/$/, 'a project of a company: the wizard itself');
});

test('the instructions of every language: exact files, the ready line, the correction of a held step, never labels nor a run for the person', () => {
  const role = (lang, name) => readFileSync(join(PIN, 'templates', lang, 'routines', `${name}.md`), 'utf8');
  for (const lang of ['cs', 'en', 'de']) {
    assert.ok(role(lang, 'zadavatel').includes('office files --touches') && /`fix`/.test(role(lang, 'zadavatel')), lang);
    const point = role(lang, 'hodinova').split('\n').find((l) => l.includes('connections.mjs touches --repo {{repo}}')); assert.ok(point, lang);
    assert.ok(point.lastIndexOf('navrh') < point.lastIndexOf('`comment`') && point.lastIndexOf('`comment`') < point.lastIndexOf('`touches:`'), `S2: label, comment, text: ${lang}`);
    const says = /teamwain-held v1 -->`[^]*?\n/.exec(role(lang, 'implementator'))[0]; assert.match(says, /(?:Nikdy|Never|nie) [^]*https:\/\/start\.teamwain\.app/, lang);
  }
});
