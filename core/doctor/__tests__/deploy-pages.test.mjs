// T10d (#256): doctor checks of the `pages` deploy adapter: the folder options and the installed workflow (offline), Pages switched on (online, READ-ONLY: GET only).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGES_WORKFLOW, checkDeployPages, checkPagesOnline } from '../checks-deploy.mjs';
import { readOnly } from '../online.mjs';
import { CHECKS, runDoctor } from '../run.mjs';
import { baseFacts, errorIds, ids, project } from './helpers.mjs';

const facts = (opts, workflows = { [PAGES_WORKFLOW]: 'x' }) => {
  const f = baseFacts({ workflows }, (c) => ({ ...c, adapters: { ...c.adapters, deploy: 'pages' } }));
  f.config = { ...f.config, adapterOptions: { ...f.config.adapterOptions, ...(opts ? { 'deploy-pages': opts } : {}) } };
  return f;
};
const httpErr = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
const client = (route) => { const calls = []; return { calls, call: async (m, p) => { calls.push([m, p]); const r = route(m, p); if (r instanceof Error) throw r; return r; } }; };

describe('doctor: deploy pages (offline)', () => {
  test('registered; a healthy project, defaults and another adapter have no finding', () => {
    assert.ok(CHECKS.some(([id]) => id === 'deploy-pages'));
    assert.deepEqual(checkDeployPages(facts()), []);
    assert.deepEqual(checkDeployPages(facts({ dir: 'public/site', uiDir: 'ui' })), []);
    assert.deepEqual(checkDeployPages(baseFacts()), []);
  });
  test('a folder that would publish the repository, leave the project, or equal the dashboard folder → error (every problem is listed)', () => {
    for (const bad of ['..', '.git', '.github', 'a/../b', '/etc', 'a b']) assert.deepEqual(errorIds(checkDeployPages(facts({ dir: bad }))), ['deploy-pages-option'], bad);
    assert.deepEqual(errorIds(checkDeployPages(facts({ dir: '..', uiDir: '.git' }))), ['deploy-pages-option', 'deploy-pages-option']);
    assert.deepEqual(errorIds(checkDeployPages(facts({ dir: 'x', uiDir: 'x' }))), ['deploy-pages-option']);
  });
  test('a missing workflow file → a warning that points to `teamwain sync`', () => {
    assert.deepEqual(ids(checkDeployPages(facts(undefined, {}))), ['warn:deploy-pages-workflow']);
  });
});

describe('doctor: deploy pages (online, read-only)', () => {
  test('Pages off → a warning with the page of the settings (the repository of the project)', async () => {
    const f = facts();
    const found = await checkPagesOnline(readOnly(client(() => httpErr(404))), f);
    assert.deepEqual(ids(found), ['warn:deploy-pages-enabled']);
    assert.match(found[0].message, /github\.com\/acme\/demo\/settings\/pages/);
  });
  test('Pages on with GitHub Actions → nothing; another source / unreadable → a warning, never a pass', async () => {
    assert.deepEqual(await checkPagesOnline(readOnly(client(() => ({ build_type: 'workflow' }))), facts()), []);
    assert.deepEqual(ids(await checkPagesOnline(readOnly(client(() => ({ build_type: 'legacy' }))), facts())), ['warn:deploy-pages-enabled']);
    assert.deepEqual(ids(await checkPagesOnline(readOnly(client(() => httpErr(500))), facts())), ['warn:deploy-pages-enabled']);
  });
  test('only GET goes out, and a project on another adapter asks nothing', async () => {
    const c = client(() => ({ build_type: 'workflow' }));
    await checkPagesOnline(readOnly(c), facts());
    assert.deepEqual(c.calls, [['GET', '/repos/acme/demo/pages']]);
    const none = client(() => { throw new Error('must not be called'); });
    assert.deepEqual(await checkPagesOnline(readOnly(none), baseFacts()), []);
    assert.equal(none.calls.length, 0);
  });
  test('wired into `doctor --online` of a real project made by init (offline part clean, Pages warning from the injected client)', async () => {
    const dir = project({ deploy: 'pages' });
    const off = await runDoctor({ dir, online: true, env: { GH_TOKEN: 't' }, client: client((m, p) => (p.endsWith('/pages') ? httpErr(404) : httpErr(404))) });
    const all = off.findings.map((f) => f.id);
    assert.ok(all.includes('deploy-pages-enabled'), all.join(','));
    assert.ok(!all.includes('deploy-pages-option') && !all.includes('deploy-pages-workflow'), all.join(','));
  });
});
