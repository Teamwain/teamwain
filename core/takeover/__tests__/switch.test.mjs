// T94l (#967): one part goes over to Teamwain and back only by switches on GitHub; two mergers or two deployments never run at once.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { tree } from './apply-helpers.mjs';
import { DEPLOY_STEPS } from '../approval-steps.mjs';
import { findAutomation } from '../switch-find.mjs';
import { CAPTAIN, OLD, READY, TOOLS, back, github, over, patch, project, put } from './switch-helpers.mjs';

const codes = (r) => r.problems.map((p) => p.code);
const ON = 'TEAMWAIN_MERGE_ENABLED'; const BEFORE = 'TEAMWAIN_MERGE_BEFORE';
const list = (...files) => JSON.stringify(files);
const TRAIN = '.github/workflows/old-train.yml';

test('there and back: the old one is off before ours is on, the way back is the mirror of it, and no file changes', async () => {
  const d = project(); const files = tree(d); const gh = github(d);
  assert.equal((await over(d, gh)).state, 'ready');
  assert.deepEqual(gh.log, [], 'without yes nothing is written');
  assert.equal((await over(d, gh, { yes: true })).state, 'done');
  const at = (x) => gh.log.findIndex((l) => l.includes(x));
  assert.ok(at(BEFORE) < at('old-train.yml/disable') && at('old-train.yml/disable') < at(`${ON} true`));
  assert.deepEqual([gh.state('old-train.yml'), gh.state('old-tests.yml'), gh.vars[ON]], ['disabled_manually', 'active', 'true']);
  assert.equal((await over(d, gh, { yes: true })).state, 'already');
  gh.log.length = 0;
  assert.equal((await back(d, gh)).state, 'ready');
  assert.deepEqual(gh.log, []);
  assert.equal((await back(d, gh, { yes: true })).state, 'done');
  assert.ok(at(`${ON} false`) < at('old-train.yml/enable'));
  assert.deepEqual([gh.state('old-train.yml'), gh.vars], ['active', { [ON]: 'false' }]);
  assert.deepEqual(tree(d), files);
});

test('back never switches on what the person had switched off before', async () => {
  const d = project({ files: { ...OLD, '.github/workflows/older.yml': OLD[TRAIN] } });
  const gh = github(d, { states: { 'older.yml': 'disabled_manually' } });
  await over(d, gh, { yes: true });
  await back(d, gh, { yes: true });
  assert.deepEqual([gh.state('older.yml'), gh.state('old-train.yml')], ['disabled_manually', 'active']);
});

test('runs of the old one hold ours back; when they do not finish, everything returns', async () => {
  const d = project();
  const before = github(d, { busy: (f) => f === 'old-train.yml' });
  const r = await over(d, before, { yes: true });
  assert.deepEqual([codes(r), before.log], [['busy'], []]);
  const later = github(d, { busy: (f, log) => f === 'old-train.yml' && log.some((l) => l.includes('disable')) });
  const f = await over(d, later, { yes: true });
  assert.deepEqual([f.state, f.outcome.why, f.outcome.back.done], ['failed', 'busy', true]);
  assert.ok(!later.log.some((l) => l.includes(`${ON} true`)));
  assert.equal(later.state('old-train.yml'), 'active');
});

test('back: while a run of ours is not finished, the old one stays off and the record stays for the next try', async () => {
  const d = project(); let running = true;
  const gh = github(d, { busy: (f) => running && f === CAPTAIN });
  running = false; await over(d, gh, { yes: true }); running = true;
  const r = await back(d, gh, { yes: true });
  assert.deepEqual([r.state, r.outcome.busy, gh.vars[ON], gh.state('old-train.yml'), gh.vars[BEFORE]], ['failed', [CAPTAIN], 'false', 'disabled_manually', list('old-train.yml')]);
  running = false;
  assert.equal((await back(d, gh, { yes: true })).state, 'done');
  assert.equal(gh.state('old-train.yml'), 'active');
});

test('a failure at any step returns everything', async () => {
  const d = project();
  const broken = [
    [(m, p) => (m === 'PUT' && p.endsWith('/disable') ? 403 : null), []],
    [(m, p, log) => (['PATCH', 'POST'].includes(m) && log.some((l) => l.endsWith('/disable')) && !log.some((l) => l.endsWith('/enable')) ? 500 : null), ['old-train.yml']],
  ];
  for (const [fail] of broken) {
    const gh = github(d, { fail });
    const r = await over(d, gh, { yes: true });
    assert.deepEqual([r.state, r.outcome.back?.done, gh.state('old-train.yml'), gh.vars[ON] === 'true'], ['failed', true, 'active', false]);
  }
});

test('when Teamwain cannot be switched off, the old one is not switched on', async () => {
  const d = project(); const gh = github(d);
  await over(d, gh, { yes: true });
  const stuck = { ...gh, call: (m, p, b) => (m === 'PATCH' && p.endsWith(ON) ? Promise.resolve(null) : gh.call(m, p, b)) };
  const r = await back(d, stuck, { yes: true });
  assert.deepEqual([r.state, r.outcome.oursStillOn, gh.state('old-train.yml')], ['failed', true, 'disabled_manually']);
});

test('one workflow that cannot be switched on does not stop the others', async () => {
  const d = project({ files: { ...OLD, '.github/workflows/a-train.yml': OLD[TRAIN] } });
  let fail = false;
  const gh = github(d, { fail: (m, p) => (fail && p.includes('a-train.yml/enable') ? 500 : null) });
  await over(d, gh, { yes: true });
  fail = true;
  const r = await back(d, gh, { yes: true });
  assert.deepEqual([r.outcome.missing, gh.state('old-train.yml'), gh.vars[BEFORE]], [['a-train.yml'], 'active', list('a-train.yml', 'old-train.yml')]);
});

test('back without a record switches ours off and says it does not know the rest; --old names it; a wrong name writes nothing', async () => {
  const d = project(); const gh = github(d, { variables: { [ON]: 'true' }, states: { 'old-train.yml': 'disabled_manually' } });
  assert.deepEqual(codes(await back(d, gh, { yes: true, old: ['none.yml'] })), ['noSuchFile']);
  assert.deepEqual(gh.log, []);
  const r = await back(d, gh, { yes: true });
  assert.deepEqual([r.state, r.files, gh.vars[ON], gh.state('old-train.yml')], ['done', [], 'false', 'disabled_manually']);
  await back(d, gh, { yes: true, old: ['old-train.yml'] });
  assert.equal(gh.state('old-train.yml'), 'active');
});

test('a record with a workflow that is gone still switches ours off', async () => {
  const d = project(); const gh = github(d, { variables: { [ON]: 'true', [BEFORE]: list('gone.yml', 'old-train.yml') }, states: { 'old-train.yml': 'disabled_manually' } });
  const r = await back(d, gh, { yes: true });
  assert.deepEqual([r.state, r.outcome.missing, r.outcome.gone, gh.vars, gh.state('old-train.yml')], ['done', [], ['gone.yml'], { [ON]: 'false' }, 'active'], 'a deleted one does not keep the record for ever');
});

test('two mergers: one the person wants to keep is refused, one that only starts a merging script is found', async () => {
  const d = project({ files: { ...OLD, 'tools/ship.mjs': "await gh.call('PUT', `/repos/a/b/pulls/${n}/merge`);\n", '.github/workflows/ship.yml': 'on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: npm test && node tools/ship.mjs\n' } });
  const r = await over(d, github(d), { keep: ['old-train.yml'] });
  assert.deepEqual(r.problems, [{ code: 'alsoDoes', items: ['ship.yml'] }, { code: 'two', items: ['old-train.yml'] }]);
  assert.deepEqual((await over(d, github(d), { old: ['ship.yml'] })).off, ['old-train.yml', 'ship.yml']);
});

test('what cannot be told by reading has to be answered: a workflow, a script nothing starts, a link-less unknown', async () => {
  const d = project({ files: { ...OLD, 'server/tick.sh': 'gh pr merge 5\n', '.github/workflows/odd.yml': 'on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: ./magic\n' } });
  assert.deepEqual((await over(d, github(d))).problems, [{ code: 'unsure', items: ['odd.yml', 'server/tick.sh'] }]);
  assert.equal((await over(d, github(d), { keep: ['odd.yml', 'server/tick.sh'] })).state, 'ready');
  assert.deepEqual((await over(d, github(d), { keep: ['server/tick.sh'], old: ['odd.yml'] })).off, ['odd.yml', 'old-train.yml']);
  assert.equal((await over(d, github(d, { states: { 'odd.yml': 'disabled_manually' } }), { keep: ['server/tick.sh'] })).state, 'ready');
  assert.deepEqual(codes(await over(d, github(d), { old: ['nope.yml'], keep: ['odd.yml', 'server/tick.sh'] })), ['noSuchFile']);
  assert.deepEqual(codes(await over(d, github(d), { old: ['odd.yml'], keep: ['odd.yml', 'server/tick.sh'] })), ['both']);
});

test('the folder has to be the same as the main branch: a workflow only there, only here, changed; line ends of Windows do not count', async () => {
  const d = project();
  const stale = async (gh) => (await over(d, gh)).problems.find((p) => p.code === 'stale')?.items;
  assert.deepEqual(await stale(github(d, { tree: { '.github/workflows/new.yml': 'a'.repeat(40) } })), ['.github/workflows/new.yml']);
  assert.deepEqual(await stale(github(d, { tree: { [TRAIN]: null } })), [TRAIN]);
  assert.deepEqual(await stale(github(d, { tree: { 'teamwain.config.json': 'b'.repeat(40) } })), ['teamwain.config.json']);
  const gh = github(d);
  put(d, TRAIN, OLD[TRAIN].replaceAll('\n', '\r\n'));
  assert.equal(await stale(gh), undefined);
  assert.deepEqual(codes(await over(d, github(d, { branch: 'trunk' }))), ['branch']);
});

test('order and conditions: the part is on and installed, checks before merging, merging before deploying, approvals not milder', async () => {
  const local = async (o, part = 'merge') => codes(await over(project(o), null, { part }));
  assert.deepEqual(await local({ parts: ['checks'] }), ['partOff']);
  assert.deepEqual(await local({ parts: ['merge'] }), ['checksFirst']);
  assert.deepEqual(await local({ steps: [['merge-pr', 'never']] }), ['approvals']);
  assert.deepEqual(await local({ parts: ['checks', 'merge', 'deploy'] }, 'deploy'), ['deployOpen']);
  const pages = project({ parts: ['checks', 'merge', 'deploy'], steps: [['merge-pr', 'auto'], ['merge-risk-b', 'approve'], ['merge-workflow-pr', 'approve'], ['ruleset-apply', 'approve'], ['deploy-pages', 'auto']], change: (c) => { c.adapters.deploy = 'pages'; } });
  assert.ok(codes(await over(pages, github(pages), { part: 'deploy', notCompared: true })).includes('mergeFirst'));
  assert.ok(!codes(await over(pages, github(pages, { variables: { [ON]: 'true' } }), { part: 'deploy', notCompared: true })).includes('mergeFirst'));
  const ordinary = project(); patch(ordinary, (c) => { delete c.takeover; });
  assert.deepEqual(codes(await over(ordinary, null)), ['notTakenOver']);
});

test('an unfinished comparison needs the word of the person; without anything to compare always', async () => {
  const d = project();
  const compare = async () => { const r = await READY(); r.parts[1].ready = false; return r; };
  assert.deepEqual((await over(d, github(d), { compare })).problems, [{ code: 'notCompared', items: ['approval'] }]);
  assert.deepEqual(codes(await over(d, github(d), { compare: async () => ({ ...await READY(), complete: false }) })), ['notCompared']);
  assert.equal((await over(d, github(d), { compare, notCompared: true })).state, 'ready');
  assert.deepEqual(codes(await over(d, github(d), { part: 'cleanup' })), ['noComparison']);
});

test('a part without a variable is switched workflow by workflow', async () => {
  const d = project(); const gh = github(d, { states: { 'pr-tests.yml': 'disabled_manually' } });
  assert.equal((await over(d, gh, { part: 'checks', yes: true })).state, 'done');
  assert.deepEqual([gh.state('old-tests.yml'), gh.state('pr-tests.yml')], ['disabled_manually', 'active']);
  assert.equal((await back(d, gh, { part: 'checks', yes: true })).state, 'done');
  assert.deepEqual([gh.state('old-tests.yml'), gh.state('pr-tests.yml'), gh.state(CAPTAIN)], ['active', 'disabled_manually', 'active']);
});

test('back from merging says that deploying stays with Teamwain', async () => {
  const d = project();
  assert.equal((await back(d, github(d, { variables: { TEAMWAIN_DEPLOY_ENABLED: 'true' } }))).deployStays, true);
  assert.equal((await back(d, github(d))).deployStays, false);
});

test('an answer of GitHub is not enough, the state has to be read back', async () => {
  const d = project();
  for (const silent of [(m, p) => p.endsWith('/disable'), (m, p) => m === 'POST' && p === '/actions/variables']) {
    const gh = github(d); let seen = 0;
    const deaf = { ...gh, call: (m, p, b) => (silent(m, p) && (m === 'PUT' || ++seen === 2) ? Promise.resolve(null) : gh.call(m, p, b)) };
    const r = await over(d, deaf, { yes: true });
    assert.deepEqual([r.state, r.outcome.back.done, gh.state('old-train.yml'), gh.vars[ON]], ['failed', true, 'active', 'false']);
  }
});

test('an interrupted switch run again keeps the workflows of the first run in the record', async () => {
  const d = project({ files: { ...OLD, '.github/workflows/a-train.yml': OLD[TRAIN] } });
  const gh = github(d, { variables: { [BEFORE]: list('a-train.yml') }, states: { 'a-train.yml': 'disabled_manually' } });
  await over(d, gh, { yes: true });
  assert.equal(gh.vars[BEFORE], list('a-train.yml', 'old-train.yml'));
});

test('a list of files GitHub cut short is not the same folder', async () => {
  const d = project(); const gh = github(d);
  const cut = { ...gh, call: async (m, p, b) => { const r = await gh.call(m, p, b); return p.startsWith('/git/trees/') ? { ...r, truncated: true } : r; } };
  await assert.rejects(over(d, cut), /not complete/);
});

test('files of ours without the switch, a missing mark in the manifest and an open locked function stop it', async () => {
  const loose = project(); const file = join(loose, '.github/workflows', CAPTAIN);
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll('TEAMWAIN_MERGE_ENABLED', 'OTHER'));
  assert.deepEqual((await over(loose, null)).problems, [{ code: 'noOwnSwitch', items: [CAPTAIN] }]);
  const unmarked = project(); const m = join(unmarked, '.teamwain/manifest.json');
  const { takenOver, ...rest } = JSON.parse(readFileSync(m, 'utf8'));
  writeFileSync(m, JSON.stringify({ ...rest, schemaVersion: 1 }));
  assert.deepEqual(codes(await over(unmarked, null)), ['syncFirst']);
  const fb = project({ change: (c) => { c.files.functionsRegistry = 'reg.json'; } });
  put(fb, 'reg.json', { functions: [{ name: 'pay', class: 'frozen' }] });
  patch(fb, (c) => { c.adapters.deploy = Object.keys(DEPLOY_STEPS).find((k) => DEPLOY_STEPS[k]['deploy-frozen']); });
  assert.ok((await over(fb, null)).problems.some((p) => p.code === 'unlocked' && p.items.includes('pay')));
});

test('deploying hidden in a script and a workflow behind a link are found', () => {
  const texts = { '.github/workflows/go.yml': 'on: push\njobs:\n  a:\n    steps:\n      - run: npm test && node tools/go.mjs\n', 'tools/go.mjs': "run('wrangler deploy')\n", 'tools/alone.sh': 'vercel deploy --prod\n' };
  const found = findAutomation({ files: Object.keys(texts), links: ['.github/workflows/far.yml', 'docs/x'], read: (f) => texts[f] }, null, 'deploy');
  assert.deepEqual(found.own, [{ file: 'go.yml', parts: ['checks', 'deploy'], sure: true }, { file: 'far.yml', parts: [], sure: false }]);
  assert.deepEqual(found.scripts, ['tools/alone.sh']);
});

test('an interrupted switch run again waits for the runs of the workflow it had switched off already', async () => {
  const d = project(); let running = true;
  const gh = github(d, { variables: { [BEFORE]: list('old-train.yml') }, states: { 'old-train.yml': 'disabled_manually' }, busy: (f) => running && f === 'old-train.yml' });
  assert.deepEqual((await over(d, gh, { yes: true })).problems, [{ code: 'busy', items: ['old-train.yml'] }]);
  const unrecorded = github(d, { states: { 'old-train.yml': 'disabled_manually' }, busy: (f) => running && f === 'old-train.yml' });
  assert.deepEqual(codes(await over(d, unrecorded, { yes: true })), ['busy']);
  const done = github(d, { variables: { [ON]: 'true', [BEFORE]: list('old-train.yml') }, states: { 'old-train.yml': 'disabled_manually' }, busy: (f) => running && f === 'old-train.yml' });
  assert.deepEqual(codes(await over(d, done)), ['busy'], 'not "already done"');
  running = false;
  assert.equal((await over(d, gh, { yes: true })).state, 'done');
});

test('a second switch that fails returns also what the first one had switched off, and says which', async () => {
  const d = project({ files: { ...OLD, '.github/workflows/second.yml': OLD[TRAIN] } });
  const gh = github(d, { variables: { [ON]: 'true', [BEFORE]: list('old-train.yml') }, states: { 'old-train.yml': 'disabled_manually' }, fail: (m, p) => (p.endsWith('second.yml/disable') ? 403 : null) });
  const r = await over(d, gh, { yes: true });
  assert.deepEqual([r.state, r.outcome.files, r.outcome.back.done], ['failed', ['old-train.yml', 'second.yml'], true]);
  assert.deepEqual([gh.state('old-train.yml'), gh.state('second.yml'), gh.vars], ['active', 'active', { [ON]: 'false' }]);
});

test('somebody else returns the part while we wait: only one of the two runs in the end', async () => {
  const d = project(); const gh = github(d); let once = true;
  const tools = { ...TOOLS, sleep: async () => { if (once) { once = false; await back(d, gh, { yes: true, old: ['old-train.yml'] }); } } };
  const r = await over(d, gh, { yes: true, tools });
  assert.equal(r.state, 'failed');
  assert.deepEqual([gh.state('old-train.yml'), gh.vars[ON]], ['active', 'false']);
});

test('a run in any unfinished state counts, also one that moves on while the lists are read; more pages than can be read stop it', async () => {
  const d = project();
  for (const status of ['requested', 'waiting', 'pending', 'queued', 'in_progress']) assert.deepEqual(codes(await over(d, github(d, { busy: (f) => f === 'old-train.yml' && status }))), ['busy'], status);
  // seen as queued only on the second reading
  let reads = 0;
  const moving = github(d, { busy: (f, log) => f === 'old-train.yml' && log.some((l) => l.includes('disable')) && !log.some((l) => l.includes('enable')) && (reads += 1) > 5 && 'queued' });
  assert.equal((await over(d, moving, { yes: true })).outcome.why, 'busy');
  const gh = github(d); const asked = [];
  await over(d, { ...gh, paginate: async (path, o) => { asked.push(o?.strict); return gh.paginate(path, o); } });
  assert.ok(asked.length && asked.every((s) => s === true));
});

test('the record keeps a name with a space or an accent; a damaged one stops the switch and never the way back', async () => {
  const name = 'starý vlak, denní.yml';
  const d = project({ files: { ...OLD, [`.github/workflows/${name}`]: OLD[TRAIN] } });
  const gh = github(d);
  await over(d, gh, { yes: true });
  assert.equal(gh.state(name), 'disabled_manually');
  assert.equal((await back(d, gh, { yes: true })).state, 'done');
  assert.equal(gh.state(name), 'active');
  for (const damaged of ['old-train.yml', '["../x"]', '{}', '[1]']) {
    const broken = github(d, { variables: { [ON]: 'true', [BEFORE]: damaged } });
    assert.ok(codes(await over(d, broken, { yes: true })).includes('record'), damaged);
    await back(d, broken, { yes: true });
    assert.deepEqual([broken.vars[ON], broken.vars[BEFORE]], ['false', damaged]);
  }
});

test('a record that could not be deleted is said', async () => {
  const d = project(); const gh = github(d, { fail: (m) => (m === 'DELETE' ? 500 : null) });
  await over(d, gh, { yes: true });
  const r = await back(d, gh, { yes: true });
  assert.deepEqual([r.state, r.outcome.recordLeft], ['done', true]);
});

test('a run of an already switched-off workflow that appears only after we began holds ours back too', async () => {
  const d = project({ files: { ...OLD, '.github/workflows/second.yml': OLD[TRAIN] } });
  const gh = github(d, { variables: { [BEFORE]: list('old-train.yml') }, states: { 'old-train.yml': 'disabled_manually' }, busy: (f, log) => f === 'old-train.yml' && log.some((l) => l.includes('second.yml/disable')) });
  const r = await over(d, gh, { yes: true });
  assert.deepEqual([r.outcome.why, r.outcome.busy], ['busy', ['old-train.yml']]);
});
