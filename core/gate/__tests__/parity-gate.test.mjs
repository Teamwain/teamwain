// Parity port of upstream gate-risk.test.mjs: docs/code classification and config validation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyFiles, isSafePath, pathsFromApiFiles, validateGateRisk } from '#core/gate/gate-risk.mjs';
import { cfg, docP, kind, pkP } from './parity-helpers.mjs';

test('jen docs → docs (docs/**, pk_docs/**, docs/ledgers/**, kořenové md)', () => {
  // parity: jen docs → docs (docs/**, pk_docs/**, docs/ledgers/**, kořenové md)
  assert.equal(kind([docP('platform/release-train.md')]), 'docs');
  assert.equal(kind([docP('ledgers/findings/WEB-001.md'), docP('_runlog/2026-10-09.md'), pkP('functions/x.md')]), 'docs');
  assert.equal(kind(['claude.md', 'README.md', 'DOCS-RULES.md']), 'docs');
  assert.equal(kind([docP('img/a.png'), docP('data/t.tsv'), docP('findings/x.jsonl')]), 'docs');
});

test('mix docs + kód → code (stačí jeden soubor)', () => {
  assert.equal(kind([docP('a.md'), 'functions/lib/index.ts']), 'code');
  assert.equal(kind([docP('a.md'), 'console/src/App.tsx', docP('b.md')]), 'code');
});

test('workflow soubor, package.json, lockfile, skripty, pravidla → code', () => {
  for (const f of ['.github/workflows/release-ship-one.yml', 'package.json', 'functions/package.json', 'package-lock.json', 'scripts/local-checks.mjs',
    'firestore.rules', 'firebase.json', 'deploy/gate-risk.json', 'deploy/release-train.json', 'scripts/release/lib/gate-risk.mjs']) {
    assert.equal(kind([f]), 'code', f);
    assert.equal(kind([docP('a.md'), f]), 'code', `docs + ${f}`);
  }
});

test('markdown v adresářích s kódem (prompty agentů, README balíčku) → code, jen kořenové md je docs', () => {
  assert.equal(kind(['modules-svc/agents/prompts/analyst/author.v1.md']), 'code');
  assert.equal(kind(['functions/lib/agents/AGENTS.md']), 'code');
  assert.equal(kind(['scripts/README.md']), 'code');
  assert.equal(kind(['.claude/skills/deploy/SKILL.md']), 'code');
  assert.equal(kind(['CHANGELOG.md']), 'code', 'neznámý kořenový soubor = code (fail closed)');
});

test('spustitelné soubory a soubory bez známé přípony i pod docs/ → code', () => {
  for (const f of [docP('archive/x.js'), docP('archive/y.ts'), docP('tools/run.sh'), docP('LICENSE'), docP('.gitkeep'), docP('a.yml'), docP('a.MD'), docP('a.md.js')]) {
    assert.equal(kind([f]), 'code', f);
  }
});

test('podobné prefixy a velikost písmen: docs-evil/, Docs/, xdocs/ → code', () => {
  for (const f of ['docs-evil/a.md', 'Docs/a.md', 'xdocs/a.md', 'ref_docs.md', 'docs.md', 'site/docs/a.md', 'functions/docs/a.md']) assert.equal(kind([f]), 'code', f);
});

test('cesty s .., ./, //, zpětným lomítkem, NUL, absolutní, ne-řetězce → code', () => {
  for (const f of [docP('../functions/lib/index.ts'), docP('./a.md'), docP('/a.md'), 'docs\\a.md', docP('a\0.md'), '/docs/a.md', '', null, undefined, 42, {}]) {
    assert.equal(kind([f]), 'code', String(f));
  }
  assert.equal(isSafePath(docP('a.md')), true);
});

test('prázdný nebo neplatný seznam → code', () => {
  assert.equal(kind([]), 'code');
  assert.equal(kind(undefined), 'code');
  assert.equal(kind(null), 'code');
  assert.equal(kind(docP('a.md')), 'code');
});

test('přejmenování: kód → docs je code (původní cesta se posuzuje taky), docs → docs je docs', () => {
  assert.equal(kind(pathsFromApiFiles([{ filename: docP('x.md'), previous_filename: 'functions/lib/x.ts', status: 'renamed' }])), 'code');
  assert.equal(kind(pathsFromApiFiles([{ filename: docP('new.md'), previous_filename: docP('old.md'), status: 'renamed' }])), 'docs');
  assert.deepEqual(pathsFromApiFiles([{ filename: 'a' }, { filename: 'b', previous_filename: 'c' }]), ['a', 'b', 'c']);
});

test('smazaný soubor mimo docs → code (status removed se neřeší, cesta stačí)', () => {
  assert.equal(kind(pathsFromApiFiles([{ filename: 'functions/lib/old.ts', status: 'removed' }, { filename: docP('a.md') }])), 'code');
});

test('docs soubory, které čte jest (codeCoupled), jsou code', () => {
  assert.equal(kind(['docs/generated-map.md']), 'code'); // upstream: docs/platform/tools.generated.md
  assert.equal(kind(['docs/levels-map.md']), 'code'); // upstream: docs/platform/11-C2-MAPA-UROVNI.md
  assert.equal(kind([docP('platform/jiny-dokument.md')]), 'docs');
});

test('konfigurace: validace odmítne rozbité tvary', () => {
  const ok = () => JSON.parse(JSON.stringify(cfg));
  assert.doesNotThrow(() => validateGateRisk(ok()));
  for (const mutate of [
    (c) => { c.docs.prefixes = []; },
    (c) => { c.docs.prefixes = ['docs']; },
    (c) => { c.docs.prefixes = ['/docs/']; },
    (c) => { c.docs.extensions = ['md']; },
    (c) => { c.docs.extensions = []; },
    (c) => { c.docs.extensions = ['.MD']; },
    (c) => { c.docs.rootFiles = [docP('README.md')]; },
    (c) => { c.docs.codeCoupled = ['functions/lib/x.ts']; },
    (c) => { delete c.docs; },
  ]) {
    const c = ok(); mutate(c);
    assert.throws(() => validateGateRisk(c));
  }
});

test('konfigurace v repu nepouští spustitelné přípony ani kód', () => {
  for (const bad of ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.sh', '.yml', '.yaml', '.rules', '.py']) assert.ok(!cfg.docs.extensions.includes(bad), bad);
  for (const pre of cfg.docs.prefixes) assert.ok([docP(''), pkP('')].includes(pre), `nový docs prefix ${pre} vyžaduje vědomé rozhodnutí`);
});
