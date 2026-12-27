// Ported from <upstream> scripts/release/captain-plan.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md).
// Captain plan: which PRs and in which order. Changes NOTHING (reads GitHub only). Output (GITHUB_OUTPUT): order, count, deferred, rejected, workflows, risk, riskb, batch, titles.
//   node core/train/bin/captain-plan.mjs [--github-output] [--assume-ready] [--window noon|evening|morning|hourly] [--tap true] [--fixture prs.json]
// Port: config from the default branch (cli/context.mjs), `defaultBranch` instead of master, project data for risk / runtimeSa / allowlist.
// Batch mode (`--batch`, T2c2c): batch-plan + floating size (gate-samples; history of the workflow `names.captainWorkflow`). Deferred (docs/rozhodnuti/T2c2b2-kapitan-cli.md): DIRIGENT-1 unblock scoring (ops).
import { readFileSync } from 'node:fs';
import { planWindow, deferSharedForWave } from '#core/train/train.mjs';
import { adaptiveBatchSize, applyMasterRedBrake, batchSizeLine, MASTER_GATE_CHECK, masterRedState, planBatch, validateAdaptive } from '#core/train/batch-plan.mjs';
import { loadGateSamples } from '#core/train/gate-samples.mjs';
import { touchesWorkflows, partitionAwaitingApproval, deferWorkflowsForHourly, gateMasterOnlyWorkflowPrs, masterOnlyToNormal, masterOnlyToBatch, batchForRun, splitWorkflowPrs, approvalPending, batchVarWarning } from '#core/train/workflows-path.mjs';
import { isTrustedActor, REVIEW_CREATOR } from '#core/approval/review-record.mjs';
import { computePrRisk, shadowLine, applyRiskGate, riskTag } from '#core/risk/pr-risk.mjs';
import { approvedHintStep } from '#core/approval/b-approval.mjs';
import { filterNeedsRequest, isManualRun } from '#core/approval/b-approval-pending.mjs';
import { readDispatchInputs } from '#core/train/dispatch-inputs.mjs';
import { classifyRisk } from '#core/risk/risk.mjs';
import { findWave } from '#core/train/wave.mjs';
import { vetoMode } from '#core/approval/veto-paths.mjs';
import { planVetoFields, planVetoState, vetoPlanLine } from '#core/approval/b-veto.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';
import { parseArgs, outputsTo, summaryTo, clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { tapLabelOk, readTests, deferRedChecks, missingChecks, isRegenPr, readMasterReport } from './plan-lib.mjs';

const STATUSES_PATH = /^\/commits\/[0-9a-f]{40}\/statuses$/;
/** VETO-B2-4 (#1009): the strict statuses listing of a head is read once per SHA — shared by the veto state and filterNeedsRequest. */
const cachedGh = (c) => {
  const cache = new Map();
  return { ...c, paginate: (path, o) => {
    if (o?.strict !== true || !STATUSES_PATH.test(path)) return c.paginate(path, o);
    if (!cache.has(path)) cache.set(path, c.paginate(path, o));
    return cache.get(path);
  } };
};

async function collectOnline({ gh, ctx, flag }) {
  const { cfg, defaultBranch } = ctx;
  const candidates = flag('--assume-ready')
    ? (await gh.paginate('/pulls?state=open')).map((p) => p.number)
    : (await gh.paginate(`/issues?state=open&labels=${encodeURIComponent(cfg.labels.ready)}`)).filter((i) => i.pull_request).map((i) => i.number);
  const prs = [];
  const rejected = [];
  for (const n of candidates) {
    const pull = await gh.call('GET', `/pulls/${n}`);
    let labeledAt;
    if (pull.head.repo?.full_name !== gh.repo) { rejected.push({ number: n, reason: 'PR z forku — kapitán ho nikdy nespouští' }); continue; }
    if (pull.base.ref !== defaultBranch) { rejected.push({ number: n, reason: `základ není ${defaultBranch} (${pull.base.ref})` }); continue; }
    if (isRegenPr(pull, cfg.regenBranches)) { rejected.push({ number: n, reason: 'bot PR přegenerované dokumentace — slučuje docs-regenerate po vlaku, kapitán nikdy' }); continue; }
    if (!flag('--assume-ready')) {
      const events = await gh.paginate(`/issues/${n}/events`);
      const labeled = events.filter((e) => e.event === 'labeled' && e.label?.name === cfg.labels.ready).at(-1);
      if (!labeled) { rejected.push({ number: n, reason: 'nejde dohledat, kdo štítek dal' }); continue; }
      // POUCENI(#615): the label of "anyone with write access" did not bind the review to a SHA; only an actor from trust.actors counts and job verify checks the SHA.
      // POUCENI(#1553): a tap label (github-actions[bot]) counts only with a review-sha record from trust.actors + success B on the same head (tapLabelOk).
      if (!isTrustedActor(labeled.actor.login, cfg.trust)) {
        const tap = labeled.actor.login === REVIEW_CREATOR ? await tapLabelOk(gh, n, pull.head.sha, { trust: cfg.trust }) : null;
        if (!tap?.ok) { rejected.push({ number: n, reason: `štítek dal ${labeled.actor.login}, který není v trust.actors${tap ? ` (${tap.reason})` : ''}` }); continue; }
      }
      labeledAt = labeled.created_at;
    }
    const pf = await gh.paginate(`/pulls/${n}/files`);
    const files = pf.map((f) => f.filename);
    const allFiles = [...new Set(pf.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean))];
    const commits = (await gh.paginate(`/pulls/${n}/commits`)).map((c) => c.commit.message.split('\n')[0]);
    // Did the default branch change a workflow since the branch point? (update-branch would carry it → 403 with the run token). Error = no: prepare defers (#438).
    let masterWorkflows = false;
    try { masterWorkflows = touchesWorkflows(((await gh.call('GET', `/compare/${pull.head.sha}...${pull.base.ref}`)).files ?? []).map((f) => f.filename)); } catch { /* see above */ }
    let waiting = false;
    if (touchesWorkflows(files) || masterWorkflows) {
      try { waiting = approvalPending(await gh.call('GET', `/commits/${pull.head.sha}/statuses?per_page=100`)); } catch { /* no statuses = no */ }
    }
    const risk = await computePrRisk(gh, pull, { riskConfig: ctx.riskConfig });
    const shadowText = shadowLine(n, risk);
    if (shadowText) console.log(shadowText);
    let bApproved = false;
    let bDerived = false;
    if (cfg.riskB?.requireTap === true && risk.level !== 'A') {
      try { const step = await approvedHintStep(gh, pull.head.sha); bApproved = step >= 0; bDerived = step > 0; } catch (err) { console.log(`::warning::#${n}: stav klepnutí B nejde přečíst (${String(err?.message ?? err).slice(0, 160)}) — PR počká na klepnutí`); }
    }
    // VETO-B2-4 (#1009): only mode `veto`, B without a tap. Mode `tap` = no extra query.
    let veto = {};
    if (vetoMode(cfg) === 'veto' && cfg.riskB?.requireTap === true && risk.level !== 'A' && !bApproved) {
      veto = planVetoFields(await planVetoState(gh, { n, sha: pull.head.sha, title: pull.title, files: allFiles, riskReasons: risk.reasons, labeledAt, cfg, runtimeSa: ctx.runtimeSa, riskConfig: ctx.riskConfig, defaultBranch, statusesOf: (sha) => gh.paginate(`/commits/${sha}/statuses`, { strict: true }) }));
    }
    let checks = {};
    try { checks = { checkRuns: await readTests(gh, pull.head.sha, cfg.redCheckWatch ?? []) }; } catch (err) { checks = { checkRunsError: String(err?.message ?? err).slice(0, 100) }; }
    prs.push({ ...checks, number: n, title: pull.title, refs: parseRefs(pull.body ?? ''), draft: pull.draft, labels: pull.labels.map((l) => l.name), files, allFiles, commits, url: pull.html_url, masterWorkflows, approvalPending: waiting, risk: risk.level, riskReasons: risk.reasons, bApproved, bDerived, head: pull.head.sha, ...veto });
  }
  const wave = await findWave(gh); // fail closed: an API error stops the plan
  const report = await readMasterReport(gh, defaultBranch); // MASTER-RED-BRZDA-1: error = no brake
  return { prs, rejected, waveRemainder: Boolean(wave), waveIssue: wave?.number ?? null, masterRed: masterRedState(report?.sha, report, cfg.masterGateCheck ?? MASTER_GATE_CHECK) };
}

// Offline: risk from the fixture's `risk`, otherwise by paths only (file contents are not available → content rules give B).
function collectFixture(file, ctx) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const offline = () => { throw new Error('offline: obsah souborů není k dispozici'); };
  return {
    prs: data.prs.map((p) => {
      const risk = p.risk ? { level: p.risk, reasons: p.riskReasons ?? [`fixture: riziko ${p.risk}`] } : classifyRisk(p.files ?? [], ctx.riskConfig, { readFile: offline });
      return { commits: [], draft: true, risk: risk.level, riskReasons: risk.reasons, ...p };
    }),
    rejected: data.rejected ?? [], gateHistory: Array.isArray(data.gateHistory) ? data.gateHistory : null, // KAPITAN-PLOVOUCI: gate samples from the fixture; missing = unreadable history
    waveRemainder: data.waveRemainder === true, waveIssue: data.waveIssue ?? null,
    masterRed: data.masterSha ? masterRedState(data.masterSha, data.masterReport, ctx.cfg.masterGateCheck ?? MASTER_GATE_CHECK) : 'unknown', // MASTER-RED-BRZDA-1: offline signal from the fixture
  };
}

export async function main({ argv, env, deps = {} }) {
  const { opt, flag } = parseArgs(argv);
  const setOutputs = outputsTo(env);
  const gh0 = opt('--fixture') ? null : cachedGh(clientOf(deps, env));
  const ctx = await loadTrainContext({ gh: gh0 ?? clientOf(deps, env), env, root: deps.root, readRef: deps.readRef });
  const { cfg } = ctx;
  const collected = opt('--fixture') ? collectFixture(opt('--fixture'), ctx) : await collectOnline({ gh: gh0, ctx, flag });
  const { rejected, waveRemainder, waveIssue } = collected;
  const gh = gh0;
  // #1262: in a batch a master-only PR goes into the batch with `needsWf` (masterOnlyToBatch); batch-prepare verifies it from git, the plan output does not change.
  const batchRun = batchForRun({ batchVar: flag('--batch'), prs: collected.prs });
  const batchLine = flag('--batch') && !batchRun.batch ? [`dávka vypnuta pro tento běh: ${batchRun.reason}`] : [];
  const prs = batchRun.needsWf ? masterOnlyToBatch(collected.prs) : masterOnlyToNormal(collected.prs, { batch: batchRun.batch });
  // POUCENI(#594): a workflow PR waiting for a tap is not sent through the gate again; the hourly run never takes the workflow path.
  const redSplit = deferRedChecks(prs, cfg.redCheckWatch ?? []);
  const { rest: candidates, awaiting } = partitionAwaitingApproval(redSplit.ok);
  const masterOnly = gateMasterOnlyWorkflowPrs(candidates, cfg);
  const splitAll = splitWorkflowPrs(masterOnly.rest);
  const split = opt('--window') === 'hourly' ? deferWorkflowsForHourly(splitAll, { inTapSlot: opt('--tap') === 'true' }) : splitAll;
  const waveWf = deferSharedForWave(split.workflows, cfg, { waveRemainder });
  split.workflows = waveWf.rest;
  split.deferred = [...split.deferred, ...waveWf.deferred, ...awaiting, ...masterOnly.deferred, ...redSplit.deferred];
  const gated = applyRiskGate(split.normal, cfg);
  // MASTER-RED-BRZDA-1: red default branch = the batch / slots only from hotfix PRs (the brake only removes; a hotfix passes the gate and approval like others).
  const brake = applyMasterRedBrake(gated.kept, cfg, collected.masterRed);
  const keptPrs = brake.kept;
  const brakeWf = applyMasterRedBrake(split.workflows, cfg, collected.masterRed); // also workflow PRs (otherwise the gate fails and they get a false ship-blocked)
  split.workflows = brakeWf.kept;
  const riskB = [...gated.deferred, ...masterOnly.deferred].filter((p) => p.kind === 'risk-b').map((p) => p.number);
  const derived = gated.kept.filter((p) => p.bDerived === true && p.risk !== 'A' && keptPrs.includes(p)).map((p) => p.number);
  const riskBAll = [...new Set([...riskB, ...derived])];
  const headOf = new Map(prs.map((p) => [p.number, p.head]));
  const riskBRequest = gh
    ? (await filterNeedsRequest(riskBAll.map((number) => ({ number, head: headOf.get(number) })), { manual: isManualRun(env.GITHUB_EVENT_NAME, readDispatchInputs(env.GITHUB_EVENT_PATH ?? '')), statusesOf: (sha) => gh.paginate(`/commits/${sha}/statuses`, { strict: true }) })).map((p) => p.number)
    : riskBAll;
  // KAPITAN-PLOVOUCI: the batch size from the queue and the history of gate failures (batch mode only; sequential slots keep `maxPerWindow`).
  // A bad / disabled configuration = today's cap + a ⚠️ line; unreadable history = min(queue, maxPerWindow).
  let sizeLine = null;
  let batchSize;
  if (batchRun.batch) {
    const queue = keptPrs.filter((p) => !touchesWorkflows(p.files ?? [])).length;
    const { cfg: adaptive, why } = validateAdaptive(cfg.limits.batchAdaptive);
    if (adaptive) {
      const samples = gh ? await loadGateSamples(gh, adaptive, deps.now ? new Date(deps.now()) : new Date(), ctx.names.captainWorkflow) : collected.gateHistory;
      const result = adaptiveBatchSize({ queue, samples, cfg: adaptive, fallback: cfg.limits.maxPerWindow });
      batchSize = result.size;
      sizeLine = batchSizeLine({ result, queue });
    } else sizeLine = batchSizeLine({ result: null, queue, fallbackWhy: why });
  }
  const { order, deferred: deferredNormal } = batchRun.batch ? planBatch(keptPrs, cfg, { waveRemainder, size: batchSize }) : planWindow(keptPrs, cfg, { waveRemainder });
  const deferred = [...gated.deferred, ...brake.deferred, ...brakeWf.deferred, ...deferredNormal, ...split.deferred];
  const lines = [...(batchVarWarning(env.BATCH) ? [batchVarWarning(env.BATCH)] : []), ...batchLine, ...(sizeLine ? [sizeLine] : []), ...(waveRemainder ? [`Velká vlna: zbytek nasazení čeká na další okno${waveIssue ? ` (issue #${waveIssue})` : ''} — PR se sdíleným modulem se odkládají`] : []),
    `Plán kapitána${opt('--window') ? ` (okno ${opt('--window')})` : ''}: ${order.length} PR ke sloučení, ${split.workflows.length} na schválení (workflow), ${riskB.length} na klepnutí (riziko B; žádost potřebuje ${riskBRequest.length}), ${deferred.length} odloženo, ${rejected.length} odmítnuto (z ${prs.length + rejected.length} kandidátů)${vetoMode(cfg) === 'veto' ? `; ${vetoPlanLine(prs)}` : ''}`];
  if (collected.masterRed === 'red') lines.push(`🔴 Master je červený (hlídač masteru, aktuální SHA) — ${order.length ? `jen hotfix PR (${order.length})` : 'bez PR se štítkem hotfix se nic nespouští, čeká se na opravu'}`);
  for (const p of order) lines.push(`  ${String(p.rank).padStart(2)}. #${p.number} [${p.hotfix ? 'hotfix ' : ''}${p.kind}] ${p.title.slice(0, 90)} (${p.files.length} souborů${p.localMerge ? '; výchozí větev přinesla workflow → brána sloučí lokálně, bez update-branch' : ''}${p.needsWf ? '; výchozí větev přinesla workflow → dávka (push_wf, token s právem workflows)' : ''}${p.missingTitleTag ? '; ⚠️ sahá na sdílený modul, ale titulek nemá [shared]' : ''}${p.draft ? '; draft → označí se jako ready' : ''}; ${riskTag(p)})`);
  for (const p of split.workflows) lines.push(`  🔐 #${p.number} [workflow] ${p.title.slice(0, 90)} → brána, pak schválení (${touchesWorkflows(p.files) ? 'PR mění workflow' : 'výchozí větev přináší změnu workflow'}; ${riskTag(p)})`);
  for (const p of deferred) lines.push(`  ⏭️  #${p.number} [${p.kind}] ${p.reason}`);
  for (const p of prs.filter((x) => x.checkRuns)) { // a fixture has none: nobody looked
    const missing = missingChecks(p.checkRuns, cfg.redCheckWatch ?? []);
    if (missing.length) lines.push(`  ℹ️ #${p.number} ${missing.map((name) => `hlídaná kontrola ${name} tu neběžela`).join('; ')}`);
  }
  for (const r of rejected) lines.push(`  🚫 #${r.number} ${r.reason}`);
  console.log(lines.join('\n'));
  summaryTo(env)(`### Plán kapitána\n\`\`\`\n${lines.join('\n')}\n\`\`\``);
  if (flag('--github-output')) {
    setOutputs({
      order: JSON.stringify(order.map((p) => p.number)), count: order.length,
      deferred: JSON.stringify(deferred.map((p) => ({ number: p.number, reason: p.reason, ...(p.cap ? { cap: true } : {}) }))),
      rejected: JSON.stringify(rejected), workflows: JSON.stringify(split.workflows.map((p) => p.number)),
      risk: JSON.stringify(Object.fromEntries(prs.map((p) => [p.number, p.risk === 'A' ? 'A' : 'B']))), riskb: JSON.stringify(riskBRequest), batch: batchRun.batch ? 'true' : 'false', // DLUH-126: drives the slots and the batch job of the after-workflow
      titles: JSON.stringify(Object.fromEntries(prs.filter((p) => p.title).map((p) => [p.number, String(p.title).slice(0, 80)]))),
    });
  }
  return 0;
}
