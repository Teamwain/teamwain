#!/usr/bin/env node
// Ported from <upstream> scripts/release/gate-classify.mjs @ a323f90beacd3515ab2185e7d936e8ce78f4dec2 (UPSTREAM.md)
//
// core/gate/bin/gate-classify.mjs — třída PR pro bránu kapitána: `docs` (jen dokumentace) nebo `code` (cokoli jiného).
//   GH_TOKEN=… GITHUB_REPOSITORY=… node core/gate/bin/gate-classify.mjs --pr 123 [--sha <hlavička>] [--github-output]
//   node core/gate/bin/gate-classify.mjs --git origin/<defaultBranch> [--github-output]     (z gitu: merge-base BASE...HEAD)
//   node core/gate/bin/gate-classify.mjs --self-test
// Výstupy (GITHUB_OUTPUT): `kind` (docs|code), `reason`; od P4 navíc `areas` (csv zasažených oblastí) a `all` (true|false = plná sada).
// Na stdout vždy řádek `kind=…`; areas/all jdou jen do GITHUB_OUTPUT (stdout zůstává beze změny).
//
// 🔴 FAIL CLOSED: jakákoli chyba (API, git, konfigurace, hlavička PR se mezitím změnila, uříznutý seznam souborů)
// skončí třídou `code` a exit kódem 0 — brána pak jede plně. Exit ≠ 0 je jen špatné použití příkazu.
// Kde běží: prepare (GitHub-hosted, z masteru) a gate (kopie z masteru přes `git archive`, ne z PR). Kód z PR tenhle soubor nikdy nespouští.

import { execFileSync } from 'node:child_process';
import { parseArgs, setOutputs } from '#core/github/cli.mjs';
import { classifyFiles, loadGateRisk, pathsFromPull, selectChecks } from '#core/gate/gate-risk.mjs';

const { opt, flag } = parseArgs(process.argv.slice(2));

async function filesFromPr(n, sha) {
  const { ghClient } = await import('#core/github/gh.mjs');
  const gh = ghClient();
  const pull = await gh.call('GET', `/pulls/${n}`);
  const apiFiles = await gh.paginate(`/pulls/${n}/files`);
  return pathsFromPull(pull, apiFiles, sha);
}

/** `--no-renames`: přejmenování se ukáže jako smazání staré + přidání nové cesty, takže se posoudí obě. */
function filesFromGit(base) {
  const out = execFileSync('git', ['diff', '--no-renames', '--name-only', '-z', `${base}...HEAD`], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  return out.split('\0').filter(Boolean);
}

function selfTest() {
  const cfg = loadGateRisk();
  // Cases derive from the project's own docs section, so the self-test holds for any project config.
  const docs = `${cfg.docs.prefixes[0]}a${cfg.docs.extensions[0]}`;
  const cases = [
    [[docs], 'docs'],
    [[docs, 'src/code.js'], 'code'],
    [['.github/workflows/x.yml'], 'code'],
    [['package.json'], 'code'],
    [[`${cfg.docs.prefixes[0]}../src/code.js`], 'code'],
    [[], 'code'],
  ];
  let bad = 0;
  for (const [files, want] of cases) {
    const got = classifyFiles(files, cfg).kind;
    if (got !== want) { bad += 1; console.error(`❌ ${JSON.stringify(files)} → ${got}, čekáno ${want}`); }
  }
  if (bad) { console.error(`❌ gate-classify self-test: ${bad} chyb`); process.exit(1); }
  console.log(`✅ gate-classify self-test: ${cases.length} případů`);
}

async function main() {
  if (flag('--self-test')) { selfTest(); return; }
  let result;
  let sel = { all: true, areas: [] }; // fail closed: bez výběru = plná sada
  try {
    const cfg = loadGateRisk();
    let files;
    if (opt('--pr')) {
      const n = Number(opt('--pr'));
      if (!Number.isInteger(n) || n <= 0) throw new Error('--pr musí být kladné celé číslo');
      files = await filesFromPr(n, opt('--sha'));
    } else if (opt('--git')) {
      files = filesFromGit(opt('--git'));
    } else {
      console.error('Použití: gate-classify.mjs --pr N [--sha S] | --git BASE | --self-test  [--github-output]');
      process.exit(2);
    }
    result = classifyFiles(files, cfg);
    // Výběr oblastí je přídavek: jeho výjimka nesmí shodit už určenou třídu (docs rychlá cesta); sel zůstává fail closed (all=true).
    try { sel = selectChecks(files, cfg); } catch { sel = { all: true, areas: [] }; }
  } catch (err) {
    result = { kind: 'code', reason: `klasifikace selhala, bere se jako kód: ${String(err.message).split('\n')[0]}`, offending: [] };
  }
  console.log(`kind=${result.kind}`);
  console.log(`${result.kind === 'docs' ? '📄' : '🧩'} třída PR: ${result.kind} — ${result.reason}`);
  if (flag('--github-output')) setOutputs({ kind: result.kind, reason: result.reason, areas: sel.all ? '' : sel.areas.join(','), all: sel.all });
}

main().catch((err) => {
  if (flag('--self-test')) { console.error(`❌ gate-classify self-test spadl: ${err.message}`); process.exit(1); }
  console.log('kind=code'); console.error(`gate-classify spadl, bere se jako kód: ${err.message}`); if (flag('--github-output')) setOutputs({ kind: 'code', reason: 'gate-classify spadl', areas: '', all: true });
});
