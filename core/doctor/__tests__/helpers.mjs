// Helpers of the doctor tests: synthetic facts (no disk, no network) and a real temporary project made by `teamwain init`.
import { mkdtempSync, realpathSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { runInit, starterConfig } from '#core/init/init.mjs';

export const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');

/** Facts of a healthy project with the `none` deploy adapter; `over` replaces top-level keys, `cfg` patches the config before it is validated. */
export function baseFacts(over = {}, cfg = (c) => c) {
  const config = parseProjectConfig(cfg(starterConfig({ repo: 'acme/demo', deploy: 'none' })));
  return {
    root: '/work/project', config, releaseTrain: null, vars: { teamwainDir: '/srv/pin' }, manifest: { schemaVersion: 1, ref: 'v0.1.0', files: {} },
    workflows: {}, teamwainDir: '/srv/pin', teamwainWorkflows: {}, errors: {}, sync: null, selfCheck: null, publicEndpoints: null, semgrep: null, insideRoot: false, ...over,
  };
}
export const firebaseFacts = (over = {}, cfg = (c) => c) => baseFacts(over, (c) => cfg({ ...c, adapters: { ...c.adapters, deploy: 'firebase' } }));

export const ids = (findings) => findings.map((f) => `${f.level}:${f.id}`);
export const errorIds = (findings) => findings.filter((f) => f.level === 'error').map((f) => f.id);

export const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-doctor-')));
/** A real project directory made by `init` (the pinned teamwain checkout is outside it). */
export function project(opts = {}) {
  const dir = tmp();
  const r = runInit({ dir, repo: 'acme/demo', teamwainDir: opts.teamwainDir ?? REPO_ROOT, deploy: opts.deploy, agent: opts.agent });
  if (r.code !== 0) throw new Error(r.lines.join('\n'));
  return dir;
}
export const readJson = (dir, rel) => JSON.parse(readFileSync(join(dir, rel), 'utf8'));
export function writeFile(dir, rel, text) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); }
export const patchJson = (dir, rel, fn) => writeFile(dir, rel, `${JSON.stringify(fn(readJson(dir, rel)), null, 2)}\n`);

/** A gate job as teamwain's reusable workflows write it, and the job that takes the verdict. */
export const GOOD_GATE = `name: x
on:
  workflow_call:
jobs:
  gate:
    runs-on: \${{ fromJSON(inputs.gate-runs-on) }}
    permissions:
      contents: read
    steps:
      - uses: acme/teamwain/actions/gate-run@v0
  finish:
    needs: [gate]
    runs-on: \${{ fromJSON(inputs.runs-on) }}
    permissions:
      contents: write
    steps:
      - run: echo done
        env:
          GH_TOKEN: \${{ github.token }}
`;
