#!/usr/bin/env node
// Ported from <upstream> scripts/ops/claim-input.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md): 1:1, only the usage path changed (T4c, issue #148).
// core/dispatch/bin/claim-input.mjs — DLUH-189: skládá vstup pro `prompt-queue.mjs claim --issues-json` ze surových odpovědí GitHub REST (curl do souboru).
// Bez sítě. Nic se nepřepisuje ručně: issues = raw.json beze změny (comments: [] — noční směna přidá `comments-<N>.json` z REST), dependencies = { "<d>": { state, state_reason, labels } } z dep-<d>.json.
// T100g (#1121): with `--ideas yes` also ideas = { "<N>": { issue, comments } } from idea-<N>.json and idea-comments-<N>.json (an idea that was not downloaded is missing and `claim` holds its tasks).
//   node core/dispatch/bin/claim-input.mjs --raw <raw.json> --deps <adresář s dep-*.json> --out <issues.json> [--ideas yes]   (chyba vstupu = exit 2, bez výstupu)
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** `per_page` of the download in the instructions of the roles. */
const PAGE = 100;
const fail = (msg) => { throw Object.assign(new Error(msg), { claimInput: true }); };
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch (err) { return fail(`${file}: není platný JSON (${err.message})`); } };

/** Sestaví { issues, dependencies } nebo vyhodí chybu (neúplný vstup nikdy neprojde dál). */
export function buildClaimInput(raw, depFiles = {}, commentFiles = {}) {
  if (!Array.isArray(raw)) fail('raw: očekávám pole issue');
  const issues = raw.filter((i) => !i?.pull_request).map((i, idx) => {
    if (!Number.isInteger(i?.number)) fail(`raw[${idx}]: chybí number`);
    if (!i?.user?.login) fail(`raw[${idx}] (#${i.number}): chybí user.login`);
    if (!Array.isArray(i.labels)) fail(`raw[${idx}] (#${i.number}): chybí labels`);
    return { ...i, comments: commentFiles[i.number] ?? [] };
  });
  const dependencies = {};
  for (const [d, dep] of Object.entries(depFiles)) {
    if (!dep || typeof dep.state !== 'string') fail(`dep-${d}: chybí state`);
    dependencies[d] = { state: dep.state, state_reason: dep.state_reason ?? null, labels: (dep.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name)) };
  }
  return { issues, dependencies };
}

/** T152 (#1338): the comments and label events of the tasks made from an idea: they say who started a task (core/connections/start.mjs). Not downloaded = not known, `claim` then holds what needs a "yes". */
const readHistory = (dir) => Object.fromEntries((existsSync(dir) ? readdirSync(dir) : []).map((f) => /^history-(\d+)\.json$/.exec(f)).filter(Boolean).map((m) => [m[1], readJson(join(dir, m[0]))]));
/** The downloaded ideas; half of one is none. */
function readIdeas(dir) {
  const numbers = existsSync(dir) ? readdirSync(dir).map((f) => /^idea-(\d+)\.json$/.exec(f)?.[1]).filter(Boolean) : [];
  return Object.fromEntries(numbers.filter((n) => existsSync(join(dir, `idea-comments-${n}.json`))).map((n) => [n, { issue: readJson(join(dir, `idea-${n}.json`)), comments: readJson(join(dir, `idea-comments-${n}.json`)) }]));
}

export function main(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i += 2) a[argv[i]] = argv[i + 1];
  if (!a['--raw'] || !a['--deps'] || !a['--out']) fail('použití: --raw <soubor> --deps <adresář> --out <soubor>');
  const depFiles = {};
  const commentFiles = {};
  if (existsSync(a['--deps'])) for (const f of readdirSync(a['--deps'])) { const m = /^dep-(\d+)\.json$/.exec(f); if (m) depFiles[m[1]] = readJson(join(a['--deps'], f)); const c = /^comments-(\d+)\.json$/.exec(f); if (c) commentFiles[c[1]] = readJson(join(a['--deps'], f)); }
  const raw = readJson(a['--raw']), data = buildClaimInput(raw, depFiles, commentFiles);
  data.whole = raw.length < PAGE; // T102 (#1197): all open tasks are here, so the tasks of one idea can be counted
  if (a['--ideas']) Object.assign(data, { ideas: readIdeas(a['--deps']), history: readHistory(a['--deps']) });
  mkdirSync(dirname(a['--out']), { recursive: true });
  writeFileSync(a['--out'], JSON.stringify(data));
  return data;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { const d = main(process.argv.slice(2)); console.log(`issues: ${d.issues.length}, dependencies: ${Object.keys(d.dependencies).length}`); } catch (err) { console.error(err.message); process.exit(2); }
}
