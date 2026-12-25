// Hardening after the adversarial review of PR #28: factory control files (teamwain.config.json + files.*) are always risk B and never
// taken by an unattended Routine; codeCoupledArea cannot be narrowed via prototype names; files.* cannot escape via a symlink.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync, writeFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyProject } from '#core/fixtures/project.mjs';
import { protectedProjectPaths, loadProjectFile, CONFIG_FILE } from '#core/config/index.mjs';
import { loadRisk, classifyRisk } from '#core/risk/risk.mjs';
import { forbiddenTouches } from '#core/queue/day-claim.mjs';
import { sensitiveTouches } from '#core/queue/night-claim.mjs';
import { selectChecks } from '#core/gate/gate-risk.mjs';

test('protectedProjectPaths: teamwain.config.json and every files.* target', () => {
  const root = copyProject();
  const paths = protectedProjectPaths(root);
  assert.ok(paths.includes(CONFIG_FILE));
  for (const f of ['deploy/release-train.json', 'deploy/work-queue.json', 'deploy/risk.json', 'deploy/gate-risk.json']) assert.ok(paths.includes(f), f);
});

test('control files are always risk B (classifyRisk via loadRisk) and sensitive for the night shift', () => {
  const root = copyProject();
  const risk = loadRisk(root);
  for (const f of [CONFIG_FILE, 'deploy/work-queue.json', 'deploy/risk.json', 'deploy/gate-risk.json']) {
    assert.equal(classifyRisk([f], risk, {}).level, 'B', f);
    assert.ok(sensitiveTouches([f], risk).length > 0, f);
  }
});

test('day claim: control files are forbidden even when the project list omits them', () => {
  const root = copyProject();
  const implicit = protectedProjectPaths(root);
  assert.deepEqual(forbiddenTouches([CONFIG_FILE], []), [], 'without the implicit list nothing would stop it');
  assert.ok(forbiddenTouches([CONFIG_FILE], implicit).length === 1);
  assert.ok(forbiddenTouches(['+deploy/gate-risk.json'], implicit).length === 1);
  assert.ok(forbiddenTouches(['deploy'], implicit).length > 0, 'a folder covering a control file collides');
});

test('codeCoupledArea: prototype names and "docs" are rejected; a coupled document without an area means all checks', () => {
  const cfg = (docs, paths = { functions: ['functions/**'], docs: ['docs/**'] }) => ({
    areas: { shared: ['package.json'], paths, checks: { jest: Object.keys(paths).filter((n) => n !== 'docs'), 'docs-verify': ['docs'] } },
    docs: { prefixes: ['docs/'], codeCoupled: ['docs/map.md'], ...docs },
  });
  const good = selectChecks(['docs/map.md'], cfg({ codeCoupledArea: 'functions' }));
  assert.deepEqual([good.all, good.areas], [false, ['functions', 'docs']], 'positive control: a valid config is narrowed normally');
  const dflt = selectChecks(['docs/map.md'], cfg({}));
  assert.deepEqual([dflt.all, dflt.areas], [false, ['functions', 'docs']], 'default area functions (upstream behaviour)');
  for (const bad of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'docs']) {
    const r = selectChecks(['docs/map.md'], cfg({ codeCoupledArea: bad }));
    assert.equal(r.all, true, bad);
  }
  const noArea = selectChecks(['docs/map.md'], cfg({}, { api: ['api/**'], docs: ['docs/**'] }));
  assert.equal(noArea.all, true, 'coupled document, no functions area, no explicit area → all');
});

test('loadProjectFile: a symlink inside the project that leads outside is refused', () => {
  const root = copyProject();
  const outside = mkdtempSync(join(tmpdir(), 'teamwain-out-'));
  writeFileSync(join(outside, 'risk.json'), '{"b":{"paths":[],"accounts":[]}}');
  symlinkSync(join(outside, 'risk.json'), join(root, 'evil-risk.json'));
  const cfgPath = join(root, CONFIG_FILE);
  const conf = JSON.parse(require_(cfgPath));
  conf.files = { ...(conf.files ?? {}), risk: 'evil-risk.json' };
  writeFileSync(cfgPath, JSON.stringify(conf));
  assert.throws(() => loadProjectFile('risk', root), /outside the project root \(symlink\)/);
});

function require_(p) { return readFileSync(p, 'utf8'); }

test('files.* must be canonical relative paths (no ./, //, .., absolute) — protected paths then match touches exactly', () => {
  for (const bad of ['./conf/r.json', 'conf//r.json', 'deploy/../conf/r.json', '/etc/r.json', 'conf/r.json/', 'a\\b.json']) {
    const root = copyProject();
    const cfgPath = join(root, CONFIG_FILE);
    const conf = JSON.parse(readFileSync(cfgPath, 'utf8'));
    conf.files = { ...(conf.files ?? {}), risk: bad };
    writeFileSync(cfgPath, JSON.stringify(conf));
    assert.throws(() => protectedProjectPaths(root), /files\.risk/, bad);
  }
  const root = copyProject();
  const cfgPath = join(root, CONFIG_FILE);
  const conf = JSON.parse(readFileSync(cfgPath, 'utf8'));
  conf.files = { ...(conf.files ?? {}), risk: 'conf/r.json' };
  writeFileSync(cfgPath, JSON.stringify(conf));
  assert.ok(protectedProjectPaths(root).includes('conf/r.json'));
  assert.ok(forbiddenTouches(['+conf/r.json'], protectedProjectPaths(root)).length === 1);
});
