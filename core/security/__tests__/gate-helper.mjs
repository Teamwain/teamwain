// Test helper (T2d2): a minimal teamwain project in a temp dir with the data files of the deps-audit / Semgrep / self-check gates.
// Names in the fixtures are neutral (api, ui, mods/*): core must not carry product folder names.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const TODAY = '2026-10-21';
export const VERSION = '1.2.3';
const HASH = `--hash=sha256:${'a'.repeat(64)}`;
export const goodLock = (version = VERSION) => `semgrep==${version} \\\n    ${HASH}\n${Array.from({ length: 12 }, (_, i) => `p${i}==1.0 \\\n    ${HASH}`).join('\n')}\n`;

export function put(dir, rel, content) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
}

/**
 * @param {{ depsAudit?: object|null, semgrep?: object|null, selfCheck?: object|null, publicEndpoints?: object|null, defaultBranch?: string, config?: object }} o
 * `null` = the `files.*` key is not configured; an object = the data file content (written to deploy/<name>.json).
 */
export function makeGateProject(o = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-gate-'));
  const files = {};
  for (const [key, file] of [['depsAudit', 'deploy/deps-audit.json'], ['semgrep', 'deploy/semgrep.json'], ['selfCheck', 'deploy/self-check.json'], ['publicEndpoints', 'deploy/public-endpoints.json']]) {
    if (o[key]) { files[key] = file; put(dir, file, o[key]); }
  }
  put(dir, 'teamwain.config.json', { schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: o.defaultBranch ?? 'main' }, files, ...(o.config ?? {}) });
  return dir;
}

/** `.semgrep/` of a project: VERSION, hash-pinned lockfile, empty baseline, one rule and its fixture. */
export function putSemgrepConfig(dir, { configDir = '.semgrep', fixturesDir = 'fixtures/semgrep', version = VERSION } = {}) {
  put(dir, `${configDir}/VERSION`, `${version}\n`);
  put(dir, `${configDir}/requirements.txt`, goodLock(version));
  put(dir, `${configDir}/baseline.json`, '[]\n');
  put(dir, `${configDir}/accepted-warnings.json`, '[]\n');
  put(dir, `${configDir}/rules/html-injection.yml`, 'rules:\n  - id: html-injection\n    message: x\n    severity: ERROR\n    languages: [typescript]\n    pattern: $E.innerHTML = $X\n    metadata:\n      owasp: A03\n');
  put(dir, `${fixturesDir}/html-injection.ts`, '// ruleid: html-injection\nel.innerHTML = x;\n// ok: html-injection\nel.textContent = x;\n');
}

export const SEMGREP_DATA = { scanDirs: ['api/src', 'ui/src'], scanDirGlobs: ['mods/*/src'], configDir: '.semgrep', fixturesDir: 'fixtures/semgrep' };
