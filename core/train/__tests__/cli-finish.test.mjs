// T2c2b2: captain-finish — wiring checklist (veto right before the merge, default branch, configuration from the default branch only).
// PUT …/merge is NEVER sent unless every safeguard passes; the tests run with an injected client (no network, no real channel).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { main } from '#core/train/cli/finish.mjs';
import { project, scripted, jobEnv, quiet, pull, SHA } from './cli-helpers.mjs';
import { B_CONTEXT } from '#core/approval/b-approval.mjs';

const MERGE = /^\/pulls\/7\/merge$/;
const routes = ({ pr = pull(), statuses = [], merge = { status: 200, data: { sha: 'c'.repeat(40), merged: true } }, behind = 0 } = {}) => [
  ['GET', /^\/pulls\/7$/, pr],
  ['GET', new RegExp(`^/compare/main\\.\\.\\.${SHA}$`), { behind_by: behind, files: [] }],
  ['GET', new RegExp(`^/commits/${SHA}$`), { parents: [{ sha: 'd'.repeat(40) }] }],
  ['GET', new RegExp(`^/commits/${SHA}/statuses`), statuses],
  ['GET', /^\/issues\/7\/comments/, []],
  ['PUT', MERGE, merge],
  ['DELETE', /^\/git\/refs\/heads\//, { status: 204, data: null }],
  ['POST', /^\/issues\/7\/comments$/, {}],
  ['DELETE', /^\/issues\/7\/labels\//, []],
  ['POST', /^\/issues\/7\/labels$/, []],
  ['PATCH', /^\/issues\/7$/, {}],
];

async function run({ p = project(), r = routes(), env = {}, argv = ['--pr', '7', '--sha', SHA], deps = {}, gate = 'success' } = {}) {
  const s = scripted(r);
  const j = jobEnv({ GATE_RESULT: gate, RESOLVED: '', ...env });
  try {
    const { result: code } = await quiet(() => main({ argv, env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: s.makeGh, ...deps } }));
    return { code, s, out: j.outputs(), result: j.outputs().result ? JSON.parse(j.outputs().result) : null };
  } finally { j.cleanup(); p.cleanup(); }
}

test('finish: zelená brána → vetoStillOpen (čtení statusů hlavy) PŘED PUT /merge, pak merged', async () => {
  const { s, result } = await run();
  assert.equal(result.status, 'merged');
  const iStatus = s.calls.findIndex((c) => c.method === 'GET' && c.path === `/commits/${SHA}/statuses`);
  const iPut = s.calls.findIndex((c) => c.method === 'PUT' && MERGE.test(c.path));
  assert.ok(iStatus >= 0 && iPut > iStatus, `statusy hlavy (${iStatus}) se čtou před PUT (${iPut})`);
  assert.deepEqual(s.unexpected, []);
});

test('finish: veto (b-reject / Zamítnout) na hlavě → PUT /merge se NEZAVOLÁ', async () => {
  const veto = [{ context: B_CONTEXT, state: 'failure', description: 'x', created_at: '2026-10-20T10:00:00Z', creator: { login: 'github-actions[bot]' } }];
  const { s, result } = await run({ r: routes({ statuses: veto }) });
  assert.equal(s.has('PUT', MERGE), false);
  assert.match(result.reason, /veto/);
});

test('finish: čtení statusů hlavy selže → kontrola veta selže → PUT /merge se NEZAVOLÁ (fail closed)', async () => {
  const r = routes();
  r.unshift(['GET', new RegExp(`^/commits/${SHA}/statuses`), { status: 500, data: { message: 'boom' } }]);
  const { s, result } = await run({ r });
  assert.equal(s.has('PUT', MERGE), false);
  assert.equal(result.status, 'skipped');
});

test('finish: konfigurace výchozí větve nejde přečíst → nic se nesloučí, žádný štítek ani komentář', async () => {
  const p = project();
  const { s, result } = await run({ p, deps: { readRef: async () => { throw new Error('contents 403'); } } });
  assert.equal(s.has('PUT', MERGE), false);
  assert.equal(s.calls.filter((c) => c.method !== 'GET').length, 0, 'nic se nepíše');
  assert.equal(result.status, 'skipped');
  assert.match(result.reason, /konfigurace výchozí větve nejde přečíst/);
});

test('finish: riskB / release-train nečitelné (requireTap) → PUT /merge se NEZAVOLÁ', async () => {
  const p = project();
  const { s, result } = await run({ p, deps: { readRef: async (f) => (f === 'deploy/release-train.json' ? '{broken' : p.readRef(f)) } });
  assert.equal(s.has('PUT', MERGE), false);
  assert.match(result.reason, /není platný JSON/);
});

test('finish: konfigurace z checkoutu PR se liší od výchozí větve → PUT /merge se NEZAVOLÁ', async () => {
  const p = project();
  const t = JSON.parse(JSON.stringify(p.remote['deploy/release-train.json']));
  t.trust.actors = ['mallory'];
  writeFileSync(`${p.dir}/deploy/release-train.json`, JSON.stringify(t));
  const { s, result } = await run({ p });
  assert.equal(s.has('PUT', MERGE), false);
  assert.equal(result.status, 'skipped');
  assert.match(result.reason, /liší od větve main: deploy\/release-train\.json/);
});

test('finish: PR s jiným základem než výchozí větev → PUT /merge se NEZAVOLÁ', async () => {
  const { s, result } = await run({ r: routes({ pr: pull({ base: { ref: 'release' } }) }) });
  assert.equal(s.has('PUT', MERGE), false);
  assert.match(result.reason, /není výchozí větev main/);
});

test('finish: chybná / chybějící výchozí větev v konfiguraci → PUT /merge se NEZAVOLÁ (kontext nevznikne)', async () => {
  const p = project({ edit: { 'teamwain.config.json': (c) => { c.project.defaultBranch = 'bad..name'; } } });
  const { s, result } = await run({ p });
  assert.equal(s.has('PUT', MERGE), false);
  assert.equal(result.status, 'skipped');
});

test('finish: brána neprošla (failure / cancelled) → žádný PUT /merge; failure blokuje, cancelled jen přeskočí', async () => {
  const f = await run({ gate: 'failure' });
  assert.equal(f.s.has('PUT', MERGE), false);
  assert.equal(f.result.status, 'blocked');
  const c = await run({ gate: 'cancelled' });
  assert.equal(c.s.has('PUT', MERGE), false);
  assert.equal(c.result.status, 'skipped');
});

test('finish: hlava se po bráně změnila → PUT /merge se NEZAVOLÁ', async () => {
  const { s, result } = await run({ r: routes({ pr: pull({ head: { sha: 'e'.repeat(40), ref: 'feat', repo: { full_name: 'acme/demo' } } }) }) });
  assert.equal(s.has('PUT', MERGE), false);
  assert.match(result.reason, /hlavička PR se změnila po bráně/);
});

test('finish: --workflows bez tajemství z environmentu → odloženo bez sloučení; jména z konfigurace (environment, secret)', async () => {
  const p = project({ edit: { 'deploy/release-train.json': (t) => { t.names = { environment: 'ship env', secret: 'MY_TOKEN' }; } } });
  const { s, result } = await run({ p, argv: ['--pr', '7', '--sha', SHA, '--workflows'], r: [...routes(), ['GET', /^\/issues\/7\/comments/, []]] });
  assert.equal(s.has('PUT', MERGE), false);
  assert.equal(result.status, 'deferred');
  const comment = s.calls.find((c) => c.method === 'POST' && c.path === '/issues/7/comments');
  assert.match(comment.body.body, /ship env/);
  assert.match(comment.body.body, /MY_TOKEN/);
});

test('finish: afterMerge (štítky zadání) jde až po zápisu výsledku a chyba sloučení nezmění', async () => {
  const seen = [];
  const { result } = await run({ deps: { afterMerge: async () => { seen.push('called'); throw new Error('labels down'); } } });
  assert.equal(result.status, 'merged');
  assert.deepEqual(seen, ['called']);
});

test('finish: nic ke sloučení (neplatné sha) → skipped bez jediného volání GitHubu', async () => {
  const { s, result } = await run({ argv: ['--pr', '7', '--sha', 'nope'] });
  assert.equal(s.calls.length, 0);
  assert.equal(result.reason, 'nic ke sloučení');
});
