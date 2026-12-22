// Notes of the deploy plan (lib/deploy-notes.mjs, T2g4b0). Ported from the deployNotes tests of the upstream server-bundle test; the texts are generic and
// the web source prefix is project data the caller passes (`webPrefix`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deployNotes } from '../lib/deploy-notes.mjs';
import { STATUS } from '../lib/plan.mjs';

const registry = { functions: [
  { name: 'ssrBlog', extraInputs: ['site/src', 'site\\astro.config.mjs'] },
  { name: 'collectEmail' },
  { name: 'weeklyJob', extraInputs: ['docs/templates'] },
] };
const planOf = (rows) => ({ rows: rows.map(([name, status]) => ({ name, status, class: 'normal', codebase: 'default' })), exitCode: 0, errors: [] });
const webPrefix = 'site/';

test('deployNotes: ssrBlog v plánu → upozornění na web build + copy:server; BEZE ZMĚNY → ticho', () => {
  const migrated = new Set(['ssrBlog', 'collectEmail']);
  const n = deployNotes({ plan: planOf([['ssrBlog', STATUS.changed], ['collectEmail', STATUS.changed]]), registry, buildMigrated: migrated, webPrefix });
  assert.deepEqual(n.serverBundle, ['ssrBlog']);
  assert.match(n.lines.join('\n'), /ssrBlog serves the web SSR bundle: the web build \+ copy must run BEFORE the deploy/);
  const quiet = deployNotes({ plan: planOf([['ssrBlog', STATUS.same], ['collectEmail', STATUS.same]]), registry, buildMigrated: migrated, webPrefix });
  assert.deepEqual(quiet, { serverBundle: [], outsideBuildList: [], lines: [] });
});

test('deployNotes: funkce mimo build-sa-migrated.json → upozornění se jménem; nečitelný seznam → varování', () => {
  const n = deployNotes({ plan: planOf([['collectEmail', STATUS.changed], ['nováFunkce', STATUS.new]]), registry, buildMigrated: new Set(['collectEmail']) });
  assert.deepEqual(n.outsideBuildList, ['nováFunkce']);
  assert.match(n.lines.join('\n'), /Outside the build-account list \(files\.buildMigrated.*nováFunkce.*403 actAs/);
  const unreadable = deployNotes({ plan: planOf([['collectEmail', STATUS.changed]]), registry, buildMigrated: null });
  assert.match(unreadable.lines.join('\n'), /build-account list \(files\.buildMigrated\) cannot be read/);
});

test('deployNotes: --only zúží upozornění na vybrané funkce', () => {
  const plan = planOf([['ssrBlog', STATUS.changed], ['collectEmail', STATUS.changed]]);
  const n = deployNotes({ plan, registry, buildMigrated: new Set(['ssrBlog']), only: ['collectEmail'], webPrefix });
  assert.deepEqual(n.serverBundle, []);
  assert.deepEqual(n.outsideBuildList, ['collectEmail']);
});

test('deployNotes: without a web prefix (the config has none yet) the SSR-bundle note is off, the build-account notes still work; MOVED counts as deployable', () => {
  const n = deployNotes({ plan: planOf([['ssrBlog', STATUS.moved]]), registry, buildMigrated: new Set() });
  assert.deepEqual(n.serverBundle, []);
  assert.deepEqual(n.outsideBuildList, ['ssrBlog']);
  const only = deployNotes({ plan: planOf([['ssrBlog', STATUS.baselineOnly], ['collectEmail', STATUS.liveOnly]]), registry, buildMigrated: new Set(), webPrefix });
  assert.deepEqual(only, { serverBundle: [], outsideBuildList: [], lines: [] });
});
