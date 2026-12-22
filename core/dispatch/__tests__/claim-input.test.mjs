// Parity port of upstream scripts/ops/__tests__/claim-input.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (claim-input -> claim --day, no network);
// adapted to the sample project (queueProject / ACTOR) and the day-window review comment of the queue tests.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildClaimInput } from '../bin/claim-input.mjs';
import { main } from '#core/queue/bin/prompt-queue.mjs';
import { review, SECTIONS } from '#core/queue/__tests__/parity-helpers.mjs';
import { ACTOR, queueProject } from '#core/queue/__tests__/queue-cli-helpers.mjs';

const SCRIPT = join(import.meta.dirname, '..', 'bin', 'claim-input.mjs');
const ROOT = queueProject();
const DAY = '2026-10-27T10:00:00Z';
const body = (meta = {}) => {
  const m = { label: 'DEN', model: 'sonnet', priority: '2', risk: 'B', touches: 'api/site/a.ts', budget: '60', ...meta };
  const head = Object.entries(m).map(([k, v]) => `${k}: ${v}`).join('\n');
  return [`<!-- prompt-meta v1\n${head}\n-->`, '', '# title', 'MODEL: Sonnet', ...SECTIONS.flatMap((s) => [s, '- text'])].join('\n');
};
/** Raw REST answer: labels as objects, user, author_association. */
const rest = (number, over = {}) => ({ number, state: 'open', body: body(), author_association: 'OWNER', user: { login: ACTOR }, labels: [{ name: 'prompt' }, { name: 'prompt:pripraveno' }], ...over });

const dir = mkdtempSync(join(tmpdir(), 'claim-input-'));
const write = (name, data) => { const f = join(dir, name); writeFileSync(f, JSON.stringify(data)); return f; };
let seq = 0;
function assemble(raw, deps = {}) {
  const d = mkdtempSync(join(dir, 'd-'));
  for (const [n, v] of Object.entries(deps)) writeFileSync(join(d, `dep-${n}.json`), JSON.stringify(v));
  const out = join(d, 'issues.json');
  execFileSync('node', [SCRIPT, '--raw', write(`raw-${seq += 1}.json`, raw), '--deps', d, '--out', out]);
  return out;
}
/** `claim --day` over the assembled file; the Implementer's review comment is added to the issue, as the night shift does with comments-<N>.json. */
async function claim(file, n = 10) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  for (const i of data.issues) if (!i.comments?.length) i.comments = [review(i.body, { created_at: '2026-10-27T08:00:00Z', updated_at: '2026-10-27T08:00:00Z' })];
  writeFileSync(file, JSON.stringify(data));
  const out = [];
  const code = await main(['claim', '--day', 'sonnet', String(n), '--now', DAY, '--issues-json', file], { write: (s) => out.push(s), root: ROOT });
  return { code, out: out.join('\n') };
}

describe('claim-input -> claim --day', () => {
  test('(a) raw REST answer + a closed/completed dependency -> claim returns N, the issue is passed unchanged', async () => {
    const file = assemble([rest(10, { body: body({ depends: 5 }) })], { 5: { state: 'closed', state_reason: 'completed', labels: [{ name: 'prompt' }], title: 'dropped' } });
    const data = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(data.dependencies, { 5: { state: 'closed', state_reason: 'completed', labels: ['prompt'] } });
    assert.deepEqual(data.issues[0].comments, []);
    assert.equal(data.issues[0].user.login, ACTOR);
    const r = await claim(file);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.out.trim(), '10');
  });
  test('(b) an issue without `user` is refused by the script; a hand-made file is refused by claim', async () => {
    const noUser = rest(10); delete noUser.user;
    assert.throws(() => buildClaimInput([noUser]), /user\.login/);
    assert.throws(() => assemble([noUser]));
    const r = await claim(write('manual.json', { issues: [noUser], dependencies: {} }));
    assert.equal(r.code, 2);
  });
  test('(c) an open dependency with the merged label counts as done; without it claim refuses', async () => {
    const file = assemble([rest(10, { body: body({ depends: 5 }) })], { 5: { state: 'open', state_reason: null, labels: [{ name: 'prompt:slouceno' }] } });
    assert.equal((await claim(file)).code, 0);
    const open = assemble([rest(10, { body: body({ depends: 5 }) })], { 5: { state: 'open', state_reason: null, labels: [{ name: 'prompt' }] } });
    assert.equal((await claim(open)).code, 2);
  });
  test('comments from comments-<N>.json are carried over unchanged', () => {
    const d = mkdtempSync(join(dir, 'c-'));
    writeFileSync(join(d, 'comments-10.json'), JSON.stringify([{ id: 1, body: 'x' }]));
    const out = join(d, 'issues.json');
    execFileSync('node', [SCRIPT, '--raw', write(`raw-${seq += 1}.json`, [rest(10)]), '--deps', d, '--out', out]);
    assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).issues[0].comments, [{ id: 1, body: 'x' }]);
  });
  test('pull requests are dropped; input that is not an array of issues = exit 2 and no output file', () => {
    assert.deepEqual(buildClaimInput([rest(1), { ...rest(2), pull_request: {} }]).issues.map((i) => i.number), [1]);
    const d = mkdtempSync(join(dir, 'e-'));
    const out = join(d, 'issues.json');
    assert.throws(() => execFileSync('node', [SCRIPT, '--raw', write('bad.json', { message: 'Bad credentials' }), '--deps', d, '--out', out], { stdio: 'pipe' }), (e) => e.status === 2);
    assert.throws(() => readFileSync(out));
  });
});
