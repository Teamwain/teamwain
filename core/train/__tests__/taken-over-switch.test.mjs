// T94j (#965): the guard of the captain and of the deploy window in a taken-over project: live only by the own switch of the part and only while the part is in the settings of the default branch.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { CAPTAIN_VARIABLE, PART_SWITCHES } from '#core/config/takeover.mjs';
import { main } from '#core/train/cli/window-guard.mjs';
import { project, jobEnv, quiet } from './cli-helpers.mjs';

const KINDS = { captain: 'merge', deploy: 'deploy' };

/** `go` and the reason of a live run started by hand. `parts` undefined = an ordinary project. */
async function guard(kind, parts, env) {
  const p = project({ edit: parts ? { 'teamwain.config.json': (c) => { c.takeover = { parts }; } } : {} });
  const j = jobEnv({ KIND: kind, EVENT: 'workflow_dispatch', DRY_RUN: 'false', ENABLED: 'true', ...env });
  try { await quiet(() => main({ argv: ['--github-output'], env: j.env, deps: { root: p.dir, readRef: p.readRef, makeGh: () => ({}) } })); return j.outputs(); } finally { j.cleanup(); p.cleanup(); }
}
const go = async (...a) => String((await guard(...a)).go);

describe('the guard', () => {
  for (const [kind, part] of Object.entries(KINDS)) {
    const own = { ENABLED_VARIABLE: PART_SWITCHES[part] };
    test(`${kind}: an ordinary project keeps the common switch, with a new and with an old library caller`, async () => {
      assert.deepEqual([await go(kind, null, {}), await go(kind, null, { ENABLED_VARIABLE: CAPTAIN_VARIABLE }), await go(kind, null, { ENABLED: 'True' })], ['true', 'true', 'false']);
    });
    test(`${kind}: a taken-over project runs live only by its own switch and only with the part on; the reason names that switch`, async () => {
      assert.equal(await go(kind, [part], own), 'true');
      for (const [parts, env] of [[[part], {}], [[part], { ENABLED_VARIABLE: CAPTAIN_VARIABLE }], [[], own], [[part], { ...own, ENABLED: '' }], [[part], { ENABLED_VARIABLE: PART_SWITCHES[part === 'merge' ? 'deploy' : 'merge'] }]]) {
        const r = await guard(kind, parts, env);
        assert.deepEqual([String(r.go), r.reason.includes(`${PART_SWITCHES[part]}=true`), r.reason.includes(CAPTAIN_VARIABLE)], ['false', true, false], JSON.stringify([parts, env]));
      }
      assert.equal(await go(kind, [], { DRY_RUN: 'true', ENABLED: '' }), 'true', 'a rehearsal changes nothing');
    });
  }
});

test('both library workflows read the variable their caller names; without a name the common one', () => {
  for (const name of ['captain', 'window']) {
    const wf = parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '.github', 'workflows', `teamwain-lib-${name}.yml`), 'utf8'));
    const input = wf.on.workflow_call.inputs['enabled-variable'];
    assert.deepEqual([input.required, input.default], [false, CAPTAIN_VARIABLE]);
    const { env } = wf.jobs.guard.steps.find((s) => s.id === 'g');
    assert.deepEqual([env.ENABLED, env.ENABLED_VARIABLE], ['${{ vars[inputs.enabled-variable] }}', '${{ inputs.enabled-variable }}']);
  }
});
