// Ported from <upstream> scripts/security/semgrep-run.mjs (flags, scanArgs, ruleIds, readVersion) @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/semgrep-paths.mjs - Semgrep flags and the layout of the config dir (`files.semgrep` → `configDir`: rules/, VERSION, requirements.txt, baseline.json, accepted-warnings.json).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// POUCENI(#661): výchozí limit Semgrepu je 5 s na pravidlo a soubor; na sdíleném runneru ho přetížení stroje překročilo i u souborů,
// které jinde trvají < 0,5 s, a závazný běh na výchozí větvi zčervenal. 30 s na soubor drží celý sken pod TIMEOUTS.scan. Test: semgrep-flags.test.mjs.
export const SEMGREP_FLAGS = ['--metrics=off', '--disable-version-check', '--timeout=30'];
export const rulesRel = (configDir) => `${configDir}/rules`;

// T12a5: `.gitignore` z PR nesmí vyřadit sledovaný soubor ze skenu. Jen u skenu (ne u `--test`, který skenuje fixtures). Test: semgrep-flags.test.mjs.
export const SCAN_ONLY_FLAGS = ['--no-git-ignore'];

/** Argumenty skenu: `--disable-nosem` (komentář `// nosemgrep` nic neschová), `--no-git-ignore` a pravidla jen z `cfgDir`. Nikdy pravidla z registru Semgrepu. */
export const scanArgs = (cfgDir, targets, configDir = '.semgrep') => [...SEMGREP_FLAGS, ...SCAN_ONLY_FLAGS, '--disable-nosem', '--config', join(cfgDir, rulesRel(configDir)), '--json', '--quiet', ...targets];

export function ruleIds(dir, configDir = '.semgrep') {
  const rules = join(dir, rulesRel(configDir));
  return readdirSync(rules).filter((f) => f.endsWith('.yml')).flatMap((f) => [...readFileSync(join(rules, f), 'utf8').matchAll(/^\s*-\s+id:\s*(\S+)/gm)].map((m) => ({ id: m[1], file: f })));
}
export const readVersion = (dir, configDir = '.semgrep') => readFileSync(join(dir, configDir, 'VERSION'), 'utf8').trim();
