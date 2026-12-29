// T40 (#495): the weekly task `model-eol` with a fake GitHub client (moved from core/models/__tests__ so core keeps no import of scripts/ - coupling gate).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluateModelEol, parseModelEol } from '#core/models/eol.mjs';
import { planModelEol, eolLine } from '#core/models/eol-text.mjs';
import { run } from '../model-eol.mjs';

const NOW = new Date('2026-12-17T10:00:00Z');
const table = parseModelEol({ schemaVersion: 1, models: {
  'claude-old-1': { endsOn: '2026-12-27', replacement: 'claude-new-2', source: 'https://example.com/deprecations' },
  'claude-gone-1': { endsOn: '2026-11-01', replacement: 'claude-new-2' },
  'claude-far-1': { endsOn: '2027-06-01', replacement: 'claude-new-2' },
  'claude-norepl': { endsOn: '2026-12-20' },
} });
const M = (small, medium = 'x-medium', large = 'x-large') => ({ small, medium, large });

describe('weekly task', () => {
  const makeProject = (models) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-eol-')));
    mkdirSync(join(dir, 'deploy'));
    writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC', language: 'en' }, trust: { actors: ['acme'] }, runners: { control: 'ubuntu-24.04', gate: 'ubuntu-24.04', deploy: 'ubuntu-24.04' }, adapters: { deploy: 'none', approve: 'none', notify: 'console', sessions: 'codex' }, adapterOptions: { 'sessions-codex': { models } }, files: {} }));
    return dir;
  };
  const fake = (existing = []) => {
    const calls = [];
    return { calls, paginate: async () => existing, call: async (method, path, body) => { calls.push({ method, path, body }); return { number: 77 }; } };
  };
  const go = (dir, client) => run({ env: { TEAMWAIN_PROJECT_ROOT: dir, GITHUB_REPOSITORY: 'acme/demo' }, client, now: NOW, table, out: () => {} });

  test('an ending model opens ONE issue with both labels', async () => {
    const client = fake();
    assert.equal(await go(makeProject(M('claude-old-1')), client), 0);
    const post = client.calls.find((c) => c.method === 'POST' && c.path.endsWith('/issues'));
    assert.deepEqual(post.body.labels, ['teamwain:model-eol', 'teamwain:ceka-na-info']);
    assert.match(post.body.body, /^<!-- teamwain-model-eol v1 -->/);
    assert.match(post.body.body, /claude-new-2/);
  });
  test('nothing ends and no issue = no write at all', async () => {
    const client = fake();
    await go(makeProject(M('unknown-model')), client);
    assert.deepEqual(client.calls, []);
  });
  test('the issue closes itself once nothing ends', async () => {
    const client = fake([{ number: 5, state: 'open', title: 't', body: '<!-- teamwain-model-eol v1 -->\nx', user: { type: 'Bot' } }]);
    await go(makeProject(M('unknown-model')), client);
    assert.deepEqual(client.calls.map((c) => `${c.method} ${c.path.split('/').slice(-2).join('/')}`), ['POST 5/comments', 'PATCH issues/5']);
  });
  test('a second run with the same finding writes nothing (idempotent)', () => {
    const items = evaluateModelEol([{ model: 'claude-old-1', where: 'w' }], table, { now: NOW });
    const first = planModelEol({ issues: [], items, lang: 'en' });
    assert.equal(first.action, 'create');
    assert.equal(planModelEol({ issues: [{ number: 1, state: 'open', title: first.title, body: first.body }], items, lang: 'en' }).action, 'none');
  });
  test('a write refused by GitHub = a warning and exit 0', async () => {
    const client = { paginate: async () => [], call: async () => { throw Object.assign(new Error('403'), { status: 403 }); } };
    assert.equal(await go(makeProject(M('claude-old-1')), client), 0);
  });
  test('line without a replacement still says what to do', () => assert.match(eolLine({ level: 'soon', model: 'm', where: 'w', endsOn: '2026-12-20', days: 3, replacement: null }, { lang: 'en' }), /newer one/));
});
