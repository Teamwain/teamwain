// T2r1b: queue part of the port PM 52b4414 → 8e2a265 — owner actor (#1255), letter case in the Opus-only gates, dead dependencies (HARNESS-1E),
// the linear import parser (#1298), pickRows. Names of upstream tests are kept (names with the upstream project identity are in docs/testy-parita-aliasy.json).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { dayClaimProblems, forbiddenTouches, pickDayClaim, pickRows, sharedBoth } from '#core/queue/day-claim.mjs';
import { isOwnerActor, OWNER_APPS, pickNightClaim, reviewProblems, sensitiveTouches } from '#core/queue/night-claim.mjs';
import { opusOnlyPatterns } from '#core/queue/issue-repo-check.mjs';
import { deadDeps } from '#core/queue/night-queue.mjs';
import { main } from '#core/queue/bin/prompt-queue.mjs';
import { importSpecifiers } from '#core/queue/test-importers.mjs';
import { gitBatchReader } from '#core/queue/bin/repo-inputs.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { matchRule } from '#core/merge/conflict-allowlist.mjs';
import { cfg, claimNight, nightBody, OWNER, ready, review, SECTIONS } from './parity-helpers.mjs';
import { queueProject, runCli } from './queue-cli-helpers.mjs';

const ROOT = queueProject();
const DAY = '2026-10-27T10:00:00Z';
const sp = (...s) => s.join('/'); // synthetic paths are composed at run time (input of pure functions only)

function body({ meta = {} } = {}) {
  const m = { label: 'DEN', model: 'sonnet', priority: '2', risk: 'B', touches: 'api/site/a.ts', budget: '60', ...meta };
  const head = Object.entries(m).map(([k, v]) => `${k}: ${v}`).join('\n');
  return [`<!-- prompt-meta v1\n${head}\n-->`, '', '# název', 'MODEL: Sonnet', ...SECTIONS.flatMap((s) => [s, '- text'])].join('\n');
}
const dayReview = (b) => review(b, { created_at: '2026-10-27T08:00:00Z', updated_at: '2026-10-27T08:00:00Z' });
const issue = (number, over = {}, b = body()) => ({ number, state: 'open', user: { login: OWNER }, body: b, labels: ['prompt', 'prompt:pripraveno'], author_association: 'OWNER', comments: [dayReview(b)], ...over });
const decide = (issues, n, routineModel = 'sonnet') => dayClaimProblems(issues, { n, routineModel, now: new Date(DAY), actors: [OWNER] }, cfg);
const withActor = (over) => ({ ...issue(10), ...over });

describe('#1255 velikost písmen v bránách', () => {
  for (const t of [sp('Scripts', 'IAM', 'x.mjs'), sp('scripts', 'Security', 'a.mjs'), sp('docs', 'CLAUDE.MD'), 'Firestore.Rules']) {
    test(`${t} → jen Opus`, () => {
      const patterns = ['scripts/iam/**', 'scripts/security/**', '*.rules', 'CLAUDE.md'];
      assert.equal(forbiddenTouches([t], patterns).length, 1, t);
    });
  }
  test('běžná cesta Teamwain → ne', () => {
    assert.deepEqual(forbiddenTouches([sp('tools', 'queue', 'lib', 'dispatch.mjs')], ['scripts/iam/**', 'CLAUDE.md']), []);
  });
  test('sensitiveTouches chytí i jiné písmena (riziko B noci)', () => {
    assert.ok(sensitiveTouches([sp('.GitHub', 'workflows')], loadRisk()).length > 0);
  });
  test('allowlist konfliktů kapitána zůstává přesný (PK_DOCS → mimo allowlist)', () => {
    assert.equal(matchRule(sp('DOCS_UPPER', 'a.md')), null);
  });
});

describe('#1255 opusOnlyPatterns: prázdný seznam = fail closed', () => {
  const wq = (day) => ({ limits: { day } });
  test('prázdné opusOnlyTouches + neprázdné forbiddenTouches → záloha', () => {
    assert.deepEqual(opusOnlyPatterns(wq({ opusOnlyTouches: [], forbiddenTouches: ['a/**'] })), ['a/**']);
  });
  test('obě prázdné / chybí / ne pole / špatný prvek → null', () => {
    assert.equal(opusOnlyPatterns(wq({ opusOnlyTouches: [], forbiddenTouches: [] })), null);
    assert.equal(opusOnlyPatterns(wq({})), null);
    assert.equal(opusOnlyPatterns(wq({ opusOnlyTouches: 'x' })), null);
    assert.equal(opusOnlyPatterns(wq({ opusOnlyTouches: ['a', ''] })), null);
    assert.equal(opusOnlyPatterns(null), null);
  });
  test('dayClaimProblems bez vzorů → důvod „fail closed“', () => {
    const empty = { ...cfg, limits: { ...cfg.limits, day: { ...cfg.limits.day, opusOnlyTouches: [], forbiddenTouches: [] } } };
    assert.match(dayClaimProblems([issue(10)], { n: 10, routineModel: 'sonnet', now: new Date(DAY), actors: [OWNER] }, empty).reasons.join(' '), /fail closed/);
  });
});

describe('#1255 isOwnerActor', () => {
  const ok = { author_association: 'OWNER', user: { login: OWNER } };
  test('OWNER + trusted login (bez app / app claude) projde', () => {
    assert.equal(isOwnerActor(ok, cfg, [OWNER]), true);
    assert.equal(isOwnerActor({ ...ok, performed_via_github_app: null }, cfg, [OWNER]), true);
    assert.equal(isOwnerActor({ ...ok, performed_via_github_app: { slug: OWNER_APPS[0] } }, cfg, [OWNER]), true);
  });
  test('jiný login, jiná app, chybějící user → neprojde', () => {
    assert.equal(isOwnerActor({ ...ok, user: { login: 'jiny' } }, cfg, [OWNER]), false);
    assert.equal(isOwnerActor({ ...ok, performed_via_github_app: { slug: 'jina-app' } }, cfg, [OWNER]), false);
    assert.equal(isOwnerActor({ author_association: 'OWNER' }, cfg, [OWNER]), false);
    assert.equal(isOwnerActor({ ...ok, author_association: 'CONTRIBUTOR' }, cfg, [OWNER]), false);
    assert.equal(isOwnerActor(ok, cfg, []), false, 'empty trust.actors = nobody (fail closed)');
  });
  test('den: issue od jiného loginu / jiné app / bez user se nebere; claude app ano', () => {
    assert.match(decide([withActor({ user: { login: 'jiny' } })], 10).reasons.join(' '), /trust\.actors/);
    assert.match(decide([withActor({ performed_via_github_app: { slug: 'jina-app' } })], 10).reasons.join(' '), /aplikace/);
    assert.equal(decide([withActor({ user: undefined })], 10).ok, false);
    assert.equal(decide([withActor({ performed_via_github_app: { slug: 'claude' } })], 10).ok, true);
  });
  test('revize zadání od OWNER s jiným loginem se nepočítá', () => {
    const i = issue(10);
    const foreign = { ...i, comments: i.comments.map((c) => ({ ...c, user: { login: 'jiny' } })) };
    assert.match(reviewProblems(foreign, cfg, [OWNER]).join(' '), /chybí revize zadání/);
  });
  test('noc: issue od jiného loginu se nebere', () => {
    const pick = (i) => pickNightClaim([i], { now: new Date('2026-10-21T20:30:00Z'), actors: [OWNER] }, cfg).rows[0].reasons.join(' ');
    assert.match(pick({ ...issue(10), user: { login: 'jiny' } }), /trust\.actors/);
  });
});

test('nepočítá se rezervace před 22:00, od ne-OWNER, zrušená ani s jiným loginem (#1255)', async () => {
  const night = '2026-10-21T22:30:00Z';
  const rez = (id, created_at, over = {}) => ({ id, author_association: 'OWNER', user: { login: OWNER }, created_at, body: `## NOC rezervace s${id}`, ...over });
  const issuesWith = (comments) => ({ issues: {
    101: ready({}, nightBody({ meta: { touches: 'console/src/a.ts' } })),
    200: ready({ labels: ['prompt', 'prompt:review'], comments }, nightBody({ meta: { touches: 'console/src/zz.ts' } })),
  } });
  const foreign = { user: { login: 'jiny' } };
  assert.equal(claimNight(issuesWith([rez(1, '2026-10-21T15:00:00Z'), rez(2, night, { author_association: 'NONE' }), rez(3, night, { body: '## NOC rezervace-zrušena s3' }), rez(4, night), rez(5, night)])).out, '101');
  assert.equal(claimNight(issuesWith([rez(1, night), rez(2, night, foreign), rez(3, night, foreign), rez(4, night, foreign)])).out, '101');
});

describe('DISPECER-VICE-ZA-TICK: pickRows / pickDayClaim limit', () => {
  const row = (number, touches, extra = {}) => ({ number, ok: true, meta: { touches, priority: number, label: `L${number}`, model: 'sonnet', ...extra }, labels: ['prompt'] });
  test('limit, exclude and colliding touches (skipped, not dropped); sharedBoth needs both sides', () => {
    const rows = [row(1, ['a/x.mjs']), row(2, ['a/']), row(3, ['b/y.mjs'])];
    assert.deepEqual(pickRows(rows, { limit: 5 }, cfg), [1, 3]);
    assert.deepEqual(pickRows(rows, { limit: 1 }, cfg), [1]);
    assert.deepEqual(pickRows(rows, { limit: 5, exclude: [1] }, cfg), [2, 3]);
    const taken = [{ touches: ['b/'], shared: [] }];
    assert.deepEqual(pickRows(rows, { limit: 5, taken }, cfg), [1]);
    assert.deepEqual(sharedBoth(['a/', 'c'], ['a', 'd']), ['a/']);
    assert.deepEqual(sharedBoth(['a/'], []), []);
  });
  test('pickDayClaim keeps number = numbers[0] (backward compatible)', () => {
    const r = pickDayClaim([issue(10)], { routineModel: 'sonnet', now: new Date(DAY), actors: [OWNER] }, cfg);
    assert.equal(r.number, 10);
    assert.deepEqual(r.numbers, [10]);
  });
});

describe('HARNESS-1E: závislost zavřená jako nesplněná = NEPLATNÉ', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dead-dep-'));
  const check = async (dep) => {
    const f = join(dir, `i-${Math.random().toString(36).slice(2)}.json`);
    writeFileSync(f, JSON.stringify({ number: 100, body: body({ meta: { depends: '#555' } }), labels: ['prompt', 'prompt:pripraveno'], dependencies: { 555: dep } }));
    const out = [];
    const rc = await main(['check', '100', '--issue-json', f], { write: (s) => out.push(s), root: ROOT });
    return { rc, out: out.join('\n') };
  };
  test('(a) closed/not_planned → NEPLATNÉ s důvodem', async () => {
    const r = await check({ state: 'closed', state_reason: 'not_planned', labels: ['prompt'] });
    assert.equal(r.rc, 1);
    assert.match(r.out, /NEPLATNÉ[\s\S]*závislost #555 zavřena jako nesplněná \(not_planned\) — upravte depends/);
  });
  test('(b) closed/completed → splněná', async () => {
    const r = await check({ state: 'closed', state_reason: 'completed', labels: ['prompt'] });
    assert.doesNotMatch(r.out, /NEPLATNÉ|nesplněná/);
  });
  test('(c) otevřená → jen „není sloučená“, ne NEPLATNÉ', async () => {
    const r = await check({ state: 'open', labels: ['prompt'] });
    assert.doesNotMatch(r.out, /zavřena jako nesplněná/);
    assert.match(r.out, /NESPUSTITELNÉ[\s\S]*#555/);
  });
  test('(d) not_planned se štítkem prompt:slouceno → splněná', async () => {
    const r = await check({ state: 'closed', state_reason: 'not_planned', labels: ['prompt:slouceno'] });
    assert.doesNotMatch(r.out, /NEPLATNÉ|nesplněná/);
  });
  test('deadDeps je čistá funkce; online větev čte stav přes API', async () => {
    const deps = { 1: { state: 'closed', state_reason: 'not_planned', labels: [] }, 2: { state: 'closed', state_reason: 'completed', labels: [] }, 3: { state: 'open', labels: [] }, 4: { state: 'closed', state_reason: null, labels: [] } };
    assert.deepEqual([...deadDeps(cfg, deps).keys()], [1, 4]);
    const online = await runCli(main, ROOT, ['check', '100'], { issues: {
      100: { body: body({ meta: { depends: '#555' } }), labels: ['prompt', 'prompt:pripraveno'] },
      555: { body: '', labels: ['prompt'], state: 'closed', state_reason: 'not_planned' },
    } });
    assert.equal(online.code, 1, online.out);
    assert.match(online.out, /#555 zavřena jako nesplněná \(not_planned\)/);
  });
});

// ── #1298: the linear parser gives the same output as the original (quadratic) regex ───────────────────────────────────────────────────
const OLD_RES = [
  /\b(?:import|export)\s+(?:[^'";]*?\sfrom\s*)?['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];
const oldSpecifiers = (text) => {
  const out = new Set();
  for (const re of OLD_RES) for (const m of String(text ?? '').matchAll(re)) if (m[1].startsWith('./') || m[1].startsWith('../')) out.add(m[1]);
  return [...out];
};

test('výkon: `import x ` × 100 000 (~900 KB) < 500 ms', () => {
  const t0 = performance.now();
  importSpecifiers('import x '.repeat(100000));
  const ms = performance.now() - t0;
  assert.ok(ms < 500, `trvalo ${ms.toFixed(0)} ms`);
});

test('výkon: mnoho klíčových slov + dlouhý běh mezer před uvozovkou < 500 ms', () => {
  const t0 = performance.now();
  importSpecifiers('import x '.repeat(5000) + ' '.repeat(500000) + "'./a'");
  const ms = performance.now() - t0;
  assert.ok(ms < 500, `trvalo ${ms.toFixed(0)} ms`);
});

test('shoda se starým regexem na menší variantě mezer', () => {
  for (const t of ['import x '.repeat(200) + ' '.repeat(2000) + "'./a'", 'import x '.repeat(50) + ' '.repeat(300) + "from './a'"]) {
    assert.deepEqual(importSpecifiers(t), oldSpecifiers(t));
  }
});

test('stejné výstupy jako původní implementace: reálné scripts/**/*.mjs + okrajové případy', () => {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const files = execFileSync('git', ['ls-files', 'core/**/*.mjs'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  assert.ok(files.length > 50);
  const read = gitBatchReader(root, 'HEAD', files);
  for (const f of files) assert.deepEqual(importSpecifiers(read(f)), oldSpecifiers(read(f)), f);
  const edge = [
    "import a from './a.mjs'; import './b.mjs'; export * from '../c.mjs'",
    "import {\n  a,\n  b\n} from\n  './multi.mjs';",
    "import  from './two-spaces.mjs'", "import {a}from './glued.mjs'", "import x ; import './after-semi.mjs'",
    "import ''; import './empty-then.mjs'", "export const x = 1; export { y } from './re.mjs'",
    "import('./dyn.mjs'); require('./req.mjs'); import(v)", 'import "./dq.mjs"', 'import x', "import 'x' import './b2b.mjs'",
  ];
  for (const t of edge) assert.deepEqual(importSpecifiers(t), oldSpecifiers(t), t);
});
