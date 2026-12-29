// T31a (#645): the update as ONE pull request with the whole migrate + sync (core/update/sync-pr.mjs) against a FAKE GitHub client.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { MAX_FILES } from '../constants.mjs';
import { openUpdatePr } from '../pr.mjs';
import { SyncRefused, openSyncPr, parseSyncResult, planSyncOps, syncPrBody } from '../sync-pr.mjs';
import { resetMissing, missingKeys, t } from '#core/i18n/index.mjs';

const TAG = 'v0.3.0';
const UP = 'teamwain/teamwain';
const wf = (ref, extra = '') => `jobs:\n  a:\n    uses: ${UP}/.github/workflows/teamwain-lib-help.yml@${ref}\n${extra}`;
const release = { tag: TAG, url: `https://github.com/${UP}/releases/tag/${TAG}`, body: '## Pro uživatele\nNovinky.\n' };
const result = (over = {}) => ({ version: 1, tag: TAG, changes: [], conflicts: [], ...over });
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

const blob = (text) => createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');
const fail = (status) => { const e = new Error(`HTTP ${status}`); e.status = status; throw e; };

/** `compare` = what the branch already holds (`undefined` with an existing branch = the compare call fails); the fake adds the writes of the run to it. */
function fakeGh({ existing = [], files = {}, failOn, branchExists = false, compare, comments = [], meanwhile = [] } = {}) {
  const calls = [];
  const written = () => calls.filter((c) => c.method === 'PUT' || c.method === 'DELETE').map((c) => ({ filename: decodeURIComponent(c.path.split('/contents/')[1]), ...(c.method === 'DELETE' ? { status: 'removed' } : { status: 'added', sha: blob(Buffer.from(c.body.content, 'base64').toString('utf8')) }) }));
  const call = async (method, path, body) => {
    calls.push({ method, path, body });
    if (failOn?.(method, path)) { const e = new Error(`${method} ${path} → HTTP 500: boom`); e.status = 500; throw e; }
    if (method === 'GET' && path.includes('/pulls?')) return existing.map((pr) => ({ state: 'open', ...pr }));
    if (method === 'GET' && path.endsWith('/git/ref/heads/main')) return { object: { sha: 'abc' } };
    if (method === 'GET' && path.includes('/git/ref/heads/teamwain/')) return { object: { sha: 'branchsha' } };
    if (method === 'POST' && path.endsWith('/git/refs')) return branchExists ? fail(422) : {};
    if (method === 'GET' && path.includes('/compare/')) {
      if (!compare && (branchExists || existing.length)) return fail(404);
      const before = compare ?? { ahead_by: 0, behind_by: 0, files: [] };
      if (!Array.isArray(before.files)) return before;
      const added = [...written(), ...(written().length ? meanwhile : [])];
      return { ...before, ahead_by: before.ahead_by + added.length, files: [...before.files, ...added] };
    }
    if (method === 'GET' && path.includes('/contents/')) { const p = decodeURIComponent(path.split('/contents/')[1].split('?')[0]); return files[p] ? { sha: files[p] } : fail(404); }
    if (method === 'GET' && path.includes('/comments')) return comments;
    if (method === 'POST' && path.endsWith('/comments')) return {};
    if (method === 'PUT' || method === 'DELETE') return {};
    if (method === 'POST' && path.endsWith('/pulls')) return { number: 9 };
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { call, calls, put: (p) => calls.find((c) => c.method === 'PUT' && c.path.includes(`/contents/${p}`)), pr: () => calls.find((c) => c.method === 'POST' && c.path.endsWith('/pulls')) };
}
const open = (r, over = {}) => openSyncPr({ gh: over.gh, repo: 'acme/demo', base: 'main', result: r, release, current: over.current ?? 'v0.2.0', lang: 'cs' });

describe('what is committed', () => {
  test('a new file -> create (no sha); a changed one -> update with the sha of the branch; the PR is ready, nothing is merged', async () => {
    const gh = fakeGh({ files: { '.github/workflows/old.yml': 'sha1' } });
    const r = await open(result({ changes: [{ path: '.github/workflows/new.yml', status: 'added', text: 'n\n' }, { path: '.github/workflows/old.yml', status: 'modified', text: 'o\n' }] }), { gh });
    assert.deepEqual(r, { action: 'created', number: 9, draft: false });
    assert.equal(gh.put('.github/workflows/new.yml').body.sha, undefined);
    assert.equal(gh.put('.github/workflows/new.yml').body.branch, 'teamwain/update-v0.3.0');
    assert.equal(gh.put('.github/workflows/old.yml').body.sha, 'sha1');
    assert.equal(gh.put('.github/workflows/old.yml').body.content, b64('o\n'));
    assert.equal(gh.pr().body.draft, false);
    assert.ok(gh.pr().body.body.includes('Novinky.'));
    assert.ok(!gh.calls.some((c) => /merge/.test(c.path)));
  });
  test('a rename made by migrate = create the new path + delete the old one', async () => {
    const gh = fakeGh({ files: { '.github/workflows/legacy-x.yml': 'old1' } });
    await open(result({ changes: [{ path: '.github/workflows/teamwain-x.yml', status: 'added', text: 'x\n' }, { path: '.github/workflows/legacy-x.yml', status: 'deleted' }] }), { gh });
    assert.ok(gh.put('.github/workflows/teamwain-x.yml'));
    const del = gh.calls.find((c) => c.method === 'DELETE');
    assert.equal(del.body.sha, 'old1');
    assert.match(del.path, /legacy-x\.yml$/);
  });
  test('a file the user changed (conflict) inside the same major version: ONLY the pins change, the user text stays; the body says so', async () => {
    const user = wf('v0.2.0', '# my own change\n');
    const gh = fakeGh({ files: { '.github/workflows/help.yml': 's' } });
    await open(result({ conflicts: [{ path: '.github/workflows/help.yml', text: user, diff: '-a\n+b' }] }), { gh });
    assert.equal(gh.put('.github/workflows/help.yml').body.content, b64(wf(TAG, '# my own change\n')));
    assert.equal(gh.pr().body.draft, false);
    assert.match(gh.pr().body.body, /jste si upravili, nechal jsem vaši verzi a změnil jen číslo verze/);
    assert.match(gh.pr().body.body, /<details>[\s\S]*```diff\n-a\n\+b\n```/);
  });
  test('across a major version: a draft PR WITHOUT the conflict files', async () => {
    const gh2 = fakeGh();
    const r2 = await openSyncPr({ gh: gh2, repo: 'acme/demo', base: 'main', result: result({ tag: 'v1.0.0', changes: [{ path: 'a.yml', status: 'added', text: 'a' }], conflicts: [{ path: '.github/workflows/help.yml', text: wf('v0.9.0'), diff: '' }] }), release: { ...release, tag: 'v1.0.0' }, current: 'v0.9.0', lang: 'en' });
    assert.equal(r2.draft, true);
    assert.equal(gh2.pr().body.draft, true);
    assert.equal(gh2.calls.filter((c) => c.method === 'PUT').length, 1);
    assert.ok(!gh2.put('.github/workflows/help.yml'));
  });
  test('more files than MAX_FILES -> an error (the caller falls back to the issue); nothing is written', async () => {
    const gh = fakeGh();
    const changes = Array.from({ length: MAX_FILES + 1 }, (_, i) => ({ path: `f${i}.yml`, status: 'added', text: 'x' }));
    await assert.rejects(open(result({ changes }), { gh }), (e) => e instanceof SyncRefused && e.key === 'whyTooMany' && e.params.max === MAX_FILES);
    assert.deepEqual(gh.calls.filter((c) => c.method !== 'GET'), []);
  });
  test('own files with an outdated pin (not synced, not in conflict) get the new pins; the rest of their text is unchanged', async () => {
    const own = `# my own workflow\n${wf('v0.2.0', 'name: mine\n')}`;
    const gh = fakeGh({ files: { '.github/workflows/foo.yml': 's' } });
    const r = result({ changes: [{ path: 'a.yml', status: 'added', text: 'a' }] });
    await openSyncPr({ gh, repo: 'acme/demo', base: 'main', result: r, release, current: 'v0.2.0', lang: 'en', pinFiles: [{ path: '.github/workflows/foo.yml', text: own }, { path: 'a.yml', text: wf('v0.2.0') }] });
    assert.equal(gh.put('.github/workflows/foo.yml').body.content, b64(own.replace('@v0.2.0', `@${TAG}`)));
    assert.equal(gh.calls.filter((c) => c.method === 'PUT' && c.path.endsWith('/contents/a.yml')).length, 1, 'a synced file is not rewritten again');
  });
  test('an API error is thrown (the caller falls back to the issue)', async () => {
    const gh = fakeGh({ failOn: (m) => m === 'PUT' });
    await assert.rejects(open(result({ changes: [{ path: 'a.yml', status: 'added', text: 'a' }] }), { gh }), /HTTP 500/);
  });
});

describe('a branch or PR that already exists (#753)', () => {
  const sha = blob;
  const file = (filename, text, status = 'added') => ({ filename, status, sha: sha(text) });
  const diff = (files, over = {}) => ({ ahead_by: files.length, behind_by: 0, files, ...over });
  const two = result({ changes: [{ path: 'a.yml', status: 'added', text: 'a\n' }, { path: 'b.yml', status: 'added', text: 'ž\n' }] });
  const writes = (gh) => gh.calls.filter((c) => c.method !== 'GET' && !c.path.endsWith('/git/refs'));
  const refused = (key) => (e) => e instanceof SyncRefused && e.key === key;
  const own = (over = {}) => ({ number: 4, head: { repo: { full_name: 'Acme/Demo' } }, base: { ref: 'main' }, ...over });

  test('the blob sha is the one git computes', () => assert.equal(sha('hello\n'), 'ce013625030ba8dba906f756967f9e9ca394464a'));
  test('an interrupted own attempt: only the missing files are written, then the PR', async () => {
    const gh = fakeGh({ branchExists: true, compare: diff([file('a.yml', 'a\n')]) });
    assert.equal((await open(two, { gh })).action, 'created');
    assert.deepEqual(writes(gh).filter((c) => c.method === 'PUT').map((c) => c.path.split('/contents/')[1]), ['b.yml']);
  });
  test('the branch was created but nothing written yet, or everything written but no PR: goes on', async () => {
    for (const compare of [diff([]), diff([file('a.yml', 'a\n'), file('b.yml', 'ž\n')])]) assert.equal((await open(two, { gh: fakeGh({ branchExists: true, compare }) })).action, 'created');
  });
  test('an interrupted rename (the compare API calls it `renamed`) goes on', async () => {
    const gh = fakeGh({ branchExists: true, compare: { ahead_by: 2, behind_by: 0, files: [{ ...file('new.yml', 'x', 'renamed'), previous_filename: 'old.yml' }] } });
    await open(result({ changes: [{ path: 'new.yml', status: 'added', text: 'x' }, { path: 'old.yml', status: 'deleted' }] }), { gh });
    assert.deepEqual(writes(gh).map((c) => c.method), ['POST']);
  });
  test('anything else in the branch or a moved base: refused, nothing written', async () => {
    const cases = {
      'foreign file': diff([file('evil.yml', 'x')]),
      'other content': diff([file('a.yml', 'evil')]),
      'foreign delete': diff([{ filename: 'a.yml', status: 'removed' }]),
      'mode change': diff([file('a.yml', 'a\n', 'changed')]),
      'commit taken back': diff([], { ahead_by: 2 }),
      'base moved': diff([], { behind_by: 1 }),
    };
    for (const [name, compare] of Object.entries(cases)) {
      const gh = fakeGh({ branchExists: true, compare });
      await assert.rejects(open(two, { gh }), refused('whyBranch'), name);
      assert.deepEqual(writes(gh), [], name);
    }
  });
  test('an unreadable compare is an ordinary error (nothing said about the content), nothing written', async () => {
    for (const compare of [{}, undefined]) {
      const gh = fakeGh({ branchExists: true, compare });
      await assert.rejects(open(two, { gh }), (e) => !(e instanceof SyncRefused));
      assert.deepEqual(writes(gh), []);
    }
  });
  test('the branch is judged by the SHA of its ref, never by its short name (a tag of the same name would win)', async () => {
    const gh = fakeGh({ branchExists: true, compare: diff([file('a.yml', 'a\n')]) });
    await open(two, { gh });
    const compared = gh.calls.filter((c) => c.path.includes('/compare/')).map((c) => c.path.split('/compare/')[1]);
    assert.deepEqual(compared, ['abc...branchsha', 'abc...branchsha']);
  });
  test('something pushed (or the branch re-created) while the files were being written -> no PR', async () => {
    for (const meanwhile of [[file('evil.yml', 'x')], [{ filename: 'a.yml', status: 'removed' }]]) {
      const gh = fakeGh({ meanwhile });
      await assert.rejects(open(two, { gh }), refused('whyBranch'));
      assert.equal(gh.pr(), undefined);
    }
    // re-created from the base: the files written first are gone
    const gh = fakeGh();
    const call = async (method, path, body) => (path.includes('/compare/') ? diff([file('b.yml', 'ž\n')]) : gh.call(method, path, body));
    await assert.rejects(open(two, { gh: { call } }), refused('whyBranch'));
    assert.equal(gh.pr(), undefined);
  });
  const full = diff([file('a.yml', 'a\n'), file('b.yml', 'ž\n')]);
  const posted = (gh) => gh.calls.filter((c) => c.method !== 'GET');
  test('an open PR of this repository with exactly the planned content -> `exists`, no write', async () => {
    const gh = fakeGh({ existing: [own()], compare: { ...full, behind_by: 3 } });
    assert.deepEqual(await open(two, { gh }), { action: 'exists', number: 4 });
    assert.deepEqual(posted(gh), []);
  });
  test('an open PR that differs -> `exists` with one neutral note on it, no other write', async () => {
    const cases = {
      'only the pins (#753 a)': [own(), diff([file('.github/workflows/help.yml', 'pins', 'modified')])],
      'base moved, the plan changed (#753 b)': [own(), diff([file('a.yml', 'a\n')], { behind_by: 2 })],
      'a fix added by hand (#753 c)': [own(), diff([...full.files, file('fix.yml', 'x')], { ahead_by: 3 })],
      fork: [own({ head: { repo: { full_name: 'mallory/demo' } } }), full], 'deleted fork': [own({ head: { repo: null } }), full], 'other base': [own({ base: { ref: 'dev' } }), full],
    };
    for (const [name, [pr, compare]] of Object.entries(cases)) {
      const gh = fakeGh({ existing: [pr], compare });
      assert.deepEqual(await open(two, { gh }), { action: 'exists', number: 4, differs: true }, name);
      assert.deepEqual(posted(gh).map((c) => c.path), ['/repos/acme/demo/issues/4/comments'], name);
      assert.ok(posted(gh)[0].body.body.includes(t('update.syncPrDiffers', {}, 'cs')), name);
    }
  });
  test('the note is not repeated; only a marker written by someone of the repository counts', async () => {
    const note = (author_association) => [{ author_association, body: '<!-- teamwain-update-check v1 -->\nx' }];
    for (const [who, count] of [['OWNER', 0], ['NONE', 1]]) {
      const gh = fakeGh({ existing: [own()], compare: diff([]), comments: note(who) });
      await open(two, { gh });
      assert.equal(posted(gh).length, count, who);
    }
  });
  test('an open PR and an outage (compare or ref fails) -> `exists`, no note: a good PR is not called wrong', async () => {
    for (const part of ['/compare/', '/git/ref/']) {
      const gh = fakeGh({ existing: [own()], compare: full, failOn: (m, p) => p.includes(part) });
      assert.deepEqual(await open(two, { gh }), { action: 'exists', number: 4 }, part);
      assert.deepEqual(posted(gh), [], part);
    }
  });
  test('the texts exist in en / cs / de; the refusal fits into the fallback issue; the note does not ask to close or delete', () => {
    resetMissing();
    for (const lang of ['en', 'cs', 'de']) {
      const text = t('update.whyBranch', { branch: 'teamwain/update-v10.10.10' }, lang);
      assert.ok(text.includes('teamwain/update-v10.10.10') && text.includes('Run workflow') && text.length <= 300, lang);
      assert.doesNotMatch(t('update.syncPrDiffers', {}, lang), /Zavři|Smaž|Close|Delete|Schließe|Lösche|branch|větev/i, lang);
    }
    assert.deepEqual(missingKeys(), []);
  });
});

describe('changes the base already holds, and a merge commit from the base (#766)', () => {
  const file = (filename, text) => ({ filename, status: 'added', sha: blob(text) });
  const two = result({ changes: [{ path: 'a.yml', status: 'added', text: 'a\n' }, { path: 'b.yml', status: 'added', text: 'b\n' }, { path: 'gone.yml', status: 'deleted' }] });
  const puts = (gh) => gh.calls.filter((c) => c.method === 'PUT' || c.method === 'DELETE').map((c) => c.path.split('/contents/')[1]);

  test('they are neither written nor expected in the comparison; the PR lists only the rest', async () => {
    const gh = fakeGh({ files: { 'a.yml': blob('a\n') } });
    assert.equal((await open(two, { gh })).action, 'created');
    assert.deepEqual(puts(gh), ['b.yml']);
    assert.ok(!gh.pr().body.body.includes('`a.yml`') && !gh.pr().body.body.includes('`gone.yml`'));
  });
  test('nothing left -> "nothing to change": no branch, no PR', async () => {
    const gh = fakeGh({ files: { 'a.yml': blob('a\n'), 'b.yml': blob('b\n') } });
    await assert.rejects(open(two, { gh }), /nothing to change/);
    assert.deepEqual(gh.calls.filter((c) => c.method !== 'GET'), []);
  });
  test('an open PR: a change that reached the base meanwhile is no difference, whether the comparison still shows it or not', async () => {
    for (const files of [[file('b.yml', 'b\n')], [file('a.yml', 'a\n'), file('b.yml', 'b\n')]]) {
      const gh = fakeGh({ existing: [{ number: 4, head: { repo: { full_name: 'acme/demo' } }, base: { ref: 'main' } }], files: { 'a.yml': blob('a\n') }, compare: { ahead_by: 2, behind_by: 1, files } });
      assert.deepEqual(await open(two, { gh }), { action: 'exists', number: 4 });
    }
  });
  test('"Update branch" adds a merge commit to the open PR: no note; the same count before writing into a branch is refused', async () => {
    const compare = { ahead_by: 4, behind_by: 0, files: [file('a.yml', 'a\n'), file('b.yml', 'b\n')] };
    const gh = fakeGh({ existing: [{ number: 4, head: { repo: { full_name: 'acme/demo' } }, base: { ref: 'main' } }], compare });
    assert.deepEqual(await open(two, { gh }), { action: 'exists', number: 4 });
    assert.deepEqual(gh.calls.filter((c) => c.method !== 'GET'), []);
    await assert.rejects(open(two, { gh: fakeGh({ branchExists: true, compare }) }), (e) => e instanceof SyncRefused && e.key === 'whyBranch');
  });
});

describe('the pins-only PR follows the same rules (#766)', () => {
  const PATH = '.github/workflows/help.yml';
  const next = wf(TAG, '# keep\n');
  const pins = (gh) => openUpdatePr({ gh, repo: 'acme/demo', base: 'main', files: [{ name: 'help.yml', text: wf('v0.1.0', '# keep\n') }], release, lang: 'cs' });
  const repoFake = (over = {}) => fakeGh({ files: { [PATH]: 'blob1' }, ...over });
  const compare = (files, over = {}) => ({ ahead_by: files.length, behind_by: 0, files, ...over });
  const changed = (filename, text) => ({ filename, status: 'modified', sha: blob(text) });
  const posted = (gh) => gh.calls.filter((c) => c.method !== 'GET');
  const own = { number: 3, head: { repo: { full_name: 'acme/demo' } }, base: { ref: 'main' } };

  test('a new branch: ONLY the pins change, a PR with the changelog; nothing is merged', async () => {
    const gh = repoFake();
    assert.deepEqual(await pins(gh), { action: 'created', number: 9 });
    assert.equal(gh.put(PATH).body.branch, 'teamwain/update-v0.3.0');
    assert.equal(gh.put(PATH).body.sha, 'blob1');
    assert.equal(gh.put(PATH).body.content, b64(next));
    assert.ok(gh.pr().body.body.includes('Novinky.'));
    assert.ok(!gh.calls.some((c) => /merge/.test(c.path)));
  });
  test('a branch with a foreign commit: nothing is written and no PR is opened', async () => {
    for (const files of [[changed('evil.yml', 'x')], [changed(PATH, 'evil')]]) {
      const gh = repoFake({ branchExists: true, compare: compare(files) });
      await assert.rejects(pins(gh), (e) => e instanceof SyncRefused && e.key === 'whyBranch');
      assert.deepEqual(posted(gh).filter((c) => !c.path.endsWith('/git/refs')), []);
    }
  });
  test('an own interrupted attempt goes on to the PR', async () => {
    for (const files of [[], [changed(PATH, next)]]) {
      const gh = repoFake({ branchExists: true, compare: compare(files) });
      assert.equal((await pins(gh)).action, 'created');
      assert.equal(gh.calls.filter((c) => c.method === 'PUT').length, files.length ? 0 : 1);
    }
  });
  test('an open PR: the planned content -> `exists`; foreign content -> `exists` and one note', async () => {
    const good = repoFake({ existing: [own], compare: compare([changed(PATH, next)]) });
    assert.deepEqual(await pins(good), { action: 'exists', number: 3 });
    assert.deepEqual(posted(good), []);
    const bad = repoFake({ existing: [own], compare: compare([changed('evil.yml', 'x')]) });
    assert.deepEqual(await pins(bad), { action: 'exists', number: 3, differs: true });
    assert.deepEqual(posted(bad).map((c) => c.path), ['/repos/acme/demo/issues/3/comments']);
  });
  test('a failed read: no advice to delete anything, nothing written', async () => {
    for (const part of ['/compare/', '/contents/', '/git/ref/']) {
      const gh = repoFake({ branchExists: true, compare: compare([]), failOn: (m, p) => m === 'GET' && p.includes(part) });
      await assert.rejects(pins(gh), (e) => !(e instanceof SyncRefused), part);
      assert.deepEqual(gh.calls.filter((c) => c.method === 'PUT'), [], part);
      const withPr = repoFake({ existing: [own], compare: compare([]), failOn: (m, p) => m === 'GET' && p.includes(part) });
      assert.deepEqual(await pins(withPr), { action: 'exists', number: 3 }, part);
      assert.deepEqual(posted(withPr), [], part);
    }
  });
  test('the pin already in the base -> nothing to change; a file the base no longer has is not created again', async () => {
    for (const [files, re] of [[{ [PATH]: blob(next) }, /nothing to change/], [{}, /no longer in the base/]]) {
      const gh = fakeGh({ files });
      await assert.rejects(pins(gh), re);
      assert.deepEqual(posted(gh), []);
    }
  });
});

describe('the JSON is data', () => {
  test('only a well-formed list for THIS tag passes; bad paths, big files and other releases are refused', () => {
    assert.ok(parseSyncResult(JSON.stringify(result()), TAG));
    for (const bad of [result({ tag: 'v9.9.9' }), result({ version: 2 }), result({ changes: [{ path: '../x', status: 'added', text: '' }] }), result({ changes: [{ path: '/etc/x', status: 'added', text: '' }] }),
      result({ changes: [{ path: '.git/config', status: 'added', text: '' }] }), result({ changes: [{ path: 'a b', status: 'added', text: '' }] }), result({ changes: [{ path: 'a', status: 'weird', text: '' }] }),
      result({ changes: [{ path: 'a', status: 'added', text: 'x'.repeat(200_001) }] }), result({ conflicts: [{ path: 'a', text: 5, diff: '' }] }), { version: 1, tag: TAG }]) {
      assert.throws(() => parseSyncResult(JSON.stringify(bad), TAG), undefined, JSON.stringify(bad).slice(0, 80));
    }
  });
  test('a refused path / a too big file is named (path + reason) for the issue; the texts exist in en / cs / de', () => {
    resetMissing();
    for (const [bad, key, path] of [[result({ changes: [{ path: 'Příliš žlutý.yml', status: 'added', text: '' }] }), 'whyPath', 'Příliš žlutý.yml'], [result({ conflicts: [{ path: '../x', text: null, diff: '' }] }), 'whyPath', '../x'],
      [result({ changes: [{ path: 'big.yml', status: 'added', text: 'x'.repeat(200_001) }] }), 'whyBig', 'big.yml']]) {
      assert.throws(() => parseSyncResult(bad, TAG), (e) => e instanceof SyncRefused && e.key === key && e.params.path === path);
      for (const lang of ['en', 'cs', 'de']) assert.ok(t(`update.${key}`, { path, max: 1, count: 1 }, lang).includes(path), `${key} ${lang}`);
    }
    assert.throws(() => parseSyncResult(result({ changes: [{ path: 'a`b\n@c y', status: 'added', text: '' }] }), TAG), (e) => e.params.path === 'ab@\u200bc y'); // untrusted name: no backtick, no newline, no @mention
    assert.deepEqual(missingKeys(), []);
  });
  test('a diff is cut; texts exist in en / cs / de; a backtick fence in the diff cannot break out of the block', () => {
    resetMissing();
    const r = parseSyncResult(result({ conflicts: [{ path: 'c.yml', text: null, diff: '+```\n+x' }] }), TAG);
    const plan = planSyncOps({ result: r, current: 'v0.2.0' });
    for (const lang of ['en', 'cs', 'de']) assert.ok(syncPrBody({ release, plan, result: r, lang }).includes('````diff'));
    assert.deepEqual(missingKeys(), []);
  });
});

describe('T24a review (#565): a sync PR moves the SHA pins of a mixed project too', () => {
  const [A, B] = ['a'.repeat(40), 'b'.repeat(40)];
  const text = `    uses: teamwain/teamwain/.github/workflows/teamwain-lib-help.yml@${A}\n`;
  test('own files and conflicts get the SHA of the release', () => {
    const result = { tag: 'v0.4.1', changes: [], conflicts: [{ path: '.github/workflows/c.yml', text, diff: '' }] };
    const { ops } = planSyncOps({ result, current: 'v0.4.0', latestSha: B, olderShas: new Set([A]), pinFiles: [{ path: '.github/workflows/o.yml', text }] });
    assert.equal(ops.length, 2);
    for (const o of ops) assert.ok(o.text.includes(`@${B} # v0.4.1`), o.text);
  });
});

test('T24a review (#565): openSyncPr hands the commit of the release to the pin rewrite', async () => {
  const [A, B] = ['a'.repeat(40), 'b'.repeat(40)];
  const path = '.github/workflows/o.yml';
  const gh = fakeGh({ files: { [path]: 'old' } });
  const text = `    uses: teamwain/teamwain/.github/workflows/teamwain-lib-help.yml@${A}\n`;
  await openSyncPr({ gh, repo: 'acme/demo', base: 'main', result: result({}), release: { ...release, sha: B, olderShas: new Set([A]) }, current: A, lang: 'en', pinFiles: [{ path, text }] });
  assert.ok(Buffer.from(gh.put(path).body.content, 'base64').toString().includes(`@${B} # ${release.tag}`));
});
