// T94j (#965): doctor in a taken-over project: no advice about a part that is off, a warning about two mergers, an error about our workflow that a foreign switch could start.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { manifestText } from '#core/init/manifest.mjs';
import { recordGreen, recordRed } from '#core/train/master-health.mjs';
import { checkMainLockOnline } from '../checks-main-lock.mjs';
import { checkApplies, checkTakeover, checkTakeoverOnline, ownMergers } from '../checks-takeover.mjs';
import { onlineChecks } from '../online.mjs';
import { runDoctor } from '../run.mjs';
import { baseFacts, ids, project, readJson } from './helpers.mjs';

const over = (parts) => (c) => ({ ...c, takeover: { parts } });
const REF = `v${JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version}`; // the version of this checkout: an older pin gets advice of its own
const ours = (lib, gate = '') => `jobs:\n  a:\n${gate}    uses: teamwain/teamwain/.github/workflows/teamwain-lib-${lib}.yml@${REF}\n`;
const CAPTAIN = { 'teamwain-captain.yml': ours('captain', "    if: ${{ vars.TEAMWAIN_MERGE_ENABLED == 'true' }}\n") };
const OWN = { 'merge-train.yml': 'jobs:\n  a:\n    steps:\n      - run: gh pr merge "$N" --squash\n' };
const facts = (parts, workflows = {}, more = {}) => baseFacts({ workflows, ...more }, over(parts));
const fake = (routes) => { const calls = []; return { calls, call: async (method, path) => { calls.push(path); const r = Object.entries(routes).find(([k]) => path.includes(k))?.[1]; if (r === undefined || typeof r === 'number') throw Object.assign(new Error('HTTP'), { status: r ?? 404 }); return r; } }; };

describe('advice', () => {
  test('nothing installed, nothing on: no finding tells the person to run sync or setup or to switch something on', async () => {
    const dir = project();
    const config = readJson(dir, 'teamwain.config.json');
    const write = (takeover) => writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ ...config, takeover, adapters: { deploy: 'firebase', sessions: 'claude-routines' }, dispatch: { mode: 'actions' } }));
    for (const [takeover, advised] of [[undefined, true], [{ parts: [] }, false]]) {
      write(takeover);
      writeFileSync(join(dir, '.teamwain/manifest.json'), manifestText(REF, {}, [], {}, takeover !== undefined));
      const { findings } = await runDoctor({ dir, env: {} });
      const advice = findings.filter((f) => f.id !== 'takeover-switch' && /teamwain (?:sync`|setup)|dependabot|sessions|routine|wif/i.test(`${f.id} ${f.message}`));
      assert.equal(advice.length > 0, advised, ids(advice).join(', '));
      assert.equal(findings.some((f) => f.id === 'takeover'), !advised);
    }
  });
  test('a check of a part runs once the part is on; an ordinary project has them all', () => {
    const on = (parts) => (id) => checkApplies(parts && parseProjectConfig({ schemaVersion: 1, project: { repo: 'a/b' }, takeover: { parts } }), id);
    for (const [id, part] of [['dependabot', 'updates'], ['sessions-routines', 'dispatch'], ['gate', 'merge'], ['deploy-wif', 'deploy']]) assert.deepEqual([on([])(id), on([part])(id), on(null)(id)], [false, true, true], id);
    assert.deepEqual([on([])('secret-names'), on(['merge', 'dispatch', 'deploy'])('online-setup-secrets')], [true, false]);
  });
  test('online asks GitHub nothing about the parts that are off', async () => {
    const asked = async (parts) => { const gh = fake({}); await onlineChecks(facts(parts, {}, { releaseTrain: {} }), gh); return gh.calls.join('\n'); };
    assert.doesNotMatch(await asked([]), /secrets|environments|variables|rulesets/);
    assert.match(await asked(['merge']), /environments|secrets/);
  });
});

describe('two mergers', () => {
  const id = (list) => ids(list.filter((f) => f.id === 'takeover-two-merges'));
  test('offline: a warning only when both are installed', () => {
    assert.deepEqual(id(checkTakeover(facts(['merge'], { ...CAPTAIN, ...OWN }))), ['warn:takeover-two-merges']);
    for (const one of [CAPTAIN, OWN, { ...CAPTAIN, 'tests.yml': 'jobs:\n  a:\n    # gh pr merge\n    steps:\n      - run: npm test\n' }]) assert.deepEqual(id(checkTakeover(facts(['merge'], one))), []);
    assert.deepEqual(checkTakeover(baseFacts({ workflows: { ...CAPTAIN, ...OWN } })), [], 'an ordinary project hears nothing new');
  });
  test('what counts as merging: the commands and actions, and the switch or the queue of an older train', () => {
    const found = (text) => ownMergers(facts([], { 'x.yml': text })).map((o) => o.byTrainSwitch);
    for (const text of ['run: gh api -X PUT repos/a/b/pulls/$N/merge', 'script: github.rest.pulls.merge({})', 'uses: pascalgn/automerge-action@v1', 'concurrency:\n  group: release-train']) assert.deepEqual(found(text), [false], text);
    assert.deepEqual(found('env:\n  ON: ${{ vars.RELEASE_TRAIN_ENABLED }}'), [true]);
    assert.deepEqual(ownMergers(facts([], { 'x.yml': OWN['merge-train.yml'] }, { manifest: { files: { '.github/workflows/x.yml': {} } } })), [], 'a file of ours');
  });
  test('online: an error only when both really run; an answer we may not read is a warning', async () => {
    const run = (routes, own = OWN) => checkTakeoverOnline(fake(routes), facts(['merge'], { ...CAPTAIN, ...own }));
    const on = { value: 'true' };
    const states = (state) => ({ workflows: [{ path: '.github/workflows/merge-train.yml', state }] });
    const both = { TEAMWAIN_MERGE_ENABLED: on, 'actions/workflows?': states('active') };
    assert.deepEqual(ids(await run(both)), ['error:takeover-two-merges']);
    assert.deepEqual(await run({ ...both, TEAMWAIN_MERGE_ENABLED: undefined }), []);
    assert.deepEqual(await run({ ...both, 'actions/workflows?': states('disabled_manually') }), []);
    const bySwitch = { 'merge-train.yml': 'env:\n  ON: ${{ vars.RELEASE_TRAIN_ENABLED }}' };
    assert.deepEqual(await run(both, bySwitch), []);
    assert.deepEqual(ids(await run({ ...both, RELEASE_TRAIN_ENABLED: on }, bySwitch)), ['error:takeover-two-merges']);
    for (const closed of [{ TEAMWAIN_MERGE_ENABLED: 403 }, { ...both, 'actions/workflows?': 403 }]) assert.deepEqual(ids(await run(closed)), ['warn:takeover-two-merges']);
  });
});

test('our workflow that does not wait for the own switch is an error; the brake never needs it', () => {
  const check = (workflows) => ids(checkTakeover(facts([], workflows)).filter((f) => f.id === 'takeover-switch'));
  assert.deepEqual(check({ 'renamed.yml': ours('captain') }), ['error:takeover-switch']);
  assert.deepEqual(check({ 'deploy.yml': ours('deploy-functions') }), ['error:takeover-switch']);
  assert.deepEqual(check({ 'deploy.yml': `# vars.TEAMWAIN_DEPLOY_ENABLED\n${ours('deploy-functions')}` }), ['error:takeover-switch'], 'a comment is not a switch');
  assert.deepEqual(check({ ...CAPTAIN, 'brake.yml': ours('brake-train'), 'tests.yml': ours('pr-tests') }), []);
});

test('the lock of the main branch looks at the switch of this project, not at the one of the older automation', async () => {
  const rules = [{ type: 'pull_request' }, { type: 'non_fast_forward' }, { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'brana/check-full' }] } }];
  const beginner = (parts) => baseFacts({}, (c) => ({ ...c, workflows: { repoRef: 'github.repository' }, ...(parts ? { takeover: { parts } } : {}) }));
  const ask = (f) => checkMainLockOnline(fake({ '/rules/': rules, RELEASE_TRAIN_ENABLED: { value: 'true' } }), f);
  assert.deepEqual([(await ask(beginner())).length, (await ask(beginner(['merge']))).length], [0, 1]);
});

test('the checklist of a new installation is not written', async () => {
  const dir = project();
  const config = readJson(dir, 'teamwain.config.json');
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ ...config, takeover: {} }));
  const wrote = [];
  const client = { call: async (method, path) => { if (method !== 'GET') wrote.push(path); return []; } };
  const r = await runDoctor({ dir, online: true, checklist: true, env: { GH_TOKEN: 'x' }, client });
  assert.deepEqual(wrote, []);
  assert.match(r.lines.at(-1), /^checklist: .*taken over/);
});

test('the watcher of the main branch leaves an issue of the older automation alone, although it has the same label', async () => {
  const wrote = async (ownOnly, body) => {
    const calls = [];
    const gh = { paginate: async () => [{ number: 5, body }], call: async (method, path, data) => { calls.push([method, path, data]); return { number: 6 }; } };
    await recordRed(gh, { ownOnly, short: 'abc' });
    const closed = await recordGreen(gh, { ownOnly, short: 'abc' });
    return { closed, opened: calls.find(([m, p]) => m === 'POST' && p === '/issues')?.[2].body };
  };
  assert.deepEqual(await wrote(false, 'theirs'), { closed: 5, opened: undefined }, 'an ordinary project');
  const { closed, opened } = await wrote(true, 'theirs');
  assert.equal(closed, null);
  assert.deepEqual(await wrote(true, opened), { closed: 5, opened: undefined });
});
