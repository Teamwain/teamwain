// Ported from <upstream> scripts/ops/lib/night-queue.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/ops/lib/night-queue.mjs — NOC-1: příkazy `claim --night` / `claim --day` (IMPL-DEN-1) a `release` fronty práce + pomocné funkce sdílené s prompt-queue.mjs.
// Rozhodování je čisté (prompt-issue.mjs: pickNightClaim, releasedLabels); tady jen čtení vstupu (GitHub REST, nebo soubor --issues-json) a zápis štítků.

import { loadProjectConfig } from '#core/config/index.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { connectionsStep, heldByClaim, planFirst } from '#core/connections/hold.mjs';
import { readFileSync } from 'node:fs';
import { dayClaimProblems, pickDayClaim } from './day-claim.mjs';
import { bodySha256, pickNightClaim, releasedLabels, reviewProblems } from './night-claim.mjs';
import { gateFromClone, validatorConfig } from './issue-gate.mjs';
import { parseMeta } from './prompt-issue.mjs';
import { LEGACY_LANGUAGE, translator } from '#core/i18n/index.mjs';

/** The settings of the project; a queue run without them (an offline check of a file) works as before. */
const projectOf = (root) => { try { return loadProjectConfig(root); } catch { return null; } };
/** Without the rules of risk nothing is a small step (taskRisk). */
const riskOf = (root) => { try { return loadRisk(root); } catch { return null; } };

export const EXIT_OK = 0;
export const EXIT_INVALID = 1;
export const EXIT_NOT_RUNNABLE = 2;

export const num = (v, what) => {
  if (!/^#?[1-9]\d{0,6}$/.test(String(v ?? ''))) throw new Error(`${what} chce číslo (např. 536)`);
  return Number(String(v).replace('#', ''));
};
export const labelNames = (item) => (item.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));
export const depsOf = (body, cfg) => (parseMeta(body, cfg).meta?.depends ?? []).map((d) => Number(String(d).replace('#', ''))).filter(Number.isInteger);

/** Je závislost splněná? Zavřená jako `completed` (ne `not_planned`, ne bez důvodu), nebo se štítkem prompt:slouceno. Chyba čtení = nesplněná (fail closed). */
export async function loadClosedOrMerged(client, cfg, depNumbers) {
  const done = new Set();
  for (const n of depNumbers) {
    try {
      const issue = await client.call('GET', `/issues/${n}`);
      const finished = issue.state === 'closed' ? issue.state_reason === 'completed' : labelNames(issue).includes(cfg.labels.state.slouceno);
      if (finished) done.add(n);
    } catch { /* nedostupná závislost zůstane nesplněná */ }
  }
  return done;
}

const isDone = (cfg, d) => (d.state === 'closed' ? d.state_reason === 'completed' : labelNames(d).includes(cfg.labels.state.slouceno));
const isDead = (cfg, d) => d.state === 'closed' && d.state_reason !== 'completed' && !labelNames(d).includes(cfg.labels.state.slouceno);

/**
 * Dead dependencies: closed with `state_reason` ≠ `completed` and without the merged label → Map number → reason. Input { "<N>": { state, state_reason, labels } }.
 * POUCENI(#1559): closed as not_planned will never be done; the validator must report an error, not "waiting".
 */
export const deadDeps = (cfg, dependencies, lang = LEGACY_LANGUAGE) => new Map(Object.entries(dependencies ?? {}).filter(([, d]) => isDead(cfg, d)).map(([k, d]) => [Number(k), d.state_reason ?? translator(lang)('queue.cmd.noReason')]));

/** `check` error lines for the dead dependencies of one issue. */
export const deadDepLines = (depNumbers, dead, lang = LEGACY_LANGUAGE) => depNumbers.filter((d) => dead.has(d)).map((d) => translator(lang)('queue.cmd.deadDep', { d, reason: dead.get(d) }));

/** Like loadClosedOrMerged (same decision) but also returns dead dependencies: { done: Set, dead: Map number → reason }. */
export async function loadDepStates(client, cfg, depNumbers, lang = LEGACY_LANGUAGE) {
  const dependencies = {};
  for (const n of depNumbers) {
    try { dependencies[n] = await client.call('GET', `/issues/${n}`); } catch { /* an unreachable dependency stays unmet */ }
  }
  return { done: doneFromFile(cfg, dependencies), dead: deadDeps(cfg, dependencies, lang) };
}

/** Met dependencies from a file: { "<N>": { state, state_reason, labels } }. */
export const doneFromFile = (cfg, deps) => new Set(Object.entries(deps ?? {}).filter(([, d]) => isDone(cfg, d)).map(([k]) => Number(k)));

/**
 * `claim --night`: číslo vybraného issue na výstup; bez kandidáta (nebo mimo noční okno) exit 2 s důvody.
 * Vstup: GitHub REST (otevřená issue `prompt` + jejich komentáře), nebo `--issues-json` { issues: [{ …, comments: [{ id, body, author_association, created_at }] }], dependencies }.
 * Komentáře jsou nutné: bez nich se neprokáže, že Revizor zadání viděl dnešní text (reviewProblems).
 */
export async function cmdClaim({ client, cfg, args, write, actors, root, loadInputs, lang = LEGACY_LANGUAGE, project }) {
  const T = translator(lang), first = planFirst(project ?? projectOf(root)), riskCfg = first ? riskOf(root) : null; // T102 (#1197)
  if (args.night === args.day) throw new Error('claim chce právě jedno z --night (noční směna) nebo --day <model> [N] (denní Implementátor)');
  const offline = args.issuesJson !== null;
  if (offline && args.apply) throw new Error('--apply nejde s --issues-json (štítek přidá session přes GitHub MCP)');
  let issues;
  let closedOrMerged;
  let knownDeps = null;
  let held = []; // T100g (#1121): tasks made from more files wait until a person confirmed how they belong together
  if (offline) {
    let data;
    try { data = JSON.parse(readFileSync(args.issuesJson, 'utf8')); } catch (err) { throw new Error(`--issues-json: soubor nejde přečíst jako JSON (${err.message})`); }
    if (!Array.isArray(data?.issues)) throw new Error('--issues-json: chybí pole issues');
    ({ issues, lines: held } = heldByClaim(data.issues, { ideas: data.ideas, actors, ready: cfg.labels.state.pripraveno, lang, first, wq: cfg, riskCfg, whole: data.whole === true }));
    closedOrMerged = doneFromFile(cfg, data.dependencies);
    knownDeps = data.dependencies ?? {};
  } else {
    issues = (await client.paginate(`/issues?state=open&labels=${encodeURIComponent(cfg.labels.prompt)}`)).filter((i) => !i.pull_request);
    for (const i of issues) i.comments = await client.paginate(`/issues/${i.number}/comments`);
    held = (await connectionsStep({ client, snap: { issues }, wq: cfg, actors, write: false, first, riskCfg })).lines.map((l) => `  ${l}`);
    closedOrMerged = await loadClosedOrMerged(client, cfg, [...new Set(issues.flatMap((i) => depsOf(i.body, cfg)))]);
  }
  const wait = held.length ? `\n${held.join('\n')}` : '';
  if (args.day) {
    // IMPL-DEN-1: `claim --day <model> [N]` — bez N první spustitelné issue fronty pro model Routine; s N jen kontrola toho issue.
    const routineModel = args.positional[0];
    const n = args.positional[1] === undefined ? null : num(args.positional[1], 'claim --day');
    const now = args.now ?? new Date();
    let pick;
    if (n === null) pick = pickDayClaim(issues, { routineModel, closedOrMerged, now, actors }, cfg);
    else {
      // #999: s výslovným N a bez platné revize spočte bránu validátoru z AKTUÁLNÍHO těla a klonu `--repo-root` (výchozí cwd) — IO mimo čistou funkci.
      const target = issues.find((i) => Number(i.number) === n && !i.pull_request);
      const gates = target && validatorConfig(cfg) && reviewProblems(target, cfg, actors).length > 0 ? { [n]: await gateFromClone(target, { client, cfg, root: args.repoRoot ?? root, knownDeps, loadInputs, lang }) } : null;
      const r = dayClaimProblems(issues, { n, routineModel, closedOrMerged, now, gates, actors }, cfg);
      pick = { number: r.ok ? n : null, rows: [{ number: n, ...r }] };
    }
    if (pick.number === null) {
      write(T('queue.claim.nothingToStart', { rows: pick.rows.length === 0 ? `  ${T('queue.claim.emptyQueue')}` : pick.rows.map((r) => `  #${r.number}: ${r.reasons.join('; ')}`).join('\n') }) + wait);
      return EXIT_NOT_RUNNABLE;
    }
    if (args.apply) await client.call('POST', `/issues/${pick.number}/labels`, { labels: [cfg.labels.state.bezi] });
    write(String(pick.number));
    return EXIT_OK;
  }
  const { number, rows } = pickNightClaim(issues, { closedOrMerged, now: args.now ?? new Date(), actors, lang }, cfg);
  if (number === null) {
    write(T('queue.claim.nothingToReserve', { rows: rows.length === 0 ? `  ${T('queue.claim.emptyQueue')}` : rows.map((r) => `  #${r.number}: ${r.reasons.join('; ')}`).join('\n') }) + wait);
    return EXIT_NOT_RUNNABLE;
  }
  if (args.apply) await client.call('POST', `/issues/${number}/labels`, { labels: [cfg.labels.state.bezi] });
  write(String(number));
  return EXIT_OK;
}

/** `release <N>`: po noční práci sundá prompt:bezi + prompt:pripraveno; s PR přidá prompt:review, s `--no-pr` prompt:navrh. Jen issue, které štítek prompt:bezi opravdu má. */
export async function cmdRelease({ client, cfg, args, write, lang = LEGACY_LANGUAGE }) {
  const n = num(args.positional[0], 'release');
  const issue = await client.call('GET', `/issues/${n}`);
  const labels = labelNames(issue);
  if (issue.pull_request) throw new Error(`#${n} je pull request, ne issue`);
  if (!labels.includes(cfg.labels.prompt) || !labels.includes(cfg.labels.state.bezi)) throw new Error(`#${n} nemá štítky ${cfg.labels.prompt} a ${cfg.labels.state.bezi} — nic se nemění`);
  const { remove, add } = releasedLabels(labels, { withPr: !args.noPr }, cfg);
  write(`#${n}: ${remove.map((l) => `− ${l}`).concat(add.map((l) => `+ ${l}`)).join(', ')}${args.apply ? '' : translator(lang)('queue.release.dryRun')}`);
  if (args.apply) {
    for (const l of remove) await client.call('DELETE', `/issues/${n}/labels/${encodeURIComponent(l)}`);
    if (add.length > 0) await client.call('POST', `/issues/${n}/labels`, { labels: add });
  }
  return EXIT_OK;
}

export { bodySha256 };
