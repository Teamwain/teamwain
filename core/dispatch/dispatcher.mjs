// Ported from <upstream> scripts/ops/dispatcher.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md) - TOVÁRNA Dispatcher (server, 0 tokens of the model): the CLI and the tick order. docs/rozhodnuti/T2l5-smycka-server.md.
//   teamwain dispatch tick [--now ISO] [--ledger PATH]   finds work and (live) starts a Routine with the payload `#N` (B reviewer: `#N kod:…`) through the sessions adapter
//   teamwain dispatch stav [--now ISO]                   what would start and why not (read only, starts nothing)
//   teamwain dispatch selftest                           network of the sessions adapter (401/404 = ok) + the notify adapter + which Routines have their credentials
//   teamwain dispatch bot                                (every minute) the command channel of the bot: pause|start|status, /limit NN, /veto_N (the CLI maps the upstream subcommand name onto `bot`)
// The token watch (T4): the stage 🟢🟡🔴⛔ limits what may start before the selection; a change of the stage = one message. No daily summary.
// Mode from the file `paths.mode`: exactly `live` starts; anything else / missing = `shadow` (only the ledger). GitHub gets written ONLY with the statuses `release-train/recenzent-b` (signing in the tick) and
// `release-train/b-reject` (/veto in the bot) through statusWriter (VETO-B2-3, #1008); the snapshot only readOnlyGh.
// 🔴 A GitHub read error = nothing starts in the tick, the ledger does not change, exit 1 (the failure unit reports it).
// Exit: 0 ok, 1 error (GitHub read, configuration), 2 selftest failed. Split (T2l5): dispatcher-context / -snapshot / -tick / -bot-cmd / -io (350 lines per file); the ORDER of the tick steps is unchanged.
import { readFileSync } from 'node:fs';
import { ghClient } from '#core/github/gh.mjs';
import { projectRoot, protectedPathsOf } from '#core/config/index.mjs';
import { REJECT_CONTEXT } from '#core/approval/recenzent-sign.mjs';
import { planCaps } from './dispatch-work.mjs';
import { opusPaths } from './dispatch-model.mjs';
import { appendLedgerEntry, readLedger, writeLedger } from './dispatch-ledger.mjs';
import { readControl, withStrop } from './dispatch-control.mjs';
import { writerFor } from './dispatch-identity.mjs';
import { labelStep } from './label-step.mjs';
import { zadavatelRiskStep } from './dispatch-zadavatel.mjs';
import { connectionsStep, planFirst } from '#core/connections/hold.mjs';
import { tellPeopleStep } from '#core/ops/stopped-message.mjs';
import { chatWatchOf } from './dispatch-chat.mjs';
import { planStep } from '#core/connections/start.mjs';
import { labelRulesOf } from './label-rules.mjs';
import { readLabelMode } from './dispatch-label.mjs';
import { flowTick } from './flow-report.mjs';
import { detectStalls, watchesTick } from './stall-watch.mjs';
import { stageIsQuiet } from './start-watch.mjs';
import { stateIssueStep } from './state-issue.mjs';
import { stageMessage, tokensLine } from './token-watch.mjs';
import { readUsageFile } from './usage-file.mjs';
import { retroTick } from './retro-ledger.mjs';
import { retroRulesTick } from './retro-rules.mjs';
import { estimateRolesOf } from './usage-estimate.mjs';
import { BUDGET_MARK, budgetVars, budgetVerdict, raiseOf, readUsage, usageLedgerPath, usageTick, validateTokenBudget } from './usage-ledger.mjs';
import { parseMeta } from '#core/queue/prompt-issue.mjs';
import { WAITING_LABEL } from '#core/human/constants.mjs';
import { t } from '#core/i18n/index.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';
import { notifyChannel } from './notify-channel.mjs';
import { daemonClient, daemonPresent, socketPath } from './recenzent-sign-client.mjs';
import { codeBook, loadCodeState, selftestLine, signerReady, tickSign } from './dispatch-sign.mjs';
import { readVetoLog, vetoedPrs } from './dispatch-veto-log.mjs';
import { loadDispatcherContext, loadLoopAdapters, sessionsCheck, sessionsSelftest } from './dispatcher-context.mjs';
import { fireVia, mtimeOf, readGithubToken, readJson, readMode, readinessOf, redactLine, writeJson } from './dispatcher-io.mjs';
import { loadSnapshot } from './dispatcher-snapshot.mjs';
import { accountsOf } from './accounts.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';
import { runTick, stavText, watchOf } from './dispatcher-tick.mjs';
import { botCmd } from './dispatcher-bot-cmd.mjs';
import { wiringWatchDaily } from './bin/wiring-watch.mjs';

export { readMode, readGithubToken, readJson, writeJson } from './dispatcher-io.mjs';
export { loadGates, loadSnapshot, riskOf, touchesWorkflow, workflowPlanOk } from './dispatcher-snapshot.mjs';
export { runTick, stavText, watchOf } from './dispatcher-tick.mjs';
export { botCmd } from './dispatcher-bot-cmd.mjs';

export const SUBCOMMANDS = Object.freeze(['tick', 'stav', 'selftest', 'bot']);
export const USAGE = 'použití: dispatch tick|stav|selftest|bot [--now ISO] [--ledger PATH]';
const labelsOf = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
/** The kind of a stage message for the ring policy of the notify adapter: only the stage ⛔ is an alert (upstream: the kind `tokeny-stop`); the policy itself is the adapter's data. */
export const stageAlert = (stage) => (stage === '⛔' ? 'tokeny-stop' : null);

function args(argv) {
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const now = opt('--now') ? new Date(opt('--now')) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error('--now: neplatný čas');
  return { cmd: argv[0], now, ledger: opt('--ledger') };
}

/** Daemon client bound to `sign.socket` of the project data (else the environment / the default); null = no daemon socket = the key is read by the Dispatcher itself. */
const daemonOf = (cfg) => { const p = cfg.sign?.socket ?? socketPath(); return daemonPresent(p) ? daemonClient(p) : null; };

/**
 * `deps` (tests): ctx (project data), adapters ({ notify, sessions }), makeClient (the GitHub client), daemon, check (Routine readiness), selftest, writer.
 * @returns {Promise<number>} exit code
 */
export async function main(argv, { write = (s) => console.log(s), root = projectRoot(), env = process.env, deps = {} } = {}) {
  let a; try { a = args(argv); } catch (err) { write(`CHYBA: ${err.message}`); return 1; }
  if (!SUBCOMMANDS.includes(a.cmd)) { write(USAGE); return 1; }
  let c, adapters;
  try { c = deps.ctx ?? loadDispatcherContext(root, { env }); adapters = deps.adapters ?? await loadLoopAdapters(c.config, { accounts: accountsOf(c.cfg) }); } catch (err) { write(`CHYBA: konfigurace — ${redactLine(String(err?.message ?? err)).slice(0, 200)}`); return 1; }
  const notify = notifyChannel(adapters.notify, { config: c.config });
  const check = 'check' in deps ? deps.check : await sessionsCheck(c.config, env);
  const daemon = 'daemon' in deps ? deps.daemon : daemonOf(c.cfg);
  if (a.cmd === 'selftest') return selftestCmd(c, a, write, { adapters, check, daemon, selftest: deps.selftest });
  if (a.cmd === 'bot') return botCmd(c, a, write, { notify, makeClient: deps.makeClient });
  const { cfg, train, repair, actors, sessionBots, timeZone, files } = c;
  const control = readControl(files.control);
  const wq = withStrop(c.wq, cfg, control); // SAMOCHOD-4 #1125: /strop N; PULPIT-V2-RIZENI-1 #1704: control -> the row Řízení in the state issue
  const mode = readMode(c.paths.mode);
  const ledgerFile = a.ledger ?? files.ledger;
  const paths = opusPaths(cfg, wq);
  const before = readLedger(ledgerFile);
  const watch = watchOf(cfg, before, a.now, { controlFile: files.control });
  const labelRules = labelRulesOf(cfg.label);
  let snap, client;
  try {
    client = deps.makeClient ? deps.makeClient() : ghClient({ token: readGithubToken(c.paths.githubToken), repo: cfg.repo });
    snap = await loadSnapshot(client, { cfg, wq, train, riskCfg: c.riskCfg, runtimeSa: c.runtimeSa, repair, releaseLabels: c.releaseLabels, config: c.config, root: c.root, defaultBranch: c.defaultBranch, actors, sessionBots, labelRules, now: a.now, stage: watch.stage, paths, entries: before });
  } catch (err) {
    // The token does not get into the message: ghClient writes only the method, the path and the HTTP code.
    write(`❌ čtení GitHubu selhalo — v ticku se nic nespouští: ${redactLine(String(err?.message ?? err)).slice(0, 200)}`);
    return 1;
  }
  // VETO-B2-3: the signing after the snapshot and BEFORE runTick (live writes, `stav` / shadow only lines); then the code book over the stored state.
  const live = a.cmd === 'tick' && mode === 'live';
  // T10m (#295): a risk B task from the Zadavatel never stays ready - BEFORE planCaps / runTick, so it cannot start; the write only in a live tick.
  // T23e (#484): the usage ledger feeds the price estimate; an unreadable ledger = no estimate ("not measured yet"), never a failed tick
  let usageRows = [];
  try { usageRows = readUsage(usageLedgerPath(ledgerFile)); } catch { usageRows = []; }
  const planned = await planStep({ client, snap, wq, riskCfg: c.riskCfg, actors, first: planFirst(c.config), protectedPaths: c.config?.files ? protectedPathsOf(c.config) : ['**'], lang: pickLanguage({ config: c.config }) }); // T152 (#1338): what the "yes" to the plan covers, BEFORE the guard
  const guard = await zadavatelRiskStep({ client, snap, wq, riskCfg: c.riskCfg, actors, sessionBots, write: live, lang: pickLanguage({ config: c.config }), usageRows, usageRoles: estimateRolesOf(cfg), now: a.now, appId: c.config?.trust?.approvalAppId });
  const budget = await budgetStep({ client, snap, entries: before, ledgerFile, cfg, wq, actors, write: live, lang: pickLanguage({ config: c.config }) }); // T23c (#431): BEFORE planCaps / runTick, so a stopped task cannot start
  const confirmed = await connectionsStep({ client, snap, wq, actors, write: live, lang: pickLanguage({ config: c.config }), first: planFirst(c.config), riskCfg: c.riskCfg }); // T100g (#1121): BEFORE planCaps / runTick, nothing is built from more files until a person confirmed how they belong together
  guard.lines.push(...planned.lines, ...budget.lines, ...confirmed.lines);
  const caps = planCaps(snap, { cfg, wq, watch, entries: before, repair, train, actors, sessionBots }); // #1246
  const { codes, signLines } = await signStep(c, { client, snap, now: a.now, live, notify, daemon });
  const labelLive = mode === 'live' && typeof c.paths.labelMode === 'string' && readLabelMode(c.paths.labelMode, { readFileSync: deps.readFile ?? readFileSync }) === 'live';
  const tokenMtime = mtimeOf(c.paths.secretsFile);
  // T8i: accounts - each has its own readiness probe (adapter + the NAME of its credential variable) and its own sessions adapter; none configured = the single account of today
  const accounts = accountsOf(cfg);
  const accountChecks = new Map();
  for (const a of accounts) accountChecks.set(a.id, deps.accountCheck ? deps.accountCheck(a) : await sessionsCheck(c.config, env, { adapter: a.adapter, secretEnv: a.secretEnv }));
  const readOne = readinessOf(check, { tokenMtime });
  const readSecret = (routine, account) => (account ? readinessOf(accountChecks.get(account.id), { tokenMtime })(routine, account) : readOne(routine));
  const sessionsFor = (account) => (account ? adapters.sessionsBy?.[account.adapter] ?? adapters.sessions : adapters.sessions);
  const chatWatch = (entries) => chatWatchOf({ readSecret, accounts, entries, now: a.now });
  snap.chatWatch = chatWatch(before); // T238 (#1536): a Chat watch without a usable token must not hold back the one that can start
  const tick = await runTick({
    snap, entries: before, cfg, wq, now: a.now, paths, releaseLabels: c.releaseLabels, stage: watch.stage, train, repair, actors, sessionBots, codes, labelLive, caps,
    mode: a.cmd === 'stav' ? 'shadow' : mode, models: cfg.models,
    serial: (account) => sessionsFor(account)?.serialPlan, // T29b: an adapter with a single login stream (Codex, auth.json in a secret) says how many sessions may run; others have no `serialPlan`
    readSecret, lang: pickLanguage({ config: c.config }),
    fire: (routine, _sec, n, { kod, account, role } = {}) => fireVia(sessionsFor(account), routine, n, { kod, ...(account ? { secretEnv: account.secretEnv } : {}), ...(role ? { role } : {}) }), // T28b: `role` only for a shared Routine (dispatcher-tick)
    persist: (e) => appendLedgerEntry(ledgerFile, e),
  });
  tick.lines.push(...signLines, ...guard.lines);
  // T238 (#1536): a stopped change no Chat watch will report - one message for a person, no AI; a write only in a live tick.
  const told = await tellPeopleStep({ client, snap, entries: tick.entries, cfg, wq, now: a.now, stage: watch.stage, watch: chatWatch(tick.entries), write: live, repair, labels: train.labels, actors, sessionBots, lang: pickLanguage({ config: c.config }), persist: (e) => appendLedgerEntry(ledgerFile, e) });
  tick.lines.push(...told.lines);
  // #1068: the label after chat-ok by the script - outside gateByStage (no LLM), a write only in a live tick with the label mode live.
  const lab = await labelStep({ client, snap, entries: tick.entries, now: a.now, mode: a.cmd === 'stav' ? 'shadow' : mode, stage: watch.stage, write: live && labelLive, repair, labels: train.labels, persist: (e) => appendLedgerEntry(ledgerFile, e), actors, rules: labelRules });
  tick.lines.push(...lab.lines);
  // T23a (#418): what a task costs - the change of the weekly percentage since the last probe sample is split over the sessions that ran meanwhile (estimated rows); only in a live tick, a missing measurement writes nothing.
  const usage = usageTick({ ledgerFile, sample: readUsageFile(cfg.tokenWatch.usageFile), entries: tick.entries, issueOfPr: (n) => parseRefs((snap.prs ?? []).find((p) => p.number === n)?.body)[0] ?? null, now: a.now, live, lang: pickLanguage({ config: c.config }) });
  tick.lines.push(...usage.lines);
  // T20a (#451): one retro row per outcome of a task (merged / closed / STOP / budget) - causes only from labels, marked comments, failed checks and the ledger; a write only in a live tick.
  const retro = await retroTick({ client, snap, entries: tick.entries, ledgerFile, wq, train, repair, actors, now: a.now, live, lang: pickLanguage({ config: c.config }) });
  tick.lines.push(...retro.lines);
  // T20b (#459): the same cause repeating in the same area -> ONE proposal issue (risk B, a human approves); never changes a rule itself; the issue only in a live tick.
  const rules = await retroRulesTick({ client, ledgerFile, wq, cfg, root: c.root, now: a.now, live, lang: pickLanguage({ config: c.config }) });
  tick.lines.push(...rules.lines);
  // #1092 START watch + DLUH-132 stall watch (watchesTick): GitHub read only, the notify channel only in the tick
  const sw = await watchesTick({ client, entries: tick.entries, now: a.now, watchFile: files.watch, read: readJson, write: writeJson, snap, tick, cfg, wq, train, repair, notify, live: a.cmd === 'tick', actors, labelRules, timeZone });
  const prev = readJson(files.watch);
  const stageQuiet = prev.lastStage !== watch.stage && stageIsQuiet(wq, watch.stage) && (tick.lines.push(stageMessage(watch, { timeZone })), true); /* TG-MENE-2 (#1484): 🟢 / 🟡 only a line into the state issue */
  tick.lines.splice(0, 0, ...sw.stallLines); tick.lines.push(...sw.lines);
  const fLabels = { ready: train.labels.ready, blocked: train.labels.blocked, needsHuman: repair.labels.needsHuman, needsRebase: repair.labels.needsRebase, pripraveno: wq.labels.state.pripraveno, bezi: wq.labels.state.bezi, navrh: wq.labels.state.navrh, slouceno: wq.labels.state.slouceno };
  // POUCENI(#1640): stalls is a thunk - flowTick calls it inside its try, so a stall-watch error is a line, not a crashed tick.
  const fl = await flowTick({ snap, tick, stalls: () => detectStalls({ snap, tick, entries: tick.entries, labels: fLabels, cap: wq.limits.maxParallelSessions, minQueue: cfg.stallWatch?.minQueue, actors, labelRules }), now: a.now, prev: readJson(files.watch).flowWatch, cfg, wq, labels: fLabels, notify, live: a.cmd === 'tick', actors, sessionBots, labelRules, timeZone, names: c.names, save: (st) => writeJson(files.watch, { ...readJson(files.watch), flowWatch: st }) });
  tick.lines.push(...fl.lines); // HLIDAC-TOKU-3B (#1560) + HLIDAC-TOKU-4 (#1896): the flow, the notify channel with flowWatch.live
  // #502 (T36b): the daily wiring watch - GitHub read only, once per UTC day; comments under finished umbrellas only in a live tick. The state key `wiringWatch` must be listed in the watch.json write below.
  const ww = a.cmd === 'tick' ? await wiringWatchDaily({ root: c.root, api: (m, p, b) => client.call(m, p, b), repo: cfg.repo, lang: pickLanguage({ config: c.config }), comment: live, now: a.now, prev: prev.wiringWatch }) : { state: prev.wiringWatch, lines: [] };
  tick.lines.push(...ww.lines);
  const bezi = snap.issues.filter((i) => labelsOf(i).includes(wq.labels.state.bezi)).map((i) => i.number);
  const stav = `${stavText({ mode, noStart: sw.missing, stalls: sw.stallLines, entries: before, candidates: tick.candidates, notes: tick.notes, now: a.now, cap: caps.impl, reason: caps.reason, stropBot: wq.limits.stropBot === true, helperCap: caps.helpers, bezi })}\n${tokensLine(watch, a.now)}${fl.section ? `\n${fl.section}` : ''}`;
  if (a.cmd === 'stav') { write(stav); for (const l of [...signLines, ...lab.lines]) write(`  ${l}`); return 0; }
  const si = await stateIssueStep({ client, writer: deps.writer ?? (() => writerFor('state-issue', cfg, { pat: client })), cfg, wq, control, stav, tokens: tokensLine(watch, a.now), stage: watch.stage, now: a.now, live, prevHash: prev.stateHash, lines: tick.lines, entries: tick.entries, metricsFile: files.metrics, controlFile: files.control, actors, names: c.names, timeZone, models: cfg.models, defaultBranch: c.defaultBranch }); // SAMOCHOD-2 #1120; IDENTITA-AGENTU-2 #1694
  writeLedger(ledgerFile, tick.entries, { now: a.now, retentionDays: cfg.tick.ledgerRetentionDays });
  // The state for the bot command (no GitHub) and a change of the stage = one message; a failure of the channel does not fail the tick.
  if (prev.lastStage !== watch.stage && !stageQuiet) {
    if (notify.ok) { try { const r = await notify.send(stageMessage(watch, { timeZone }), { silent: false, alert: stageAlert(watch.stage) }); if (r?.sent !== true) write(`  notify: ${notify.redact(redactLine(r?.error ?? r?.reason ?? 'neodesláno')).slice(0, 120)}`); } catch (err) { write(`  notify: ${notify.redact(redactLine(err.message))}`); } } else write(`  notify: kanál není k dispozici — změna stupně ${prev.lastStage ?? '—'} → ${watch.stage} jen v journalu`);
  }
  try { writeJson(files.watch, { lastStage: watch.stage, ts: a.now.toISOString(), stav, ...sw.state, ...(fl.state ? { flowWatch: fl.state } : {}), ...(ww.state ? { wiringWatch: ww.state } : {}), stateHash: si.hash }); } catch (err) { write(`  watch.json nejde uložit: ${String(err?.message ?? err).slice(0, 120)}`); }
  write(`✅ tick ${a.now.toISOString()} režim ${mode}, stupeň ${watch.stage}: ${tick.fired} ${mode === 'live' ? 'spuštění' : 'stínových záznamů'}`);
  for (const l of tick.lines) write(`  ${l}`);
  return 0;
}

async function selftestCmd(c, a, write, { adapters, check, daemon, selftest }) {
  const r = await (selftest ?? (() => sessionsSelftest(c.config)))();
  write(`selftest sessions (${c.config.adapters?.sessions ?? 'none'}): ${r.skipped ? 'nic k ověření' : `HTTP ${r.http}${r.error ? ` (${redactLine(r.error)})` : ''}`} → ${r.ok ? 'OK (síť a firewall v pořádku)' : 'NEPROŠEL'}`);
  if (typeof adapters.notify.selftest === 'function') { try { for (const l of (await adapters.notify.selftest({ config: c.config })).lines ?? []) write(`  ${l}`); } catch (err) { write(`  notify: ${redactLine(String(err?.message ?? err)).slice(0, 120)}`); } } else write(`  notify (${c.config.adapters?.notify ?? 'console'}): bez vlastního selftestu, příkazy bota ${typeof adapters.notify.poll === 'function' ? 'ano' : 'ne'}`);
  for (const k of Object.keys(c.cfg.routines)) { const s = check ? readinessOf(check)(k) : { ok: true }; write(`  ${k}: přihlašovací údaje ${s.ok ? 'ano' : `ne (${s.reason})`}, režim ${readMode(c.paths.mode)}`); }
  write(selftestLine(c.cfg.sign?.keyFile ?? null, c.train, { daemon }));
  return r.ok ? 0 : 2;
}

/**
 * The phase of signing the B reviewer (the tick only, never the bot - the one-time use stands on one process, review #1014 point 3) and the code book.
 * A phase error = a line; the codes are then counted over the state read again from the disk (signPhase saves it on the way).
 */
export async function signStep(c, { client, snap, now, live, notify, daemon }) {
  const file = c.files.signState;
  const ready = signerReady(c.cfg.sign?.keyFile ?? null, c.train, { daemon, ...(c.readKey ? { readKey: c.readKey } : {}) });
  let signLines;
  try {
    signLines = (await tickSign({ client, train: c.train, runtimeSa: c.runtimeSa, riskCfg: c.riskCfg, now, live, ready, loaded: loadCodeState(file), notify, file, daemon, actors: c.actors, timeZone: c.timeZone, defaultBranch: c.defaultBranch, needsHumanLabel: c.needsHumanLabel })).lines;
  } catch (err) { signLines = [`podpis Recenzenta B: chyba fáze (${notify.redact(redactLine(String(err?.message ?? err))).slice(0, 120)})`]; }
  const statusesOf = new Map((snap.prs ?? []).map((p) => [p.number, p.statuses ?? []]));
  const codes = codeBook({
    file, loaded: loadCodeState(file), ready: ready.ok && notify.ok, vetoed: vetoedPrs(readVetoLog(c.files.vetoLog)), now, train: c.train, daemon,
    ttlMin: c.cfg.recenzentB?.codeTtlMin, rejected: (n) => (statusesOf.get(n) ?? []).includes(REJECT_CONTEXT),
  });
  return { codes, signLines };
}

/** The only write path of the budget step: the labels of one issue and a comment that starts with the budget mark (a closed list, like riskGuardWriter). */
export function budgetWriter(gh) {
  const num = (n) => { if (!Number.isSafeInteger(n) || n <= 0) throw new Error('budgetWriter: invalid issue number'); return n; };
  return {
    read: (n) => gh.call('GET', `/issues/${num(n)}`),
    setLabels: (n, labels) => gh.call('PUT', `/issues/${num(n)}/labels`, { labels }),
    comment: (n, text) => {
      if (!String(text ?? '').startsWith(BUDGET_MARK) || text.length > 4000) throw new Error('budgetWriter: forbidden comment');
      return gh.call('POST', `/issues/${num(n)}/comments`, { body: text });
    },
  };
}

/**
 * T23c (#431): the budget per task. Before the tick starts anything: every open issue is judged (`budgetVerdict`: % of the week from the usage ledger + the number of rounds from the dispatch ledger);
 * a stopped one goes into `snap.budgetStops` (Map issue -> verdict) - the Implementer does not take it, the Fixer does not fix its PR. For a stopped issue the comments are read: a `continue +N %` of a person from
 * trust.actors after the stop comment raises the limit once; still stopped = ONE comment with the numbers (not repeated while the limits stay the same) + the waiting label (only in a live tick).
 * Fail open ONLY for a missing measurement / an unreadable usage ledger (a line); an invalid configuration stops every issue (fail closed). Never throws.
 * @returns {Promise<{ lines: string[] }>}
 */
export async function budgetStep({ client, snap, entries, ledgerFile, cfg, wq, actors, write, lang = 'en', readRows = readUsage }) {
  const lines = []; const stops = new Map(); snap.budgetStops = stops;
  const issues = snap.issues ?? [];
  let budget;
  try { budget = validateTokenBudget(cfg?.tokenBudget); } catch (err) {
    const error = String(err?.message ?? err).slice(0, 120);
    for (const i of issues) stops.set(i.number, { stop: true, why: 'config', error });
    return { lines: [t('dispatch.budget.config', { why: error }, lang)] };
  }
  let rows = [];
  try { rows = readRows(usageLedgerPath(ledgerFile)); } catch (err) { lines.push(t('dispatch.budget.readFailed', { why: String(err?.message ?? err).slice(0, 80) }, lang)); }
  const issueOfPr = (n) => parseRefs((snap.prs ?? []).find((p) => p.number === n)?.body)[0] ?? null;
  const w = write && client ? budgetWriter(client) : null;
  for (const issue of issues) {
    try {
      const meta = parseMeta(issue.body, wq).meta ?? {};
      const args = { issue: issue.number, meta, budget, rows, entries, issueOfPr };
      let v = budgetVerdict(args);
      if (!v.stop) continue;
      let comments = []; let readable = true;
      try { comments = client ? await client.paginate(`/issues/${issue.number}/comments`) : []; } catch { readable = false; } // read only for a stopped issue; an error = no raise known = stays stopped
      const raise = raiseOf(comments, actors);
      v = budgetVerdict({ ...args, raise });
      const label = WAITING_LABEL;
      if (!v.stop) {
        if (raise.sig !== null && labelsOf(issue).includes(label) && w) {
          const fresh = await w.read(issue.number); const fl = labelsOf(fresh);
          if (fresh?.state === 'open' && fl.includes(label)) await w.setLabels(issue.number, fl.filter((l) => l !== label));
          issue.labels = labelsOf(issue).filter((l) => l !== label);
          lines.push(t('dispatch.budget.raised', { n: issue.number, pct: raise.pct, label }, lang));
        }
        continue;
      }
      stops.set(issue.number, v);
      if (!readable) { lines.push(t('dispatch.budget.failed', { n: issue.number, status: 'comments' }, lang)); continue; } // cannot tell whether the stop was written: write nothing
      if (raise.sig === `pct=${v.limit} rounds=${v.maxRounds}`) continue; // the same stop was written already: no second comment
      const why = t(`dispatch.budget.why.${v.why}`, {}, lang);
      if (!w) { lines.push(t('dispatch.budget.shadow', { n: issue.number, why, label }, lang)); continue; }
      const fresh = await w.read(issue.number); const fl = labelsOf(fresh);
      if (fresh?.state !== 'open') continue;
      if (!fl.includes(label)) await w.setLabels(issue.number, [...fl, label]);
      await w.comment(issue.number, `${BUDGET_MARK} pct=${v.limit} rounds=${v.maxRounds} -->\n${t('dispatch.budget.comment', budgetVars(issue.number, v, lang), lang)}`);
      lines.push(t('dispatch.budget.posted', { n: issue.number, why, label }, lang));
    } catch (err) { lines.push(t('dispatch.budget.failed', { n: issue.number, status: err?.status ?? '?' }, lang)); }
  }
  return { lines };
}
