// T2i2: the sub-commands `chat-ok`, `approval require`, `touches-scope` — thin wrappers over core/. No network: the GitHub client and the adapters are injected.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { run } from '../teamwain.mjs';
import { ghCliClient } from '../commands/touches-scope.mjs';

const SHA = 'c94128409efebf5a34761845d2642a5c0d532b1e';
const REPO = 'acme/demo';

/** A project directory with the config, the approval tiers and the release-train data (empty). */
function project(extra = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-cmd-')));
  const files = {
    'teamwain.config.json': { schemaVersion: 1, project: { repo: REPO }, trust: { actors: ['acme-owner'] } },
    'deploy/approval-tiers.json': { A: { 'merge-pr': 'x' }, C: { pricing: 'x' } },
    'deploy/release-train.json': {},
    ...extra,
  };
  for (const [rel, data] of Object.entries(files)) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), JSON.stringify(data)); }
  return dir;
}

function fakeGh({ login = 'acme-owner', files = [], prBody = 'Refs #5', issues = { 5: '<!-- prompt-meta v1\ntouches: src/**\n-->' } } = {}) {
  const calls = [];
  return {
    calls,
    call: async (method, path, body) => {
      calls.push(`${method} ${path}`);
      if (method === 'GET' && path === '/pulls/9') return { number: 9, state: 'open', title: 'T', body: prBody, head: { sha: SHA, repo: { full_name: REPO } } };
      if (method === 'POST' && path === '/issues/9/comments') { calls.body = body.body; return { html_url: 'https://example/c', user: { login } }; }
      const m = /^\/issues\/(\d+)$/.exec(path);
      if (m && issues[m[1]] !== undefined) return { body: issues[m[1]] };
      throw Object.assign(new Error(`unexpected ${method} ${path}`), { status: 404 });
    },
    paginate: async (path) => { calls.push(`PAGINATE ${path}`); return files.map((filename) => ({ filename, status: 'modified' })); },
  };
}

describe('chat-ok', () => {
  test('writes the mark for the head Chat reviewed (full SHA from the API); exit 0', async () => {
    const dir = project();
    const gh = fakeGh();
    const r = await run(['chat-ok', '9', '--hlava', SHA.slice(0, 8), '--rozsah', 'src/a.mjs', '--dir', dir], { gh });
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(gh.calls.body.includes(`<!-- chat-ok:${SHA} -->`) && gh.calls.body.includes('<!-- scope-accepted:src/a.mjs -->'));
  });
  test('a wrong head writes nothing (exit 1); a dry run writes nothing (exit 0)', async () => {
    const dir = project();
    const gh = fakeGh();
    assert.equal((await run(['chat-ok', '9', '--hlava', 'deadbee', '--dir', dir], { gh })).code, 1);
    assert.equal((await run(['chat-ok', '9', '--hlava', SHA, '--dry-run', '--dir', dir], { gh })).code, 0);
    assert.ok(!gh.calls.some((c) => c.startsWith('POST')));
  });
  test('an author outside trust.actors → exit 2 (the comment is written, the Recenzent ignores it)', async () => {
    const dir = project();
    assert.equal((await run(['chat-ok', '9', '--hlava', SHA, '--dir', dir], { gh: fakeGh({ login: 'stranger' }) })).code, 2);
  });
  test('missing --hlava, a bad PR number, an unknown option → exit 1 with the usage', async () => {
    const dir = project();
    for (const args of [['9'], ['x', '--hlava', SHA], ['9', '--hlava', SHA, '--nope'], ['9', '10', '--hlava', SHA]]) {
      const r = await run(['chat-ok', ...args, '--dir', dir], { gh: fakeGh() });
      assert.equal(r.code, 1, args.join(' '));
      assert.match(r.lines.join('\n'), /teamwain chat-ok/);
    }
  });
  test('a token in an error message is redacted', async () => {
    const dir = project();
    const gh = { call: async () => { throw new Error('boom ghp_abcdefghijklmnop1234'); } };
    const r = await run(['chat-ok', '9', '--hlava', SHA, '--dir', dir], { gh });
    assert.equal(r.code, 1);
    assert.ok(!r.lines.join('\n').includes('ghp_abc'));
  });
});

describe('approval require', () => {
  const adapters = (verdict) => ({ approve: { kind: 'approve', name: 'fake', verify: async () => verdict, request: async () => ({ state: 'pending' }), denialMessage: (code, level, subject) => `denied ${code} ${level} ${subject}` } });
  test('level A needs no approval (exit 0); level C is owner only (exit 3)', async () => {
    const dir = project();
    assert.equal((await run(['approval', 'require', 'merge-pr', '--dir', dir], { adapters: adapters({ ok: false, code: 1 }) })).code, 0);
    assert.equal((await run(['approval', 'require', 'pricing', '--dir', dir], { adapters: adapters({ ok: true, code: 0 }) })).code, 3);
  });
  test('level B: the adapter decides — approved 0, denied 1', async () => {
    const dir = project();
    assert.equal((await run(['approval', 'require', 'iam-apply', '2026-12-09', '--dir', dir], { adapters: adapters({ ok: true, code: 0, message: 'consumed' }) })).code, 0);
    const denied = await run(['approval', 'require', 'iam-apply', '2026-12-09', '--dir', dir], { adapters: adapters({ ok: false, code: 1 }) });
    assert.equal(denied.code, 1);
    assert.match(denied.lines.join('\n'), /denied/);
  });
  test('anything but `require <step> [<target>]` is refused (no flag is a way around the approval)', async () => {
    const dir = project();
    for (const args of [['require'], ['require', 'x', 'y', 'z'], ['check', 'x'], ['require', 'x', '--force']]) {
      const r = await run(['approval', ...args, '--dir', dir], { adapters: adapters({ ok: true, code: 0 }) });
      assert.equal(r.code, 1, args.join(' '));
    }
  });
  test('missing tiers data → denied (fail closed), never approved', async () => {
    const dir = project({ 'deploy/approval-tiers.json': null });
    writeFileSync(join(dir, 'deploy', 'approval-tiers.json'), 'not json');
    assert.equal((await run(['approval', 'require', 'iam-apply', '--dir', dir], { adapters: adapters({ ok: true, code: 0 }) })).code, 1);
  });
});

describe('touches-scope', () => {
  test('inside touches → 0, outside → 1 with the files, no Refs → 2', async () => {
    const dir = project();
    const ok = await run(['touches-scope', '9', '--dir', dir], { gh: fakeGh({ files: ['src/a.mjs'] }) });
    assert.equal(ok.code, 0, ok.lines.join('\n'));
    const out = await run(['touches-scope', '9', '--dir', dir], { gh: fakeGh({ files: ['src/a.mjs', 'docs/x.md'] }) });
    assert.equal(out.code, 1);
    assert.ok(out.lines.some((l) => l.includes('docs/x.md')));
    assert.equal((await run(['touches-scope', '9', '--dir', dir], { gh: fakeGh({ prBody: 'no refs', files: ['a'] }) })).code, 2);
  });
  test('--json is one JSON line with the PR number; it never writes to GitHub', async () => {
    const dir = project();
    const gh = fakeGh({ files: ['src/a.mjs'] });
    const r = await run(['touches-scope', '9', '--json', '--dir', dir], { gh });
    assert.equal(JSON.parse(r.lines[0]).pr, 9);
    assert.equal(JSON.parse(r.lines[0]).status, 'ok');
    assert.ok(gh.calls.every((c) => !/^(POST|PUT|PATCH|DELETE)/.test(c)));
  });
  test('bad input → 2', async () => {
    const dir = project();
    for (const args of [[], ['x'], ['9', '--transport', 'ftp'], ['9', '--nope']]) assert.equal((await run(['touches-scope', ...args, '--dir', dir], { gh: fakeGh() })).code, 2, args.join(' '));
  });
  test('the gh transport is GET only and maps an HTTP status from stderr', async () => {
    const calls = [];
    const exec = (bin, args) => { calls.push([bin, ...args]); return JSON.stringify([{ filename: 'a' }]); };
    const cli = ghCliClient(REPO, exec);
    assert.deepEqual(await cli.paginate('/pulls/9/files'), [{ filename: 'a' }]);
    assert.deepEqual(calls[0], ['gh', 'api', `repos/${REPO}/pulls/9/files?per_page=100&page=1`]);
    await assert.rejects(() => cli.call('POST', '/x'), /read-only/);
    const failing = ghCliClient(REPO, () => { throw Object.assign(new Error('x'), { stderr: 'gh: Not Found (HTTP 404)' }); });
    await assert.rejects(() => failing.call('GET', '/x'), (e) => e.status === 404);
  });
});
