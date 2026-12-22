// Bin rules-drift (T2g4b0): the thin wrapper of lib/rules-drift-cli.mjs - the config file, the process environment and the live REST reader. In-process, a fake HTTP client.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../bin/rules-drift.mjs';
import { ENV, TOKEN, fakeFetch, noSleep, project } from './cli-fixture.mjs';

const RULES = "rules_version = '2';\nservice cloud.firestore {\n  match /databases/{db}/documents { match /a/{id} { allow read: if true; } }\n}\n";
const STORAGE = "rules_version = '2';\nservice firebase.storage {\n  match /b/{bucket}/o { match /x { allow read: if false; } }\n}\n";
const INDEXES = { indexes: [], fieldOverrides: [] };
const P = () => project({ 'firestore.rules': RULES, 'storage.rules': STORAGE, 'firestore.indexes.json': INDEXES });
const bag = () => { const lines = []; const errs = []; return { lines, errs, log: (t) => lines.push(String(t)), stderr: (t) => errs.push(String(t)) }; };
const origError = console.error;
const quiet = async (fn) => { console.error = () => {}; try { return await fn(); } finally { console.error = origError; } };

function restApi({ rules = RULES, storage = STORAGE } = {}) {
  return fakeFetch(({ url }) => {
    if (url.includes('/releases/cloud.firestore')) return { json: { rulesetName: 'projects/acme-demo/rulesets/fs1' } };
    if (url.includes('/releases/firebase.storage')) return { json: { rulesetName: 'projects/acme-demo/rulesets/st1' } };
    if (url.endsWith('/rulesets/fs1')) return { json: { source: { files: [{ content: rules }] } } };
    if (url.endsWith('/rulesets/st1')) return { json: { source: { files: [{ content: storage }] } } };
    if (url.includes('/collectionGroups/-/indexes')) return { json: { indexes: [] } };
    if (url.includes('/collectionGroups/-/fields')) return { json: { fields: [] } };
    return { status: 404, json: {} };
  });
}

test('rules-drift --live-json: a match = exit 0 and an empty `drift` output; no client or token is needed', async () => {
  const p = P();
  const live = join(p.root, 'live.json'); const out = join(p.root, 'out.txt');
  writeFileSync(live, JSON.stringify({ rules: RULES, storage: STORAGE, indexes: [], fields: [] })); writeFileSync(out, '');
  const b = bag();
  const code = await main(['--config', p.config, '--live-json', live, '--github-output'], { env: { GITHUB_OUTPUT: out }, ...b });
  assert.equal(code, 0, b.errs.join('\n'));
  assert.equal(readFileSync(out, 'utf8'), 'drift=\ndrift_error=false\n');
});

test('rules-drift over REST: reads with GET only and the caller\'s token; a difference is REPORTED (exit 0), --expect-zero makes it exit 1', async () => {
  const p = P();
  const same = restApi();
  const b = bag();
  assert.equal(await main(['--config', p.config, '--expect-zero'], { env: ENV, fetchImpl: same.fetchImpl, sleep: noSleep, ...b }), 0, b.errs.join('\n'));
  assert.ok(same.calls.length >= 4 && same.calls.every((c) => c.method === 'GET' && JSON.stringify(c.headers).includes(TOKEN)));
  const out = join(p.root, 'out.txt'); writeFileSync(out, '');
  const changed = restApi({ rules: `${RULES}// drift\nmatch /z/{id} { allow write: if true; }\n` });
  const b2 = bag();
  assert.equal(await quiet(() => main(['--config', p.config, '--github-output'], { env: { ...ENV, GITHUB_OUTPUT: out }, fetchImpl: changed.fetchImpl, sleep: noSleep, ...b2 })), 0);
  assert.match(readFileSync(out, 'utf8'), /^drift=.+\ndrift_error=false\n$/s);
  const b3 = bag();
  assert.equal(await quiet(() => main(['--config', p.config, '--expect-zero'], { env: ENV, fetchImpl: changed.fetchImpl, sleep: noSleep, ...b3 })), 1);
});

test('rules-drift: without --live-json a missing client / token = exit 2 and nothing is read; a bad config or --token-env too', async () => {
  const p = P();
  const api = restApi();
  const b = bag();
  assert.equal(await main(['--config', p.config], { env: ENV, ...b }), 2);
  assert.match(b.errs.join('\n'), /no HTTP client was injected/);
  const b2 = bag();
  assert.equal(await main(['--config', p.config], { env: {}, fetchImpl: api.fetchImpl, ...b2 }), 2);
  assert.match(b2.errs.join('\n'), /GCP_ACCESS_TOKEN is empty or not set/);
  assert.equal(await main(['--config', p.config, '--token-env', 'x y'], { env: ENV, fetchImpl: api.fetchImpl, ...bag() }), 2);
  assert.equal(await main(['--config', join(p.root, 'missing.json')], { env: ENV, fetchImpl: api.fetchImpl, ...bag() }), 2);
  assert.equal(api.calls.length, 0);
  const b3 = bag();
  assert.equal(await main(['--config', p.config, '--token-env', 'MY_TOKEN'], { env: { MY_TOKEN: 'my-own-token-value-1234' }, fetchImpl: api.fetchImpl, sleep: noSleep, ...b3 }), 0, b3.errs.join('\n'));
  assert.ok(api.calls.every((c) => JSON.stringify(c.headers).includes('my-own-token-value-1234')));
});
