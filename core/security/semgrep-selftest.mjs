// Ported from <upstream> scripts/security/semgrep-run.mjs (runSelfTest) @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/semgrep-selftest.mjs - self test of the Semgrep gate: rules, fixtures, lockfile, baseline, pure functions, and `semgrep --test` when Semgrep is available.
// Generalisation: paths from `files.semgrep` (`data`); the rule count is `expectedRuleCount` (when set; otherwise at least one rule).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { TIMEOUTS, isTimeout, run } from './semgrep-proc.mjs';
import { DEFAULT_INSTALL_HINT, acquireSemgrep, findSemgrep, isSelfHostedRunner, preinstalledSemgrep } from './semgrep-install.mjs';
import { SEMGREP_FLAGS, rulesRel, ruleIds, readVersion, scanArgs } from './semgrep-paths.mjs';
import * as core from './semgrep-core.mjs';

/**
 * Vrací [{ label, ok, skipped?, detail }]. Test, který kvůli chybějícímu Semgrepu neběžel, je `skipped` (ok = false) — NIKDY úspěch.
 * `opts.binary`: cesta k Semgrepu (null = nemáme); `opts.install`: smí se nainstalovat.
 */
export function runSelfTest(root, data, opts = {}) {
  const out = [];
  const check = (label, ok, detail = '') => out.push({ label, ok: Boolean(ok), detail });
  const { configDir, fixturesDir } = data;
  const version = readVersion(root, configDir);
  const ids = ruleIds(root, configDir);
  check(data.expectedRuleCount ? `pravidel je ${data.expectedRuleCount}` : 'je aspoň jedno pravidlo', data.expectedRuleCount ? ids.length === data.expectedRuleCount : ids.length > 0, `nalezeno ${ids.length}`);
  for (const { id, file } of ids) {
    check(`pravidlo ${id}: soubor se jmenuje jako id`, file === `${id}.yml`, file);
    const fixtures = readdirSync(join(root, fixturesDir)).filter((f) => f.startsWith(`${id}.`));
    const text = fixtures.map((f) => readFileSync(join(root, fixturesDir, f), 'utf8')).join('\n');
    check(`pravidlo ${id}: fixtura má pozitivní i negativní příklad`, /\/\/ ruleid: /.test(text) && /\/\/ ok: /.test(text), fixtures.join(', ') || 'fixtura chybí');
  }
  const lockProblems = core.lockfileProblems(readFileSync(join(root, configDir, 'requirements.txt'), 'utf8'), version);
  check('lockfile: semgrep připnut na VERSION, každý balíček má hash', lockProblems.length === 0, lockProblems.slice(0, 3).join('; '));
  const base = JSON.parse(readFileSync(join(root, configDir, 'baseline.json'), 'utf8'));
  const ev = core.evaluateBaseline(base, '2000-01-01');
  check('baseline: každý záznam má owner, důvod, added a expires ≤ 90 dní', ev.problems.length === 0, ev.problems.slice(0, 3).join('; '));
  const a = { rule: 'r', file: 'f.ts', fingerprint: core.fingerprintLine('x  =  1') };
  check('otisk ignoruje bílé znaky', a.fingerprint === core.fingerprintLine(' x = 1 '));
  check('nový nález mimo baseline je nový', core.diffBaseline([a], []).fresh.length === 1);
  check('zmizelý nález je „smaž z baseline“', core.diffBaseline([], [{ ...a, line: 1 }]).stale.length === 1);
  const ctx = (o) => core.decideStrictness({ hasBase: true, ahead: true, changedFiles: ['app/src/a.ts'], configDir, ...o });
  check(`závaznost: PR mimo ${configDir} → nezávazný`, ctx({}).strict === false);
  check(`závaznost: PR mění ${configDir}/** → závazný`, ctx({ changedFiles: [`${configDir}/baseline.json`] }).strict === true);
  check('závaznost: master / bez základu / SEMGREP_STRICT → závazný', ctx({ ahead: false }).strict && ctx({ hasBase: false }).strict && ctx({ envStrict: true }).strict);
  check('sken: --disable-nosem a pravidla z cfgDir', scanArgs('/cfg', ['x'], configDir).includes('--disable-nosem') && scanArgs('/cfg', ['x'], configDir).includes(join('/cfg', rulesRel(configDir))));
  check('sken: limit 30 s na pravidlo a soubor (#661)', scanArgs('/cfg', ['x'], configDir).includes('--timeout=30'));
  check('varování na měněném souboru se pozná', core.warningsOnChangedFiles([{ path: 'a.ts' }, { path: 'b.ts' }], ['a.ts']).length === 1);
  const toolsDir = opts.tools?.dir ?? data.preinstallDir;
  const hint = opts.tools?.hint ?? data.installHint ?? DEFAULT_INSTALL_HINT;
  const selfHosted = 'selfHosted' in opts ? opts.selfHosted : isSelfHostedRunner(toolsDir);
  const pre = preinstalledSemgrep(version, opts.tools?.base ? { base: opts.tools.base, ownerUid: opts.tools.ownerUid } : {});
  let binary = 'binary' in opts ? opts.binary : (pre.binary ?? (selfHosted || opts.install ? null : findSemgrep(version)));   // na serveru nikdy trvalá cache
  if (!binary && selfHosted && !('binary' in opts && opts.binary)) {
    const tolerated = data.selfHostedMissing === 'warn';
    out.push({ label: 'semgrep --test (fixtury)', ok: false, ...(tolerated && { skipped: true, tolerated }), detail: `na self-hosted runneru není předinstalovaný Semgrep ${version} pod rootem (${pre.reason}); ${hint}` });
    return out;
  }
  if (!binary && opts.install) {
    const r = acquireSemgrep(version, join(root, configDir, 'requirements.txt'), { fresh: Boolean(opts.fresh), tools: opts.tools, selfHosted });
    binary = r.binary ?? null;
    if (r.error) out.push({ label: 'semgrep --test (fixtury)', ok: false, detail: `instalace selhala: ${r.error}` });
  }
  if (!binary) {
    if (!out.some((o) => o.label.startsWith('semgrep --test'))) out.push({ label: 'semgrep --test (fixtury)', ok: false, skipped: true, detail: 'Semgrep není nainstalovaný — fixtury NEOVĚŘENY' });
    return out;
  }
  const r = run(binary, [...SEMGREP_FLAGS, '--test', '--config', join(root, rulesRel(configDir)), join(root, fixturesDir)], TIMEOUTS.test);
  const text = (r.stdout || '') + (r.stderr || '');
  check('semgrep --test (fixtury)', r.status === 0 && /All tests passed/.test(text), isTimeout(r) ? 'timeout' : text.split('\n').filter((l) => /✖|missed|incorrect|error/i.test(l)).slice(0, 6).join(' | '));
  return out;
}
