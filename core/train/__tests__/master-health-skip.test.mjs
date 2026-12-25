// Ported from <upstream> scripts/release/__tests__/master-health-skip.test.mjs (decision tests; the workflow YAML test moves with templates to T2c2b3).
// CHECKFULL-DEDUP-1 (#914): the default-branch health watcher skips check:full only over a tree tested by the captain's gate. node --test, no network (fake GitHub client).
// Port: `defaultBranch` is explicit (main), the repo is a neutral owner/repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideSkip, findDispatchBefore } from '../cli/master-health-skip.mjs';
import { GATE_CONTEXT, gateStatusPayload } from '#core/gate/gate-status.mjs';

const DB = 'main';
const REPO = 'acme/widgets';
// PR #898 → master 51e206f8 (rodič 5531f461), strom fb22ca18, hlava 515b3f67.
const SHA = '51e206f89f0543cf5058b4d46737840ed1edce31';
const BEFORE = '5531f46181dbb35c44522f2950a56a8b82be0410';
const TREE = 'fb22ca1866b41d72c31af94e24c24baee4d15741';
const HEAD = '515b3f67303d2485f3f83a82d1b5742a12b0d885';
const RUN = `https://github.com/${REPO}/actions/runs/41674824468`;

/** Razítko přesně tak, jak ho zapisuje kapitán (gate-stamp.mjs → gateStatusPayload). */
const captainStamp = (over = {}) => ({
  ...gateStatusPayload({ result: 'success', kind: 'code', source: 'captain', sha: HEAD, targetUrl: RUN }),
  creator: { login: 'github-actions[bot]' },
  ...over,
});

function scenario(over = {}) {
  const s = {
    parents: [BEFORE], tree: TREE, headTree: TREE,
    pulls: [{ number: 898, merged_at: '2026-11-03T16:49:00Z', merge_commit_sha: SHA, base: { ref: DB }, head: { sha: HEAD } }],
    statuses: [captainStamp(), { context: 'release-train/review-sha', state: 'success', creator: { login: 'acme-owner' } }],
    fail: null,
    ...over,
  };
  return {
    repo: REPO,
    async call(method, path) {
      assert.equal(method, 'GET', 'skript smí jen číst');
      if (s.fail && path.startsWith(s.fail)) throw new Error('HTTP 502 Bad Gateway');
      if (path === `/commits/${SHA}`) return { sha: SHA, parents: s.parents.map((sha) => ({ sha })), commit: { tree: { sha: s.tree } } };
      if (path === `/commits/${SHA}/pulls`) return s.pulls;
      if (path === `/git/commits/${HEAD}`) return { sha: HEAD, tree: { sha: s.headTree } };
      if (path === `/commits/${HEAD}/statuses?per_page=100`) return s.statuses;
      throw new Error(`neočekávané volání ${path}`);
    },
  };
}
const input = (over = {}) => ({ sha: SHA, before: BEFORE, eventName: 'push', gateKind: 'code', defaultBranch: DB, ...over });

test('shoda stromu + zelené razítko kapitána → skip s odkazem na běh brány', async () => {
  const r = await decideSkip(scenario(), input());
  assert.equal(r.skip, true, r.reason);
  assert.equal(r.run, RUN);
  assert.equal(r.pr, 898);
  assert.match(r.reason, /otestovala brána/);
});

test('razítko --docs-only stačí jen commitu třídy docs', async () => {
  const docs = scenario({ statuses: [captainStamp(gateStatusPayload({ result: 'success', kind: 'docs', source: 'captain', sha: HEAD, targetUrl: RUN }))] });
  assert.equal((await decideSkip(docs, input({ gateKind: 'docs' }))).skip, true);
  const r = await decideSkip(docs, input({ gateKind: 'code' }));
  assert.equal(r.skip, false);
  assert.match(r.reason, /--docs-only/);
});

const fullCases = [
  ['jiný strom (master se mezitím pohnul, např. PR #885)', scenario({ headTree: 'f'.repeat(40) }), input(), /strom hlavy/],
  ['chybějící razítko', scenario({ statuses: [] }), input(), /nemá razítko/],
  ['poslední razítko červené (novější přebije starší zelené)', scenario({ statuses: [captainStamp({ state: 'failure' }), captainStamp()] }), input(), /failure/],
  ['razítko nezapsal github-actions[bot]', scenario({ statuses: [captainStamp({ creator: { login: 'acme-owner' } })] }), input(), /nezapsal/],
  ['razítko merge-pr.sh (ne kapitán)', scenario({ statuses: [captainStamp(gateStatusPayload({ result: 'success', source: 'manual', sha: HEAD, targetUrl: RUN }))] }), input(), /není od brány kapitána/],
  ['razítko dávky (mezistrom)', scenario({ statuses: [captainStamp(gateStatusPayload({ result: 'success', source: 'batch', tree: TREE, sha: HEAD, targetUrl: RUN }))] }), input(), /není od brány kapitána/],
  ['razítko s jinou hlavou', scenario({ statuses: [captainStamp({ description: '✅ check:full · kapitán · hlava deadbeef' })] }), input(), /jinou hlavu/],
  ['odkaz na běh mimo repo', scenario({ statuses: [captainStamp({ target_url: 'https://github.com/evil/repo/actions/runs/1' })] }), input(), /odkaz na běh/],
  ['ruční push (žádné sloučené PR)', scenario({ pulls: [] }), input(), /ruční push/],
  ['PR sloučené do jiné větve', scenario({ pulls: [{ number: 1, merged_at: 'x', merge_commit_sha: SHA, base: { ref: 'dev' }, head: { sha: HEAD } }] }), input(), /ruční push/],
  ['push více commitů (rodič ≠ before)', scenario(), input({ before: 'a'.repeat(40) }), /víc než jeden commit/],
  ['merge commit (dva rodiče)', scenario({ parents: [BEFORE, HEAD] }), input(), /2 rodičů/],
  ['chybí výchozí větev (nehádá se)', scenario(), input({ defaultBranch: undefined }), /defaultBranch/],
  ['ruční spuštění workflow', scenario(), input({ eventName: 'workflow_dispatch' }), /není push/],
  ['nový master (before = nuly)', scenario(), input({ before: '0'.repeat(40) }), /before/],
  ['chyba API (statusy)', scenario({ fail: `/commits/${HEAD}/statuses` }), input(), /chyba API/],
  ['chyba API (commit)', scenario({ fail: `/commits/${SHA}` }), input(), /chyba API/],
];
for (const [name, gh, inp, re] of fullCases) {
  test(`plná brána: ${name}`, async () => {
    const r = await decideSkip(gh, inp);
    assert.equal(r.skip, false, `čekal jsem plnou bránu, dostal: ${r.reason}`);
    assert.match(r.reason, re);
  });
}

test('razítko kapitána a regex přeskočení se nerozešly (kontext + popis z gateStatusPayload)', () => {
  const p = gateStatusPayload({ result: 'success', kind: 'code', source: 'captain', sha: HEAD });
  assert.equal(p.context, GATE_CONTEXT);
  assert.equal(p.description, `✅ check:full · kapitán · hlava ${HEAD.slice(0, 8)}`);
});

// ── CI-KAPACITA-1 (#2091): dispatch z after_merge po dávce kapitána ──
// Dávka o 3 PR (A, B, C = vrchol masteru), stejný běh brány; před ní commit P jiného běhu.
const BOT = 'github-actions[bot]';
const BATCH_RUN = `https://github.com/${REPO}/actions/runs/50000000001`;
const OTHER_RUN = `https://github.com/${REPO}/actions/runs/50000000002`;
const sha = (c) => c.repeat(40);
const CHAIN = { C: SHA, B: sha('b'), A: sha('a'), P: sha('9'), Q: sha('8') }; // C → B → A → P → Q (rodič vždy další)
const NEXT = { C: 'B', B: 'A', A: 'P', P: 'Q' };
const headOf = (k) => sha(String(k.charCodeAt(0) % 10));

function batchStamp(k, over = {}) {
  const h = headOf(k);
  return { ...gateStatusPayload({ result: 'success', source: 'batch', tree: TREE, sha: h, targetUrl: BATCH_RUN }), creator: { login: BOT }, ...over };
}

/** `over.stamps[k]` přepíše seznam statusů PR commitu k; `over.walk` = pořadí commitů (default všech 5 s P/Q mimo běh). */
function batchScenario(over = {}) {
  const stamps = { C: [batchStamp('C')], B: [batchStamp('B')], A: [batchStamp('A')], P: [{ ...captainStamp(), target_url: OTHER_RUN }], Q: [{ ...captainStamp(), target_url: OTHER_RUN }], ...over.stamps };
  const byHead = Object.fromEntries(Object.keys(CHAIN).map((k) => [headOf(k), k]));
  const log = [];
  return {
    repo: REPO,
    log,
    async call(method, path) {
      assert.equal(method, 'GET');
      log.push(path);
      if (over.fail && path.startsWith(over.fail)) throw new Error('HTTP 502 Bad Gateway');
      for (const [k, c] of Object.entries(CHAIN)) {
        if (path === `/commits/${c}`) return { sha: c, parents: NEXT[k] ? [{ sha: CHAIN[NEXT[k]] }] : [], commit: { tree: { sha: over.tree ?? TREE } } };
        if (path === `/commits/${c}/pulls`) return [{ number: 100 + k.charCodeAt(0), merged_at: 'x', merge_commit_sha: c, base: { ref: DB }, head: { sha: headOf(k) } }];
      }
      const m = /^\/git\/commits\/([0-9a-f]{40})$/.exec(path);
      if (m && byHead[m[1]]) return { sha: m[1], tree: { sha: over.headTree ?? TREE } };
      const s = /^\/commits\/([0-9a-f]{40})\/statuses\?per_page=100$/.exec(path);
      if (s && byHead[s[1]]) return stamps[byHead[s[1]]];
      throw new Error(`neočekávané volání ${path}`);
    },
  };
}
const dispatchInput = (over = {}) => ({ sha: SHA, before: CHAIN.P, eventName: 'workflow_dispatch', actor: BOT, gateKind: 'code', defaultBranch: DB, ...over });

test('dispatch od bota po dávce o 3 PR (stejný běh brány, plný strom) → skip, before = rodič prvního PR dávky', async () => {
  const gh = batchScenario();
  const r = await decideSkip(gh, dispatchInput());
  assert.equal(r.skip, true, r.reason);
  assert.equal(r.run, BATCH_RUN);
  assert.equal(r.before, CHAIN.P);
  assert.equal((await findDispatchBefore(batchScenario(), SHA, DB)).before, CHAIN.P);
});

test('mutace: dispatch od člověka se stejnými daty → plná brána', async () => {
  const r = await decideSkip(batchScenario(), dispatchInput({ actor: 'acme-owner' }));
  assert.equal(r.skip, false);
  assert.match(r.reason, /ruční spuštění/);
  assert.match(r.reason, /není push/);
});

test('mutace: strom hlavy se liší v jediném znaku → plná brána', async () => {
  const r = await decideSkip(batchScenario({ headTree: `${TREE.slice(0, 39)}0` }), dispatchInput());
  assert.equal(r.skip, false);
  assert.match(r.reason, /strom hlavy/);
});

test('mutace: razítko ❌ nebo od jiného uživatele než github-actions[bot] → plná brána', async () => {
  const red = await decideSkip(batchScenario({ stamps: { C: [batchStamp('C', { state: 'failure', description: '❌ check:full · dávka x · hlava y' })] } }), dispatchInput());
  assert.equal(red.skip, false);
  const foreign = await decideSkip(batchScenario({ stamps: { C: [batchStamp('C', { creator: { login: 'acme-owner' } })] } }), dispatchInput());
  assert.equal(foreign.skip, false);
});

test('mutace: razítko nese jiný strom než master (prefix 8 znaků) → plná brána', async () => {
  const bad = { ...gateStatusPayload({ result: 'success', source: 'batch', tree: 'deadbeef'.padEnd(40, '0'), sha: headOf('C'), targetUrl: BATCH_RUN }), creator: { login: BOT } };
  const r = await decideSkip(batchScenario({ stamps: { C: [bad] } }), dispatchInput());
  assert.equal(r.skip, false);
  assert.match(r.reason, /jiný strom/);
});

test('mutace: konec dávky se nenajde do 8 kroků (9+ commitů téhož běhu brány) → plná brána', async () => {
  const c = (n) => n.toString(16).padStart(40, '0');
  const gh = {
    repo: REPO,
    async call(_m, path) {
      const n = parseInt(/^\/(?:commits|git\/commits)\/([0-9a-f]{40})/.exec(path)?.[1] ?? '0', 16);
      if (/\/pulls$/.test(path)) return [{ number: n, merged_at: 'x', merge_commit_sha: c(n), base: { ref: DB }, head: { sha: c(n + 1000) } }];
      if (/\/statuses/.test(path)) return [{ ...batchStamp('C'), creator: { login: BOT } }];
      return { parents: [{ sha: c(n - 1) }], commit: { tree: { sha: TREE } } };
    },
  };
  const w = await findDispatchBefore(gh, c(100), DB);
  assert.equal(w.before, undefined);
  assert.match(w.reason, /konec dávky nenalezen/);
});

test('mutace: předchozí commit nese razítko jiného běhu, ale before z workflowu je jiný → plná brána', async () => {
  const r = await decideSkip(batchScenario(), dispatchInput({ before: CHAIN.Q }));
  assert.equal(r.skip, false);
  assert.match(r.reason, /liší od dopočteného/);
});

test('nový tvar razítka kapitána „kapitán · strom T, hlava H“ u push → skip (regrese)', async () => {
  const stamp = { ...gateStatusPayload({ result: 'success', source: 'captain', tree: TREE, sha: HEAD, targetUrl: RUN }), creator: { login: BOT } };
  assert.equal(stamp.description, `✅ check:full · kapitán · strom ${TREE.slice(0, 8)}, hlava ${HEAD.slice(0, 8)}`);
  const r = await decideSkip(scenario({ statuses: [stamp] }), input());
  assert.equal(r.skip, true, r.reason);
});

test('chyba API v kterémkoli kroku dispatche → plná brána', async () => {
  for (const fail of [`/commits/${CHAIN.C}`, `/commits/${CHAIN.B}/pulls`, '/commits/' + headOf('B') + '/statuses', `/git/commits/${headOf('C')}`]) {
    const r = await decideSkip(batchScenario({ fail }), dispatchInput());
    assert.equal(r.skip, false, fail);
  }
});


test('workflow: the dispatch finds BEFORE in a shell step (gh api), max 8 commits, no code from the repo; the default branch and the gate context are not literals of the project', async () => {
  const { readFileSync } = await import('node:fs');
  const wf = readFileSync(new URL('../../../.github/workflows/teamwain-lib-master-health.yml', import.meta.url), 'utf8');
  const step = wf.split('- name: State before the batch')[1].split('- name: Decision (master-health-skip)')[0];
  assert.match(step, /for i in 1 2 3 4 5 6 7 8; do/);
  assert.match(step, /gh api/);
  assert.doesNotMatch(step, /node |npm |\.mjs/);
  assert.match(step, /select\(\.context == "brana\/check-full"\)/);
  assert.equal(GATE_CONTEXT, 'brana/check-full', 'the shell step names the gate context literally - it must equal the constant');
  assert.doesNotMatch(step, /"master"|refs\/heads\/master/);
  assert.doesNotMatch(wf, /workflow_dispatch:\s*\n\s+inputs:/, 'the dispatch has no inputs');
});
