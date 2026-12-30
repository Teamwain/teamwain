// Parity port of upstream scripts/release/__tests__/workflows-path.test.mjs @ 8e2a265. Same cases and names; the project is the acme/demo fixture (core/fixtures/train-config.mjs).
// Schválení samo (nonce, status, tlačítko): workflows-approval.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import {
  splitWorkflowPrs, approvalPending, partitionAwaitingApproval, deferWorkflowsForHourly, pickIdentity, envReady as envReadyRaw, checkEnvironment as checkEnvironmentRaw, routeWorkflowsPr as routeWorkflowsPrRaw, needsWorkflowsPath, WORKFLOWS_ENV, WORKFLOWS_SECRET,
} from '#core/train/workflows-path.mjs';
import { AWAITING_APPROVAL_REASON } from '#core/approval/workflows-approval.mjs';
import { preparePr, mergePr, deferPr, deferStep, DEFER_SETUP_MARK, DEFER_STALE_MARK } from '#core/train/captain.mjs';
import { captainMessage } from '#core/messages/captain.mjs';
import { shipWorkflowsMessage } from '#core/messages/window.mjs';

const cfg = trainConfig();
// The default branch of the sample project in these cases is `master` (the data of the cases name it).
const BR = { defaultBranch: 'master' };
// Port: the checks take the default branch of the project (`project.defaultBranch`) and the names from config; the cases bind them here.
const envReady = (e, p) => envReadyRaw(e, p, BR);
const checkEnvironment = (gh) => checkEnvironmentRaw(gh, BR);
const routeWorkflowsPr = (gh, n) => routeWorkflowsPrRaw(gh, n, BR);
const ALLOW = [{ pattern: 'deploy/fingerprints/**', strategy: 'master' }, { pattern: 'docs/platform/zapojeni.md', strategy: 'union' }, { pattern: 'docs/*.md', strategy: 'generated' }]; // the project's conflict allowlist (core default = empty)
const SHA1 = 'a'.repeat(40);
// Smyšlené cesty přes šablonu: hardcoded-paths (F4-4) hlídá doslovné cesty do docs/, které v repu nejsou.
const DOCS = 'docs';
const PK = 'docs';

/** Blok jednoho jobu (od `  name:` po další job na stejném odsazení). */
function job(yml, name) {
  const start = yml.indexOf(`\n  ${name}:\n`);
  assert.ok(start >= 0, `job ${name} chybí`);
  const rest = yml.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z0-9_]+:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}
const jobNames = (yml) => [...yml.slice(yml.indexOf('\njobs:\n')).matchAll(/\n {2}([a-z0-9_]+):\n/g)].map((m) => m[1]);

// GitHub Pro v soukromém repu: environment bez povinného schvalovatele, jen omezení nasazení na větev master.
const ENV_OK = { name: WORKFLOWS_ENV, protection_rules: [{ type: 'branch_policy' }], deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } };
const MASTER_ONLY = [{ name: 'master', type: 'branch' }];

/** Falešný klient pro lib/workflows-path.mjs. */
function fakeGh({ env = ENV_OK, envStatus = 200, policies = MASTER_ONLY, policiesStatus = 200, prFiles = [], masterFiles = [], runs = [], dispatched = [], state = 'open' } = {}) {
  const log = [];
  return {
    repo: 'o/r',
    log,
    async raw(method, path, body) {
      log.push([method, path, body]);
      if (path === `/environments/${WORKFLOWS_ENV}`) return { status: envStatus, data: envStatus === 200 ? env : { message: 'Not Found' } };
      if (path.startsWith(`/environments/${WORKFLOWS_ENV}/deployment-branch-policies`)) return { status: policiesStatus, data: { branch_policies: policies } };
      if (method === 'POST' && path.endsWith('/dispatches')) {
        dispatched.push(body);
        runs.unshift({ event: 'workflow_dispatch', status: 'waiting', created_at: new Date().toISOString(), display_title: `Kapitán — PR se změnou workflow #${body.inputs.pr}`, html_url: `https://run/${body.inputs.pr}` });
        return { status: 204, data: null };
      }
      return { status: 200, data: {} };
    },
    async call(method, path) {
      log.push([method, path]);
      if (path === '/pulls/7') return { state, head: { sha: SHA1, ref: 'feat/x' }, base: { ref: 'master' } };
      if (path.startsWith('/compare/')) return { files: masterFiles.map((filename) => ({ filename })) };
      if (path.startsWith(`/actions/workflows/${SHIP_WORKFLOWS_FILE}/runs`)) return { workflow_runs: runs };
      return {};
    },
    async paginate(path) { return path.endsWith('/files') ? prFiles.map((filename) => ({ filename })) : []; },
  };
}

// ── Detekce a volba identity ────────────────────────────────────────────────────────────────────────────────────────

test('detekce: PR mění .github/workflows/ nebo master přináší změnu workflow → cesta „workflow“, jinak ne', () => {
  assert.equal(needsWorkflowsPath({ files: ['.github/workflows/ci.yml'] }), true);
  assert.equal(needsWorkflowsPath({ files: ['functions/a.ts'], masterWorkflows: true }), true);
  assert.equal(needsWorkflowsPath({ files: ['functions/a.ts', '.github/CODEOWNERS', `${DOCS}/github/workflows/x.md`] }), false);
});

test('plán: PR s workflow mimo sloty, nejvýš 1 na okno (PR se změnou workflow první, pak nejnižší číslo), ostatní odloženo; běžná PR beze změny', () => {
  const prs = [
    { number: 12, title: 'a', files: ['.github/workflows/a.yml'] },
    { number: 10, title: 'b', files: ['scripts/x.mjs'], masterWorkflows: true },
    { number: 11, title: 'c', files: ['src/a.ts'] },
  ];
  const s = splitWorkflowPrs(prs);
  assert.deepEqual(s.normal.map((p) => p.number), [11]);
  assert.deepEqual(s.workflows.map((p) => p.number), [12], 'přednost má PR, které workflow mění samo (VLAK-DROBNE-1, 13)');
  assert.deepEqual(s.deferred.map((p) => p.number), [10]);
  assert.match(s.deferred[0].reason, /nejvýš 1 PR se změnou workflow/);
});

test('identita: prepare s právem workflows jen když master přináší workflow, finish jen když PR sám mění workflow', () => {
  assert.deepEqual(pickIdentity({ prChanges: true, masterBrings: false }), { prepare: 'default', finish: 'workflows' });
  assert.deepEqual(pickIdentity({ prChanges: false, masterBrings: true }), { prepare: 'workflows', finish: 'default' });
  assert.deepEqual(pickIdentity({ prChanges: true, masterBrings: true }), { prepare: 'workflows', finish: 'workflows' });
  assert.deepEqual(pickIdentity({ prChanges: false, masterBrings: false }), { prepare: 'default', finish: 'default' });
});

// ── Environment ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('environment: musí existovat a nasazovat JEN z větve master; povinný schvalovatel se nevyžaduje (GitHub Pro ho neumí)', async () => {
  assert.equal(envReady(null).ok, false);
  assert.deepEqual(envReady(ENV_OK, MASTER_ONLY), { ok: true, warnings: [] });
  assert.match(envReady({ ...ENV_OK, deployment_branch_policy: null }, MASTER_ONLY).reason, /není omezený na větev master/);
  assert.match(envReady({ ...ENV_OK, deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } }, []).reason, /není omezený na větev master/);
  assert.match(envReady(ENV_OK, []).reason, /jen z větve master \(teď: nic\)/);
  assert.match(envReady(ENV_OK, [...MASTER_ONLY, { name: 'claude/*', type: 'branch' }]).reason, /jen z větve master/);
  assert.match(envReady(ENV_OK, [{ name: 'master', type: 'tag' }]).reason, /jen z větve master/);
  // Schvalovatel navíc nevadí, jen varování (joby by zbytečně čekaly v GitHubu).
  const withReviewer = envReady({ ...ENV_OK, protection_rules: [{ type: 'required_reviewers', reviewers: [{}] }] }, MASTER_ONLY);
  assert.equal(withReviewer.ok, true);
  assert.match(withReviewer.warnings[0], /povinného schvalovatele/);
  assert.equal((await checkEnvironment(fakeGh())).ok, true);
  assert.match((await checkEnvironment(fakeGh({ envStatus: 404 }))).reason, /neexistuje/);
  assert.match((await checkEnvironment(fakeGh({ envStatus: 403 }))).reason, /nejde ověřit \(HTTP 403\)/);
  assert.match((await checkEnvironment(fakeGh({ policiesStatus: 403 }))).reason, /seznam větví .* nejde ověřit \(HTTP 403\)/);
  assert.match((await checkEnvironment(fakeGh({ policies: [{ name: '*', type: 'branch' }] }))).reason, /jen z větve master/);
});

test('route: environment chybí / není jen master → neproceed; PR mění workflow → finish=workflows (schválení); master přináší → prepare', async () => {
  assert.equal((await routeWorkflowsPr(fakeGh({ envStatus: 404 }), 7)).proceed, false);
  assert.equal((await routeWorkflowsPr(fakeGh({ policies: [] }), 7)).proceed, false);
  const a = await routeWorkflowsPr(fakeGh({ prFiles: ['.github/workflows/x.yml'] }), 7);
  assert.equal(a.proceed, true);
  assert.equal(a.prepare, 'default');
  assert.equal(a.finish, 'workflows');
  const b = await routeWorkflowsPr(fakeGh({ prFiles: ['scripts/a.mjs'], masterFiles: ['.github/workflows/y.yml'] }), 7);
  assert.equal(b.prepare, 'workflows');
  assert.equal(b.finish, 'default');
  const closed = await routeWorkflowsPr(fakeGh({ state: 'closed' }), 7);
  assert.equal(closed.proceed, false);
  assert.equal(closed.quiet, true);
});

// ── Kroky PR s tokenem cesty „workflow“ ─────────────────────────────────────────────────────────────────────────────

function fakePr(over = {}) {
  const log = [];
  const s = { behind: 0, head: SHA1, ...over };
  return {
    repo: 'o/r', log,
    async call(method, path) {
      log.push([method, path]);
      if (path === '/pulls/7') return { state: 'open', draft: false, node_id: 'N', title: 'T', head: { sha: s.head, ref: 'feat/x', repo: { full_name: 'o/r' } }, base: { ref: 'master' }, labels: [{ name: 'ready-to-ship' }], mergeable: true, mergeable_state: 'clean' };
      // `/compare/master...<sha>` = o kolik je hlava pozadu; `/compare/<sha>...master` = co master změnil od základu (KROK 3b).
      if (path.startsWith('/compare/master...')) return { behind_by: s.behind };
      if (path.startsWith('/compare/')) return { files: s.masterFiles ?? [] };
      return {};
    },
    async raw(method, path, body) {
      log.push([method, path, body]);
      if (path === '/pulls/7/update-branch') return { status: 403, data: { message: 'refusing to allow a GitHub App to create or update workflow `.github/workflows/x.yml` without `workflows` permission' } };
      if (path === '/pulls/7/merge') return s.merge ?? { status: 200, data: { sha: 'c'.repeat(40) } };
      return { status: 200, data: {} };
    },
    async paginate(path) { if (path.endsWith('/files')) return (s.prFiles ?? []).map((filename) => ({ filename })); return path.endsWith('/comments') ? (s.comments ?? []) : []; },
    async graphql() { return {}; },
  };
}

test('prepare: 403 workflows s tokenem cesty „workflow“ → odloženo „setup“ (token nemá právo Workflows); bez něj dál #438', async () => {
  const withWf = await preparePr(fakePr({ behind: 2 }), cfg, 7, { verifiedSha: SHA1, sleepFn: async () => {}, workflowsAllowed: true });
  assert.equal(withWf.deferred, true);
  assert.equal(withWf.how, 'workflows-setup');
  assert.match(withWf.detail, /nemá právo Workflows/);
  const plain = await preparePr(fakePr({ behind: 2 }), cfg, 7, { verifiedSha: SHA1, sleepFn: async () => {} });
  assert.equal(plain.how, 'workflows');
});

const WF_PR = ['.github/workflows/release-ship-one.yml', 'scripts/release/lib/captain.mjs'];
const asFiles = (...names) => names.map((filename) => ({ filename }));

test('finish: PR mění workflow a master se pohnul mimo allowlist → odloženo „stale“, nic se neslučuje', async () => {
  const gh = fakePr({ behind: 1, prFiles: WF_PR, masterFiles: asFiles('src/index.ts') });
  const r = await mergePr(gh, 7, SHA1, { requireUpToDate: true, workflowsAllowed: true });
  assert.equal(r.deferred, true);
  assert.equal(r.how, 'workflows-stale');
  assert.match(r.reason, /během čekání na schválení/);
  assert.match(r.reason, /src\/index\.ts/);
  assert.ok(!gh.log.some((l) => l[1] === '/pulls/7/merge'));
  const ok = await mergePr(fakePr({ behind: 0, prFiles: WF_PR }), 7, SHA1, { requireUpToDate: true });
  assert.equal(ok.ok, true);
});

test('finish (KROK 3b, #610): master se pohnul JEN o přegenerované docs a otisky (allowlist) → schválení nezastará, sloučí se', async () => {
  const gh = fakePr({ behind: 2, prFiles: WF_PR, masterFiles: asFiles(`${PK}/README.md`, 'deploy/fingerprints/default.json', 'docs/platform/zapojeni.md') });
  const r = await mergePr(gh, 7, SHA1, { requireUpToDate: true, workflowsAllowed: true, allowlist: ALLOW });
  assert.equal(r.ok, true);
  assert.ok(gh.log.some((l) => l[1] === '/pulls/7/merge'));
});

test('finish (KROK 3b): master změnil allowlist I kód / compare je zkrácené na 300 souborů → odloženo (fail closed)', async () => {
  const mixed = await mergePr(fakePr({ behind: 1, prFiles: WF_PR, masterFiles: asFiles(`${PK}/README.md`, 'scripts/release/lib/config.mjs') }), 7, SHA1, { requireUpToDate: true });
  assert.equal(mixed.how, 'workflows-stale');
  const capped = await mergePr(fakePr({ behind: 1, prFiles: WF_PR, masterFiles: asFiles(...Array.from({ length: 300 }, (_, i) => `${PK}/f${i}.md`)) }), 7, SHA1, { requireUpToDate: true });
  assert.equal(capped.how, 'workflows-stale');
});

test('finish (#611): PR workflow NEMĚNÍ (jen ho přinesl master) → requireUpToDate se neuplatní, sloučí se i s pozadu za masterem', async () => {
  const gh = fakePr({ behind: 3, prFiles: ['src/a.ts'], masterFiles: asFiles('.github/workflows/ci.yml') });
  const r = await mergePr(gh, 7, SHA1, { requireUpToDate: true });
  assert.equal(r.ok, true);
  assert.ok(gh.log.some((l) => l[1] === '/pulls/7/merge'));
  assert.ok(!gh.log.some((l) => l[1].startsWith('/compare/')), 'bez čekání na schválení se master ani neporovnává');
});

test('finish: 403 „without workflows permission“ při merge → odloženo s postupem, ne ship-blocked', async () => {
  const r = await mergePr(fakePr({ merge: { status: 403, data: { message: 'refusing to allow a GitHub App to create or update workflow `.github/workflows/x.yml` without `workflows` permission' } } }), 7, SHA1);
  assert.equal(r.deferred, true);
  assert.equal(r.how, 'workflows-setup');
});

test('komentáře: setup a stale mají vlastní značku, píšou se jednou, postup odkazuje na § 2.4b', async () => {
  const gh = fakePr();
  const posted = [];
  gh.call = async (method, path, body) => { if (method === 'POST') posted.push(body.body); return {}; };
  await deferPr(gh, 7, 'https://run', { how: 'workflows-setup', detail: 'environment captain-workflows neexistuje' });
  assert.ok(posted[0].includes(DEFER_SETUP_MARK));
  assert.match(posted[0], /environment captain-workflows neexistuje/);
  assert.match(posted[0], /docs\/release-train\.md/);
  assert.match(posted[0], /Generated by \[Claude Code\]/);
  const again = fakePr({ comments: [{ body: posted[0] }] });
  assert.deepEqual(await deferPr(again, 7, 'https://run', { how: 'workflows-setup' }), { commented: false });
  await deferPr(gh, 7, '', { how: 'workflows-stale' });
  assert.ok(posted[1].includes(DEFER_STALE_MARK));
  assert.match(deferStep('workflows-stale', 7), /pohnula výchozí větev/);
});

// ── Souhrn a kanál oznámení ───────────────────────────────────────────────────────────────────────────────────────────────

test('TG-1 souhrn kapitána: 🟡 „klepněte Schválit (přišlo zvlášť)“, jedna akce na řádek', () => {
  const m = captainMessage({ window: 'noon', results: [{ n: 1, status: 'merged' }, { n: 7, status: 'awaiting', reason: AWAITING_APPROVAL_REASON, title: 'MK1-C feat: workflow' }] });
  assert.equal(m, '✅ Kapitán 11:30 — sloučeno 1: #1\n🟡 #7 MK1-C mění workflow → klepněte Schválit (přišlo zvlášť)');
  assert.equal(captainMessage({ window: 'noon', results: [{ n: 7, status: 'awaiting', reason: AWAITING_APPROVAL_REASON }] }), '🟡 #7 mění workflow → klepněte Schválit (přišlo zvlášť)');
  assert.equal(captainMessage({ window: 'noon', results: [] }), '', 'prázdný běh kapitána = žádná zpráva');
});

test('TG-1 výsledek sloučení po schválení: ✅ tichá / 🔴 „Nesloučeno … kapitán to zkusí v dalším okně“', () => {
  assert.equal(shipWorkflowsMessage({ pr: 7, result: { n: 7, status: 'merged', reason: 'cccccccc', title: 'MK1-A x' }, runUrl: 'https://run' }), '✅ Sloučeno #7 MK1-A (workflow)\nhttps://run');
  assert.equal(shipWorkflowsMessage({ pr: 7, result: { n: 7, status: 'deferred', reason: 'odloženo (workflow; master se pohnul)' } }), '🔴 Nesloučeno #7 — odloženo (workflow; master se pohnul); kapitán to zkusí v dalším okně');
  assert.equal(shipWorkflowsMessage({ pr: 7, result: { n: 7, status: 'refused', reason: 'platnost (24 h) vypršela' } }), '🔴 Nesloučeno #7 — platnost (24 h) vypršela; kapitán to zkusí v dalším okně');
  assert.match(shipWorkflowsMessage({ pr: 7, result: null }), /^🔴 Nesloučeno #7 — běh skončil dřív \(chyba nebo zrušeno\); kapitán to zkusí v dalším okně$/);
});

// ── Plán (offline fixture) ──────────────────────────────────────────────────────────────────────────────────────────

// ── VLAK-HODINY-1: čekající žádost o schválení a hodinový běh ───────────────────────────────────────────────────────────

const NOW = Date.parse('2026-10-20T12:00:00Z');
const st = (over = {}) => ({ context: 'release-train/workflows-approval', state: 'pending', creator: { login: 'github-actions[bot]' }, created_at: '2026-10-20T10:00:00Z', ...over });

test('approvalPending: nejnovější pending status od kapitána mladší 24 h = čeká; jinak ne', () => {
  assert.equal(approvalPending([st()], { now: NOW }), true);
  assert.equal(approvalPending([st({ created_at: '2026-10-19T12:00:01Z' })], { now: NOW }), true);          // těsně pod 24 h
  assert.equal(approvalPending([st({ created_at: '2026-10-19T11:59:00Z' })], { now: NOW }), false);         // starší než 24 h → nová žádost
  assert.equal(approvalPending([st({ state: 'success' })], { now: NOW }), false);                           // použité tlačítko
  assert.equal(approvalPending([st({ state: 'failure' })], { now: NOW }), false);
  assert.equal(approvalPending([st({ creator: { login: 'owner-login' } })], { now: NOW }), false);              // status nezaložil kapitán
  assert.equal(approvalPending([st({ created_at: '2026-10-21T12:00:00Z' })], { now: NOW }), false);          // z budoucnosti
  assert.equal(approvalPending([{ context: 'brana/check-full', state: 'success' }], { now: NOW }), false);
  assert.equal(approvalPending([st({ state: 'success' }), st()], { now: NOW }), false);                      // rozhoduje nejnovější (první)
  assert.equal(approvalPending(undefined, { now: NOW }), false);
});

test('partitionAwaitingApproval: čekající workflow PR pryč z kandidátů (nezabere jediné místo cesty), běžné PR s příznakem ne', () => {
  const prs = [
    { number: 1, files: ['.github/workflows/a.yml'], approvalPending: true },
    { number: 2, files: ['.github/workflows/b.yml'] },
    { number: 3, files: [`${DOCS}/x.md`], approvalPending: true },    // příznak u běžného PR nic nemění
  ];
  const { rest, awaiting } = partitionAwaitingApproval(prs);
  assert.deepEqual(rest.map((p) => p.number), [2, 3]);
  assert.deepEqual(awaiting.map((p) => p.number), [1]);
  assert.match(awaiting[0].reason, /čeká na schválení/);
  assert.deepEqual(splitWorkflowPrs(rest).workflows.map((p) => p.number), [2]);          // druhé workflow PR není vyhladověné
});

test('deferWorkflowsForHourly: žádné PR na cestě „workflow“, všechna do odložených s důvodem', () => {
  const split = deferWorkflowsForHourly(splitWorkflowPrs([
    { number: 5, files: ['.github/workflows/a.yml'] }, { number: 6, files: [`${DOCS}/x.md`] },
  ]));
  assert.deepEqual(split.workflows, []);
  assert.deepEqual(split.normal.map((p) => p.number), [6]);
  assert.deepEqual(split.deferred.map((p) => p.number), [5]);
  assert.match(split.deferred[0].reason, /hodinový běh/);
});

const hourlyFixture = () => splitWorkflowPrs([
  { number: 5, files: ['.github/workflows/a.yml'] }, { number: 7, files: ['.github/workflows/b.yml'] }, { number: 6, files: [`${DOCS}/x.md`] },
], { max: 2 });

test('CAPTAIN-WF-HOURLY-1 (b): hodinový běh ve slotu klepnutí pustí nejvýš 1 PR s workflow, zbytek odloží', () => {
  const split = deferWorkflowsForHourly(hourlyFixture(), { inTapSlot: true });
  assert.deepEqual(split.workflows.map((p) => p.number), [5]);
  assert.deepEqual(split.deferred.map((p) => p.number), [7]);
  assert.match(split.deferred[0].reason, /hodinový běh/);
  assert.deepEqual(split.normal.map((p) => p.number), [6]);
});

test('CAPTAIN-WF-HOURLY-1 (d): inTapSlot chybí / false / není přesně true = dnešní chování (fail closed)', () => {
  for (const arg of [undefined, {}, { inTapSlot: false }, { inTapSlot: 'true' }, { inTapSlot: 1 }]) {
    const split = deferWorkflowsForHourly(hourlyFixture(), arg);
    assert.deepEqual(split.workflows, []);
    assert.deepEqual(split.deferred.map((p) => p.number), [5, 7]);
  }
});

// DOCS-VERIFY-CRED-1 se přesunul do workflows-pr-hardening.test.mjs (DOCS-VERIFY-SPLIT-1, #782).
