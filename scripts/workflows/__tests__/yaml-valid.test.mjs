// Every YAML file of the repository (workflows, actions, templates, devcontainer) must parse:
// GitHub rejects a workflow that is not valid YAML, and the e2e of a fresh install only renders the callers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';

const ROOT = new URL('../../../', import.meta.url);
const files = execFileSync('git', ['ls-files', '*.yml', '*.yaml'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter(Boolean);

test('there are YAML files to check', () => assert.ok(files.length > 20, `only ${files.length} files`));

test('every YAML file parses without errors', () => {
  const bad = [];
  for (const f of files) {
    for (const doc of parseAllDocuments(readFileSync(new URL(f, ROOT), 'utf8'))) {
      if (doc.errors.length) bad.push(`${f}: ${doc.errors[0].message.split('\n')[0]}`);
    }
  }
  assert.deepEqual(bad, []);
});
