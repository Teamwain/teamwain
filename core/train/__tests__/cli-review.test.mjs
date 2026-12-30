// T2c2b2: captain-review (job verify) — wiring checklist: allowlist + stavPaths, runtimeSa, defaultBranch, riskConfig, cfg.riskB, `vetoOk: undefined` on the workflows path,
// configuration only from the default branch. `reviewPr` itself is spied (its behaviour is covered in core/approval); here we pin WHAT the CLI passes to it.
import { test } from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import assert from 'node:assert/strict';
import { main } from '#core/train/cli/review.mjs';
import { project, scripted, jobEnv, quiet, pull, KEY, SHA } from './cli-helpers.mjs';

const ALLOW = [{ pattern: 'deploy/fp/**', strategy: 'master' }];
const edit = {
  'teamwain.config.json': (c) => { c.files = { ...(c.files ?? {}), conflictAllowlist: 'deploy/conflict-allowlist.json', runtimeSa: 'deploy/accounts.json' }; },
  'deploy/release-train.json': (t) => { t.riskB = { requireTap: true, mode: 'tap' }; },
};
const withData = (p) => { p.remote['deploy/conflict-allowlist.json'] = { rules: ALLOW, stavPaths: ['docs/z/*.md'] }; p.remote['deploy/accounts.json'] = { accounts: ['sa'] }; return p; };

async function run({ p = withData(project({ edit })), env = {}, argv = ['--pr', '7', '--github-output'], review, routes = [] } = {}) {
  const s = scripted([['GET', /^\/pulls\/7$/, pull()], ...routes]);
  const j = jobEnv({ RELEASE_APPROVAL_HMAC_KEY: KEY, PLAN_RISK: '{"7":"B"}', ...env });
  const seen = [];
  const deps = { root: p.dir, readRef: p.readRef, makeGh: s.makeGh, git: () => ({ code: 0, stdout: '' }), fetchObjects: () => () => {}, reviewPr: review ?? (async (args, n) => { seen.push({ args, n }); return { kind: 'accept', sha: SHA, by: 'acme-owner', via: 'reviewed', steps: 0, reviewed: SHA, risk: { level: 'B' }, tapped: false }; }) };
  try {
    const { result: code, lines } = await quiet(() => main({ argv, env: j.env, deps }));
    return { code, seen, out: j.outputs(), s, lines, env: j.env };
  } finally { j.cleanup(); p.cleanup(); }
}

test('review: allowlist (files.conflictAllowlist) a stavPaths se předají do reviewPr; accept → výstup proceed + ověřené sha', async () => {
  const r = await run();
  assert.equal(r.seen.length, 1);
  assert.deepEqual(r.seen[0].args.allowlist, ALLOW);
  assert.deepEqual(r.seen[0].args.stavPaths, ['docs/z/*.md']);
  assert.equal(r.out.proceed, 'true');
  assert.equal(r.out.sha, SHA);
});

test('review: runtimeSa, defaultBranch, riskConfig a cfg.riskB = normalizeRiskB(releaseTrain) jdou do reviewPr', async () => {
  const r = await run();
  const a = r.seen[0].args;
  assert.deepEqual(a.runtimeSa, { accounts: ['sa'] });
  assert.equal(a.defaultBranch, 'main');
  assert.ok(a.riskConfig?.b?.paths?.length > 0);
  assert.equal(a.cfg.riskB.requireTap, true);
  assert.equal(a.cfg.riskB.mode, 'tap');
  assert.equal(a.cfg.riskB.workflowVeto, false, 'normalizeRiskB doplní workflowVeto / workflowTapFiles');
  assert.deepEqual(a.cfg.riskB.workflowTapFiles, []);
  assert.deepEqual(a.planRisk, { 7: 'B' });
});

test('review: běžná cesta dostane vetoOk (ověřovatel veta); cesta „workflow“ má vetoOk výslovně undefined a requireTap vypnuté (T2v1)', async () => {
  const publicKey = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const vetoMode = () => withData(project({ edit: { ...edit, 'deploy/release-train.json': (t) => { t.riskB = { requireTap: true, mode: 'veto', vetoMin: 15, recenzent: { publicKey } }; } } }));
  const normal = await run({ p: vetoMode() });
  assert.equal(typeof normal.seen[0].args.vetoOk, 'function');
  const tapOnly = await run();
  assert.equal(tapOnly.seen[0].args.vetoOk, undefined, 'režim tap = žádný ověřovatel');
  const wf = await run({ p: vetoMode(), env: { WORKFLOWS_PATH: 'true' } });
  assert.equal(Object.hasOwn(wf.seen[0].args, 'vetoOk'), true, 'klíč vetoOk je přítomen');
  assert.equal(wf.seen[0].args.vetoOk, undefined);
  assert.equal(wf.seen[0].args.cfg.riskB.requireTap, false);
});

test('review: konfigurace jen z výchozí větve — checkout s jinou důvěrou / riskB se do reviewPr nedostane', async () => {
  const p = withData(project({ edit }));
  const t = JSON.parse(JSON.stringify(p.remote['deploy/release-train.json']));
  t.trust.actors = ['mallory'];
  t.riskB = { requireTap: false };
  (await import('node:fs')).writeFileSync(`${p.dir}/deploy/release-train.json`, JSON.stringify(t));
  const r = await run({ p });
  assert.deepEqual(r.seen[0].args.cfg.trust.actors, ['acme-owner']);
  assert.equal(r.seen[0].args.cfg.riskB.requireTap, true);
});

test('review: nečitelná konfigurace výchozí větve → nic neprojde, žádné PR se neodmítá ani nesundává štítek', async () => {
  const p2 = withData(project({ edit }));
  const s = scripted([]);
  const j = jobEnv({ RELEASE_APPROVAL_HMAC_KEY: KEY });
  try {
    await quiet(() => main({ argv: ['--pr', '7', '--github-output'], env: j.env, deps: { root: p2.dir, readRef: async () => { throw new Error('403'); }, makeGh: s.makeGh, git: () => ({}), reviewPr: async () => { throw new Error('nesmí se volat'); } } }));
    assert.equal(j.outputs().proceed, 'false');
    assert.match(j.outputs().result, /kontrola review na SHA selhala/);
    assert.equal(s.calls.length, 0, 'bez konfigurace žádné volání GitHubu');
  } finally { j.cleanup(); p2.cleanup(); }
});

// parity: captain-review.mjs bez klíče HMAC: PR se neodmítne (štítek zůstává), odloží se s komentářem; proceed=false; dávka vrátí výsledky
test('review: chybí klíč HMAC → PR se jen odloží (komentář s jmény z konfigurace), nikdy se nepřijme', async () => {
  const p = withData(project({ edit: { ...edit, 'deploy/release-train.json': (t) => { edit['deploy/release-train.json'](t); t.names = { environment: 'ship env', hmacSecret: 'MY_HMAC' }; } } }));
  const r = await run({ p, env: { RELEASE_APPROVAL_HMAC_KEY: '' }, routes: [['GET', /^\/issues\/7\/comments/, []], ['POST', /^\/issues\/7\/comments$/, {}]] });
  assert.equal(r.out.proceed, 'false');
  assert.equal(r.seen.length, 0);
  const posted = r.s.calls.find((c) => c.method === 'POST');
  assert.match(posted.body.body, /ship env/);
  assert.match(posted.body.body, /MY_HMAC/);
});

test('review: klíč HMAC se po načtení smaže z prostředí (dřív než poběží git)', async () => {
  const r = await run();
  assert.equal(r.env.RELEASE_APPROVAL_HMAC_KEY, undefined);
});

test('review: reject (změněno po review) sundá štítek a výsledek nese důvod; výjimka reviewPr = přeskočení se štítkem', async () => {
  const rej = await run({ review: async () => ({ kind: 'reject', rejectKind: 'changed', reason: 'hlava se změnila', sha: SHA, title: 'T' }), routes: [['DELETE', /^\/issues\/7\/labels\//, []], ['GET', /^\/issues\/7\/comments/, []], ['POST', /^\/issues\/7\/comments$/, {}]] });
  assert.equal(rej.out.proceed, 'false');
  assert.ok(rej.s.has('DELETE', /\/issues\/7\/labels\/ready-to-ship/));
  const boom = await run({ review: async () => { throw new Error('síť'); } });
  assert.equal(boom.out.proceed, 'false');
  assert.equal(boom.s.calls.filter((c) => c.method !== 'GET').length, 0, 'výjimka nesundává štítek');
});
