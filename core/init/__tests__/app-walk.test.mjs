// T196 (#1402): the weekly walk through the live app is off by default: its workflow comes only with the switch, and only where it can work and somebody reads what it finds.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { WALK_WORKFLOWS, textForWalk, walkIsInstalled, walkState } from '../app-walk.mjs';
import { runInit } from '../init.mjs';
import { runSync } from '../sync.mjs';
import { partOf } from '../takeover-parts.mjs';
import { read, tmp, tree } from './helpers.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const [FILE] = WALK_WORKFLOWS;
const config = (app, over = {}) => ({ adapters: { deploy: 'pages' }, ai: { mode: 'chat-task' }, app, ...over });

describe('the switch', () => {
  test('only `app.walk: true` switches it on, and the reason why it does not walk is named', () => {
    for (const app of [undefined, {}, { walk: false }, { walk: 'true' }]) assert.equal(walkState(config(app)), 'off');
    assert.equal(walkState(undefined), 'off');
    assert.equal(walkState(config({ walk: true })), 'on');
    assert.equal(walkState(config({ walk: true }, { adapters: { deploy: 'firebase' } })), 'no-pages');
    assert.equal(walkState(config({ walk: true }, { ai: {} })), 'no-hourly');
    assert.equal(walkState(config({ walk: true, profile: 'python-data' })), 'no-web');
    assert.equal(walkState(config({ walk: true, profile: 'web-auth' })), 'signin');
    // the profile is no input of the rendering: it never decides about the file
    assert.deepEqual(['web-pwa', 'web-auth', 'python-data'].map((profile) => walkIsInstalled(config({ walk: true, profile }))), [true, true, true]);
    assert.equal(walkIsInstalled(config({})), false);
  });
  test('a new project does not get the file; `sync` adds it after the switch, with no placeholder left', () => {
    const dir = tmp(); const path = `.github/workflows/${FILE}`;
    assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: 'v1.2.3', deploy: 'pages' }).code, 0);
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    const sync = (app) => { writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ ...cfg, ai: { ...cfg.ai, mode: 'chat-task' }, app: { ...cfg.app, ...app } })); const r = runSync({ dir, teamwainDir: '/srv/pin', ref: 'v1.2.3' }); return tree(dir).includes(path) ? 'there' : r.lines.join('\n'); };
    assert.ok(!tree(dir).includes(path));
    assert.notEqual(sync({}), 'there');
    assert.equal(sync({ walk: true }), 'there');
    assert.doesNotMatch(read(dir, path), /__[A-Z_]+__/);
    const hourly = () => read(dir, '.claude/routines/hodinova.md'); assert.match(hourly(), /app-walk\.mjs --which=look/);
    sync({}); assert.doesNotMatch(hourly(), /app-walk|walk -->/, 'switched off again: no command that runs for nothing every hour');
  });
  test('the step of the hourly task stands in every language, whole, and a broken marker stops the installation', () => {
    for (const lang of ['cs', 'en', 'de']) {
      const text = readFileSync(join(ROOT, 'templates', lang, 'routines', 'hodinova.md'), 'utf8'), [off, on] = [{}, { walk: true }].map((app) => textForWalk(text, config(app)));
      assert.ok(on.includes('<!-- teamwain-walk v1 -->') && !off.includes('app-walk') && !/<!-- \/?walk -->/.test(on + off), lang);
      assert.equal(on.split('\n').length - off.split('\n').length, 8, lang);
    }
    assert.throws(() => textForWalk('a\n<!-- walk -->\nb\n', config({ walk: true })), /broken walk marker/);
  });
  test('a taken-over project has it only with its deploy part', () => { assert.equal(partOf(`workflows/${FILE}`), 'deploy'); });
});

describe('the workflow', () => {
  const doc = parse(readFileSync(join(ROOT, 'templates', 'workflows', FILE), 'utf8'));
  test('once a week and by hand; the job that opens the app may only read, the one that writes opens nothing and runs only when there is something', () => {
    assert.deepEqual(doc.on.schedule.map((s) => s.cron.split(' ').slice(2).join(' ')), ['* * 1']);
    assert.deepEqual(Object.keys(doc.on), ['schedule', 'workflow_dispatch']);
    assert.deepEqual([doc.permissions, Object.keys(doc.jobs)], [{}, ['walk', 'save']]);
    assert.deepEqual(doc.jobs.walk.permissions, { contents: 'read', pages: 'read', 'pull-requests': 'read' });
    assert.deepEqual(doc.jobs.save.permissions, { contents: 'write' });
    assert.match(doc.jobs.save.if, /needs\.walk\.outputs\.ok == 'true'/);
    const args = (job) => job.steps.filter((s) => s.with?.task).map((s) => [s.with.task, s.with.args.split(' ')[0]]);
    assert.deepEqual([args(doc.jobs.walk), args(doc.jobs.save)], [[['app-walk', '--which=walk']], [['app-walk', '--which=save']]]);
    assert.ok(!JSON.stringify(doc).includes('secrets.'));
  });
});
