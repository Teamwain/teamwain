#!/usr/bin/env node
// CLI of core/runners/wait-report.mjs: `GITHUB_TOKEN=… node core/runners/wait-report-cli.mjs [--days 7] [--repos a/b,c/d] [--max-calls 400] [--md]`.
// The default repository is `project.repo` of teamwain.config.json in the project root (TEAMWAIN_PROJECT_ROOT / cwd); without a config `--repos` is required. Read only (GET), no write anywhere.
import { pathToFileURL } from 'node:url';
import { loadProjectConfig } from '#core/config/index.mjs';
import { main } from './wait-report.mjs';

export function projectRepos() {
  try { return [loadProjectConfig().project.repo]; } catch { return []; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), process.env, { defaultRepos: projectRepos() }).catch((e) => { console.error(`wait-report: ${e.message}`); process.exit(1); });
}
