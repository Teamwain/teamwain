// Ported from <upstream> scripts/local-checks.mjs (main + parallel groups) @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// Same switches and exit codes as upstream: 0 = all passed, 1 = a check failed, 2 = usage/config error.
import { CONFIG_FILE, loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { checksOf, loadChecksFile, prePushChecks } from './checks-file.mjs';
import { isTreeClean, lookupStamp, pruneStamps, writeStamp } from './lib/check-full-cache.mjs';
import { runGroupsParallel, splitChecks } from './lib/parallel-groups.mjs';
import { findSiblings, runList, setGateRun, setRunAs } from './run.mjs';
import { parseGateArgs } from './lib/gate-mode.mjs';
import { realpathSync } from 'node:fs';
import { changedVsDefault, keepChecks } from './keep.mjs';
import { flakySummary, writeStepSummary } from './lib/check-retry.mjs';
import { isSelectedByAreas, loadAreasConfig, parseAreasArg, stampPolicy } from './select.mjs';
import { SECRETS_ONLY_FLAG, runSecretsOnly } from './lib/secret-checks.mjs';
import { needsSiblings, parseSkipArgs, partialRun, skipLine } from './lib/check-skip.mjs';

const DOCS_ONLY_SKIP = '\n── Testy funkcí (jest) a test:rules ── PŘESKOČENO (--docs-only: PR mění jen dokumentaci, třídu určila brána kapitána)';

function reportMissingSiblings(names, sink = console) {
  sink.error(`\n🔴 Sourozenecké repo nenalezeno: ${names.join(', ')}.`);
  sink.error('   Kontroly přes sourozence nelze provést — a `check:full` to nebude předstírat.');
  sink.error('   Cesta a značka sourozence jsou v souboru kontrol projektu (siblings); naklonuj repo vedle projektu.');
}

/**
 * Run everything for one invocation; returns the exit code. `argv` = switches (without node and script).
 * `root` = project data (config + check list). In gate mode (`--gate --root <PR checkout>`) it must be a TRUSTED copy of the project (default branch),
 * the checks run inside `--root`; a `root` equal to `--root` would make the PR choose its own check list, so it is refused (exit 2, fail closed).
 */
export async function main(argv = process.argv.slice(2), root = projectRoot()) {
  const has = (f) => argv.includes(f);
  let gate;
  try { gate = parseGateArgs(argv); } catch (err) { console.error(`❌ ${err.message}`); return 2; }
  const sameRoot = () => { try { return realpathSync(root) === realpathSync(gate.root); } catch { return true; } };
  if (gate.gate && sameRoot()) {
    console.error('❌ --gate: seznam kontrol musí pocházet z důvěryhodné kopie projektu (TEAMWAIN_PROJECT_ROOT), ne z --root (strom PR)');
    return 2;
  }
  const runRoot = gate.gate ? gate.root : root;
  if (gate.gate) setGateRun(true, realpathSync(root));
  if (gate.runAs) {
    const p = setRunAs(gate.runAs, gate.root);
    if (!p.ok) { console.error(`❌ ${p.why} — žádná kontrola se nespustí`); return 2; }
    console.log(`check:full --gate --run-as=${gate.runAs}: každá kontrola pod uid ${p.uid} (sudo -n -u ${gate.runAs})`);
  }
  if (argv.some((a) => a.startsWith(SECRETS_ONLY_FLAG))) { // T234 (#1511): a change of documentation; only over the PR checkout with the list of the default branch
    if (!has(SECRETS_ONLY_FLAG) || !gate.gate || has('--docs-only')) { console.error('❌ --secrets-only jde jen s --gate, bez hodnoty a bez --docs-only'); return 2; }
    return runSecretsOnly({ root, runRoot });
  }
  const full = gate.gate || has('--full');
  const docsOnly = has('--docs-only');
  const parallel = has('--parallel');
  let cfg;
  let files;
  try {
    cfg = loadChecksFile(root);
    files = [CONFIG_FILE, loadProjectConfig(root).files.localChecks];
  } catch (err) {
    console.error(`❌ ${err.message}`);
    return 2;
  }
  let skip;
  try { skip = parseSkipArgs(argv); } catch (err) { console.error(`❌ ${err.message}`); return 2; }
  let areasArg = { present: false, areas: null };
  let checksMap = null;
  if (argv.some((a) => a === '--areas' || a.startsWith('--areas='))) {
    try {
      const areasCfg = loadAreasConfig(root);
      areasArg = parseAreasArg(argv, areasCfg.names);
      checksMap = areasCfg.checks;
    } catch (err) {
      console.error(`❌ ${err.message}`);
      return 2;
    }
    if (docsOnly) { console.error('❌ --areas se nekombinuje s --docs-only'); return 2; }
  }
  const sel = { areas: areasArg.areas, checksMap };
  const policy = gate.gate ? { mode: null, useCache: false } : stampPolicy({ full, docsOnly, areas: sel.areas, partial: partialRun(skip) });
  if (gate.gate) console.log(`check:full --gate: kontroly nad ${runRoot}, seznam z ${root} — razítka se nečtou ani nezapisují`);
  const fullOnlyCount = () => checksOf(cfg, 'fast').filter((c) => c.fullOnly && !keep.has(c.name)).length;
  const siblings = findSiblings(runRoot, cfg.siblings);
  // A missing sibling is an error only when something that RUNS needs it (--no-sibling / --no-emulator, DLUH-102).
  const missing = needsSiblings(skip, docsOnly) ? Object.keys(siblings).filter((n) => !siblings[n]) : [];
  // DLUH-121: `--retry-failed` (only with --full) re-runs a failed check once; checks that passed on the re-run are reported, never hidden.
  const retry = { max: full && has('--retry-failed') ? 1 : 0, flaky: [] };
  const opts = { siblings, sel, retry };

  if (has('--list')) {
    const flagOf = (kind) => (kind === 'sibling' && skip.noSibling ? '--no-sibling' : kind === 'emulator' && skip.noEmulator ? '--no-emulator' : null);
    const extra = (n, kind) => (flagOf(kind) ? `\t${areasArg.present ? (checksMap?.[n] ?? ['-']).join(',') : '-'}\tskipped (${flagOf(kind)})` : areasArg.present
      ? `\t${(checksMap?.[n] ?? ['(bez záznamu → vždy)']).join(',')}\t${isSelectedByAreas(n, sel.areas, checksMap) ? 'selected' : 'skipped'}`
      : '');
    for (const c of cfg.checks) console.log(`${c.kind === 'fast' && c.fullOnly ? 'fast-full-only' : c.kind}\t${c.name}${extra(c.name, c.kind)}`);
    return 0;
  }

  // Stamp verification without running checks — for the merge script (hard gate before merging).
  if (has('--verify-stamp')) {
    const r = lookupStamp(root, siblings, docsOnly ? 'docs' : 'full', files);
    if (r.hit) { console.log(`check:full razítko${docsOnly ? ' (docs)' : ''} sedí (strom ${r.stamp.tree}, ${r.stamp.time})`); return 0; }
    console.error(`❌ check:full razítko${docsOnly ? ' (docs)' : ''} pro aktuální strom neplatí: ${r.reason}`);
    return 1;
  }

  // Cache by tree: same tree + same scripts + same sibling HEADs already passed → nothing again. FORCE_FULL=1 bypasses; stamps older than 7 days are pruned.
  if (full && !policy.useCache && !gate.gate) console.log(`check:full: ${sel.areas ? `výběr oblastí (${sel.areas.join(',')})` : 'částečný běh (--no-sibling / --no-emulator)'} — cache se nečte a razítko se nezapisuje`);
  if (full && policy.useCache) {
    try { pruneStamps(root); } catch { /* cleanup must not fail a check */ }
    if (process.env.FORCE_FULL !== '1') {
      try {
        const r = lookupStamp(root, siblings, docsOnly ? 'docs' : 'full', files);
        if (r.hit) { console.log(`check:full: strom ${r.stamp.tree} už prošel ${r.stamp.time}, přeskakuji`); return 0; }
        console.log(`check:full: cache nesedí (${r.reason}) — spouštím celou sadu`);
      } catch (err) {
        console.log(`check:full: cache nedostupná (${err.message.split('\n')[0]}) — spouštím celou sadu`);
      }
    } else console.log('check:full: FORCE_FULL=1 — cache obejita');
  }

  const t0 = Date.now();
  let keep = new Set();
  if (!full && cfg.keepWhenChanged?.length) {
    keep = keepChecks(cfg.keepWhenChanged, changedVsDefault(root, loadProjectConfig(root).project.defaultBranch));
    if (keep.size) console.log(`  (změněné soubory vynutí v rychlé sadě: ${[...keep].join(', ')} — SMYČKA-1)`);
  }
  const fast = full ? checksOf(cfg, 'fast') : prePushChecks(cfg, { keep });
  const jest = checksOf(cfg, 'functions-tests');
  const sibling = checksOf(cfg, 'sibling');
  const emulator = checksOf(cfg, 'emulator');
  let failed;
  if (parallel) {
    // SEC-GATE first and complete (#643), then prerequisites, then three groups at once: functions tests (ONE process), emulator, the rest.
    const { secGate, prereq, rest } = splitChecks(fast);
    const pick = (list) => list.some((c) => isSelectedByAreas(c.name, sel.areas, checksMap));
    failed = 0;
    if (pick(secGate)) failed += await runList(runRoot, secGate, 'Bezpečnostní brána (SEC-GATE) napřed', opts);
    if (pick(prereq)) failed += await runList(runRoot, prereq, 'Předpoklady paralelních skupin', opts);
    const groups = [];
    if (full) {
      groups.push({ label: 'jest funkcí', run: async (sink) => {
        if (docsOnly) { sink.log(DOCS_ONLY_SKIP); return 0; }
        return runList(runRoot, jest, 'Testy funkcí (jest)', { ...opts, sink });
      } });
      groups.push({ label: 'test:rules', run: async (sink) => {
        if (skip.noEmulator) { sink.log(skipLine('Testy pravidel (emulátor)', '--no-emulator', emulator.length)); return 0; }
        return docsOnly || missing.length ? 0 : runList(runRoot, emulator, 'Testy pravidel (emulátor)', { ...opts, sink });
      } });
    }
    groups.push({ label: full ? 'ostatní kontroly' : 'rychlé kontroly', run: async (sink) => {
      let n = await runList(runRoot, rest, 'Rychlé kontroly', { ...opts, sink });
      if (full) {
        if (skip.noSibling) sink.log(skipLine('Kontroly přes sourozence', '--no-sibling', sibling.length));
        if (missing.length) { reportMissingSiblings(missing, sink); n++; } else if (!skip.noSibling) n += await runList(runRoot, sibling, 'Kontroly přes sourozence', { ...opts, sink });
      }
      return n;
    } });
    failed += await runGroupsParallel(groups);
  } else {
    failed = await runList(runRoot, fast, 'Rychlé kontroly', opts);
    if (!full) console.log(`  (${fullOnlyCount()} pomalých kontrol jen v check:full)`);
    else {
      // Functions tests need neither sibling nor emulator — they run even when a sibling is missing (its failure is loud below).
      if (docsOnly) console.log(DOCS_ONLY_SKIP);
      else failed += await runList(runRoot, jest, 'Testy funkcí (jest)', opts);
      // 🔴 A missing sibling repo must NOT pass as success, or check:full would silently stop verifying that scope.
      if (missing.length) { reportMissingSiblings(missing); failed++; } else {
        if (skip.noSibling) console.log(skipLine('Kontroly přes sourozence', '--no-sibling', sibling.length));
        else failed += await runList(runRoot, sibling, 'Kontroly přes sourozence', opts);
        if (skip.noEmulator && !docsOnly) console.log(skipLine('Testy pravidel (emulátor)', '--no-emulator', emulator.length));
        else if (!docsOnly) failed += await runList(runRoot, emulator, 'Testy pravidel (emulátor)', opts);
      }
    }
  }

  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  const flakyText = flakySummary(retry.flaky);
  if (flakyText) { console.log(`\n⚠️ ${flakyText}`); writeStepSummary(retry.flaky); }
  if (failed === 0) {
    if (policy.mode) {
      // Stamp only after COMPLETE success and only over a clean tree (see lib/check-full-cache.mjs).
      try {
        if (isTreeClean(root)) {
          const st = writeStamp(root, siblings, new Date(), policy.mode, files);
          console.log(`\n(razítko${docsOnly ? ' docs' : ''} zapsáno: strom ${st.tree})`);
        } else console.log('\n(pracovní strom není čistý — razítko se nezapisuje)');
      } catch (err) {
        console.log(`\n(razítko se nepodařilo zapsat: ${err.message.split('\n')[0]})`);
      }
    }
    console.log(`\n✅ Vše prošlo za ${sec} s.${full ? '' : '  (rychlá sada — před sloučením PR proběhne `npm run check:full`)'}`);
    return 0;
  }
  console.error(`\n❌ ${failed} kontrol(a) selhala za ${sec} s.`);
  return 1;
}
