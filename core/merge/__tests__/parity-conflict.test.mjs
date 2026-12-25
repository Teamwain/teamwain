// Parity with upstream release/__tests__/conflict.test.mjs: captain resolves a conflict with the base branch only in allowlisted
// generated files — real git (bare "origin" + captain clone), no network. Project rules are injected via the `allowlist` param.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { globToRegExp, matchRule } from '#core/merge/conflict-allowlist.mjs';
import { COMMIT_SUBJECT_PREFIX, githubConflictResolver, makeGit, resolveConflict, stripGenerated, unionFromMarked } from '#core/merge/conflict-resolve.mjs';
import { ALLOW, BASE, CODE, DOC, FP, GEN, ID, REF, ZAP, ZAP_HEAD, okGen, run, scenario, write } from './parity-helpers.mjs';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

test('allowlist: vzory a strategie', () => {
  const m = (p, list = ALLOW) => matchRule(p, list);
  assert.equal(m(FP).strategy, 'master');
  assert.equal(m('dist/fingerprints/sub/x.json').strategy, 'master');
  assert.equal(m(ZAP).strategy, 'union');
  assert.equal(m(`${GEN}/README.md`).strategy, 'generated');
  assert.equal(m(`${GEN}/functions/x.md`).strategy, 'generated');
  assert.equal(m('docs/architecture/a/b.md').strategy, 'generated');
  for (const p of [CODE, `${GEN}/data.json`, 'dist/svc-registry.json', 'docs/registry-x.md', '.github/workflows/ci.yml', 'claude.md']) assert.equal(m(p), null, p);
  // extension after a split of the registry = just a new row with an existing strategy
  const ext = [{ pattern: 'docs/registry/**', strategy: 'union' }];
  assert.equal(m('docs/registry/Z-A.md', ext).strategy, 'union');
  assert.ok(globToRegExp('a/**/*.md').test('a/x.md'));
});

test('stripGenerated: verze lišící se jen v blocích a bannerech jsou po odříznutí stejné', () => {
  const a = DOC('| a |', 'unverified');
  const b = DOC('| b |\n| c |', 'anchors_ok');
  assert.equal(stripGenerated(a), stripGenerated(b));
  assert.notEqual(stripGenerated(a), stripGenerated(DOC('| a |', 'unverified', 'Other manual text.')));
  const inline = '## H\n<!-- ANCHOR-STATUS-INLINE -->\n> Anchors ok.\nText\n';
  assert.equal(stripGenerated(inline), '## H\nText\n');
});

test('unionFromMarked: master → PR, duplicitní řádek jednou, próza a stejné ID odmítnuty', () => {
  const m = '| # |\n|---|\n<<<<<<< PR\n| Z-B | pr |\n| Z-S | same |\n=======\n| Z-A | master |\n| Z-S | same |\n>>>>>>> master\n';
  assert.equal(unionFromMarked(m).text, '| # |\n|---|\n| Z-A | master |\n| Z-S | same |\n| Z-B | pr |\n');
  assert.match(unionFromMarked('<<<<<<< PR\nSentence.\n=======\n| Z-A | x |\n>>>>>>> master\n').problem, /mimo řádky tabulky/);
  assert.match(unionFromMarked('<<<<<<< PR\n| Z5 | pr version |\n=======\n| Z5 | master version |\n>>>>>>> master\n').problem, /Z5 upravily obě strany/);
});

// ── resolveConflict over real git ───────────────────────────────────────────────────────────────────────────────────

test('konflikt jen v allowlistu → vyřešeno, pushnuto (bez force), generátory spuštěné', async () => {
  const s = scenario({
    main: { [FP]: '{"commit":"main"}\n', [ZAP]: `${ZAP_HEAD}| Z-MASTER | from base |\n`, [REF]: DOC('| master |', 'anchors_ok'), 'src/b.ts': 'export const b = 2;\n' },
    pr: { [FP]: '{"commit":"pr"}\n', [ZAP]: `${ZAP_HEAD}| Z-PR | from PR |\n`, [REF]: DOC('| pr |', 'unverified'), [CODE]: 'export const a = 3;\n' },
  });
  try {
    const calls = [];
    const r = await run(s, okGen(calls));
    assert.equal(r.ok, true, r.reason);
    assert.deepEqual(r.files, [{ path: FP, strategy: 'master' }, { path: ZAP, strategy: 'union' }, { path: REF, strategy: 'generated' }]);
    assert.deepEqual(calls, [[FP, ZAP, REF]]);
    assert.equal(s.originHead(), r.sha);
    assert.match(r.subject, new RegExp(`^${esc(COMMIT_SUBJECT_PREFIX)} \\(${esc(FP)}, ${esc(ZAP)}, ${esc(REF)}\\)$`));
    // merge commit: parents = PR head + base branch (no history rewrite)
    const parents = s.git(['rev-list', '--parents', '-n', '1', r.sha]).stdout.trim().split(' ');
    assert.equal(parents[1], s.headSha);
    assert.equal(s.show(FP), '{"commit":"main"}\n');
    assert.equal(s.show(ZAP), `${ZAP_HEAD}| Z-MASTER | from base |\n| Z-PR | from PR |\n`);
    assert.equal(s.show(REF), DOC('| master |', 'anchors_ok'));
    assert.equal(s.show(CODE), 'export const a = 3;\n');
    assert.equal(s.show('src/b.ts'), 'export const b = 2;\n');
  } finally { s.cleanup(); }
});

test('smíšený konflikt (allowlist + kód) → ship-blocked se seznamem souborů mimo allowlist, nic se nepushne', async () => {
  const s = scenario({ main: { [FP]: '{"commit":"main"}\n', [CODE]: 'export const a = 2;\n' }, pr: { [FP]: '{"commit":"pr"}\n', [CODE]: 'export const a = 3;\n' } });
  try {
    const r = await run(s);
    assert.equal(r.ok, false);
    assert.ok(!r.deferred);
    assert.match(r.reason, /mimo allowlist.*src\/a\.ts/);
    assert.deepEqual(r.files, [CODE]);
    assert.equal(s.originHead(), s.headSha);
  } finally { s.cleanup(); }
});

test('konflikt jen v kódu → ship-blocked', async () => {
  const s = scenario({ main: { [CODE]: 'export const a = 2;\n' }, pr: { [CODE]: 'export const a = 3;\n' } });
  try {
    const r = await run(s);
    assert.equal(r.ok, false);
    assert.match(r.reason, /src\/a\.ts/);
    assert.equal(s.originHead(), s.headSha);
  } finally { s.cleanup(); }
});

test('konflikt ve workflow → odloženo (how: workflows-conflict), nic se nepushne', async () => {
  const s = scenario({
    main: { '.github/workflows/ci.yml': 'name: ci-main\n', [FP]: '{"commit":"main"}\n' },
    pr: { '.github/workflows/ci.yml': 'name: ci-pr\n', [FP]: '{"commit":"pr"}\n' },
  });
  try {
    const r = await run(s);
    assert.equal(r.deferred, true);
    assert.equal(r.how, 'workflows-conflict');
    assert.deepEqual(r.files, ['.github/workflows/ci.yml']);
    assert.equal(s.originHead(), s.headSha);
  } finally { s.cleanup(); }
});

test('master přináší změnu workflow (bez konfliktu v ní) → odloženo jako #438 (push by token bez workflows neprošel)', async () => {
  const s = scenario({ main: { '.github/workflows/new.yml': 'name: new\n', [FP]: '{"commit":"main"}\n' }, pr: { [FP]: '{"commit":"pr"}\n' } });
  try {
    const r = await run(s);
    assert.equal(r.deferred, true);
    assert.equal(r.how, 'workflows');
    assert.equal(s.originHead(), s.headSha);
  } finally { s.cleanup(); }
});

test('CAPTAIN-WF-1: master přináší změnu workflow + token cesty „workflow“ (workflowsAllowed) → vyřešeno a pushnuto', async () => {
  const s = scenario({ main: { '.github/workflows/new.yml': 'name: new\n', [FP]: '{"commit":"main"}\n' }, pr: { [FP]: '{"commit":"pr"}\n' } });
  try {
    const r = await run(s, okGen(), { workflowsAllowed: true });
    assert.equal(r.ok, true);
    assert.equal(s.originHead(), r.sha);
    assert.equal(s.show('.github/workflows/new.yml'), 'name: new\n');
  } finally { s.cleanup(); }
});

test('CAPTAIN-WF-1: konflikt PŘÍMO ve workflow se neřeší ani s tokenem cesty „workflow“ → odloženo (ruční merge)', async () => {
  const s = scenario({ main: { '.github/workflows/ci.yml': 'name: ci-main\n' }, pr: { '.github/workflows/ci.yml': 'name: ci-pr\n' } });
  try {
    const r = await run(s, okGen(), { workflowsAllowed: true });
    assert.equal(r.deferred, true);
    assert.equal(r.how, 'workflows-conflict');
    assert.equal(s.originHead(), s.headSha);
  } finally { s.cleanup(); }
});

test('generátor selže → ship-blocked s důvodem, nic se nepushne', async () => {
  const s = scenario({ main: { [REF]: DOC('| master |', 'anchors_ok') }, pr: { [REF]: DOC('| pr |', 'unverified') } });
  try {
    const r = await run(s, async () => ({ ok: false, reason: 'docs-generate skončil kódem 1: boom' }));
    assert.equal(r.ok, false);
    assert.match(r.reason, /generátor selhal: docs-generate skončil kódem 1: boom/);
    assert.equal(s.originHead(), s.headSha);
  } finally { s.cleanup(); }
});

test('generátor přepíše vygenerovaný blok → změna jde do commitu; změna mimo allowlist → ship-blocked', async () => {
  const conflict = { main: { [REF]: DOC('| master |', 'anchors_ok') }, pr: { [REF]: DOC('| pr |', 'unverified') } };
  const s = scenario(conflict);
  try {
    const r = await run(s, async (wd) => { writeFileSync(join(wd, REF), DOC('| regenerated |', 'anchors_ok')); writeFileSync(join(wd, `${GEN}/other.md`), DOC('| new block |', 'anchors_ok')); return { ok: true }; });
    assert.equal(r.ok, true, r.reason);
    assert.equal(s.show(REF), DOC('| regenerated |', 'anchors_ok'));
    assert.equal(s.show(`${GEN}/other.md`), DOC('| new block |', 'anchors_ok'));
  } finally { s.cleanup(); }
  const t = scenario(conflict);
  try {
    const r = await run(t, async (wd) => { writeFileSync(join(wd, CODE), 'hack\n'); return { ok: true }; });
    assert.equal(r.ok, false);
    assert.match(r.reason, /generátor změnil soubor mimo vygenerované oblasti: src\/a\.ts/);
    assert.equal(t.originHead(), t.headSha);
  } finally { t.cleanup(); }
});

test('pk_docs: konflikt v ručním textu (mimo bloky) → ship-blocked', async () => {
  const s = scenario({ main: { [REF]: DOC('| master |', 'anchors_ok', 'Base text.') }, pr: { [REF]: DOC('| pr |', 'unverified', 'PR text.') } });
  try {
    const r = await run(s);
    assert.equal(r.ok, false);
    assert.match(r.reason, /gen_docs\/ref\.md: konflikt i mimo vygenerované bloky/);
  } finally { s.cleanup(); }
});

test('zapojeni.md: obě strany upravily týž řádek → ship-blocked (union by zdvojil ID)', async () => {
  const s = scenario({ main: { [ZAP]: ZAP_HEAD.replace('first', 'main') }, pr: { [ZAP]: ZAP_HEAD.replace('first', 'PR') } });
  try {
    const r = await run(s);
    assert.equal(r.ok, false);
    assert.match(r.reason, /Z1 upravily obě strany/);
  } finally { s.cleanup(); }
});

test('GitHub hlásí konflikt, lokálně čistý merge → nic se nepushne', async () => {
  const s = scenario({ main: { 'src/b.ts': 'b\n' }, pr: { 'src/c.ts': 'c\n' } });
  try {
    const r = await run(s);
    assert.equal(r.ok, false);
    assert.match(r.reason, /lokální merge je čistý/);
    assert.equal(s.originHead(), s.headSha);
  } finally { s.cleanup(); }
});

test('větev PR se mezitím pohnula → nic se nedělá', async () => {
  const s = scenario({ main: { [FP]: '{"commit":"main"}\n' }, pr: { [FP]: '{"commit":"pr"}\n' } });
  try {
    const r = await resolveConflict({ git: s.git, workdir: s.work, baseRef: BASE, headRef: 'feat/x', headSha: 'f'.repeat(40), generators: okGen(), allowlist: ALLOW });
    assert.equal(r.ok, false);
    assert.match(r.reason, /větev PR se mezitím změnila/);
  } finally { s.cleanup(); }
});

test('push odmítnut (větev se pohnula po fetchi) → ship-blocked, žádný force', async () => {
  const s = scenario({ main: { [FP]: '{"commit":"main"}\n' }, pr: { [FP]: '{"commit":"pr"}\n' } });
  try {
    s.seed(['checkout', '-q', 'feat/x']);
    write(join(s.root, 'seed'), { 'src/c.ts': 'x\n' });
    s.seed(['add', '-A']); s.seed(['commit', '-q', '-m', 'author meanwhile']); s.seed(['push', '-q', 'origin', 'feat/x']);
    const moved = s.originHead();
    const r = await run(s);
    assert.equal(r.ok, false);
    assert.match(r.reason, /push vyřešeného konfliktu odmítnut/);
    assert.equal(s.originHead(), moved);
  } finally { s.cleanup(); }
});

test('githubConflictResolver: klon, merge, push do holého repa (jako v jobu prepare)', async () => {
  const s = scenario({ main: { [FP]: '{"commit":"main"}\n' }, pr: { [FP]: '{"commit":"pr"}\n' } });
  const prevEnv = Object.fromEntries(Object.keys(ID).map((k) => [k, process.env[k]]));
  Object.assign(process.env, ID);
  try {
    // --filter=blob:none on a local bare repo: allow the filter (GitHub does it by itself)
    makeGit(s.origin)(['config', 'uploadpack.allowFilter', 'true']);
    const resolve = githubConflictResolver({ repo: 'acme/demo', token: '', remoteUrl: `file://${s.origin}`, allowlist: ALLOW });
    const r = await resolve({ head: { sha: s.headSha, ref: 'feat/x' }, base: { ref: BASE } });
    assert.equal(r.ok, true, r.reason);
    assert.equal(s.originHead(), r.sha);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    s.cleanup();
  }
});
