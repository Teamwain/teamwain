// Parity port of the CLI part of upstream night-claim.test.mjs (claim argument handling, --issues-json, release) against a fake GitHub.
// The routine-prompt content tests of that file belong to T2h. The `claim --night` decision cases live in parity-night-claim.test.mjs (same inputs, harness over pickNightClaim).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '#core/queue/bin/prompt-queue.mjs';
import { bodySha256 } from '#core/queue/night-claim.mjs';
import { NIGHT, nightBody as body, ready, review } from './parity-helpers.mjs';
import { queueProject, runCli } from './queue-cli-helpers.mjs';

const ROOT = queueProject();
async function run(argv, scenario) {
  // API mode reads /issues/N/comments: take them from `comments` of each issue.
  scenario.comments = Object.fromEntries(Object.entries(scenario.issues ?? {}).map(([n, i]) => [n, i.comments ?? []]));
  return runCli(main, ROOT, argv, scenario);
}
const writes = (fake) => fake.calls.filter((c) => c.method !== 'GET');

describe('claim --night: režimy a argumenty', () => {
  test('bez --night je chyba (rezervace existuje jen pro noc)', async () => {
    const r = await run(['claim', '--now', NIGHT], { issues: { 101: ready() } });
    assert.equal(r.code, 1);
    assert.match(r.out, /--night/);
  });

  test('--issues-json: rozhoduje se ze souboru, GitHub API se nevolá; --apply s ním nejde', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'noc-'));
    const file = join(dir, 'issues.json');
    const mk = (number, author_association) => ({ number, state: 'open', labels: ['prompt', 'prompt:pripraveno'], author_association, user: { login: 'acme-owner' }, body: body(), comments: [review(body())] });
    writeFileSync(file, JSON.stringify({ issues: [mk(5, 'OWNER'), mk(6, 'NONE')], dependencies: {} }));
    const out = [];
    assert.equal(await main(['claim', '--night', '--now', NIGHT, '--issues-json', file], { write: (s) => out.push(s), root: ROOT }), 0);
    assert.deepEqual(out, ['5']);
    const applied = [];
    assert.equal(await main(['claim', '--night', '--now', NIGHT, '--issues-json', file, '--apply'], { write: (s) => applied.push(s), root: ROOT }), 1);
    assert.match(applied.join('\n'), /--apply nejde s --issues-json/);
    assert.equal(await main(['claim', '--night', '--issues-json', join(dir, 'neni.json')], { write: () => {}, root: ROOT }), 1);
  });

  test('--issues-json: chybějící author_association → kandidát odmítnut (fail closed)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'noc-'));
    const file = join(dir, 'issues.json');
    writeFileSync(file, JSON.stringify({ issues: [{ number: 5, state: 'open', labels: ['prompt', 'prompt:pripraveno'], body: body() }] }));
    assert.equal(await main(['claim', '--night', '--now', NIGHT, '--issues-json', file], { write: () => {}, root: ROOT }), 2);
  });
});

describe('release', () => {
  const running = (labels = ['prompt', 'prompt:pripraveno', 'prompt:bezi', 'dalsi']) => ({ issues: { 100: ready({ labels }) } });

  test('s PR: pryč prompt:bezi i prompt:pripraveno, přibude prompt:review, ostatní štítky zůstanou', async () => {
    const scenario = running();
    const r = await run(['release', '100', '--apply'], scenario);
    assert.equal(r.code, 0);
    assert.deepEqual(scenario.issues[100].labels.sort(), ['dalsi', 'prompt', 'prompt:review']);
  });

  test('--no-pr: pryč prompt:bezi i prompt:pripraveno, přibude prompt:navrh (zadání znovu k Revizorovi, noc se neopakuje)', async () => {
    const scenario = running();
    const r = await run(['release', '100', '--no-pr', '--apply'], scenario);
    assert.equal(r.code, 0);
    assert.deepEqual(scenario.issues[100].labels.sort(), ['dalsi', 'prompt', 'prompt:navrh']);
  });

  test('bez --apply se nic nemění; issue bez prompt:bezi se odmítne', async () => {
    const dry = await run(['release', '100'], running());
    assert.equal(dry.code, 0);
    assert.deepEqual(writes(dry.fake), []);
    assert.match(dry.out, /nic se nemění/);
    const no = await run(['release', '100', '--apply'], running(['prompt', 'prompt:pripraveno']));
    assert.equal(no.code, 1);
    assert.deepEqual(writes(no.fake), []);
    assert.equal((await run(['release', 'abc'], running())).code, 1);
  });
});

describe('otisk textu pro Revizora zadání (CLI část)', () => {
  test('check --issue-json vypíše body-sha256 shodný s tím, který čte claim', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'noc-'));
    const file = join(dir, 'issue-100.json');
    const b = body();
    writeFileSync(file, JSON.stringify({ number: 100, body: b, labels: ['prompt'], state: 'open' }));
    const out = [];
    await main(['check', '100', '--issue-json', file], { write: (x) => out.push(x), root: ROOT });
    assert.equal(out.find((l) => l.startsWith('body-sha256: ')), `body-sha256: ${bodySha256(b)}`);
    assert.equal(bodySha256(b), bodySha256(b.replace(/\n/g, '\r\n')), 'CRLF z API se normalizuje');
    assert.notEqual(bodySha256(b), bodySha256(`${b}\n- doplněno`));
  });
});
