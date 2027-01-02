// Ported from <upstream> scripts/ops/prompt-queue.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// core/queue/queue-commands.mjs — read-mostly commands of the prompt queue CLI (check, list, reviews, risk, stats, labels); the claim/release commands live in night-queue.mjs.
import { readFileSync } from 'node:fs';
import { loadProjectConfig, loadProjectFile, projectRoot, protectedProjectPaths } from '#core/config/index.mjs';
import { pathsFromPull } from '#core/gate/gate-risk.mjs';
import { bodySha256 } from './night-claim.mjs';
import { loadReleaseLabels, parseMeta, priorityClass, runnable, sortQueue, validateIssue } from './prompt-issue.mjs';
import { checkIssueAgainstRepo } from './issue-repo-check.mjs';
import { controlTouches } from './control-touches.mjs';
import { blockingWarning } from './issue-gate.mjs';
import { collisionWarnings, loadWaitingPrs, queueSummary, waitingPrs } from './queue-collision.mjs';
import { classifyRisk, contentCandidates, loadRisk } from '#core/risk/risk.mjs';
import { deadDepLines, deadDeps, depsOf, doneFromFile, labelNames, loadClosedOrMerged, loadDepStates, num, EXIT_INVALID, EXIT_NOT_RUNNABLE, EXIT_OK } from './night-queue.mjs';
import { loadContents, readerOf } from './gh-contents.mjs';
import { LEGACY_LANGUAGE, translator } from '#core/i18n/index.mjs';
import { REVIEW_FILE, reviewItemLines, reviewItemsFor } from './review-items.mjs';

// VETO-JADRO-ZUZENI-R1 (#1326): loadContents / readerOf live in gh-contents.mjs (no dispatcher graph); re-exported for existing callers.
export { loadContents, readerOf };

/** Stav práce ze štítků issue (první nalezený podle pořadí stavů), jinak „bez stavu“. */
function stateOf(labels, cfg) {
  const order = ['bezi', 'review', 'slouceno', 'blokovano', 'pripraveno', 'navrh'];
  const hit = order.find((s) => labels.includes(cfg.labels.state[s]));
  return hit ?? 'bez-stavu';
}

async function loadRunning(client, cfg) {
  const items = await client.paginate(`/issues?state=open&labels=${encodeURIComponent(cfg.labels.state.bezi)}`);
  return items.filter((i) => !i.pull_request).map((i) => {
    const { meta } = parseMeta(i.body, cfg);
    return { number: i.number, touches: meta?.touches ?? [], shared: meta?.shared ?? [] };
  });
}

/**
 * `--issue-json`: issue uložené Revizorem (GitHub MCP) → { issue, dependencies }. Tvar: { body, labels: [jména | {name}], state?, state_reason?,
 * number?, pull_request?, dependencies?: { "<N>": { state, state_reason?, labels } } }. Žádné volání GitHub API.
 */
function readIssueJson(file, n) {
  let data;
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch (err) { throw new Error(`--issue-json: soubor nejde přečíst jako JSON (${err.message})`); }
  if (!data || typeof data !== 'object' || typeof data.body !== 'string') throw new Error('--issue-json: chybí pole body (text issue)');
  if (data.number !== undefined && Number(data.number) !== n) throw new Error(`--issue-json: soubor je pro issue #${data.number}, ne #${n}`);
  if (data.pull_request) throw new Error(`#${n} je pull request, ne issue`);
  return { issue: { state: 'open', labels: [], ...data }, dependencies: data.dependencies ?? {}, pullRequests: Array.isArray(data.pullRequests) ? data.pullRequests : null };
}

// ── Příkazy ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Label names of "waiting for a human" from project data: release-train `labels.ready` / `labels.blocked` and pr-repair `labels.needsHuman` (no PM constants). */
function collisionLabels(root) {
  const train = loadReleaseLabels(root);
  const repair = loadProjectFile('prRepair', root).labels;
  return { readyLabel: train.ready, humanLabels: [train.blocked, repair.needsHuman].filter((l) => typeof l === 'string' && l !== '') };
}

async function riskOfFiles(client, p, files, root) {
  const riskCfg = loadRisk(root);
  const cand = contentCandidates(files, riskCfg);
  const [h, b] = cand.length ? [await loadContents(client, cand, p.head?.sha), await loadContents(client, cand, p.base?.sha)] : [new Map(), new Map()];
  return classifyRisk(files, riskCfg, { readFile: readerOf(h), readBase: readerOf(b) });
}

/** FRONTA-BEZ-KOLIZE-1: PRs waiting for the B tap / a human label with their files (online from the API, offline from `pullRequests` in --issue-json; read error = no warning). Read-only. */
async function waitingFor(client, offline, pullRequests, root) {
  const labels = collisionLabels(root);
  if (offline) return waitingPrs(pullRequests ?? [], labels);
  try {
    return await loadWaitingPrs(client, { ...labels, filesOf: async (p) => pathsFromPull(p, await client.paginate(`/pulls/${p.number}/files`)), riskFn: (p, files) => riskOfFiles(client, p, files, root) });
  } catch { return []; }
}

/** `check` without a number: the whole `prompt:pripraveno` queue — collisions with waiting PRs and a summary (runnable now X of Y). */
async function cmdCheckQueue({ client, cfg, args, write, root, lang = LEGACY_LANGUAGE }) {
  const T = translator(lang);
  const issues = (await client.paginate(`/issues?state=open&labels=${encodeURIComponent(cfg.labels.state.pripraveno)}`)).filter((i) => !i.pull_request && labelNames(i).includes(cfg.labels.prompt));
  const closedOrMerged = await loadClosedOrMerged(client, cfg, [...new Set(issues.flatMap((i) => depsOf(i.body, cfg)))]);
  const running = await loadRunning(client, cfg);
  const waiting = await waitingFor(client, false, null, root);
  const rows = issues.map((i) => {
    const warns = collisionWarnings(i.number, parseMeta(i.body, cfg).meta, waiting, lang);
    const r = runnable({ number: i.number, state: i.state, labels: labelNames(i), body: i.body }, { closedOrMerged, running, now: args.now ?? new Date(), night: args.night, lang }, cfg);
    write(T('queue.cmd.checkRow', { n: i.number, state: T(r.ok ? 'queue.cmd.runnable' : 'queue.cmd.notRunnable'), warns: warns.length ? `\n  ${warns.join('\n  ')}` : '' }));
    return { runnable: r.ok, collides: warns.length > 0 };
  });
  for (const line of queueSummary(rows, lang)) write(line);
  return EXIT_OK;
}

async function cmdCheck(ctx) {
  if (ctx.args.positional.length === 0 && ctx.args.issueJson === null) return cmdCheckQueue(ctx);
  return cmdCheckOne(ctx);
}

/** T37: the checklist items matching `touches` as a text block for the `check` output ('' = no checklist, no match or a read error — never a failure of the check). */
function reviewBlockOf(readFile, touches, lang) {
  try {
    const items = reviewItemsFor(readFile?.(REVIEW_FILE), touches);
    return items.length === 0 ? '' : translator(lang)('queue.cmd.reviewItems', { file: REVIEW_FILE, lines: reviewItemLines(items).map((l) => `  - ${l}`).join('\n') });
  } catch { return ''; }
}

async function cmdCheckOne({ client, cfg, args, write, repoInputs, root, loadInputs, lang = LEGACY_LANGUAGE }) {
  const T = translator(lang);
  const offline = args.issueJson !== null;
  // 0 = a draft that has no number yet (the idea role checks it before creating the issue); only from a file, GitHub has no issue 0.
  const n = offline && args.positional[0] === '0' ? 0 : num(args.positional[0], 'check');
  const loaded = offline ? readIssueJson(args.issueJson, n) : { issue: await client.call('GET', `/issues/${n}`), dependencies: null, pullRequests: null };
  const { issue, dependencies, pullRequests } = loaded;
  if (issue.pull_request) throw new Error(`#${n} je pull request, ne issue`);
  const errors = validateIssue(issue.body, cfg, { lang });
  // Revizor zadání zapisuje tento otisk do komentáře `## REVIZE ZADÁNÍ`; noční směna pak spustí jen issue s tímtéž otiskem (NOC-1).
  if (offline) write(`body-sha256: ${bodySha256(issue.body)}`);
  if (errors.length > 0) {
    write(T('queue.cmd.invalid', { n, lines: errors.map((e) => `  - ${e}`).join('\n') }));
    return EXIT_INVALID;
  }
  const warnings = [];
  let reviewBlock = ''; // T37: the REVIEW.md items that apply to the touches (read from the default branch with --repo; a missing file or an unreadable one = no block)
  // Bez API (--issue-json) se závislosti berou ze souboru; chybějící se nedají ověřit → varování, ne „neexistuje“.
  const unknownDeps = offline ? depsOf(issue.body, cfg).filter((d) => !dependencies[d]) : [];
  for (const d of unknownDeps) warnings.push(T('queue.cmd.unknownDep', { d }));
  if (args.repo) {
    const meta = parseMeta(issue.body, cfg).meta;
    const checked = offline ? { ...meta, depends: (meta.depends ?? []).filter((d) => !unknownDeps.includes(Number(String(d).replace('#', '')))) } : meta;
    const inputs = repoInputs ?? await loadInputs(client, cfg, checked, root, offline ? dependencies : null);
    const rc = checkIssueAgainstRepo(checked, { body: issue.body, ...inputs }, cfg);
    const never = controlTouches(meta?.touches, protectedProjectPaths(root), inputs.repoFiles); // CH29: `claim` refuses these for ever, so a draft with them is not valid; a task that is there already may be the work of a person
    (n === 0 ? rc.errors : warnings).push(...['wide', 'own'].filter((k) => never[k].length).map((k) => T(`queue.cmd.never.${k}`, { list: never[k].join(', ') })));
    warnings.push(...rc.warnings);
    reviewBlock = reviewBlockOf(inputs.readFile, meta?.touches, lang);
    // POUCENI(#1549): the validator and the dispatcher gate (blockingWarning) must decide the same, or the task waits as a silent "not runnable".
    const blocking = rc.warnings.filter(blockingWarning);
    if (rc.errors.length === 0 && blocking.length > 0) {
      write(T('queue.cmd.invalidGate', { n, lines: blocking.map((e) => `  - ${e}`).join('\n') }));
      return EXIT_INVALID;
    }
    if (inputs.criticalFunctionsChecked === false) warnings.push(T('queue.cmd.noRegistry'));
    if (rc.errors.length > 0) {
      write(T('queue.cmd.invalidRepo', { n, lines: [...rc.errors, ...warnings.map((w) => T('queue.cmd.warningLine', { text: w }))].map((e) => `  - ${e}`).join('\n') }));
      return EXIT_INVALID;
    }
  }
  if (offline) warnings.push(T('queue.cmd.offlineNoCollision'));
  warnings.push(...collisionWarnings(n, parseMeta(issue.body, cfg).meta, await waitingFor(client, offline, pullRequests, root), lang)); // FRONTA-BEZ-KOLIZE-1
  const warn = (warnings.length > 0 ? T('queue.cmd.warnings', { lines: warnings.map((e) => `  - ${e}`).join('\n') }) : '') + reviewBlock;
  let closedOrMerged;
  let dead = new Map();
  let running = [];
  if (offline) {
    closedOrMerged = doneFromFile(cfg, dependencies);
    dead = deadDeps(cfg, dependencies, lang);
  } else {
    ({ done: closedOrMerged, dead } = await loadDepStates(client, cfg, depsOf(issue.body, cfg), lang));
    running = await loadRunning(client, cfg);
  }
  const deadHere = deadDepLines(depsOf(issue.body, cfg), dead, lang);
  if (deadHere.length > 0) { write(`${T('queue.cmd.invalid', { n, lines: deadHere.join('\n') })}${warn}`); return EXIT_INVALID; }
  const r = runnable({ number: n, state: issue.state, labels: labelNames(issue), body: issue.body }, { closedOrMerged, running, now: args.now ?? new Date(), night: args.night, lang }, cfg);
  if (r.ok) { write(T('queue.cmd.ok', { n, warn })); return EXIT_OK; }
  write(T('queue.cmd.validNotRunnable', { n, lines: r.reasons.map((e) => `  - ${e}`).join('\n'), warn }));
  return EXIT_NOT_RUNNABLE;
}

async function cmdList({ client, cfg, args, write, root, lang = LEGACY_LANGUAGE }) {
  const T = translator(lang);
  const issues = (await client.paginate(`/issues?state=open&labels=${encodeURIComponent(cfg.labels.prompt)}`)).filter((i) => !i.pull_request);
  const deps = [...new Set(issues.flatMap((i) => depsOf(i.body, cfg)))];
  const closedOrMerged = await loadClosedOrMerged(client, cfg, deps);
  const running = await loadRunning(client, cfg);
  const now = args.now ?? new Date();
  const releaseLabels = loadReleaseLabels(root);
  const rows = issues.map((i) => {
    const labels = labelNames(i);
    const { meta } = parseMeta(i.body, cfg);
    const r = runnable({ number: i.number, state: i.state, labels, body: i.body }, { closedOrMerged, running, now, night: args.night, lang }, cfg);
    return { number: i.number, meta: meta ?? {}, labels, label: meta?.label ?? null, state: stateOf(labels, cfg), priority: meta?.priority ?? null, class: priorityClass(meta, cfg, labels, releaseLabels), runnable: r.ok, reasons: r.reasons, title: i.title };
  });
  const sorted = sortQueue(rows, cfg, releaseLabels).map(({ meta, labels, ...row }) => row);
  if (args.json) { write(JSON.stringify(sorted, null, 2)); return EXIT_OK; }
  if (sorted.length === 0) write(T('queue.list.empty'));
  for (const r of sorted) {
    write(T('queue.list.row', { n: r.number, label: r.label ?? '?', state: r.state, priority: r.priority ?? '?', cls: r.class, runnable: T(r.runnable ? 'queue.list.runnable' : 'queue.list.notRunnable') }));
    for (const reason of r.reasons) write(`    - ${reason}`);
  }
  return EXIT_OK;
}

/** Stav pojmenovaných kontrol na hlavě PR: check runs i klasické commit statusy. Chyba čtení = „neznámé“. */
async function checkStates(client, sha, names, lang = LEGACY_LANGUAGE) {
  const T = translator(lang);
  const found = {};
  try {
    const runs = await client.call('GET', `/commits/${sha}/check-runs?per_page=100`);
    for (const c of runs.check_runs ?? []) if (names.includes(c.name)) found[c.name] = c.status === 'completed' ? c.conclusion : c.status;
    const st = await client.call('GET', `/commits/${sha}/status?per_page=100`);
    for (const s of st.statuses ?? []) if (names.includes(s.context) && !(s.context in found)) found[s.context] = s.state;
  } catch { return Object.fromEntries(names.map((n) => [n, T('queue.reviews.unknown')])); }
  return Object.fromEntries(names.map((n) => [n, found[n] ?? T('queue.reviews.notFound')]));
}

/** Má hlava komentář „## Review <SHA>“ (celé SHA, nebo jeho začátek aspoň 7 znaků)? */
export function hasReviewFor(comments, sha, heading) {
  return comments.some((c) => String(c.body ?? '').replace(/\r\n?/g, '\n').split('\n').some((line) => {
    if (!line.startsWith(`${heading} `)) return false;
    const token = line.slice(heading.length + 1).trim().split(/\s+/)[0] ?? '';
    return token.length >= 7 && sha.startsWith(token);
  }));
}

async function cmdReviews({ client, cfg, args, write, lang = LEGACY_LANGUAGE }) {
  const T = translator(lang);
  const prs = await client.paginate('/pulls?state=open');
  const rows = [];
  for (const pr of prs) {
    const m = /\bRefs\s+#(\d+)/i.exec(pr.body ?? '');
    if (!m) continue;
    const sha = pr.head.sha;
    const comments = await client.paginate(`/issues/${pr.number}/comments`);
    if (hasReviewFor(comments, sha, cfg.review.commentHeading)) continue;
    rows.push({ pr: pr.number, issue: Number(m[1]), head: sha, title: pr.title, checks: await checkStates(client, sha, cfg.review.checks, lang) });
  }
  if (args.json) { write(JSON.stringify(rows, null, 2)); return EXIT_OK; }
  if (rows.length === 0) write(T('queue.reviews.none'));
  for (const r of rows) write(T('queue.reviews.row', { pr: r.pr, issue: r.issue, head: r.head.slice(0, 8), checks: Object.entries(r.checks).map(([k, v]) => `${k}=${v}`).join('  ') }));
  return EXIT_OK;
}


async function cmdRisk({ client, args, write, root, lang = LEGACY_LANGUAGE }) {
  const T = translator(lang);
  const n = num(args.positional[0], 'risk');
  const riskCfg = loadRisk(root);
  let files;
  let pull;
  try {
    pull = await client.call('GET', `/pulls/${n}`);
    const apiFiles = await client.paginate(`/pulls/${n}/files`);
    files = pathsFromPull(pull, apiFiles); // úplný seznam včetně původních cest přejmenování, jinak chyba
  } catch (err) {
    write(T('queue.risk.failClosed', { n, message: err.message }));
    return EXIT_INVALID;
  }
  // obsah souborů s možným endpointem z hlavy PR a ze základny (smazaný / přejmenovaný soubor mohl endpoint nést)
  const candidates = contentCandidates(files, riskCfg);
  const [headMap, baseMap] = candidates.length > 0
    ? [await loadContents(client, candidates, pull.head?.sha), await loadContents(client, candidates, pull.base?.sha)]
    : [new Map(), new Map()];
  const r = classifyRisk(files, riskCfg, { readFile: readerOf(headMap), readBase: readerOf(baseMap) });
  write(T('queue.risk.level', { n, level: r.level, lines: r.reasons.map((x) => `  - ${x}`).join('\n') }));
  return EXIT_OK;
}

async function cmdStats({ client, cfg, args, write, root, lang = LEGACY_LANGUAGE }) {
  const repair = loadProjectFile('prRepair', root).labels;
  const issues = (await client.paginate(`/issues?state=closed&labels=${encodeURIComponent(cfg.labels.prompt)}`))
    .filter((i) => !i.pull_request && (!args.since || (i.closed_at ?? '') >= args.since));
  const repairLabel = (l) => repair.opravarAttempts.includes(l) || repair.dorovnaniAttempts.includes(l);
  const out = { issues: issues.length, firstTime: 0, withRepair: 0, needsHuman: 0 };
  for (const i of issues) {
    const seen = new Set(labelNames(i));
    const timeline = await client.paginate(`/issues/${i.number}/timeline`);
    const prs = new Set();
    for (const e of timeline) {
      if (e.event === 'labeled' && e.label?.name) seen.add(e.label.name);
      if (e.event === 'cross-referenced' && e.source?.issue?.pull_request) prs.add(e.source.issue.number);
    }
    for (const pr of prs) {
      for (const l of (await client.call('GET', `/issues/${pr}`)).labels ?? []) seen.add(typeof l === 'string' ? l : l.name);
      for (const e of await client.paginate(`/issues/${pr}/timeline`)) if (e.event === 'labeled' && e.label?.name) seen.add(e.label.name);
    }
    if (seen.has(repair.needsHuman)) out.needsHuman += 1;
    else if ([...seen].some(repairLabel)) out.withRepair += 1;
    else out.firstTime += 1;
  }
  if (args.json) { write(JSON.stringify(out, null, 2)); return EXIT_OK; }
  const T = translator(lang);
  write(T('queue.stats.out', { since: args.since ? T('queue.stats.since', { since: args.since }) : '', issues: out.issues, first: out.firstTime, repair: out.withRepair, human: out.needsHuman }));
  return EXIT_OK;
}

/** Všechny štítky, které fronta potřebuje: z work-queue.json a z pr-repair.json. */
export function requiredLabels(cfg, repair = loadProjectFile('prRepair', projectRoot()).labels) {
  return [...new Set([cfg.labels.prompt, ...Object.values(cfg.labels.state), cfg.labels.needsChanges, ...Object.values(repair).flat()])];
}

async function cmdLabels({ client, cfg, args, write, root, lang = LEGACY_LANGUAGE }) {
  const T = translator(lang);
  const existing = new Set((await client.paginate('/labels')).map((l) => l.name));
  const missing = requiredLabels(cfg, loadProjectFile('prRepair', root).labels).filter((l) => !existing.has(l));
  if (missing.length === 0) { write(T('queue.labels.allExist')); return EXIT_OK; }
  write(T('queue.labels.missing', { count: missing.length, lines: missing.map((l) => `  - ${l}`).join('\n') }));
  if (!args.apply) { write(T('queue.labels.noApply')); return EXIT_OK; }
  for (const name of missing) {
    await client.call('POST', '/labels', { name, color: cfg.labels.defaultColor });
    write(T('queue.labels.created', { name }));
  }
  return EXIT_OK;
}

export const COMMANDS_BASE = { check: cmdCheck, list: cmdList, reviews: cmdReviews, risk: cmdRisk, stats: cmdStats, labels: cmdLabels };
