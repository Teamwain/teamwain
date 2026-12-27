// T24f (#570, audit S7): `secrets: inherit` stays ONLY inside the captain chain (captain -> captain-after -> ship-one / b-request / newfn-request / batch), nowhere else.
// Replacing it by a named list was NOT done (see the REPORT of #570): it needs a live run of the chain (record 29: does `secrets.X` of an undeclared inherited secret resolve in
// captain-after?) and a workflows-path approval. This test only stops `inherit` from spreading and records the secrets each callee declares, the list a later change would pass by name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(new URL('../../../', import.meta.url).pathname, '.github', 'workflows');
const strip = (t) => t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
const wf = (f) => strip(readFileSync(join(DIR, f), 'utf8'));
const inherits = (f) => (wf(f).match(/^ {4}secrets: inherit$/gm) ?? []).length;
const declared = (f) => { const m = /workflow_call:[\s\S]*?\n    secrets:\n([\s\S]*?)\n(?: {4}outputs:|permissions:|\n)/.exec(wf(f)); return m ? [...m[1].matchAll(/^ {6}([A-Z_]+):/gm)].map((x) => x[1]).sort() : []; };

test('`secrets: inherit` only in teamwain-captain.yml (1x) and teamwain-captain-after.yml (12x)', () => {
  const found = {};
  for (const f of readdirSync(DIR).filter((n) => n.endsWith('.yml'))) { const n = inherits(f); if (n) found[f] = n; }
  assert.deepEqual(found, { 'teamwain-captain-after.yml': 12, 'teamwain-lib-captain.yml': 1 });
});

test('the callees of the chain declare exactly the secrets a named list would have to pass (documented state)', () => {
  const all6 = ['APPROVAL_HMAC_KEY', 'DOCS_VERIFY_TOKEN', 'EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID', 'WORKFLOWS_TOKEN'];
  assert.deepEqual(declared('teamwain-lib-captain.yml'), all6);
  assert.deepEqual(declared('teamwain-ship-one.yml'), all6);
  assert.deepEqual(declared('teamwain-b-request.yml'), ['APPROVAL_HMAC_KEY', 'EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID']);
  assert.deepEqual(declared('teamwain-lib-newfn-request.yml'), ['APPROVAL_HMAC_KEY', 'EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID']);
  assert.deepEqual(declared('teamwain-batch.yml'), ['APPROVAL_HMAC_KEY', 'EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID', 'WORKFLOWS_TOKEN']);
  assert.deepEqual(declared('teamwain-captain-after.yml'), ['DOCS_VERIFY_TOKEN', 'EVENT_HMAC', 'NOTIFY_BOT_TOKEN', 'NOTIFY_CHAT_ID']);
});
