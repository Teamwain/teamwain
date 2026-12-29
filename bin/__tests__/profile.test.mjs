// T14k (#325): `teamwain profile set | advise` (fake client, no network).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../teamwain.mjs';
import { fakeRepo } from '#core/profiles/__tests__/fake-repo.mjs';

function project() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-profile-')));
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', language: 'en' }, trust: { actors: ['acme-owner'] } }));
  return dir;
}
const go = (args, dir, gh) => run(['profile', ...args, '--dir', dir], { env: { GH_TOKEN: 'x' }, gh });

describe('teamwain profile', () => {
  test('set --dry-run prints the plan and calls nothing', async () => {
    const gh = fakeRepo();
    const r = await go(['set', 'expo', '--dry-run'], project(), gh);
    assert.equal(r.code, 0);
    assert.match(r.lines.join('\n'), /Expo/);
    assert.equal(gh.calls.length, 0);
  });
  test('set --dry-run --json is valid JSON of the plan', async () => {
    const r = await go(['set', 'web-auth', '--dry-run', '--json'], project(), fakeRepo());
    assert.equal(JSON.parse(r.lines.join('\n')).to, 'web-auth');
  });
  test('set opens the draft PR (exit 0) and a second run finds it', async () => {
    const gh = fakeRepo();
    const r = await go(['set', 'web-auth'], project(), gh);
    assert.equal(r.code, 0);
    assert.match(r.lines.join('\n'), /https:\/\/example\/pr\/7/);
    assert.equal(gh.state.pr.draft, true);
    const again = await go(['set', 'web-auth'], project(), fakeRepo({ open: [{ html_url: 'https://example/pr/7', number: 7 }] }));
    assert.equal(again.code, 0);
  });
  test('the current profile = exit 0, nothing written', async () => {
    const gh = fakeRepo();
    const r = await go(['set', 'web-pwa'], project(), gh);
    assert.equal(r.code, 0);
    assert.equal(gh.state.put, null);
  });
  test('bad usage: unknown ID, missing ID, unknown sub-command, bad issue number = exit 2', async () => {
    const dir = project();
    for (const args of [['set', 'cobol'], ['set'], ['nope', 'x'], ['advise', 'abc'], ['set', 'expo', '--bogus']]) {
      assert.equal((await go(args, dir, fakeRepo())).code, 2, args.join(' '));
    }
  });
  test('without a token: exit 3 with an instruction', async () => {
    const r = await run(['profile', 'set', 'expo', '--dir', project()], { env: {} });
    assert.equal(r.code, 3);
    assert.match(r.lines.join('\n'), /GH_TOKEN/);
  });
  test('GitHub refusal: exit 1, no token in the output', async () => {
    const r = await go(['set', 'expo'], project(), fakeRepo({ failOn: 'POST /repos/acme/demo/git/refs' }));
    assert.equal(r.code, 1);
    assert.ok(!r.lines.join('\n').includes('ghp_abcdef123'));
  });
  test('help lists the command', async () => {
    const r = await run([], {});
    assert.match(r.lines.join('\n'), /teamwain profile set/);
  });
});
