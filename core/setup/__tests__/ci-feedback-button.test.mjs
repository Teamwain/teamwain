// #553: the bootstrap of `teamwain setup --ci` (stagedInit) hands `app.feedbackButton` to the web starter (T54, #549). OFFLINE (fake lockfile).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stagedInit } from '../ci.mjs';

const BASE = { repo: 'acme/demo', ref: 'v1.2.3', sessions: 'claude-routines', packageJson: 'create', deploy: 'pages', lockfile: () => '{"lockfileVersion":3}\n', appName: 'Demo' };
const dirs = [];
const fresh = () => { const d = mkdtempSync(join(tmpdir(), 'teamwain-fb553-')); dirs.push(d); return d; };
process.on('exit', () => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const button = (dir) => readFileSync(join(dir, 'src', 'ui', 'config.ts'), 'utf8').match(/FEEDBACK_BUTTON = (true|false);/)?.[1];
const install = (dir, extra = {}) => { const r = stagedInit({ ...BASE, dir, ...extra }); assert.equal(r.code, 0, r.lines.join('\n')); return r; };

test('without any setting the "I want a change" button is on', () => {
  const dir = fresh();
  install(dir, { app: { profile: 'web-pwa' } });
  assert.equal(button(dir), 'true');
});

test('`app.feedbackButton: false` of the app section switches the button off and stays in the config (the schema allows it)', () => {
  const dir = fresh();
  install(dir, { app: { profile: 'web-pwa', feedbackButton: false } });
  assert.equal(button(dir), 'false');
  assert.equal(JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')).app.feedbackButton, false);
});

test('a value that is not a boolean never switches the button off (a typo keeps it on)', () => {
  const dir = fresh();
  const r = stagedInit({ ...BASE, dir, app: { profile: 'web-pwa', feedbackButton: 'false' } });
  assert.notEqual(r.code, 0, 'the schema refuses a string: the app section is not written');
});
