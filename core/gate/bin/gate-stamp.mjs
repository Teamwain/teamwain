#!/usr/bin/env node
// Ported from <upstream> scripts/release/gate-stamp.mjs @ a323f90beacd3515ab2185e7d936e8ce78f4dec2 (UPSTREAM.md)
//
// scripts/release/gate-stamp.mjs — BĚH Y: zapíše razítko brány `brana/check-full` (a když hlava nemá check run Docs Verify,
// i status Docs Verify) na hlavu PR. Logika a důvody: lib/gate-status.mjs. Kód z PR tu NEběží — skript se volá
//   • v jobu `finish` release-ship-one.yml (kapitán; výsledek brány z `needs.gate.result`, třída z výstupu gate),
//   • v jobu `merge` docs-regenerate.yml (bot PR po check:full --docs-only),
//   • z scripts/pr/merge-pr.sh (ruční cesta, token z `gh auth token` vlastníka — nikdy se nevypisuje).
//
//   GH_TOKEN=… GITHUB_REPOSITORY=owner/repo node scripts/release/gate-stamp.mjs --sha <40 hex> --source captain|regen|manual \
//     [--result success|failure|skipped|cancelled] [--kind code|docs] [--tree <sha stromu>] [--docs-verify if-absent|wait|skip] [--strict]
//
// --result / --kind jdou i z GATE_RESULT / GATE_KIND. Brána, která neproběhla (skipped / cancelled), razítko nezapíše.
// Bez --strict skončí vždy 0 (nezapsané razítko = ruleset sloučení odmítne a kapitán PR označí ship-blocked s důvodem);
// s --strict (merge-pr.sh) skončí 1, když zápis selhal.

import { parseArgs, setOutputs } from '#core/github/cli.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { stampGate, STAMP_SOURCES } from '#core/gate/gate-status.mjs';

const { opt, flag } = parseArgs(process.argv.slice(2));
const sha = opt('--sha', '');
const source = opt('--source', 'captain');
const result = opt('--result', process.env.GATE_RESULT ?? '');
const kind = opt('--kind', process.env.GATE_KIND || 'code');
// Port fix (review PR #86): the tree comes from a job output — through env (GATE_TREE), never split into argv (`x --result success` would override GATE_RESULT).
const tree = opt('--tree', process.env.GATE_TREE ?? '');
if (tree !== '' && !/^[0-9a-f]{40}$/.test(tree)) { console.error(`❌ gate-stamp: --tree must be a 40-hex tree sha, got ${JSON.stringify(tree.slice(0, 80))}`); process.exit(2); }
const docsVerify = opt('--docs-verify', 'if-absent');
const strict = flag('--strict');
// Čekání na Docs Verify v režimu `wait` (merge-pr.sh): výchozí 60 s na objevení, kontrola každých 15 s. Proměnné jen pro testy.
const graceMs = Number(process.env.GATE_STAMP_GRACE_MS) || 60_000;
const pollMs = Number(process.env.GATE_STAMP_POLL_MS) || 15_000;
const targetUrl = process.env.GITHUB_SERVER_URL && process.env.GITHUB_RUN_ID
  ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : '';

const bad = [];
if (!Object.hasOwn(STAMP_SOURCES, source)) bad.push(`--source musí být ${Object.keys(STAMP_SOURCES).join(' | ')}`);
if (!['if-absent', 'wait', 'skip'].includes(docsVerify)) bad.push('--docs-verify musí být if-absent | wait | skip');
if (bad.length) { console.error(bad.map((b) => `❌ ${b}`).join('\n')); process.exit(2); }

let r;
try {
  r = await stampGate(ghClient(), { sha, result, kind, source, tree, targetUrl, docsVerify, graceMs, pollMs });
} catch (err) {
  // ghClient vyhazuje jen při chybějícím GH_TOKEN / GITHUB_REPOSITORY.
  r = { ok: false, wrote: [], notes: [String(err.message).slice(0, 200)] };
}
for (const w of r.wrote) console.log(`razítko: ${w} (${sha.slice(0, 8)})`);
for (const n of r.notes) console.log(`${r.ok ? '' : '::warning::'}${n}`);
setOutputs({ stamped: r.wrote.join(','), stamp_ok: r.ok });
if (process.env.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import('node:fs');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Razítko brány (${sha.slice(0, 8) || '?'}): ${r.wrote.join(', ') || 'nezapsáno'}${r.notes.length ? ` — ${r.notes.join('; ')}` : ''}\n`);
}
process.exit(!r.ok && strict ? 1 : 0);
