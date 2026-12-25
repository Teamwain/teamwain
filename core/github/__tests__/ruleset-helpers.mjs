// Shared helpers of the ruleset tests (temp project, fake GitHub API, approval gates).
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';
import approveNone from '#adapters/approve-none/index.mjs';
import { copyProject } from '#core/fixtures/project.mjs';

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
export const DOCS = 'Docs Verify';
export const WORKFLOW = `name: Docs\non:\n  pull_request:\n  push:\njobs:\n  verify:\n    name: ${DOCS}\n    runs-on: ubuntu-24.04\n`;

/** Temp project (acme/demo, default branch main) whose workflows satisfy the required checks. */
export function project({ data, config, workflow = WORKFLOW } = {}) {
  const root = copyProject();
  dirs.push(root);
  mkdirSync(join(root, '.github', 'workflows'), { recursive: true });
  if (workflow) writeFileSync(join(root, '.github', 'workflows', 'docs.yml'), workflow);
  if (data) writeFileSync(join(root, 'deploy', 'ruleset.json'), JSON.stringify(data));
  if (config) writeFileSync(join(root, 'teamwain.config.json'), JSON.stringify(config));
  return root;
}
export const allow = () => { const calls = []; const f = async (...a) => { calls.push(a); return { ok: true, code: 0, message: '' }; }; f.calls = calls; return f; };
export const deny = () => { const calls = []; const f = async (...a) => { calls.push(a); return { ok: false, code: 2, message: `missing approval: ${a[0]} ${a[1]}` }; }; f.calls = calls; return f; };
export const capture = () => { const out = []; return { out, log: (s) => out.push(String(s)), err: (s) => out.push(String(s)) }; };
export const boomApi = async () => { throw new Error('API must not be called'); };
export const adapters = { approve: approveNone };
export const asGitHub = (rs, id) => ({
  ...rs, id, source: 'acme/demo', source_type: 'Repository', _links: {}, created_at: 'x',
  rules: rs.rules.map((r) => (r.type === 'pull_request' ? { ...r, parameters: { ...r.parameters, automatic_copilot_code_review_enabled: false } } : r)),
});

export function fakeApi(existing = []) {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push([method, path, body]);
    if (method === 'GET' && path.startsWith('/rulesets?')) return existing.map(({ id, name }) => ({ id, name }));
    if (method === 'GET' && /^\/rulesets\/\d+$/.test(path)) return existing.find((e) => `/rulesets/${e.id}` === path);
    if (method === 'POST' && path === '/rulesets') return { id: 99 };
    if (method === 'PUT' || method === 'DELETE') return null;
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { api, calls };
}
export const writes = (calls) => calls.filter((c) => c[0] !== 'GET').map((c) => `${c[0]} ${c[1]}`);
