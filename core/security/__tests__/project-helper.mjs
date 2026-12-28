// Test helper: a minimal teamwain project in a temp dir (config + optional security data file `files.publicEndpoints`).
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** @param data content of the data file (null = `files.publicEndpoints` is not configured) @param extra extra config sections */
export function makeProject(data = null, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-sec-'));
  const files = data ? { publicEndpoints: 'deploy/public-endpoints.json' } : {};
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo' }, files, ...extra }));
  if (data) { mkdirSync(join(dir, 'deploy'), { recursive: true }); writeFileSync(join(dir, 'deploy', 'public-endpoints.json'), JSON.stringify(data)); }
  return dir;
}
