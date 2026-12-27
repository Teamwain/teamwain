import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { scan, summarize, run } from '../coupling-check.mjs';

// composed: this test file itself must stay free of the upstream project's name
const UP = ['partner', 'mood', 'web'].join('-');

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'coupling-'));
  const put = (rel, text) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  put('scripts/release/a.mjs', `import x from '../deploy/lib/y.mjs';\nconst r = '${UP}';\n`);
  put('scripts/release/__tests__/a.test.mjs', "const t = 'TELEGRAM_TOKEN';\n");
  put('.github/workflows/ci.yml', 'runs-on: pm-arm64\n');
  put('scripts/top.mjs', "import z from '../../outside.mjs';\n");
  return { root, put };
}

test('counts by category x area, excluding tests', () => {
  const { root } = fixture();
  try {
    const all = summarize(scan(root));
    assert.equal(all.identita.release, 1);
    assert.equal(all.telegram.release, 1);
    assert.equal(all.infra.workflows, 1);
    assert.equal(all['cesta-pm'].ostatni, 1);
    const noTests = summarize(scan(root, { excludeTests: true }));
    assert.equal(noTests.telegram, undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('gate passes unchanged and fails when a coupling is added', () => {
  const { root, put } = fixture();
  const out = join(tmpdir(), `vazby-${process.pid}.json`);
  const quiet = () => {};
  try {
    assert.equal(run(['--root', root, '--json', out], quiet), 0);
    assert.equal(run(['--root', root, '--max-file', out], quiet), 0);
    assert.equal(run(['--root', root, '--exclude-tests', '--max-file', out], quiet), 0);
    put('scripts/ops/new.mjs', "const h = 'aif-server';\n");
    assert.equal(run(['--root', root, '--max-file', out], quiet), 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('--max-key uses a standalone section and defaults missing cells to 0', () => {
  const { root } = fixture();
  try {
    const max = join(root, 'max.json');
    writeFileSync(max, JSON.stringify({ core: { identita: { release: 0 } } }));
    const quiet = () => {};
    assert.equal(run(['--root', root, '--max-file', max, '--max-key', 'core'], quiet), 1);
    assert.throws(() => run(['--root', root, '--max-file', max, '--max-key', 'nope'], quiet), /Max key not found/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('web/ pattern does not match <upstream>-web/ (pm-data)', () => {
  const { root, put } = fixture();
  try {
    put('x/only.mjs', `const r = '${UP}/';\n`);
    const hits = scan(root).filter((h) => h.file === 'x/only.mjs' && h.category === 'pm-data');
    assert.equal(hits.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
