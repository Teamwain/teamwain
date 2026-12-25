// Shared synthetic project of the fingerprint-baseline CLI tests (temporary git repo, injected endpoints and build).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { loadCodebases } from '../index.mjs';
import { fingerprintProject } from '../lib/baseline-compare.mjs';
import { CONFIG, makeProject } from './fixture.mjs';

export const EP = { trigger: 'callable', region: ['europe-west3'], secrets: [] };
// The declarations match the registry of the fixture: since the review of PR #44 the registry is checked against the build (upstream).
export const loadEndpoints = () => ({ fnPublic: { ...EP, trigger: 'http', secrets: ['MAIL_KEY'] }, fnCallable: EP, fnFrozen: EP });
export const cfg = { ...CONFIG, files: { ...CONFIG.files, fingerprintsDir: 'deploy/fingerprints', fingerprintLog: 'deploy/fingerprint-log.json' },
  adapterOptions: { 'deploy-firebase': { ...CONFIG.adapterOptions['deploy-firebase'], codebaseNames: { backend: 'default' } } } };

export function gitProject(over = {}) {
  const root = makeProject({ 'teamwain.config.json': cfg, ...over });
  const g = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', env: cleanGitEnv() }).trim();
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t.t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false');
  const commit = (msg) => { g('add', '-A'); g('commit', '-q', '--allow-empty', '-m', msg); return g('rev-parse', 'HEAD'); };
  return { root, g, commit };
}
export const ctxOf = (root) => ({ root, config: parseProjectConfig(cfg) });
export const hashes = (root) => Object.fromEntries(Object.entries(fingerprintProject({ ctx: ctxOf(root), loadCodebases, loadEndpoints }).fingerprints).map(([n, v]) => [n, v.hash]));
export const rec = (root, commit, functions) => {
  mkdirSync(join(root, 'deploy/fingerprints'), { recursive: true });
  writeFileSync(join(root, 'deploy/fingerprints/default.json'), `${JSON.stringify({ commit, codebase: 'default', functions }, null, 2)}\n`);
};
export const run = async (main, argv, deps = {}) => {
  const out = []; const err = [];
  const code = await main(argv, { stdout: (l) => out.push(l), stderr: (l) => err.push(l), loadEndpointsFn: loadEndpoints, ...deps });
  return { code, out: out.join('\n'), err: err.join('\n') };
};

/** Project with a record at A (all fingerprints stored), then a commit C after it. */
export function scenario(change) {
  const p = gitProject();
  const a = p.commit('code');
  rec(p.root, a, hashes(p.root));
  p.commit('record');
  change(p);
  p.commit('change');
  return { ...p, a };
}
export const base = (p, ...extra) => ['--config', join(p.root, 'teamwain.config.json'), '--json', ...extra];
