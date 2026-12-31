// T202 (#1413): the workflow of the place for trials: only in a project that has switched it on, two jobs with one right to write each, and what starts it.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseProjectConfig } from '#core/config/index.mjs';
import { PLACE_URL } from '#core/office/trial-push.mjs';
import { accepts } from '#core/protocol/tokens.mjs';
import { runInit } from '../init.mjs';
import { runSync } from '../sync.mjs';
import { partOf } from '../takeover-parts.mjs';
import { TRIAL_WORKFLOWS } from '../workflows.mjs';
import { read, tmp, tree } from './helpers.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..'), [FILE] = TRIAL_WORKFLOWS, PATH = `.github/workflows/${FILE}`, URL_OK = 'https://stock-zkouska.acme.workers.dev';

describe('the switch', () => {
  const project = () => {
    const dir = tmp(); assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3', deploy: 'pages' }).code, 0);
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    return { dir, cfg, sync: (office) => { writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ ...cfg, ...(office && { office }) }, null, 2)); runSync({ dir, teamwainDir: '/srv/pin', ref: 'v1.2.3' }); } };
  };
  test('for everybody else not one line changes after `sync`', () => {
    for (const office of [undefined, {}, { trial: false }, { trialUrl: URL_OK }]) {
      const { dir, sync } = project(), all = () => Object.fromEntries(tree(dir).filter((f) => f !== 'teamwain.config.json').map((f) => [f, read(dir, f)])), before = all(); assert.ok(!(PATH in before));
      sync(office); assert.deepEqual(all(), before, JSON.stringify(office));
    }
  });
  test('switched on, `sync` adds the one file, whole', () => {
    const { dir, sync } = project(), before = tree(dir); sync({ trial: true, trialUrl: URL_OK });
    assert.deepEqual(tree(dir).filter((f) => !before.includes(f)), [PATH]); assert.doesNotMatch(read(dir, PATH), /__[A-Z_]+__/); assert.equal(parse(read(dir, PATH)).jobs.move.steps[0].with.ref, 'main');
  });
  test('a taken-over project has it only with its deploy part', () => { assert.equal(partOf(`workflows/${FILE}`), 'deploy'); });
  test('the settings take only an address of a trial, the same as the script', () => {
    const cfg = JSON.parse(readFileSync(join(ROOT, 'core/fixtures/project/teamwain.config.json'), 'utf8')), takes = (trialUrl) => { try { parseProjectConfig({ ...cfg, office: { trial: true, trialUrl } }); return true; } catch { return false; } };
    for (const url of [URL_OK, 'https://stock.acme.workers.dev', `${URL_OK}/x`, `${URL_OK}.evil.example`, 'http://a-zkouska.b.workers.dev']) assert.equal(takes(url), PLACE_URL.test(url), url); assert.ok(takes(URL_OK));
  });
});

describe('the workflow', () => {
  const doc = parse(readFileSync(join(ROOT, 'templates', 'workflows', FILE), 'utf8')), { who, move, mark } = doc.jobs;
  const writes = (job) => Object.entries(job.permissions).filter(([, v]) => v === 'write').map(([k]) => k);
  test('two jobs that write, each with one right to write, one at a time, and no secret', () => {
    assert.deepEqual([doc.permissions, Object.keys(doc.jobs), who.permissions, writes(move), writes(mark)], [{}, ['who', 'move', 'mark'], { contents: 'read' }, ['contents'], ['issues']]);
    assert.deepEqual([move.concurrency, mark.concurrency].map((c) => c['cancel-in-progress']), [false, false]); assert.notEqual(move.concurrency.group, mark.concurrency.group, 'a waiting mark must not throw away a waiting move');
    assert.ok(!JSON.stringify(doc).includes('secrets.')); for (const job of [who, move, mark]) { assert.equal(job.steps[0].with.ref, '__DEFAULT_BRANCH__'); assert.equal(job.steps[0].with['persist-credentials'], false); assert.ok(job.steps.every((s) => !s.run)); }
  });
  test('what the first job hands over is really passed on by the action, and the script reads it under the same names', () => {
    const declared = Object.keys(parse(readFileSync(join(ROOT, 'actions/run-task/action.yml'), 'utf8')).outputs), script = readFileSync(join(ROOT, 'core/office/trial-push.mjs'), 'utf8');
    for (const [name, value] of Object.entries(move.outputs)) { assert.equal(value, `\${{ steps.move.outputs.${name} }}`); assert.ok(declared.includes(name), name); assert.match(script, new RegExp(`[\`n]${name}=\\$`)); }
    const { env } = mark.steps.at(-1); assert.deepEqual([env.TRIAL_NUMBER, env.TRIAL_SHA, env.TRIAL_BY], ['issue', 'sha', 'result'].map((n) => `\${{ needs.move.outputs.${n} }}`)); assert.match(mark.if, /needs\.move\.outputs\.sha != ''/);
  });
  test('T259: whose word it is gets known before the queue, and a skipped look stops neither the tests nor the mark', () => {
    assert.equal(who.concurrency, undefined); assert.equal(doc.concurrency, undefined); assert.equal(who.steps.at(-1).with.args, '--who'); assert.equal(who.outputs.proceed, '${{ steps.who.outputs.proceed }}'); assert.equal(who.steps.at(-1).env, undefined, 'it gets no token');
    assert.equal(move.needs, 'who'); 
    for (const job of [move, mark]) assert.match(job.if, /^\$\{\{ !cancelled\(\) && /); assert.doesNotMatch(mark.if, /needs\.move\.result/, 'a move that failed halfway is looked at too'); assert.match(readFileSync(join(ROOT, 'actions/run-task/action.yml'), 'utf8'), /^  proceed:/m);
  });
  test('T259: the conditions of the three jobs, whole: one more `||` anywhere would let somebody in', () => {
    const here = 'github.event.repository.full_name == github.repository && github.event.repository.fork == false', heads = ['<!-- teamwain-trial v1 ', '## RECENZE — schváleno', '## REVIEW — approved', '## RECENZE — OK', '## REVIEW — OK'].map((h) => `startsWith(github.event.comment.body, '${h}')`).join(' || ');
    assert.equal(who.if, `\${{ ${here} && github.event_name == 'issue_comment' && github.event.issue.pull_request && github.event.issue.state == 'open' && github.event.comment.user.type == 'User' && (${heads}) }}`);
    assert.equal(move.if, `\${{ !cancelled() && ${here} && ((github.event_name == 'issue_comment' && needs.who.result == 'success' && needs.who.outputs.proceed == 'true') || (github.event_name == 'workflow_run' && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_repository.full_name == github.repository && github.event.workflow_run.head_branch != '__DEFAULT_BRANCH__')) }}`);
    assert.equal(mark.if, `\${{ !cancelled() && needs.move.outputs.sha != '' && ${here} }}`);
  });
  test('it starts by an approving review in any wording the project takes, by the wish of the person, and by good tests of a version of this very project', () => {
    const heads = [...who.if.matchAll(/startsWith\(github\.event\.comment\.body, '([^']+)'\)/g)].map((m) => m[1]);
    for (const id of ['review.approved', 'review.approvedVeto', 'review.approvedA', 'review.ok']) for (const text of accepts(id)) assert.ok(heads.some((h) => text.startsWith(h)), text);
    for (const id of ['review.fix', 'review.needsChat', 'review.riskB', 'review.waitSha']) for (const text of accepts(id)) assert.ok(!heads.some((h) => text.startsWith(h)), text);
    assert.ok(heads.includes('<!-- teamwain-trial v1 ')); assert.match(move.if, /workflow_run\.conclusion == 'success' && github\.event\.workflow_run\.head_repository\.full_name == github\.repository/);
    assert.deepEqual(doc.on.workflow_run, { workflows: [parse(readFileSync(join(ROOT, 'templates/workflows/pr-tests.yml'), 'utf8')).name], types: ['completed'] });
  });
});
