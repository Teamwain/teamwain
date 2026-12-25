// T88h (#848): the pull request of an update was risk B before the steering files were protected in code, so it takes the same way as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { vetoEligibility } from '#core/approval/veto-paths.mjs';
import { globToRegExp } from '#core/merge/conflict-allowlist.mjs';
import { classifyRisk, loadRisk } from '#core/risk/risk.mjs';
import { cli, initIn, read, tmp, tree } from './helpers.mjs';

// b.paths of templates/starter/risk.json before T88h: what an installed project has.
const OLD_PATHS = ['.github/**', 'deploy/*.json', 'teamwain.config.json', 'deploy/public-endpoints.json', '.claude/**', 'CLAUDE.md', '**/CLAUDE.md', '**/.npmrc', '**/package*.json', '**/.env*', '**/auth/**', '**/secrets/**'];

test('an update of an installed project: B before and after, a tap before and after', () => {
  const dir = tmp();
  assert.equal(initIn(dir).code, 0);
  writeFileSync(join(dir, 'deploy/risk.json'), JSON.stringify({ schemaVersion: 1, b: { paths: OLD_PATHS, accounts: [] } }));
  const before = new Map(tree(dir).map((f) => [f, read(dir, f)]));
  const r = cli('sync', '--dir', dir, '--ref', 'v9.9.9');
  assert.equal(r.code, 0, r.lines.join('\n'));
  const files = tree(dir).filter((f) => before.get(f) !== read(dir, f));
  assert.ok(files.includes('.teamwain/manifest.json'));

  const oldRule = files.filter((f) => OLD_PATHS.some((g) => globToRegExp(g).test(f)));
  assert.ok(oldRule.some((f) => f.startsWith('.github/workflows/')), 'the moved pins alone made the update B already');

  const cfg = loadRisk(dir);
  const risk = classifyRisk(files, cfg);
  assert.equal(risk.level, 'B');
  const train = JSON.parse(readFileSync(join(dir, 'deploy/release-train.json'), 'utf8'));
  const veto = (riskReasons, riskConfig) => vetoEligibility({ stage: 'plan', files, title: 'chore: update', riskReasons, riskConfig }, train, undefined);
  const oldReasons = oldRule.map((f) => `${f} patří mezi citlivé cesty (${OLD_PATHS.find((g) => globToRegExp(g).test(f))})`);
  assert.equal(veto(oldReasons, { b: { paths: OLD_PATHS, accounts: [] } }).ok, false, 'before: waits for a tap');
  assert.equal(veto(risk.reasons, cfg).ok, false, 'after: waits for a tap');
});
