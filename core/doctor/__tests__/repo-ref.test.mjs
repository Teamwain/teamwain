// Doctor `repo-ref` check (T10b0, #261): an unknown `workflows.repoRef` is an error; with `repoRef` set, a pinned teamwain whose jobs lack the fork guard is an error.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkRepoRef } from '../checks-repo-ref.mjs';
import { CHECKS } from '../run.mjs';
import { FORK_GUARD } from '#core/init/workflows.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { REPO_ROOT, baseFacts, errorIds } from './helpers.mjs';

const real = Object.fromEntries(readdirSync(join(REPO_ROOT, '.github/workflows')).filter((f) => f.startsWith('teamwain-')).map((f) => [f, readFileSync(join(REPO_ROOT, '.github/workflows', f), 'utf8')]));
const withRef = (repoRef, tw = real) => baseFacts({ teamwainWorkflows: tw }, (c) => ({ ...c, workflows: { ...c.workflows, ...(repoRef === undefined ? {} : { repoRef }) } }));

describe('repo-ref check', () => {
  test('is part of the offline checks', () => assert.ok(CHECKS.some(([id]) => id === 'repo-ref')));
  test('without repoRef nothing is checked (an old pin without the fork guard is fine: the literal repository still guards)', () => {
    const old = Object.fromEntries(Object.entries(real).map(([f, t]) => [f, t.replaceAll(` && ${FORK_GUARD}`, '')]));
    assert.deepEqual(checkRepoRef(withRef(undefined, old)), []);
  });
  test('repoRef github.repository with the real workflows of this repository is clean', () => assert.deepEqual(checkRepoRef(withRef('github.repository')), []));
  test('an unknown value is an error that names the allowed values', () => {
    const facts = withRef(undefined); // built past the schema (it refuses the value itself, test below): the check must not trust that
    const f = checkRepoRef({ ...facts, config: { ...facts.config, workflows: { ...facts.config.workflows, repoRef: 'github.repository_owner' } } });
    assert.deepEqual(errorIds(f), ['repo-ref']);
    assert.match(f[0].message, /allowed: github\.repository/);
  });
  test('the schema refuses an unknown value too (doctor reports it as an unreadable config)', () => {
    assert.throws(() => parseProjectConfig({ project: { repo: 'acme/demo' }, workflows: { repoRef: 'acme/demo' } }), /workflows\.repoRef: expected one of "github\.repository"/);
  });
  test('with repoRef, an old pin (one job without the fork guard) is an error naming the job', () => {
    const file = 'teamwain-lib-captain.yml';
    const tw = { ...real, [file]: real[file].replace(` && ${FORK_GUARD}`, '') };
    assert.notEqual(tw[file], real[file], 'the mutation applied');
    const f = checkRepoRef(withRef('github.repository', tw));
    assert.deepEqual(errorIds(f), ['repo-ref']);
    assert.match(f[0].message, /teamwain-lib-captain\.yml › /);
  });
});
