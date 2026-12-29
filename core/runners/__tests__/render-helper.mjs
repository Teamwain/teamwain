// Test helper: renders the runner templates with a config (default: `servers: { runnerPool: {}, ctlRunner: {} }`) into a temporary directory (no network, no systemd, nothing executed).
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { renderRunnerTemplates } from '#core/init/server-runners.mjs';
import { starterConfig } from '#core/init/init.mjs';

/** The runners of a project that was there before `ubuntu-slim` became the default of a new one (T280). */
const OLD_RUNNERS = { control: 'ubuntu-24.04', gate: 'ubuntu-24.04', deploy: 'ubuntu-24.04' };

export function configWith(servers = { runnerPool: {}, ctlRunner: {} }, patch = (c) => c) {
  return parseProjectConfig(patch({ ...starterConfig({ repo: 'acme/demo', deploy: 'none' }), runners: { ...OLD_RUNNERS }, servers }));
}

export function renderDefault(servers, patch) {
  const config = configWith(servers, patch);
  const r = renderRunnerTemplates(config);
  if (r.errors.length) throw new Error(r.errors.join('\n'));
  const root = mkdtempSync(join(tmpdir(), 'teamwain-runners-'));
  for (const f of r.files) { mkdirSync(dirname(join(root, f.path)), { recursive: true }); writeFileSync(join(root, f.path), f.text, { mode: f.mode }); }
  return { root, files: r.files, config, dir: (rel) => join(root, rel), text: (rel) => r.files.find((f) => f.path === rel)?.text };
}
