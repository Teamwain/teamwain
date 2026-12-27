// T24l (#755), T88b (#821): the permissions of the GitHub App written in SECURITY.md and on the web are those of worker/github-app.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SKIP_IN_SNAPSHOT } from '../../release/__tests__/dev-repo.mjs';

const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
const manifest = () => JSON.parse(read('worker/github-app.json')).default_permissions;

test('SECURITY.md lists exactly the permissions of the app manifest', () => {
  const section = /## Install wizard backend\n([\s\S]*?)\n## /.exec(read('SECURITY.md'))[1];
  const written = Object.fromEntries([...section.matchAll(/`([a-z_]+): (read|write)`/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(written, manifest());
});

test('the web page security lists exactly the permissions of the app manifest', { skip: SKIP_IN_SNAPSHOT }, () => {
  const list = /GitHub App asks only for these permissions on that one repository: ([^.]*)\./.exec(read('site/content/en/security.md'))?.[1];
  assert.ok(list, 'the sentence with the permissions is on the page');
  const written = Object.fromEntries([...list.matchAll(/([A-Z][A-Za-z ]*?) \((read and write|read)\)/g)]
    .map((m) => [m[1].toLowerCase().replaceAll(' ', '_'), m[2] === 'read' ? 'read' : 'write']));
  assert.deepEqual(written, manifest());
});
