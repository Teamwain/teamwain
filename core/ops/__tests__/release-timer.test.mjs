// Parity port of upstream scripts/release/__tests__/release-timer-server.test.mjs @ 8de3c40 (TRAIN-TIMER-1): the server timer against a FAKE GitHub (an injected `fetch`, no socket, no network).
// The test titles are the upstream ones. The tests that run install.sh live in timer-install.test.mjs, the notify-failure ones in notify-failure.test.mjs, the template ones in core/init/__tests__/server-timer.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SECRET, dir, dispatch, posts, reset, state } from './timer-helper.mjs';

const WIN = process.platform === 'win32';

test('dispatch: hodinový slot se dispatchne, i když běží nebo čeká nasazení funkcí nebo hosting (#1774)', async () => {
  for (const wf of ['teamwain-deploy-functions.yml', 'teamwain-deploy-hosting.yml']) {
    for (const status of ['in_progress', 'queued']) {
      reset({ runsByWorkflow: { [wf]: [{ id: 99, status, conclusion: null, display_title: 'x source=timer', created_at: '2026-10-09T10:00:05Z' }] } });
      const r = await dispatch(['captain'], { TEAMWAIN_RELEASE_NOW: '2026-10-09T10:30:05Z' });
      assert.equal(posts().length, 1, `${wf} ${status}`);
      assert.doesNotMatch(r.stdout, /hourly captain was skipped/);
    }
  }
});

test('hourly slot waits for the window and for the merge of workflow PRs (HOURLY_BLOCKERS)', async () => {
  for (const wf of ['teamwain-window.yml', 'teamwain-ship-workflows.yml']) {
    reset({ runsByWorkflow: { [wf]: [{ id: 7, status: 'queued', conclusion: null, display_title: 'x', created_at: '2026-10-09T10:00:05Z' }] } });
    const r = await dispatch(['captain'], { TEAMWAIN_RELEASE_NOW: '2026-10-09T10:30:05Z' });
    assert.equal(r.code, 0);
    assert.equal(posts().length, 0, wf);
    assert.match(r.stdout, /hourly captain was skipped/);
  }
});

test('204 → exit 0, správná URL, hlavička a tělo (ref=master, dry_run=false, source=timer)', async () => {
  reset();
  const r = await dispatch(['captain']);
  assert.equal(r.code, 0);
  assert.equal(posts().length, 1);
  assert.equal(posts()[0].url, '/repos/acme/demo/actions/workflows/teamwain-captain.yml/dispatches');
  assert.equal(posts()[0].auth, `Bearer ${SECRET}`);
  assert.deepEqual(posts()[0].body, { ref: 'main', inputs: { dry_run: 'false', source: 'timer' } });
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET));
});

test('window → release-window.yml', async () => {
  reset();
  const r = await dispatch(['window'], { TEAMWAIN_RELEASE_NOW: '2026-10-09T10:00:05Z' });
  assert.equal(r.code, 0);
  assert.match(posts()[0].url, /\/workflows\/teamwain-window\.yml\/dispatches$/);
});

test('403 → exit ≠ 0, chyba s HTTP 403 v stderr, token se nevypíše', async () => {
  reset({ dispatchStatus: 403 });
  const r = await dispatch(['captain']);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /HTTP 403/);
  assert.match(r.stderr, /Resource not accessible/);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET));
});

test('jiný než 204 (404, 422, 500) → exit ≠ 0', async () => {
  for (const status of [200, 404, 422, 500]) {
    reset({ dispatchStatus: status });
    assert.notEqual((await dispatch(['captain'])).code, 0, `HTTP ${status}`);
  }
});

test('idempotence: stejné okno už běží / čeká → žádný POST, exit 0', async () => {
  for (const status of ['in_progress', 'queued']) {
    reset({ runs: [{ id: 42, status, conclusion: null, created_at: '2026-10-09T09:30:01Z', display_title: 'Captain (live, source=schedule)' }] });
    const r = await dispatch(['captain']);
    assert.equal(r.code, 0);
    assert.equal(posts().length, 0, status);
    assert.match(r.stdout, /nothing is started/);
  }
});

test('jiné okno / dokončený běh → dispatch proběhne', async () => {
  reset({ runs: [{ id: 1, status: 'in_progress', created_at: '2026-10-09T17:30:01Z' }, { id: 2, status: 'completed', conclusion: 'success', created_at: '2026-10-09T09:30:01Z' }] });
  assert.equal((await dispatch(['captain'])).code, 0);
  assert.equal(posts().length, 1);
});

test('výpis běhů selže (500) → dispatch proběhne i tak (guard a fronta release-train jsou druhá pojistka)', async () => {
  reset({ runsStatus: 500 });
  const r = await dispatch(['captain']);
  assert.equal(r.code, 0);
  assert.equal(posts().length, 1);
  assert.match(r.stderr, /the check of running runs failed/);
});

test('--test: dry_run=true, source=manual, bez kontroly běhů', async () => {
  reset({ runs: [{ id: 42, status: 'in_progress', created_at: '2026-10-09T09:30:01Z' }] });
  const r = await dispatch(['captain', '--test']);
  assert.equal(r.code, 0);
  assert.deepEqual(posts()[0].body.inputs, { dry_run: 'true', source: 'manual' });
  assert.equal(state.calls.filter((c) => c.method === 'GET').length, 0);
});

test('--print: nic neodešle a nepotřebuje token', async () => {
  reset();
  const r = await dispatch(['window', '--print'], { TEAMWAIN_RELEASE_TOKEN_FILE: join(dir, 'neexistuje') });
  assert.equal(r.code, 0);
  assert.equal(state.calls.length, 0);
  assert.match(r.stdout, /teamwain-window\.yml\/dispatches/);
});

test('token: práva širší než 600 → exit 2, nic se neodešle (jen POSIX)', { skip: WIN && 'win32: no POSIX file modes' }, async () => {
  reset();
  const loose = join(dir, 'loose'); writeFileSync(loose, SECRET); chmodSync(loose, 0o644);
  const r = await dispatch(['captain'], { TEAMWAIN_RELEASE_TOKEN_FILE: loose });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /must be 600/);
  assert.doesNotMatch(r.stderr, new RegExp(SECRET));
  assert.equal(state.calls.length, 0);
});

test('token: chybějící a prázdný soubor → exit 2, nic se neodešle', async () => {
  reset();
  const empty = join(dir, 'empty'); writeFileSync(empty, '\n'); chmodSync(empty, 0o600);
  for (const f of [join(dir, 'chybi'), empty]) {
    const r = await dispatch(['captain'], { TEAMWAIN_RELEASE_TOKEN_FILE: f });
    assert.equal(r.code, 2, f);
    assert.doesNotMatch(r.stderr, new RegExp(SECRET));
  }
  assert.equal(state.calls.length, 0);
});

test('dispatch.mjs časovače assume_ready nikdy neposílá (ostře ani --test)', async () => {
  reset();
  for (const args of [['captain'], ['window'], ['captain', '--test'], ['captain', '--print']]) {
    const r = await dispatch(args);
    assert.equal(r.code, 0, args.join(' '));
    assert.doesNotMatch(r.stdout, /assume_ready/);
  }
  for (const c of posts()) assert.equal('assume_ready' in c.body.inputs, false);
  for (const f of ['release-timer.mjs', 'release-timer-event.mjs', 'release-timer-api.mjs']) {
    assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''), /assume_ready/);
  }
});

test('neznámý argument → exit 2; síť nedostupná → exit 1', async () => {
  reset();
  assert.equal((await dispatch(['nic'])).code, 2);
  assert.equal((await dispatch([])).code, 2);
  const down = async () => { throw new Error('connect ECONNREFUSED'); };
  assert.equal((await dispatch(['captain'], {}, { fetchImpl: down })).code, 1);
});

test('captain-event: a read error is "nothing" (fail closed), no POST', async () => {
  reset({ runsStatus: 500 });
  const r = await dispatch(['captain-event'], { TEAMWAIN_RELEASE_NOW: '2026-10-09T10:15:05Z' });
  assert.equal(r.code, 0);
  assert.equal(posts().length, 0);
  assert.match(r.stdout, /captain on event — nothing \(reading GitHub failed/);
});

test('captain-event: with nothing to merge only a journal line, no POST', async () => {
  reset();
  const r = await dispatch(['captain-event'], { TEAMWAIN_RELEASE_NOW: '2026-10-09T10:15:05Z' });
  assert.equal(r.code, 0);
  assert.equal(posts().length, 0);
  assert.match(r.stdout, /captain on event — nothing/);
});

test('the unsent-request description is the one of core/approval/b-approval.mjs (the timer snapshot does not load it)', async () => {
  const { UNSENT_DESCRIPTION } = await import('#core/approval/b-approval.mjs');
  const mine = await import('../release-timer-config.mjs');
  assert.equal(mine.UNSENT_DESCRIPTION, UNSENT_DESCRIPTION);
});
