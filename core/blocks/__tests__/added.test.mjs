// T99d (#1040): blocks that are not in the public release: only into a private project, `sync` leaves them, nothing a person edited is lost, and they can be taken out again.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInit } from '#core/init/init.mjs';
import { runSync } from '#core/init/sync.mjs';
import { MANIFEST_FILE, entryOf } from '#core/init/manifest.mjs';
import { applyRemoval } from '#core/takeover/remove.mjs';
import { checkAddedBlocks, checkAddedBlocksOnline } from '#core/doctor/checks-added-blocks.mjs';
import { CHECKS } from '#core/doctor/run.mjs';
import { onlineChecks } from '#core/doctor/online.mjs';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { ADDED_FILE, readAdded, withAdded } from '../added.mjs';
import { blocksLines, changeBlocks } from '../added-run.mjs';
import { onlySentTo, pointsTo } from '../origin.mjs';
import { NotPutBack } from '#core/setup/as-planned.mjs';
import { BLOCKS_TARGET } from '../blocks.mjs';

const FIXTURE = join(import.meta.dirname, 'fixtures', 'templates');
const ID = 'plate-weight';
const STEPS = `${BLOCKS_TARGET}/${ID}/BLOCK.md`; const CODE = `${BLOCKS_TARGET}/${ID}/files/plate_weight.py`; const INDEX = `${BLOCKS_TARGET}/index.json`;
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), 't99d-'))); dirs.push(d); return d; };
const read = (d, p) => readFileSync(join(d, p), 'utf8');
const json = (d, p) => JSON.parse(read(d, p));
const ids = (d) => json(d, INDEX).blocks.map((b) => b.id);
const tree = (d) => Object.fromEntries(readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort().map((f) => [f, readFileSync(f, 'utf8')]));
const edit = (d, p, change) => writeFileSync(join(d, p), change(read(d, p)));

const project = (language = 'en') => { const d = tmp(); const r = runInit({ dir: d, repo: 'acme/demo', teamwainDir: '/srv/pin', language }); assert.equal(r.code, 0, r.lines.join('\n')); return d; };
const answers = (data) => () => ({ call: async () => { if (data instanceof Error) throw data; return data; } });
const PRIVATE = answers({ private: true, visibility: 'private' });
const add = (dir, o = {}) => changeBlocks({ action: 'add', dir, source: FIXTURE, yes: true, gh: PRIVATE, ...o });
const remove = (dir, ...list) => changeBlocks({ action: 'remove', dir, ids: list, yes: true });
/** A newer version of the block. */
const newer = (change) => { const d = tmp(); cpSync(FIXTURE, d, { recursive: true }); change(join(d, 'blocks', ID)); return d; };
const codes = (r) => r.problems.map((p) => p.code);
const inSync = (d) => { const r = runSync({ dir: d, check: true, lang: 'en' }); assert.equal(r.code, 0, r.lines.join('\n')); assert.doesNotMatch(r.lines.join('\n'), /plate-weight/); };

test('add: nothing is written without yes; then the steps, the code, the index and the record are there and sync leaves all of it', async () => {
  for (const language of ['en', 'cs']) {
    const d = project(language); const before = tree(d); const were = ids(d);
    const shown = await add(d, { yes: false });
    assert.deepEqual([shown.state, shown.add, tree(d)], ['ready', [ID], before]);
    assert.equal((await add(d)).state, 'done');
    assert.deepEqual(ids(d), [...were, ID].sort());
    assert.equal(read(d, CODE), readFileSync(join(FIXTURE, 'blocks', ID, 'files/plate_weight.py'), 'utf8'));
    assert.match(read(d, STEPS), /^asks: /m);
    assert.deepEqual(Object.keys(json(d, MANIFEST_FILE).extras).filter((p) => p.includes('blocks')).sort(), [ADDED_FILE, STEPS, CODE].sort());
    const after_ = tree(d);
    inSync(d);
    assert.equal(runSync({ dir: d, lang: 'en' }).code, 0);
    assert.deepEqual(tree(d), after_);
    const again = await add(d);
    assert.deepEqual([again.state, again.add, again.same, tree(d)], ['done', [], [ID], after_]);
  }
});

test('only a project GitHub calls private; when it cannot be told, nothing is written, whatever the settings say', async () => {
  const d = project(); edit(d, 'teamwain.config.json', (t) => t.replace('"project": {', '"project": { "private": true,'));
  const before = tree(d);
  for (const [data, code] of [[{ private: false }, 'public'], [{ private: true, visibility: 'internal' }, 'public'], [{}, 'unknown'], [null, 'unknown'], [new Error('HTTP 404'), 'unknown'], [{ private: 'true' }, 'unknown']]) {
    const r = await add(d, { gh: answers(data) });
    assert.deepEqual([r.state, codes(r)], ['refused', [code]], JSON.stringify(data));
  }
  assert.deepEqual(tree(d), before);
});

test('a newer version replaces what nobody edited, a file it no longer has goes; an edited file stops everything', async () => {
  const d = project(); await add(d);
  const two = newer((b) => { edit(b, 'files/plate_weight.py', (t) => `${t}# two\n`); edit(b, 'BLOCK.md', (t) => t.replace('version: 1', 'version: 2')); });
  const r = await add(d, { source: two });
  assert.deepEqual([r.state, r.update], ['done', [ID]]);
  assert.match(read(d, CODE), /# two/);
  assert.equal(json(d, INDEX).blocks.find((b) => b.id === ID).version, 2);
  inSync(d);
  const none = newer((b) => { rmSync(join(b, 'files'), { recursive: true }); edit(b, 'BLOCK.md', (t) => t.replace(/^files: .*\n/m, '')); });
  edit(d, CODE, (t) => `${t}# mine\n`);
  const before = tree(d);
  for (const source of [none, FIXTURE]) assert.deepEqual(codes(await add(d, { source })), ['edited']);
  assert.deepEqual(codes(await remove(d, ID)), ['edited']);
  assert.deepEqual(tree(d), before);
  edit(d, CODE, (t) => t.replace('# mine\n', ''));
  assert.equal((await add(d, { source: none })).state, 'done');
  assert.equal(existsSync(join(d, CODE)), false);
  inSync(d);
});

test('remove takes out exactly what add brought', async () => {
  const d = project(); const before = tree(d);
  await add(d);
  assert.deepEqual(codes(await remove(d, 'trash')), ['notAdded']);
  assert.equal((await changeBlocks({ action: 'remove', dir: d, ids: [ID] })).state, 'ready');
  assert.ok(existsSync(join(d, STEPS)));
  assert.equal((await remove(d, ID)).state, 'done');
  assert.deepEqual(tree(d), before);
});

test('an interrupted add is finished by running it again; a file of somebody else in the way is not overwritten', async () => {
  const whole = project(); await add(whole);
  const d = project();
  cpSync(join(whole, BLOCKS_TARGET, ID), join(d, BLOCKS_TARGET, ID), { recursive: true }); // the files are there, the record is not
  assert.equal((await add(d)).state, 'done');
  inSync(d);
  const other = project();
  cpSync(join(whole, BLOCKS_TARGET, ID), join(other, BLOCKS_TARGET, ID), { recursive: true });
  edit(other, STEPS, () => 'theirs\n');
  assert.deepEqual(codes(await add(other)), ['edited']);
  assert.equal(read(other, STEPS), 'theirs\n');
});

test('what stands in the way: a block that is not in the folder, one Teamwain has itself, another kind of app, an edited or missing index, a damaged list', async () => {
  const d = project();
  assert.deepEqual(codes(await add(d, { ids: ['nope'] })), ['unknownId']);
  assert.deepEqual(codes(await add(d, { source: tmp() })), ['nothingThere']);
  const known = await add(d, { source: join(import.meta.dirname, '../../../templates') });
  assert.deepEqual([codes(known), known.skipped.every((s) => s.why === 'known')], [['nothingNew'], true]);
  const web = project(); edit(web, 'teamwain.config.json', (t) => JSON.stringify({ ...JSON.parse(t), app: { profile: 'web-pwa' } }));
  const r = await add(web);
  assert.deepEqual([codes(r), r.skipped], [['nothingNew'], [{ id: ID, why: 'profile' }]]);
  edit(d, INDEX, (t) => t.replace('"schemaVersion": 1', '"schemaVersion":  1'));
  assert.deepEqual(codes(await add(d)), ['indexEdited']);
  rmSync(join(d, INDEX));
  assert.deepEqual(codes(await add(d)), ['noBlocks']);
  const broken = project(); await add(broken);
  for (const text of ['{', '{"schemaVersion":1,"blocks":[{"id":"../x"}]}', '{"schemaVersion":1,"blocks":[{"id":"a","version":1,"file":"a/BLOCK.md","files":[{"path":"a/files/../../x"}]}]}']) {
    edit(broken, ADDED_FILE, () => text);
    assert.throws(() => readAdded(broken));
    assert.equal(runSync({ dir: broken, lang: 'en' }).code, 2, 'sync does not take a paid block out of the index');
    assert.equal(checkAddedBlocks({ root: broken, lang: 'en', config: { project: {} } })[0].level, 'error');
  }
  assert.ok(ids(broken).includes(ID));
});

const TRASH = `${BLOCKS_TARGET}/trash/BLOCK.md`; const OLD_CODE = `${BLOCKS_TARGET}/trash/files/old.py`;
/** The project before the release that made `trash` public: the block was added by hand, in another text, and had a file the public one does not have. */
function addedTrash(version = 1, same = false) {
  const d = project(); const m = json(d, MANIFEST_FILE); const steps = `${read(d, TRASH)}${same ? '' : 'older\n'}`;
  const { files: _, ...line } = json(d, INDEX).blocks.find((b) => b.id === 'trash');
  const list = `${JSON.stringify({ schemaVersion: 1, blocks: [{ ...line, version, ...(same ? {} : { files: [{ path: 'trash/files/old.py', sha256: 'x' }] }) }] }, null, 2)}\n`;
  mkdirSync(join(d, BLOCKS_TARGET, 'trash/files'), { recursive: true });
  for (const [p, text] of [[TRASH, steps], ...(same ? [] : [[OLD_CODE, 'old = 1\n']]), [ADDED_FILE, list]]) { writeFileSync(join(d, p), text); m.extras = { ...m.extras, [p]: entryOf(text, true) }; }
  delete m.files[TRASH];
  writeFileSync(join(d, MANIFEST_FILE), JSON.stringify(m));
  return { d, steps };
}

test('a block Teamwain starts to install itself is taken over by sync whole: public text, no old file, no line in the list; nothing in doctor', async () => {
  const { d } = addedTrash(); const ours = read(project(), TRASH);
  assert.equal(runSync({ dir: d, lang: 'en' }).code, 0);
  assert.deepEqual([read(d, TRASH), existsSync(join(d, OLD_CODE)), existsSync(join(d, ADDED_FILE))], [ours, false, false], 'nobody edited the older one, so it is updated, not reported');
  const now = json(d, MANIFEST_FILE);
  assert.deepEqual([TRASH in now.files, Object.keys(now.extras).filter((p) => p !== 'teamwain.config.json' && p !== 'teamwain.templates.json'), ids(d).filter((x) => x === 'trash').length], [true, [], 1]);
  assert.deepEqual(checkAddedBlocks({ root: d, lang: 'en', config: { project: { repo: 'acme/demo', private: false } } }), []);
  assert.deepEqual(codes(await remove(d, 'trash')), ['notAdded'], 'it is not ours to take out any more');
  inSync(d);
  assert.equal((await add(d)).state, 'done');
  assert.deepEqual(readAdded(d).map((b) => b.id), [ID]);
  inSync(d);
  assert.deepEqual(withAdded(d, [], {}), { files: [], taken: {}, rest: null }, 'a project without blocks');
});

test('taken over also when no file changes', () => {
  const { d } = addedTrash(1, true);
  assert.equal(runSync({ dir: d, lang: 'en' }).code, 0);
  const m = json(d, MANIFEST_FILE);
  assert.deepEqual([existsSync(join(d, ADDED_FILE)), TRASH in m.files, TRASH in m.extras, ADDED_FILE in m.extras], [false, true, false, false]);
});

test('taken over next to another added block, and after an interrupted sync; later the kind of the app changes and nothing of it stays in the index', async () => {
  const { d } = addedTrash(); await add(d);
  assert.deepEqual(readAdded(d).map((b) => b.id), [ID, 'trash']);
  const list = read(d, ADDED_FILE);
  assert.equal(runSync({ dir: d, lang: 'en' }).code, 0);
  assert.deepEqual(readAdded(d).map((b) => b.id), [ID]);
  assert.equal(json(d, MANIFEST_FILE).extras[ADDED_FILE].sha256, entryOf(read(d, ADDED_FILE)).sha256);
  const whole = tree(d);
  writeFileSync(join(d, ADDED_FILE), list); // the manifest was written, the shorter list was not
  assert.equal((await add(d)).state, 'done');
  assert.deepEqual([readAdded(d).map((b) => b.id), TRASH in json(d, MANIFEST_FILE).files], [[ID], true], 'add does not take it back');
  writeFileSync(join(d, ADDED_FILE), list);
  assert.equal(runSync({ dir: d, lang: 'en' }).code, 0);
  assert.deepEqual(tree(d), whole);
  edit(d, 'teamwain.config.json', (t) => JSON.stringify({ ...JSON.parse(t), app: { profile: 'python-data' } }));
  runSync({ dir: d, lang: 'en' });
  assert.deepEqual([existsSync(join(d, TRASH)), ids(d).includes('trash')], [false, false]);
});

test('a release with an older version leaves the newer added block alone', () => {
  const { d, steps } = addedTrash(9); const before = tree(d);
  const r = runSync({ dir: d, lang: 'en' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual([read(d, TRASH), read(d, OLD_CODE), json(d, INDEX).blocks.find((b) => b.id === 'trash').version, ids(d).filter((x) => x === 'trash').length], [steps, 'old = 1\n', 9, 1]);
  assert.deepEqual([tree(d)[join(d, ADDED_FILE)], TRASH in json(d, MANIFEST_FILE).files], [before[join(d, ADDED_FILE)], false]);
  assert.equal(runSync({ dir: d, check: true, lang: 'en' }).code, 0);
});

test('a block Teamwain stopped to deliver is an added one after add: in the list, updated, kept by another add, and it can be removed', async () => {
  const d = project(); const two = newer((b) => { const other = join(b, '../bolt-list'); cpSync(b, other, { recursive: true }); edit(other, 'BLOCK.md', (t) => t.replace(`id: ${ID}`, 'id: bolt-list')); });
  await add(d, { source: two, ids: [ID] });
  const m = json(d, MANIFEST_FILE); // the release installed the block itself, the next one does not bring it: `sync` left the files and their record
  for (const p of [STEPS, CODE]) { m.files[p] = m.extras[p]; delete m.extras[p]; }
  delete m.extras[ADDED_FILE]; rmSync(join(d, ADDED_FILE));
  writeFileSync(join(d, MANIFEST_FILE), JSON.stringify(m));
  runSync({ dir: d, lang: 'en' });
  if (!existsSync(join(d, CODE))) await add(d, { source: two, ids: [ID] });
  const later = newer((b) => edit(b, 'BLOCK.md', (t) => t.replace('version: 1', 'version: 2')));
  assert.equal((await add(d, { source: later })).state, 'done');
  assert.equal((await add(d, { source: two, ids: ['bolt-list'] })).state, 'done');
  inSync(d);
  assert.deepEqual([readAdded(d).map((b) => b.id), ids(d).includes(ID), STEPS in json(d, MANIFEST_FILE).files], [['bolt-list', ID], true, false]);
  assert.equal((await remove(d, ID)).state, 'done');
  assert.equal(existsSync(join(d, STEPS)), false);
});

test('the same for a block without files, which `sync` leaves on the disk', async () => {
  const d = project(); const older = `${read(d, TRASH)}older\n`; const m = json(d, MANIFEST_FILE); // steps only: `sync` keeps them and their record
  const line = newer((b) => { rmSync(join(b, 'files'), { recursive: true }); edit(b, 'BLOCK.md', (t) => t.replace(/^files: .*\n/m, '')); });
  mkdirSync(join(d, BLOCKS_TARGET, ID), { recursive: true }); writeFileSync(join(d, STEPS), older); m.files[STEPS] = entryOf(older, true);
  writeFileSync(join(d, MANIFEST_FILE), JSON.stringify(m));
  assert.match(runSync({ dir: d, lang: 'en' }).lines.join('\n'), /plate-weight/, 'an orphan');
  assert.deepEqual([(await add(d, { source: line })).state, STEPS in json(d, MANIFEST_FILE).files], ['done', false], 'nobody edited it, so it is no obstacle');
  const two = newer((b) => { const other = join(b, '../bolt-list'); cpSync(b, other, { recursive: true }); edit(other, 'BLOCK.md', (t) => t.replace(`id: ${ID}`, 'id: bolt-list')); });
  assert.equal((await add(d, { source: two, ids: ['bolt-list'] })).state, 'done');
  inSync(d);
  assert.ok(ids(d).includes(ID));
  assert.equal((await remove(d, ID)).state, 'done');
  assert.equal(existsSync(join(d, STEPS)), false);
});

test('a second add of another block keeps the first one', async () => {
  const d = project(); const two = newer((b) => { const other = join(b, '../bolt-list'); cpSync(b, other, { recursive: true }); edit(other, 'BLOCK.md', (t) => t.replace(`id: ${ID}`, 'id: bolt-list')); });
  await add(d, { source: two, ids: [ID] });
  assert.equal((await add(d, { source: two, ids: ['bolt-list'] })).state, 'done');
  assert.deepEqual(readAdded(d).map((b) => b.id), ['bolt-list', ID]);
  assert.ok(ids(d).includes(ID) && ids(d).includes('bolt-list') && existsSync(join(d, CODE)));
  inSync(d);
});

test('a folder that is sent to another project gets nothing, whatever the settings and GitHub say', async () => {
  const d = project(); const git = (...args) => execFileSync('git', args, { cwd: d, env: cleanGitEnv(), stdio: 'pipe' });
  git('init', '-q'); assert.equal((await add(d, { yes: false })).state, 'ready', 'no origin yet');
  git('remote', 'add', 'origin', 'https://github.com/someone/public-copy.git');
  const before = tree(d);
  assert.deepEqual(codes(await add(d)), ['otherOrigin']);
  assert.deepEqual(tree(d), before);
  git('remote', 'set-url', 'origin', 'git@github.com:Acme/Demo.git');
  assert.equal((await add(d, { yes: false })).state, 'ready');
  git('remote', 'set-url', '--add', '--push', 'origin', 'https://github.com/acme/demo');
  git('remote', 'set-url', '--add', '--push', 'origin', 'https://github.com/someone/public-copy');
  assert.deepEqual(codes(await add(d)), ['otherOrigin'], 'the address of the push decides');
  git('remote', 'set-url', '--delete', '--push', 'origin', 'public-copy');
  assert.equal((await add(d, { yes: false })).state, 'ready');
  for (const [key, value] of [['remote.pushDefault', 'https://github.com/someone/public-copy'], ['branch.main.pushRemote', '../copy'], ['branch.other.remote', 'https://github.com/someone/public-copy']]) {
    git('config', key, value);
    assert.deepEqual(codes(await add(d)), ['otherOrigin'], key);
    git('config', key, key === 'branch.other.remote' ? '.' : 'origin');
    assert.equal((await add(d, { yes: false })).state, 'ready', key);
  }
  git('remote', 'add', 'pub', 'https://github.com/someone/public-copy');
  assert.deepEqual(codes(await add(d)), ['otherOrigin'], 'any remote can become the one a push goes to');
  git('remote', 'remove', 'origin');
  assert.deepEqual(codes(await add(d)), ['otherOrigin'], 'also without origin');
  writeFileSync(join(d, '.git', 'config'), '[broken');
  assert.deepEqual(codes(await add(d)), ['otherOrigin'], 'git cannot answer');
  assert.equal(onlySentTo(join(d, '.teamwain'), 'acme/demo'), false, 'nor in a folder inside of it');
  rmSync(join(d, '.git', 'HEAD'));
  assert.deepEqual(codes(await add(d)), ['otherOrigin'], 'a damaged repository');
});

test('addresses of a project', () => {
  for (const a of ['https://github.com/acme/demo', 'https://github.com/acme/demo.git/', 'https://user:secret@github.com/ACME/demo.git', 'git@github.com:acme/demo.git', 'ssh://git@github.com:22/acme/demo.git', 'ssh://git@ssh.github.com:443/acme/demo', 'git@work:acme/demo', 'http://proxy@127.0.0.1:4321/git/acme/demo', 'git://github.com/acme/demo', 'https://localhost:8080/git/acme/demo', 'ssh://git@work/acme/demo']) assert.ok(pointsTo(a, 'acme/demo'), a);
  for (const a of ['', 'https://gitserver/acme/demo', 'http://gitserver:3000/acme/demo', 'https://github.com/acme/demo2', 'https://github.com/x-acme/demo', 'https://github.com/acme/demo/more', 'https://gitlab.com/acme/demo', 'git@github.com.evil.example:acme/demo.git', 'https://evil.example/github.com/acme/demo', '/srv/acme/demo', '../acme/demo', 'C:\\\\acme\\demo', 'C:/acme/demo', 'file:///srv/acme/demo']) assert.ok(!pointsTo(a, 'acme/demo'), a);
});

test('the removal of Teamwain takes the added blocks with it', async () => {
  const d = project(); await add(d);
  applyRemoval(d);
  assert.equal(existsSync(join(d, STEPS)) || existsSync(join(d, CODE)) || existsSync(join(d, ADDED_FILE)), false);
});

test('doctor: such a block in a project anybody can read is an error, by the settings and by GitHub', async () => {
  const d = project(); const facts = (o) => ({ root: d, lang: 'en', config: { project: { repo: 'acme/demo', ...o } } });
  const online = async (o, data) => (await checkAddedBlocksOnline(answers(data)(), facts(o))).length;
  assert.deepEqual([checkAddedBlocks(facts({ private: false })).length, await online({}, { private: false })], [0, 0], 'no added block, nothing to say');
  await add(d);
  const [f] = checkAddedBlocks(facts({ private: false }));
  assert.match(f.message, /acme\/demo is public.*plate-weight/);
  assert.deepEqual([checkAddedBlocks(facts({ private: true })).length, checkAddedBlocks(facts({})).length], [0, 0]);
  assert.deepEqual([await online({ private: true }, { private: false }), await online({}, { private: false }), await online({ private: true }, { private: true }), await online({}, new Error('x')), await online({ private: false }, { private: false })], [1, 1, 0, 0, 0], 'the last one is said offline already');
  assert.ok(CHECKS.some(([id, fn]) => id === 'added-blocks' && fn === checkAddedBlocks));
  const all = await onlineChecks({ ...facts({ private: true }), workflows: {}, errors: {} }, answers({ private: false })());
  assert.ok(all.some((x) => x.id === 'added-blocks'), 'part of the online checks');
});

test('every result has words in every language', async () => {
  const d = project(); const results = [await add(d, { yes: false }), await add(d), await add(d), await add(d, { gh: answers(null) }), await changeBlocks({ action: 'remove', dir: d, ids: [ID] }), await remove(d, ID)];
  for (const code of ['public', 'unknown', 'unknownId', 'nothingThere', 'nothingNew', 'noBlocks', 'indexEdited', 'edited', 'notAdded', 'otherOrigin']) results.push({ state: 'refused', problems: [{ code, items: ['x'] }] });
  results.push({ state: 'ready', add: ['a'], update: ['b'], same: ['c'], skipped: [{ id: 'd', why: 'known' }, { id: 'e', why: 'profile' }] }, { state: 'done', update: ['b'] });
  for (const lang of ['cs', 'en', 'de']) for (const r of results) { const text = blocksLines(r, lang); assert.ok(text.length); assert.doesNotMatch(text.join('\n'), /cli\.blocks|\{\w+\}|undefined/, lang); }
});

test('T285: a file somebody changed between the plan and the write (GitHub is asked meanwhile): it is named in the language of the person and nothing is written', async () => {
  const two = newer((b) => { edit(b, 'files/plate_weight.py', (t) => `${t}# two\n`); edit(b, 'BLOCK.md', (t) => t.replace('version: 1', 'version: 2')); });
  for (const path of [CODE, STEPS, INDEX, ADDED_FILE, MANIFEST_FILE]) {
    const d = project(); await add(d); let before;
    const r = await add(d, { source: two, gh: () => ({ call: async () => { edit(d, path, (t) => `${t}\n`); before = tree(d); return { private: true, visibility: 'private' }; } }) });
    assert.deepEqual([r.state, r.problems], ['refused', [{ code: 'changed', items: [path] }]], path); assert.deepEqual(tree(d), before, path);
    for (const [lang, words] of [['cs', /Nic jsme nezapsali.*stejný příkaz znovu/], ['en', /Nothing was written.*same command again/], ['de', /nichts geschrieben.*denselben Befehl/]]) { const [line] = blocksLines(r, lang); assert.match(line, words); assert.ok(line.includes(path)); }
  }
});

test('T285: a file that was to go and somebody changed after the plan is not deleted', async () => {
  const d = project(); await add(d); const none = newer((b) => { rmSync(join(b, 'files'), { recursive: true }); edit(b, 'BLOCK.md', (t) => t.replace(/^files: .*\n/m, '')); });
  const r = await add(d, { source: none, gh: () => ({ call: async () => { edit(d, CODE, (t) => `${t}# mine\n`); return { private: true, visibility: 'private' }; } }) });
  assert.deepEqual(codes(r), ['changed']); assert.match(read(d, CODE), /# mine/); assert.match(read(d, STEPS), /^files: /m);
});

test('T285: files that could not be put back are named in the language of the person', () => {
  const fault = new NotPutBack([CODE], new Error('disk full')), r = { state: 'refused', problems: [{ code: 'notPutBack', items: [CODE] }], fault };
  for (const [lang, words] of [['cs', /nevrátili/], ['en', /could not be put back/], ['de', /zurückgesetzt/]]) { const [line] = blocksLines(r, lang); assert.match(line, words); assert.ok(line.includes('disk full') && line.includes(CODE)); }
});
