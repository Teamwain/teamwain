// Neutral sample project for the template tests (no real project data): the same values a `teamwain init` run would write.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildContext } from '../context.mjs';

export const ROOT = join(import.meta.dirname, '..', '..', '..');
export const TEMPLATES = join(ROOT, 'templates');

export const SAMPLE_CONFIG = {
  schemaVersion: 1,
  project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC' },
  trust: { actors: ['acme-owner'] },
  runners: { control: 'ubuntu-24.04', gate: 'ubuntu-24.04', deploy: 'ubuntu-24.04' },
  adapters: { deploy: 'firebase', approve: 'none', notify: 'console' },
  files: { workQueue: 'ops/work-queue.json', risk: 'ops/risk.json', releaseTrain: 'ops/release-train.json', prRepair: 'ops/pr-repair.json', approvalTiers: 'ops/approval-tiers.json', gateRisk: 'ops/gate-risk.json', runtimeSa: 'ops/accounts.json', publicEndpoints: 'ops/public-endpoints.json', conflictAllowlist: 'ops/conflict-allowlist.json', selfCheck: 'ops/self-check.json' },
  adapterOptions: { 'deploy-firebase': { projectId: 'demo-project', region: 'us-central1', discoveryTimeout: 300 } },
};

/** A value for EVERY variable that has no default (what init asks for), plus a few overrides so defaults are not the only path tested. */
export const SAMPLE_VARS = {
  teamwainDir: '/srv/teamwain-pin',
  'names.gateJob': 'ci-gate',
  protectedRepos: 'acme/mobile-app',
  'ignore.titleTags': '`[DRILL]`', 'ignore.numbers': '#7',
  sensitiveFiles: 'acl/rules.txt', iamPaths: 'ops/iam/**', endpointPaths: 'api/**', endpointMarkers: 'handler()',
  trainPaths: 'ops/train/**', trainTestsPaths: 'ops/train/__tests__/**', serverPaths: 'ops/server/**', guidePaths: 'docs/guides/**',
  generatedPaths: 'docs/generated/**', securityScanPaths: 'api ops/public-endpoints.json', securityModules: '**0** billing → **1** accounts', securityModuleCount: '2',
  'docs.routines': 'docs/routines.md', 'docs.routinesBackground': 'docs/routines-why.md', 'docs.workflow': 'docs/workflow.md', 'docs.security': 'docs/security.md', 'docs.codeIndex': 'src/index.ts',
  'train.windows': '12:00 and 20:00', 'train.captainSchedule': 'every hour at :30', 'train.hotfixWorkflow': 'hotfix.yml', 'train.sharedModules': 'core-lib',
  'files.dispatch': 'ops/dispatch.json', 'files.credentials': 'ops/credentials.json', 'files.semgrepBaseline': 'ops/semgrep-baseline.json',
  prSections: '## Wiring',
};

export function sampleContext(overrides = {}) {
  const { context, missing } = buildContext(SAMPLE_CONFIG, { vars: { ...SAMPLE_VARS, ...overrides } });
  if (missing.length) throw new Error(`sample misses: ${missing.join(', ')}`);
  return context;
}

/** All template files: `{ path (relative to templates/), text }` for routines, rules, hooks and settings.json. */
export function templateFiles() {
  const out = [];
  for (const dir of ['routines', 'rules', 'hooks']) {
    const src = dir === 'hooks' ? join(TEMPLATES, dir) : join(TEMPLATES, 'cs', dir); // T7g: routines and rules live per language; cs is the source
    for (const f of readdirSync(src).sort()) out.push({ path: `${dir}/${f}`, text: readFileSync(join(src, f), 'utf8') });
  }
  out.push({ path: 'settings.json', text: readFileSync(join(TEMPLATES, 'settings.json'), 'utf8') });
  return out;
}
