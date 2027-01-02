// Parity port of the new upstream issue-repo-check.test.mjs blocks @ f10df66ff0732660f2eca10cd23e7910af356701:
// model × opusOnlyTouches (DLUH-3B2 #1104, SAMOCHOD-5 #1127), EFEKT-3-TOUCHES (#1147), DLUH-123 removes (#1181).
// Sample-project paths (core/approval/**, .github/workflows/*-tap.yml, tools/queue/*) replace the product paths; the cases keep their meaning.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseMeta } from '#core/queue/prompt-issue.mjs';
import { checkIssueAgainstRepo } from '#core/queue/issue-repo-check.mjs';
import { cfg, SECTIONS } from './parity-helpers.mjs';

const FILES = ['tools/queue/prompt-queue.mjs', 'tools/queue/lib/x.mjs', 'tools/queue/__tests__/x.test.mjs', 'tools/queue/__tests__/y.test.mjs', 'docs/guide/guide.md', 'docs/guide/other.md',
  'core/approval/hmac.mjs', '.github/workflows/ci.yml', '.github/workflows/release-tap.yml', 'api/a.ts', 'CLAUDE.md', 'sub/CLAUDE.md', 'deploy/approval-tiers.json'];

function body({ meta = {}, model = 'Sonnet' } = {}) {
  const m = { label: 'X', model: 'sonnet', priority: '1', depends: '', window: 'any', risk: 'A', touches: 'docs/guide/guide.md', budget: '60', ...meta };
  const head = Object.entries(m).map(([k, v]) => `${k}: ${v}`).join('\n');
  return `<!-- prompt-meta v1\n${head}\n-->\n\n# X\nMODEL: ${model}\n${SECTIONS.map((s) => `${s}\n- text`).join('\n')}`;
}

describe('model × opusOnlyTouches (DLUH-3B2 #1104, SAMOCHOD-5 #1127)', () => {
  const run = (model, touches, over = {}, conf = cfg) => {
    const b = body({ model, meta: { model, ...(model === 'opus' ? { modelReason: 'test' } : {}), touches } });
    const { meta, errors } = parseMeta(b, conf);
    assert.deepEqual(errors, []);
    return checkIssueAgainstRepo(meta, { body: b, repoFiles: FILES, ...over }, conf);
  };
  const forbiddenErr = (r) => r.errors.filter((e) => e.startsWith('touches sahá na cesty jen pro Opus'));
  test('sonnet + schvalování, workflow *-tap, CLAUDE.md, .claude/settings = chyba', () => {
    for (const t of ['core/approval/hmac.mjs', '.github/workflows/release-tap.yml', 'deploy/approval-tiers.json', '+docs/CLAUDE.md', '+.claude/settings.local.json']) {
      const e = forbiddenErr(run('sonnet', t));
      assert.equal(e.length, 1, t);
      assert.match(e[0], /jen jako Opus, nikdy v noci — dejte `model: opus` \+ `modelReason`, nebo touches zužte/, t);
    }
  });
  test('sonnet + zbytek Teamwain (workflow mimo -tap, core/queue, nový .claude/routines) = bez chyby c2 (#1127)', () => {
    for (const t of ['.github/workflows/ci.yml', 'tools/queue/prompt-queue.mjs', '+.claude/routines/novy.md']) assert.deepEqual(forbiddenErr(run('sonnet', t)), [], t);
  });
  test('haiku i chybějící model = chyba (fail closed)', () => {
    assert.equal(forbiddenErr(run('haiku', 'core/approval/hmac.mjs')).length, 1);
    assert.equal(forbiddenErr(checkIssueAgainstRepo({ touches: ['core/approval/hmac.mjs'] }, { body: body(), repoFiles: FILES }, cfg)).length, 1);
  });
  test('opus + core/approval = bez chyby, s varováním „poběží jen ve 🟢 / 🟡 a ne v noční směně“', () => {
    const r = run('opus', 'core/approval/hmac.mjs');
    assert.deepEqual(r.errors, []);
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0], /cesty jen pro Opus \(core\/approval\/hmac\.mjs.*poběží jen ve 🟢 \/ 🟡 a ne v noční směně/);
  });
  test('sonnet + běžný kód = beze změny; víc cest jen pro Opus: v textu nejvýš 3', () => {
    assert.deepEqual(run('sonnet', 'api/a.ts'), { errors: [], warnings: [] });
    const files = ['a', 'b', 'c', 'd'].map((n) => `core/approval/${n}.mjs`);
    const e = forbiddenErr(run('sonnet', files.join(', '), { repoFiles: [...FILES, ...files] }));
    assert.match(e[0], /c\.mjs/);
    assert.doesNotMatch(e[0], /d\.mjs/);
  });
  test('bez opusOnlyTouches platí záloha forbiddenTouches; bez obou (nebo ne-pole) = chyba i pro neškodné touches', () => {
    const day = (over) => ({ ...cfg, limits: { ...cfg.limits, day: { ...cfg.limits.day, ...over } } });
    assert.equal(forbiddenErr(run('sonnet', '+core/queue/x.mjs', {}, day({ opusOnlyTouches: undefined }))).length, 1);
    for (const ft of [undefined, 'core/queue/**']) {
      const r = run('sonnet', 'api/a.ts', {}, day({ forbiddenTouches: ft, opusOnlyTouches: ft }));
      assert.equal(r.errors.length, 1, String(ft));
      assert.match(r.errors[0], /nemá limits\.day\.opusOnlyTouches ani forbiddenTouches.*fail closed/);
    }
    assert.match(checkIssueAgainstRepo({ model: 'opus', touches: [] }, { repoFiles: FILES }, { ...cfg, limits: undefined }).errors[0], /fail closed/);
  });
});

describe('EFEKT-3-TOUCHES (#1147): testy importující měněné soubory mimo touches', () => {
  const src = { 'tools/queue/lib/x.mjs': 'export const a = 1;', 'tools/queue/__tests__/x.test.mjs': "import '../lib/x.mjs';", 'tools/queue/__tests__/y.test.mjs': "import '../lib/x.mjs';" };
  const run = (touches) => {
    const b = body({ meta: { touches, model: 'opus', modelReason: 'x' } });
    const { meta } = parseMeta(b, cfg);
    return checkIssueAgainstRepo(meta, { body: b, repoFiles: FILES, readFile: (f) => src[f] ?? null }, cfg);
  };
  test('varování vypíše test mimo touches, chyba se nemění', () => {
    const r = run('tools/queue/lib/x.mjs, tools/queue/__tests__/y.test.mjs');
    assert.deepEqual(r.errors.filter((e) => e.includes('test')), []);
    assert.ok(r.warnings.some((w) => w.includes('testy importující měněné soubory') && w.includes('tools/queue/__tests__/x.test.mjs') && !w.includes('y.test.mjs')));
  });
  test('všechny testy v touches → bez varování', () => {
    assert.ok(!run('tools/queue/lib/x.mjs, tools/queue/__tests__/x.test.mjs, tools/queue/__tests__/y.test.mjs').warnings.some((w) => w.includes('testy importující')));
  });
});

describe('DLUH-123 (#1181): removes — odkazy na mazanou věc mimo touches', () => {
  const run = (removes, grepFiles, touches = 'docs/guide/guide.md') => {
    const b = body({ meta: { touches, ...(removes === undefined ? {} : { removes }) } });
    const { meta } = parseMeta(b, cfg);
    return checkIssueAgainstRepo(meta, { body: b, repoFiles: FILES, ...(grepFiles ? { grepFiles } : {}) }, cfg);
  };
  test('(a) nález mimo touches = chyba se jménem souboru', () => {
    const r = run('/campaigns', () => ['docs/guide/guide.md', 'docs/guide/other.md']);
    assert.equal(r.errors.length, 1);
    assert.match(r.errors[0], /removes: „\/campaigns“ je i v docs\/guide\/other\.md/);
  });
  test('(b) všechny nálezy v touches (i přes glob) = bez chyby', () => assert.deepEqual(run('x', () => ['docs/guide/guide.md', 'docs/guide/other.md'], 'docs/guide/*.md').errors, []));
  test('(c) bez removes beze změny; grepFiles se nevolá', () => {
    const r = run(undefined, () => { throw new Error('nesmí'); });
    assert.deepEqual([r.errors, r.warnings], [[], []]);
  });
  test('(d) grepFiles chybí = jen varování; (e) grepFiles vrátí null = chyba (fail closed)', () => {
    const r = run('x', null);
    assert.deepEqual(r.errors, []);
    assert.ok(r.warnings.some((w) => /^removes nejde ověřit bez klonu/.test(w)));
    assert.match(run('x', () => null).errors[0], /nejde ověřit/);
  });
  test('strop: 21 tokenů a token nad 200 znaků = chyba', () => {
    assert.match(run(Array.from({ length: 21 }, (_, i) => `t${i}`).join(', '), () => []).errors[0], /nejvýš 20/);
    assert.match(run('a'.repeat(201), () => []).errors[0], /delší než 200/);
  });
});
