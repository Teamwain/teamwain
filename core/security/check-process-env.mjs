// Ported from <upstream> scripts/lib/check-process-env.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - ENV-1 (MK1-D, #574).
// A ban on NEW reads of `process.env` in the source: a variable that is read must come from somewhere. The code may read `process.env` only for
//   1. names of secrets (the functions registry + `defineSecret()` / `secrets: [...]` in the source),
//   2. variables the platform / Node sets (`platformEnv` of the project data),
//   3. exceptions in the data (name + reason); dynamic reads `process.env[expr]` only in the files listed in the data (file + reason).
// Anything else (also `const { X } = process.env` and the whole `process.env` object) is an error. Tests, `__tests__` and the skipped folders are not checked.
//
// POUCENI(#574): do not add a new read of `process.env` - a constant in the code, a runtime switch or a secret. An exception only with a reason in the data and only
// temporarily; guarded by core/security/__tests__/check-process-env.test.mjs (positive and negative cases).
//   node core/security/bin/check-process-env.mjs [--root=<project dir>]      exit 0 clean, 1 finding, 2 tool error (data cannot be loaded)
import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { projectRoot, trustedDataRoot } from '#core/config/index.mjs';
import { findEnvReads } from './process-env-scan.mjs';
import { declaredSecrets, loadProcessEnvData, registrySecrets, sourceRoots, walkSources } from './process-env-data.mjs';

export { findEnvReads, scrub } from './process-env-scan.mjs';

/** Check of the project at `root` with already loaded `data`. Returns `{ errors, warnings, checked, usedExceptions }`. */
export function checkProcessEnv({ root, data = loadProcessEnvData(root), dataRoot = root }) {
  const skip = new Set(data.skipDirs);
  const srcDirs = sourceRoots(root, data).map((d) => join(root, d));
  const secrets = new Set(registrySecrets(dataRoot));       // T12a4: the functions registry is project data (trusted copy in the gate)
  const declared = new Set();
  for (const d of srcDirs) for (const k of declaredSecrets(d, skip)) { secrets.add(k); declared.add(k); }
  // T12a5: in the gate (trusted copy != PR tree) a secret declared only in the PR legalizes its own `process.env.X`; it is a WARNING for the review, not a failure.
  const warnings = [];
  if (dataRoot !== root) {
    const known = new Set(registrySecrets(dataRoot));
    for (const d of sourceRoots(dataRoot, data)) for (const k of declaredSecrets(join(dataRoot, d), skip)) known.add(k);
    for (const k of [...declared].sort()) if (!known.has(k)) warnings.push(`nový secret ${k} — ověř v review (deklarace jen v PR, není v důvěryhodné kopii ani v evidenci funkcí)`);
  }
  const errors = [];
  const usedExceptions = new Set();
  let checked = 0;
  for (const dir of srcDirs) {
    for (const file of walkSources(dir, skip)) {
      checked++;
      const rel = relative(root, file).split(sep).join('/');
      for (const r of findEnvReads(readFileSync(file, 'utf8'))) {
        const where = `${rel}:${r.line}`;
        if (r.kind === 'dynamic') {
          if (!data.dynamicFiles.has(rel)) errors.push(`${where}: dynamické čtení process.env[výraz] mimo dynamicFiles — jméno secretu nejde ověřit; použij defineSecret(...).value() nebo přidej soubor s důvodem do dat`);
        } else if (r.kind === 'bypass') {
          errors.push(`${where}: obejití čtení process.env (import, require, destrukturování \`env\` z modulu process) — čti secret přes defineSecret(...).value()`);
        } else if (r.kind === 'param') {
          errors.push(`${where}: param platformy ${r.name ?? '(dynamické jméno)'} (defineString/Boolean/Int/Float/List) — bez .env se nenastaví a defineString bez hodnoty shodí nasazení; použij konstantu v kódu nebo přepínač za běhu`);
        } else if (r.kind === 'whole') {
          errors.push(`${where}: celý objekt process.env (kopie, spread, předání) — čti jen konkrétní secret nebo proměnnou platformy`);
        } else if (secrets.has(r.name) || data.platformEnv.has(r.name)) {
          // ok: a secret from the registry / defineSecret or a platform variable
        } else if (data.exceptions.has(r.name)) {
          usedExceptions.add(r.name);
        } else {
          errors.push(`${where}: process.env.${r.name} — není secret z evidence ani proměnná platformy ani výjimka. .env v projektu není: konstanta v kódu, přepínač za běhu nebo defineSecret`);
        }
      }
    }
  }
  return { errors, warnings, checked, usedExceptions };
}

/** CLI body; returns the exit code. `deps` = { log, err, warn } for tests. */
export function main(argv = process.argv.slice(2), { log = console.log, err = console.error, warn = console.warn, env = process.env } = {}) {
  const arg = argv.find((a) => a.startsWith('--root='));
  const unknown = argv.filter((a) => !a.startsWith('--root='));
  if (unknown.length) { err(`❌ check-process-env: neznámý argument ${unknown[0]}`); return 2; }
  const root = arg ? arg.slice('--root='.length) : projectRoot(env);
  let data; let result;
  // T12a4: the exceptions (files.publicEndpoints › processEnv) and the registry come from the trusted copy in the gate (TEAMWAIN_TRUSTED_ROOT); the PR tree is only scanned.
  try { const dataRoot = trustedDataRoot(env, root); data = loadProcessEnvData(dataRoot); result = checkProcessEnv({ root, data, dataRoot }); } catch (e) { err(`❌ check-process-env: ${String(e.message).split('\n')[0]}`); return 2; }
  const { errors, warnings, checked } = result;
  for (const w of warnings) warn(`⚠️  check-process-env: ${w}`);
  if (checked === 0) { err('❌ check-process-env: nenalezen ANI JEDEN zdrojový soubor — kontrola by prošla naprázdno.'); return 1; }
  if (errors.length) {
    err(`❌ check-process-env: ${errors.length} nové/nepovolené čtení process.env (ENV-1, #574):`);
    for (const e of errors) err(`   - ${e}`);
    err('   Pravidla: core/security/check-process-env.mjs; seznam výjimek je v datech projektu (files.publicEndpoints › processEnv).');
    return 1;
  }
  log(`✅ check-process-env: ${checked} souborů, žádné nové čtení process.env mimo secrets, proměnné platformy a ${data.exceptions.size} výjimek`);
  return 0;
}
