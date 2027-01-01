// Ported from <upstream> scripts/ops/lib/night-queue.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/ops/lib/night-queue.mjs — NOC-1: příkazy `claim --night` / `claim --day` (IMPL-DEN-1) a `release` fronty práce + pomocné funkce sdílené s prompt-queue.mjs.
// Rozhodování je čisté (prompt-issue.mjs: pickNightClaim, releasedLabels); tady jen čtení vstupu (GitHub REST, nebo soubor --issues-json) a zápis štítků.

import { loadProjectConfig, protectedProjectPaths } from '#core/config/index.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { connectionsStep, heldByClaim, planFirst } from '#core/connections/hold.mjs';
import { claimStart, readersOf, startDecision } from '#core/connections/start.mjs';
import { ideaSourceOf } from '#core/dispatch/dispatch-zadavatel.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dayClaimProblems, GATE_MISSING, gateLine, pickDayClaim } from './day-claim.mjs';
import { bodySha256, ownerActorProblems, pickNightClaim, releasedLabels, reviewProblems } from './night-claim.mjs';
import { isActor } from '#core/approval/recenzent-code.mjs';
import { INSTALL_BOT_LOGIN } from '#core/human/constants.mjs';
import { TEAMWAIN_APP_ID } from '#core/connections/wizard-app.mjs';
import { ackMarker, isReadyAck, readyKey } from '#core/dispatch/ack.mjs';
import { startOf } from '#core/dispatch/ai-mode.mjs';
import { DEFAULT_MODELS } from '#core/dispatch/model-tier.mjs';
import { gateFromClone, hourlyConfig, isHourly, validatorConfig } from './issue-gate.mjs';
import { parseMeta } from './prompt-issue.mjs';
import { LEGACY_LANGUAGE, translator } from '#core/i18n/index.mjs';

/** The settings of the project; a queue run without them (an offline check of a file) works as before. */
const projectOf = (root) => { try { return loadProjectConfig(root); } catch { return null; } };
/** Without the rules of risk nothing is a small step (taskRisk). */
const riskOf = (root) => { try { return loadRisk(root); } catch { return null; } };
/** Not readable = every path is protected. */
const protectedOf = (root) => { try { return protectedProjectPaths(root); } catch { return ['**']; } };

/** The clone the validator reads: the given one, else the root of the project, else (the roles unpack only the settings into a temporary root) the folder the command runs in. */
const cloneOf = (args, root) => args.repoRoot ?? (existsSync(join(String(root ?? ''), '.git')) ? root : process.cwd());
/**
 * T155: did a person agree to this task, so that the hourly task may take it without a review by another AI? `cleared` (claimStart) = through the confirmed plan or by their own hand; a task the person wrote; or a small one of risk A whose words
 * name nothing that is always asked about. What an AI wrote under the login of the owner carries the app in the facts of GitHub.
 * T214: `ownHand` = where a person starts ChatGPT, or Copilot runs by itself, writing a task is no consent yet: a bot may have put the ready label on a draft of the person.
 */
const agreed = (issue, { cleared, ownHand, ...rules }) => cleared.has(issue.number) || (!ownHand && !ideaSourceOf(issue.body) && !issue.performed_via_github_app) || startDecision(issue, null, { ...rules, first: true }).start;

/** T155: the hourly task has no model in its prompt, an AI may say the whole id of the model or its version. Its tier decides; one that nobody knows works as the default one, only tasks for the top tier stay closed to it. */
const tierOf = (said, cfg) => Object.keys(cfg.limits.day?.routineModels ?? {}).find((m) => String(said ?? '').toLowerCase().includes(m)) ?? DEFAULT_MODELS.medium;

/** A review that is not there, unlike one that says no or is about another text (as `reviewAllows` in core/connections/start.mjs). */
const isMissingReview = (problem) => problem.startsWith('chybí revize');
/** GitHub writes the label and the time of the last change of the task one after the other; seen live 28. 12. 2026: at most 1 s apart for a label. */
const LABEL_LAG_MS = 2000;
/**
 * T214: the ready label is a consent to the text the person saw. The REST API has no event for a rewritten text, only `updated_at` of the task moves (a mention elsewhere does not move it), and a later comment or label would hide the rewrite.
 * So the label counts only when nothing at all changed since, or our own message behind it proves the text; no time = not known = changed.
 */
function changedSinceReady(issue, { events, comments }, ready) {
  const at = Date.parse(events.findLast((e) => e.event === 'labeled' && e.label?.name === ready)?.created_at);
  return !(Date.parse(issue.updated_at) <= at + LABEL_LAG_MS) && !sameTextAcked(issue, comments, at);
}
/**
 * In `person-start` the workflow `ack` writes a message right after the label, which moves `updated_at` too. The message carries the fingerprint of the text the label was put on (core/dispatch/ack.mjs `readyKey`): the newest one behind the label
 * has to name today's title and text. Only from the bot of the workflows and never edited: whoever may write into the project can edit the comment of a bot.
 */
function sameTextAcked(issue, comments, at) {
  const last = (Array.isArray(comments) ? comments : []).findLast((c) => c.user?.login === INSTALL_BOT_LOGIN && c.user.type === 'Bot' && Date.parse(c.created_at) >= at && isReadyAck(c.body));
  return Boolean(last) && last.created_at === last.updated_at && last.body.startsWith(ackMarker(readyKey(issue)));
}
/** A label by the own hand of a person: on GitHub, or by the button of the setup wizard (the same rule as `byHand` in core/connections/start.mjs). */
const isOwnHand = (e, actors) => isActor(e.actor?.login, actors) && e.actor?.type === 'User' && (!e.performed_via_github_app || e.performed_via_github_app.id === TEAMWAIN_APP_ID);
/** The readers of `claimStart` for such a mode: a label from before the last change is not shown to it; the plan and a "yes" to a question carry their own check of the text. `changed` collects the tasks a person released before the change. */
function freshReaders(readers, { ready, actors, changed }) {
  const historyOf = async (issue) => {
    const history = await readers.historyOf(issue);
    if (!Array.isArray(history?.events) || !changedSinceReady(issue, history, ready)) return history;
    const last = history.events.findLast((e) => ['labeled', 'unlabeled'].includes(e.event) && e.label?.name === ready);
    if (last?.event === 'labeled' && isOwnHand(last, actors)) changed.add(issue.number);
    return { ...history, events: [] };
  };
  return { ...readers, historyOf };
}

/**
 * T214 (#1435): where a person starts ChatGPT, or Copilot runs by itself, the refusal is read by that person: a task without their consent says what to do, instead of the reasons of a factory with more roles. Only the words change, never the decision.
 * `held` = numbers waiting for the answer in their idea, `changed` = changed after the consent. No advice where a consent opens nothing: a task of a stranger, one that is running, done or closed, and one a review speaks against.
 */
function forPerson(rows, issues, { cfg, day, actors, held, changed, T }) {
  const { pripraveno, navrh, ...begun } = cfg.labels.state, noConsent = gateLine(T('queue.claim.needsConsent')), legacy = translator(LEGACY_LANGUAGE), noLabel = legacy('queue.run.missingLabel', { label: pripraveno });
  const advice = (issue) => {
    if (labelNames(issue).includes(navrh)) return T('queue.claim.undraft', { draft: navrh, label: pripraveno }); // first of all: with the draft label on, its history is not even downloaded (fetch-ideas.mjs)
    if (changed.has(issue.number)) return T('queue.claim.consentAgain', { label: pripraveno });
    return held.has(issue.number) ? T('queue.claim.answerIdea', { idea: ideaSourceOf(issue.body) }) : T('queue.claim.giveConsent', { label: pripraveno });
  };
  return rows.map((r) => {
    const issue = issues.find((i) => Number(i.number) === Number(r.number) && !i.pull_request);
    if (r.ok || !issue || ownerActorProblems(issue, cfg, actors).length > 0) return r;
    const labels = labelNames(issue), past = Object.values(begun).filter((l) => labels.includes(l)), over = past.length > 0 || (issue.state && issue.state !== 'open');
    if (!over && !held.has(r.number) && !labels.includes(navrh) && !r.reasons.includes(noConsent) && labels.includes(pripraveno)) return r;
    const review = reviewProblems(issue, day, actors), missing = review.filter(isMissingReview), against = review.filter((x) => !isMissingReview(x));
    const without = (...gone) => { const drop = new Set([noConsent, GATE_MISSING, ...missing, ...gone]); return r.reasons.filter((x) => !drop.has(x)); };
    if (over) return { ...r, reasons: [...new Set([...past.map((label) => legacy('queue.run.hasLabel', { label })), ...without(noLabel)])] };
    if (against.length > 0) return { ...r, reasons: [...new Set([...against, ...without()])] };
    return { ...r, reasons: [advice(issue), ...without(noLabel)] };
  });
}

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
  const config = project ?? projectOf(root), hourly = isHourly(config); // T155
  const T = translator(lang), first = planFirst(config), riskCfg = first || hourly ? riskOf(root) : null; // T102 (#1197)
  if (args.night === args.day) throw new Error('claim chce právě jedno z --night (noční směna) nebo --day <model> [N] (denní Implementátor)');
  const offline = args.issuesJson !== null;
  if (offline && args.apply) throw new Error('--apply nejde s --issues-json (štítek přidá session přes GitHub MCP)');
  let issues;
  let closedOrMerged;
  let knownDeps = null;
  let readers;
  const ready = (list) => list.filter((i) => labelNames(i).includes(cfg.labels.state.pripraveno)).map((i) => i.number);
  let before = [];
  let held = []; // T100g (#1121): tasks made from more files wait until a person confirmed how they belong together
  if (offline) {
    let data;
    try { data = JSON.parse(readFileSync(args.issuesJson, 'utf8')); } catch (err) { throw new Error(`--issues-json: soubor nejde přečíst jako JSON (${err.message})`); }
    if (!Array.isArray(data?.issues)) throw new Error('--issues-json: chybí pole issues');
    before = ready(data.issues);
    ({ issues, lines: held } = heldByClaim(data.issues, { ideas: data.ideas, actors, ready: cfg.labels.state.pripraveno, lang, first, wq: cfg, riskCfg, whole: data.whole === true }));
    if (data.ideas !== undefined) readers = { ideaOf: async (n) => data.ideas?.[n] ?? null, historyOf: async (i) => data.history?.[i.number] ?? null };
    closedOrMerged = doneFromFile(cfg, data.dependencies);
    knownDeps = data.dependencies ?? {};
  } else {
    issues = (await client.paginate(`/issues?state=open&labels=${encodeURIComponent(cfg.labels.prompt)}`)).filter((i) => !i.pull_request);
    for (const i of issues) i.comments = await client.paginate(`/issues/${i.number}/comments`);
    before = ready(issues);
    held = (await connectionsStep({ client, snap: { issues }, wq: cfg, actors, write: false, first, riskCfg })).lines.map((l) => `  ${l}`);
    readers = readersOf(client);
    closedOrMerged = await loadClosedOrMerged(client, cfg, [...new Set(issues.flatMap((i) => depsOf(i.body, cfg)))]);
  }
  const inIdea = new Set(before.filter((n) => !ready(issues).includes(n))); // T214
  // T152 (#1338): a ready label alone starts nothing; `cleared` = a person started it, so the review of another AI may be missing
  const rules = { wq: cfg, riskCfg, actors, protectedPaths: first || hourly ? protectedOf(root) : [] };
  const ownHand = Boolean(startOf(config?.ai?.mode)), changed = new Set(); // T214
  if (ownHand && readers) readers = freshReaders(readers, { ready: cfg.labels.state.pripraveno, actors, changed });
  const begun = readers ? await claimStart(issues, { ...readers, ...rules, first, hourly, lang, appId: config?.trust?.approvalAppId }) : { issues, lines: [], cleared: new Set() };
  issues = begun.issues; held = [...held, ...begun.lines];
  const { cleared } = begun, wait = held.length ? `\n${held.join('\n')}` : '';
  if (args.day) {
    // IMPL-DEN-1: `claim --day <model> [N]` — bez N první spustitelné issue fronty pro model Routine; s N jen kontrola toho issue.
    const routineModel = hourly ? tierOf(args.positional[0], cfg) : args.positional[0];
    const n = args.positional[1] === undefined ? null : num(args.positional[1], 'claim --day');
    const now = args.now ?? new Date();
    const day = hourlyConfig(cfg, config), unread = (i) => validatorConfig(day) && reviewProblems(i, day, actors).length > 0;
    // #999: bez platné revize spočte bránu validátoru z AKTUÁLNÍHO těla a klonu — IO mimo čistou funkci.
    const gateOf = (i) => gateFromClone(i, { client, cfg: day, root: cloneOf(args, root), knownDeps, loadInputs, lang });
    let pick;
    // T155: the hourly task starts without a review of the text only what a person agreed to, and then the validator has to pass too; with a number as well as without one
    const gateFor = async (i) => (!hourly || agreed(i, { cleared, ownHand, ...rules }) ? gateOf(i) : { problems: [T('queue.claim.needsConsent')] });
    if (n === null) {
      const gates = {};
      if (hourly) for (const i of issues.filter((x) => !x.pull_request && labelNames(x).includes(day.labels.state.pripraveno) && unread(x))) gates[i.number] = await gateFor(i);
      pick = pickDayClaim(issues, { routineModel, closedOrMerged, now, actors, hourly, gates, cleared }, day);
    } else {
      const target = issues.find((i) => Number(i.number) === n && !i.pull_request);
      const r = dayClaimProblems(issues, { n, routineModel, closedOrMerged, now, gates: target && unread(target) ? { [n]: await gateFor(target) } : null, actors, cleared }, day);
      pick = { number: r.ok ? n : null, rows: [{ number: n, ...r }] };
    }
    if (pick.number === null) {
      if (ownHand) pick.rows = forPerson(pick.rows, issues, { cfg, day, actors, held: inIdea, changed, T });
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
