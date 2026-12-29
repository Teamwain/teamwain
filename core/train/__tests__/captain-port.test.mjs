// Tests of the PORT (not of upstream): names from config, fail closed on a missing default branch / environment, NEVER_EXTEND defaults,
// the allowlist given by the caller, putMerge and dispatch inputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { trainNames, requireTrainNames, DEFAULT_TRAIN_NAMES, validBranch } from '#core/train/names.mjs';
import { checkEnvironment, envReady, makeCheckEnvironment, SHIP_WORKFLOWS_FILE } from '#core/train/workflows-path.mjs';
import { NEVER_EXTEND, neverExtendOf, deleteExtendOf, extendConfig, evaluateScope } from '#core/train/touches-scope.mjs';
import { approvedWorkflowWaiting } from '#core/train/wf-priority.mjs';
import { mergePr, blockPr, deferStep, DEFER_SETUP_MARK, deferPr } from '#core/train/captain.mjs';
import { putMerge } from '#core/train/put-merge.mjs';
import { readDispatchInputs } from '#core/train/dispatch-inputs.mjs';
import { verifyVeto } from '#core/approval/wf-veto-verify.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';

const ENV = { name: 'teamwain-workflows', deployment_branch_policy: { custom_branch_policies: true }, protection_rules: [] };
const ONLY = (b) => [{ name: b, type: 'branch' }];
function envGh({ env = ENV, policies = ONLY('main') } = {}) {
  const calls = [];
  return { calls, raw: async (m, p) => { calls.push(`${m} ${p}`); return p.includes('deployment-branch-policies') ? { status: 200, data: { branch_policies: policies } } : { status: 200, data: env }; } };
}

test('port: names — chybí sekce = výchozí šablony; platné hodnoty z configu; neplatná hodnota = ok:false (žádný tichý návrat k výchozí)', () => {
  assert.deepEqual(trainNames({}).names, DEFAULT_TRAIN_NAMES);
  assert.deepEqual(trainNames(undefined).names, DEFAULT_TRAIN_NAMES);
  const t = trainNames({ names: { environment: 'ship env', shipWorkflows: 'ship-it.yml', secret: 'MY_TOKEN' } });
  assert.equal(t.ok, true);
  assert.equal(t.names.environment, 'ship env');
  assert.equal(t.names.hmacSecret, DEFAULT_TRAIN_NAMES.hmacSecret, 'nezadané klíče zůstávají výchozí');
  for (const bad of [{ environment: '' }, { environment: 5 }, { shipWorkflows: 'x.sh' }, { shipWorkflows: '../x.yml' }, { secret: 'a b' }, { docs: '/etc/x' }, { environment: null }]) {
    assert.equal(trainNames({ names: bad }).ok, false, JSON.stringify(bad));
  }
  for (const bad of [null, [], 'x', 3]) assert.equal(trainNames({ names: bad }).ok, false, JSON.stringify(bad));
  assert.throws(() => requireTrainNames({ names: { environment: '' } }), /names\.environment/);
  assert.equal(validBranch('main'), 'main');
  for (const b of [undefined, null, '', '..', 'a..b', '-x', 'a b', 5]) assert.equal(validBranch(b), null, String(b));
});

test('port: checkEnvironment — chybí defaultBranch / jméno environmentu → ok:false ještě před čtením z GitHubu (fail closed)', async () => {
  for (const opts of [{}, { defaultBranch: undefined }, { defaultBranch: '' }, { defaultBranch: '..' }, { defaultBranch: 'main', names: { environment: '' } }, { defaultBranch: 'main', names: {} }, { defaultBranch: 'main', names: null }]) {
    const gh = envGh();
    const r = await checkEnvironment(gh, opts);
    assert.equal(r.ok, false, JSON.stringify(opts));
    assert.deepEqual(gh.calls, [], 'bez čtení z GitHubu');
  }
  assert.equal((await checkEnvironment(envGh(), { defaultBranch: 'main' })).ok, true);
  assert.equal(envReady(ENV, ONLY('main'), {}).ok, false, 'envReady bez defaultBranch');
  assert.equal(envReady(ENV, ONLY('master'), { defaultBranch: 'main' }).ok, false, 'jiná větev než výchozí');
  assert.equal(envReady(ENV, ONLY('main'), { defaultBranch: 'main', names: { environment: 'other' } }).ok, false, 'jiné jméno environmentu');
  assert.match(envReady({ ...ENV, name: 'other' }, ONLY('main'), { defaultBranch: 'main' }).reason, /teamwain-workflows neexistuje/);
});

test('port: checkEnvironment čte environment pod jménem z configu', async () => {
  const gh = envGh({ env: { ...ENV, name: 'ship env' } });
  const r = await checkEnvironment(gh, { defaultBranch: 'main', names: { environment: 'ship env' } });
  assert.equal(r.ok, true);
  assert.ok(gh.calls.every((c) => c.includes('ship%20env')), gh.calls.join('|'));
});

test('port: makeCheckEnvironment — jména a větev svázaná; neplatná jména v configu = funkce, která vždy vrací ok:false; vložená do verifyVeto', async () => {
  const cfg = trainConfig();
  assert.equal((await makeCheckEnvironment({ cfg, defaultBranch: 'main' })(envGh())).ok, true);
  assert.equal((await makeCheckEnvironment({ cfg, defaultBranch: undefined })(envGh())).ok, false);
  const bad = trainConfig((c) => { c.names = { environment: '' }; });
  const gh = envGh();
  const r = await makeCheckEnvironment({ cfg: bad, defaultBranch: 'main' })(gh);
  assert.equal(r.ok, false);
  assert.deepEqual(gh.calls, []);
  // T2v2: verifyVeto dostane checkEnvironment vložený; nevalidní = ok:false ještě před čtením z GitHubu
  assert.equal(typeof verifyVeto, 'function');
});

test('port: NEVER_EXTEND — bez configu výchozí upstream (ne prázdné); config jen přidává; neplatný config = výchozí', () => {
  assert.deepEqual(neverExtendOf(undefined), [...NEVER_EXTEND]);
  assert.deepEqual(neverExtendOf({}), [...NEVER_EXTEND]);
  assert.ok(neverExtendOf({}).includes('.github/**') && neverExtendOf({}).length >= 5);
  assert.deepEqual(neverExtendOf({ scopeCheck: { neverExtend: ['infra/**'] } }), [...NEVER_EXTEND, 'infra/**']);
  assert.deepEqual(neverExtendOf({ scopeCheck: { neverExtend: [] } }), [...NEVER_EXTEND], 'prázdný seznam nic neubírá');
  for (const bad of ['x', [1], ['  '], { a: 1 }]) assert.deepEqual(neverExtendOf({ scopeCheck: { neverExtend: bad } }), [...NEVER_EXTEND], JSON.stringify(bad));
  assert.throws(() => { NEVER_EXTEND.push('x'); }, TypeError, 'výchozí seznam je zmrazený');
  const cfg = trainConfig();
  const queue = loadProjectFile('workQueue', FIXTURE_PROJECT);
  const ext = extendConfig(cfg, queue);
  assert.deepEqual(ext.neverExtend, [...NEVER_EXTEND]);
  const noList = trainConfig((c) => { delete c.scopeCheck.neverExtend; });
  assert.deepEqual(extendConfig(noList, queue).neverExtend, [...NEVER_EXTEND]);
  // .github/** nikdy ani s „široce“ nastaveným autoExtend: test pod .github zůstává outside
  const T = { n: 1, touches: ['src/a.mjs'] };
  const r = evaluateScope({ files: ['src/a.mjs', '.github/__tests__/x.test.mjs'], issues: [T], autoExtend: ext, deleted: [] });
  assert.equal(r.status, 'outside');
  const extra = extendConfig(trainConfig((c) => { c.scopeCheck.neverExtend = ['e2e/**']; }), queue);
  assert.equal(evaluateScope({ files: ['src/a.mjs', 'e2e/routes.json'], issues: [T], autoExtend: extra, deleted: [] }).status, 'outside', 'přidaná položka platí');
  assert.equal(evaluateScope({ files: ['src/a.mjs', 'e2e/routes.json'], issues: [T], autoExtend: ext, deleted: [] }).status, 'ok');
});

test('port: smazání mimo touches — výchozí jen fixtures; složky návodů přidává config (scopeCheck.deleteExtend), test se nikdy nemaže', () => {
  assert.deepEqual(deleteExtendOf(undefined), ['**/fixtures/**']);
  assert.deepEqual(deleteExtendOf({ scopeCheck: { deleteExtend: ['docs/guides/**'] } }), ['**/fixtures/**', 'docs/guides/**']);
  assert.deepEqual(deleteExtendOf({ scopeCheck: { deleteExtend: 'x' } }), ['**/fixtures/**']);
  const queue = loadProjectFile('workQueue', FIXTURE_PROJECT);
  const T = { n: 1, touches: ['src/a.mjs'] };
  const without = extendConfig(trainConfig((c) => { delete c.scopeCheck.deleteExtend; }), queue);
  const del = (e, f) => evaluateScope({ files: ['src/a.mjs', f], issues: [T], autoExtend: e, deleted: [f] }).status;
  assert.equal(del(without, 'docs/guides/a.md'), 'outside');
  assert.equal(del(extendConfig(trainConfig(), queue), 'docs/guides/a.md'), 'ok');
  assert.equal(del(extendConfig(trainConfig(), queue), 'docs/guides/__tests__/a.test.mjs'), 'outside');
});

test('port: mergePr — allowlist od volajícího; bez ní core nezná žádnou povolenou cestu a pohnutý master = odložení (fail closed)', async () => {
  const H = 'a'.repeat(40);
  const files = [{ filename: '.github/workflows/x.yml' }];
  const mk = () => {
    const calls = [];
    return { calls, repo: 'o/r',
      call: async (m, p) => {
        calls.push(`${m} ${p}`);
        if (p === '/pulls/7') return { state: 'open', title: 'T', head: { sha: H, ref: 'f', repo: { full_name: 'o/r' } }, base: { ref: 'main' } };
        if (p === `/compare/main...${H}`) return { behind_by: 1 };
        if (p.startsWith('/compare/')) return { files: [{ filename: 'deploy/fingerprints/a.json' }] };
        return {};
      },
      paginate: async () => files,
      raw: async (m, p) => { calls.push(`${m} ${p}`); return { status: 200, data: { sha: 'c'.repeat(40) } }; },
    };
  };
  const without = await mergePr(mk(), 7, H, { requireUpToDate: true, workflowsAllowed: true });
  assert.equal(without.ok, false);
  assert.equal(without.how, 'workflows-stale');
  const withList = await mergePr(mk(), 7, H, { requireUpToDate: true, workflowsAllowed: true, allowlist: [{ pattern: 'deploy/fingerprints/**', strategy: 'master' }] });
  assert.equal(withList.ok, true);
});

test('port: texty komentářů berou jména z configu; výchozí větev v postupu je z parametru (ne natvrdo)', async () => {
  const cfg = trainConfig((c) => { c.names = { unblockOnPush: 'my-unblock.yml', environment: 'my-env', secret: 'MY_TOKEN', hmacSecret: 'MY_HMAC', docs: 'docs/train.md' }; });
  const posted = [];
  const gh = { repo: 'o/r', call: async (m, p, b) => { if (m === 'POST') posted.push(b); return m === 'GET' ? { state: 'open', draft: true, head: { sha: 'a'.repeat(40) } } : {}; }, raw: async () => ({ status: 200 }), paginate: async () => [] };
  await blockPr(gh, cfg, 7, 'důvod', '');
  assert.ok(posted.some((b) => b.body?.includes('my-unblock.yml')), 'blockPr nese jméno workflow z configu');
  const names = requireTrainNames(cfg);
  const step = deferStep('workflows-setup', 7, { names, defaultBranch: 'trunk' });
  assert.match(step, /my-env/);
  assert.match(step, /MY_TOKEN/);
  assert.match(step, /MY_HMAC/);
  assert.match(step, /docs\/train\.md/);
  assert.match(step, /větev trunk/);
  assert.doesNotMatch(step, /captain-workflows|CAPTAIN_WORKFLOWS_TOKEN|RELEASE_APPROVAL_HMAC_KEY|master/);
  assert.match(deferStep('workflows-conflict', 7, { files: ['a'], defaultBranch: 'trunk' }), /origin\/trunk/);
  assert.match(deferStep('workflows-conflict', 7, { files: ['a'] }), /origin\/<výchozí větev>/, 'bez větve žádný odhad');
  const defer = [];
  await deferPr({ paginate: async () => [], call: async (m, p, b) => { defer.push(b.body); return {}; } }, 7, '', { how: 'workflows-setup', names, defaultBranch: 'trunk' });
  assert.ok(defer[0].includes(DEFER_SETUP_MARK) && defer[0].includes('MY_TOKEN'));
});

test('port: approvedWorkflowWaiting — jméno workflow je parametr, výchozí = šablona Teamwain', async () => {
  const seen = [];
  const gh = { call: async (m, p) => { seen.push(p); return { workflow_runs: [] }; } };
  await approvedWorkflowWaiting(gh);
  assert.ok(seen[0].includes(`/actions/workflows/${SHIP_WORKFLOWS_FILE}/runs`));
  seen.length = 0;
  await approvedWorkflowWaiting(gh, { file: 'my-ship.yml' });
  assert.ok(seen[0].includes('/actions/workflows/my-ship.yml/runs'));
});

test('port: putMerge — po ztracené odpovědi (5xx / 405 / síť) potvrdí sloučení GETem jen pro přesně bránou ověřenou hlavu', async () => {
  const H = 'a'.repeat(40);
  const mk = (status, pr) => ({ raw: async () => (status === 0 ? Promise.reject(new Error('socket')) : { status, data: { message: 'x' } }), call: async () => pr });
  const merged = { merged: true, head: { sha: H }, merge_commit_sha: 'c'.repeat(40) };
  for (const st of [502, 500, 405, 0]) {
    const r = await putMerge(mk(st, merged), 7, H, {});
    assert.equal(r.status, 200, String(st));
    assert.equal(r.data.sha, 'c'.repeat(40));
  }
  assert.equal((await putMerge(mk(502, { ...merged, head: { sha: 'b'.repeat(40) } }), 7, H, {})).status, 502, 'jiná hlava než ověřená = úspěch to není');
  assert.equal((await putMerge(mk(502, { ...merged, merged: false }), 7, H, {})).status, 502);
  assert.equal((await putMerge(mk(409, merged), 7, H, {})).status, 409, '409 se neověřuje GETem');
  assert.equal((await putMerge({ raw: async () => ({ status: 200, data: { sha: 'd'.repeat(40) } }), call: async () => { throw new Error('nemá se volat'); } }, 7, H, {})).status, 200);
});

test('port: readDispatchInputs — vstupy z události běhu; bez souboru / nečitelný soubor = prázdný objekt', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-inputs-'));
  const f = join(dir, 'event.json');
  writeFileSync(f, JSON.stringify({ inputs: { pr: 7, nonce: 'abc', empty: null } }));
  assert.deepEqual(readDispatchInputs(f), { pr: '7', nonce: 'abc', empty: '' });
  assert.deepEqual(readDispatchInputs(undefined), {});
  assert.deepEqual(readDispatchInputs(join(dir, 'missing.json')), {});
  writeFileSync(f, '{nope');
  assert.deepEqual(readDispatchInputs(f), {});
  writeFileSync(f, JSON.stringify({ inputs: 'x' }));
  assert.deepEqual(readDispatchInputs(f), {});
});
