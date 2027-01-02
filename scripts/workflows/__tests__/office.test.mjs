// T132 (#1288): the shape of the workflow that sets up the office of a company from the page of the project: what a comment of anybody may start, where the keys are, and that without the switch nothing is installed.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parse } from 'yaml';
import { CHOICES, OFFICE_LABEL, requestOf, SETUP_KEY } from '#core/office/actions.mjs';
import { DEPLOY_KEY } from '#core/office/deploy-key.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { buildPlan } from '#core/init/plan.mjs';
import { OFFICE_WORKFLOWS } from '#core/init/workflows.mjs';
import { TASKS } from '../run-task.mjs';
import { evalIf, ownEvent, read, runBlocks, stripComments, TEMPLATE_DIR, WF_DIR } from './wf-helpers.mjs';

const [file] = OFFICE_WORKFLOWS, load = (path) => { const text = stripComments(read(path)); return { text, doc: parse(text) }; };
const lib = load(join(WF_DIR, `teamwain-lib-${file}`)), caller = load(join(TEMPLATE_DIR, file)), { check, work, record } = lib.doc.jobs;
const BASE = { 'github.ref': 'refs/heads/main', 'github.repository': 'acme/demo', 'inputs.repo': 'acme/demo', 'inputs.default-branch': 'main', ...ownEvent('acme/demo') };
const HAND = { ...BASE, 'github.event_name': 'workflow_dispatch' }, LABEL = { ...BASE, 'github.event_name': 'issues', 'github.event.action': 'labeled', 'github.event.label.name': OFFICE_LABEL };
const COMMENT = { ...BASE, 'github.event_name': 'issue_comment', 'github.event.action': 'created', 'github.event.comment.user.type': 'User', 'github.event.issue.state': 'open', 'github.event.issue.labels': `[{"name":"${OFFICE_LABEL}"}]` };
const runs = (job, ctx) => evalIf(job.if.replace(/^\$\{\{\s*|\s*\}\}$/g, '').replace(/toJSON\(([^()]+)\)/g, '$1'), ctx);

describe('the office workflow', () => {
  test('by hand, by the label and by a comment under such a task; a fork, another repository, another branch, another label or a robot start nothing', () => {
    assert.deepEqual(Object.keys(caller.doc.on), ['workflow_dispatch', 'issues', 'issue_comment']); assert.deepEqual([caller.doc.on.issues, caller.doc.on.issue_comment], [{ types: ['labeled'] }, { types: ['created'] }]);
    for (const good of [HAND, LABEL, COMMENT]) { assert.equal(runs(check, good), true); for (const bad of [{ 'github.event.repository.fork': true }, { 'github.event.repository.full_name': 'evil/demo' }, { 'github.repository': 'evil/demo' }, { 'github.ref': 'refs/heads/x' }]) assert.equal(runs(check, { ...good, ...bad }), false, JSON.stringify(bad)); }
    assert.equal(runs(check, { ...LABEL, 'github.event.label.name': 'bug' }), false); for (const bad of [{ 'github.event.issue.labels': '[]' }, { 'github.event.issue.labels': `[{"name":"not-${OFFICE_LABEL}"}]` }, { 'github.event.issue.state': 'closed' }, { 'github.event.comment.user.type': 'Bot' }, { 'github.event.action': 'edited' }]) assert.equal(runs(check, { ...COMMENT, ...bad }), false, JSON.stringify(bad));
    const passed = { ...COMMENT, 'needs.check.result': 'success', 'needs.check.outputs.proceed': 'true' }; assert.equal(runs(work, passed), true); for (const bad of [{ 'needs.check.outputs.proceed': 'false' }, { 'needs.check.outputs.proceed': '' }, { 'needs.check.result': 'failure' }, { 'github.event.repository.fork': true }]) assert.equal(runs(work, { ...passed, ...bad }), false);
  });
  test('the job a stranger can start only reads and has no key; the keys are in the one step that uses them, behind the step that asks for a private project', () => {
    assert.deepEqual([caller.doc.permissions, lib.doc.permissions, check.permissions, work.permissions, work.needs], [{}, {}, { contents: 'read', issues: 'read' }, { contents: 'read', issues: 'write' }, 'check']); assert.doesNotMatch(JSON.stringify(check), /secrets\./);
    const keyed = work.steps.filter((s) => JSON.stringify(s).includes('secrets.')); assert.equal(keyed.length, 1); assert.deepEqual(keyed[0], work.steps.at(-1)); assert.deepEqual(keyed[0].env, { GH_TOKEN: '${{ github.token }}', [SETUP_KEY]: `\${{ secrets.${SETUP_KEY} }}`, [DEPLOY_KEY]: `\${{ secrets.${DEPLOY_KEY} }}` });
    assert.deepEqual([keyed[0].if, work.steps.at(-2).id, work.steps.at(-2).with.args], ["${{ steps.gate.outputs.proceed == 'true' }}", 'gate', '--gate']); assert.equal(work.env, undefined); assert.equal(lib.doc.env, undefined);
    assert.deepEqual(caller.doc.jobs.office.secrets, { [SETUP_KEY]: `\${{ secrets.${SETUP_KEY} }}`, [DEPLOY_KEY]: `\${{ secrets.${DEPLOY_KEY} }}` });
  });
  test('T144: the one job that may write into the project has no key, sees only the name and number of the database, and the job with the keys may not write', () => {
    assert.deepEqual([record.permissions, record.needs], [{ contents: 'write', 'pull-requests': 'write', issues: 'write' }, 'work']); assert.doesNotMatch(JSON.stringify(record), /secrets\./); assert.deepEqual(Object.keys(lib.doc.jobs), ['check', 'work', 'record']);
    for (const [name, job] of Object.entries(lib.doc.jobs)) assert.ok(!(JSON.stringify(job).includes('secrets.') && job.permissions.contents === 'write'), name);
    assert.deepEqual(work.outputs, { database: '${{ steps.work.outputs.result }}' }); assert.equal(work.steps.at(-1).id, 'work'); assert.deepEqual(record.steps.at(-1).env, { GH_TOKEN: '${{ github.token }}', OFFICE_DATABASE: '${{ needs.work.outputs.database }}' });
    assert.deepEqual(caller.doc.jobs.office.permissions, { contents: 'write', issues: 'write', 'pull-requests': 'write' });
    const made = { ...COMMENT, 'needs.work.outputs.database': '{}' }, may = { ...record, if: record.if.replace('!cancelled() && ', '') }; assert.notEqual(may.if, record.if); assert.equal(runs(may, made), true); for (const bad of [{ 'needs.work.outputs.database': '' }, { 'github.event.repository.fork': true }, { 'github.ref': 'refs/heads/x' }, { 'github.repository': 'evil/demo' }]) assert.equal(runs(may, { ...made, ...bad }), false);
  });
  test('no shell and no text of a person in either file; a started run is never cancelled', () => {
    assert.deepEqual([runBlocks(lib.text), runBlocks(caller.text)], [[], []]); for (const { text } of [lib, caller]) assert.doesNotMatch(text, /\$\{\{[^}]*(?:comment\.body|issue\.title|issue\.body|event\.inputs|inputs\.(?:what|admin|name|title|about|sensitive|account))/);
    assert.deepEqual([work.concurrency, check.concurrency, caller.doc.concurrency], [{ group: 'teamwain-office', 'cancel-in-progress': false }, undefined, undefined]);
    for (const job of [check, work, record]) assert.deepEqual(job.steps[0].with, { ref: '${{ inputs.default-branch }}', 'persist-credentials': false }); assert.equal(TASKS.office, 'core/office/bin/office-actions.mjs');
  });
  test('the choices of the form are the ones the program knows', () => assert.deepEqual(caller.doc.on.workflow_dispatch.inputs.what.options, Object.keys(CHOICES)));
  test('T251: the switch of the form gives words, not true and false, and is off until somebody chooses; every choice is a request', () => {
    const { switch: turn } = caller.doc.on.workflow_dispatch.inputs; assert.deepEqual([turn.type, turn.required, turn.default, turn.options], ['choice', false, 'off', ['off', 'on']]); assert.match(read(join(TEMPLATE_DIR, file)), /default: 'off'\n\s+options: \['off', 'on'\]/, 'in quotes: bare off is false for some readers');
    for (const [what, does] of Object.entries(CHOICES)) assert.equal(requestOf({ what, admin: 'jana@example.com', name: 'stock-zkouska', switch: turn.default }, { trials: true }).request?.what, does, what);
  });
  test('CH22: a project of the wizard has it without any setting, also a public one (the template carries it); `false` and any other project do not get it by themselves', () => {
    const path = `.github/workflows/${file}`, plan = ({ office, repoRef, isPrivate }) => { const config = parseProjectConfig({ ...starterConfig({ repo: 'acme/demo', repoRef, isPrivate }), ...(office === undefined ? {} : { office }) }); return buildPlan(config, { ref: 'v0.8.0' }).files.map(({ path: p, text, mode }) => ({ path: p, text, mode })); }, has = (o) => plan(o).some((f) => f.path === path), WIZARD = 'github.repository';
    for (const office of [undefined, {}, { actions: true }]) for (const isPrivate of [true, false, undefined]) assert.ok(has({ office, isPrivate, repoRef: WIZARD }));
    assert.ok(!has({ repoRef: WIZARD, isPrivate: true, office: { actions: false } })); for (const isPrivate of [true, false, undefined]) assert.ok(!has({ isPrivate }), 'made with a terminal: as before');
    const before = plan({}); for (const off of [{}, { actions: false }]) assert.deepEqual(plan({ office: off }), before); const on = plan({ office: { actions: true } }); assert.deepEqual(on.filter((f) => f.path !== path), before); assert.match(on.find((f) => f.path === path).text, /teamwain-lib-office\.yml@v0\.8\.0/);
    assert.throws(() => plan({ office: { actions: 'yes' } }));
  });
  test('CH22: asleep = a label or a comment that is not about the desk starts no job, so it costs no minutes', () => {
    for (const event of [{ ...LABEL, 'github.event.label.name': 'teamwain:idea' }, { ...COMMENT, 'github.event.issue.labels': '[{"name":"teamwain:idea"}]' }]) for (const job of [check, work]) assert.equal(runs(job, { ...event, 'needs.check.result': 'skipped', 'needs.check.outputs.proceed': '' }), false);
    assert.equal(runs({ if: record.if.replace('!cancelled() && ', '') }, { ...COMMENT, 'needs.work.outputs.database': '' }), false);
  });
});
