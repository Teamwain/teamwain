// Ported from <upstream> scripts/ops/dispatcher.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md) - the read-only snapshot of GitHub for one tick (loadSnapshot, loadGates, riskOf, workflowPlanOk).
// Split off the loop (T2l5, 350 lines per file); docs/rozhodnuti/T2l5-smycka-server.md. Port change: the project data (train config, risk rules, runtime accounts, PR repair data, actors, default branch)
// are parameters of the caller (dispatcher-context.mjs) instead of `loadConfig()` / `new URL('../../deploy/…')`; `master` = `defaultBranch`. The order of the reads and the fail-closed rules are 1:1.
import { readOnlyGh } from '#core/approval/recenzent-signer.mjs';
import { vetoEligibility } from '#core/approval/veto-paths.mjs';
import { workflowVetoEligible } from '#core/approval/wf-veto.mjs';
import { reviewNeedsOpus } from '#core/approval/review-model.mjs';
import { classifyRisk, contentCandidates } from '#core/risk/risk.mjs';
import { classifyPr } from '#core/train/train.mjs';
import { resolveRealHead } from '#core/train/real-head.mjs';
import { parseRefs } from '#core/train/touches-scope.mjs';
import { loadContents, readerOf } from '#core/queue/gh-contents.mjs';
import { gateViaApi, loadGateContext } from '#core/queue/issue-gate-api.mjs';
import { rejectedReview, validatorConfig } from '#core/queue/issue-gate.mjs';
import { reviewProblems } from '#core/queue/night-claim.mjs';
import { loadWaitFacts } from '#core/queue/queue-collision.mjs';
import { gateWorthy, hasFreshReport, ignoredPr } from './dispatch-work.mjs';
import { loadSecondAnswer, projectSecond } from './dispatch-recenzent.mjs';
import { severalAis } from './accounts.mjs';
import { headChecks } from './head-facts.mjs';
import { isTeam, refsAuthors } from '#core/approval/team.mjs';
import { loadLabelFacts } from './label-step.mjs';
import { loadIdeas, loadOpenIssues, loadSnapshotTail } from './master-files.mjs';
import { zadavatelEnabled } from './dispatch-zadavatel.mjs';

const labelsOf = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
const WF_PREFIX = '.github/workflows/';
const PR_FILES_CAP = 3000; // /pulls/N/files returns <= 3000 items -> a longer list may hide a file outside the workflows
export const touchesWorkflow = (files) => (files ?? []).some((f) => String(f).startsWith(WF_PREFIX));

/**
 * Snapshot from GitHub (read only - the client is wrapped by readOnlyGh, a write throws). Any error except the captain runs = an exception (fail closed).
 * For risk B `pr.vetoPlanOk` = vetoEligibility('plan') over the files, title and risk reasons (VETO-B2-3), for a workflow PR workflowPlanOk (#1381); an exception = false.
 * `p` = { cfg, wq, train, riskCfg, runtimeSa, repair, releaseLabels, config, root, defaultBranch, actors, labelRules, now, stage, paths, entries, second (T255: settings of the second AI, null = off; missing = from `config`) }.
 */
export async function loadSnapshot(ghIn, p) {
  const { cfg, wq, train, riskCfg, runtimeSa, repair, releaseLabels, config, root, defaultBranch, actors = [], sessionBots = [], labelRules, now = new Date(), stage = '🟢', paths = [], entries = [], second = projectSecond(() => config) } = p;
  const gh = readOnlyGh(ghIn);
  const { issues, closedOrMerged } = await loadOpenIssues(gh, wq);
  const prs = [];
  for (const o of await gh.paginate('/pulls?state=open')) {
    const pr = { number: o.number, draft: Boolean(o.draft), title: o.title ?? '', body: o.body ?? '', labels: labelsOf(o), head: { sha: o.head?.sha, ref: o.head?.ref, repoFull: o.head?.repo?.full_name }, user: o.user?.login, assignees: (o.assignees ?? []).map((a) => a?.login).filter(Boolean), created_at: o.created_at, updated_at: o.updated_at };
    if (severalAis(cfg)) pr.severalAis = true; // T270 (#1618): for the readers of the snapshot without `cfg` (head-facts › needsChatFor)
    prs.push(pr);
    if (ignoredPr(pr, repair, cfg.repo)) continue;
    pr.comments = await gh.paginate(`/issues/${o.number}/comments`);
    // T8g: in a team (2+ actors) a chat-ok counts only from a reviewer who is not the author of the task (head-facts › chatOksForHead); unreadable = null = none counts.
    if (isTeam(config?.trust)) Object.assign(pr, { teamTrust: config.trust, issueAuthors: await refsAuthors(gh, pr.body) });
    // #1004: the real head behind the merge of the default branch (acceptShas, date X); an error / unclear = strict [H] with the date of H.
    const real = await resolveRealHead(gh, pr, { defaultBranch, headCommit: await gh.call('GET', `/commits/${pr.head.sha}`) });
    pr.headDate = real.date;
    pr.acceptShas = real.shas;
    const rawFiles = await gh.paginate(`/pulls/${o.number}/files`); // #1017: the patch only in memory (review-model), never into pr / ledger / state / payload
    pr.files = rawFiles.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean);
    await loadLabelFacts(gh, pr, { train, repair, entries, actors, rules: labelRules, queueCfg: wq, root }); // #1068: facts for the label step (an error = "no", the snapshot does not fail)
    const blocking = [train.labels.blocked, train.labels.ready, repair.labels.needsHuman].some((l) => pr.labels.includes(l));
    if (blocking) await loadWaitFacts(gh, pr, { riskFn: () => riskOf(gh, o, pr.files, riskCfg, train).then((r) => ({ level: r.level })), readyLabel: train.labels.ready }); // FRONTA-BEZ-KOLIZE-1
    if (parseRefs(pr.body).length > 0 && pr.labels.some((l) => [train.labels.blocked, repair.labels.needsHuman].includes(l))) {
      // PRICINY-2011 (2): since when the PR waits for a human (the label from /issues/N/events); an error = no time
      pr.blockedSince = await gh.paginate(`/issues/${o.number}/events`).then((ev) => ev.filter((e) => e.event === 'labeled' && [train.labels.blocked, repair.labels.needsHuman].includes(e.label?.name)).map((e) => e.created_at).sort().at(-1), () => undefined);
    }
    if (!pr.draft || blocking || parseRefs(pr.body).length === 0) continue;
    await loadSecondAnswer(gh, pr, { second, now, actors }); // T255 (#1574)
    // Reviewer: the REPORT from the issue (Refs) when the PR has no fresh one (newer than the real head, #1004); risk from the head content (an error = B); status review-sha for "waits for review-sha".
    if (!hasFreshReport(pr, repair.recenzent.reportMark, actors, sessionBots)) {
      pr.issueReports = [];
      for (const n of parseRefs(pr.body)) pr.issueReports.push(...await gh.paginate(`/issues/${n}/comments`));
    }
    pr.statuses = ((await gh.call('GET', `/commits/${pr.head.sha}/status`))?.statuses ?? []).map((s) => s.context);
    Object.assign(pr, await headChecks(gh, pr.head.sha)); // MODEL-USPORA-1 + #1925: the review does not stand on unfinished Docs Verify or PR tests
    const risk = await riskOf(gh, o, pr.files, riskCfg, train);
    Object.assign(pr, { risk: risk.level, riskReasons: risk.reasons });
    if (pr.risk === 'B') ({ opus: pr.reviewOpus, duvod: pr.reviewDuvod } = reviewNeedsOpus({ files: rawFiles }, cfg, wq));
    // POUCENI(#1381): a workflow PR is outside vetoPaths -> without workflowPlanOk the code of the B reviewer would never be issued (signing and veto dead). Test: dispatcher-wf-plan.test.mjs.
    if (pr.risk === 'B') try { pr.vetoPlanOk = touchesWorkflow(pr.files) ? workflowPlanOk(rawFiles, train) : vetoEligibility({ stage: 'plan', files: pr.files, title: pr.title, riskReasons: risk.reasons }, train, runtimeSa).ok === true; } catch { pr.vetoPlanOk = false; }
  }
  // The gate only after the PRs (#1003): only an issue that nothing else blocks (collision with an open PR, dependency, concurrency, stage).
  const gates = await loadGates(gh, issues, wq, { closedOrMerged, prs, now, stage, paths, releaseLabels, project: config.project, files: config.files, actors });
  const tail = await loadSnapshotTail(gh, { cfg, train, prs, ref: defaultBranch }); // recentPrs, captain, masterFiles (NEEDS-CHAT-EXISTS-1 #1593)
  const ideas = zadavatelEnabled(cfg) ? await loadIdeas(gh) : {}; // T10h (#281): only when the role is on
  return { now, repo: cfg.repo, issues, closedOrMerged, prs, ...tail, ...ideas, gates };
}

/**
 * The validator gate (#999) only for `prompt:pripraveno` without a valid review of the brief (saves the API): the master tree once per tick, then ~2 calls per issue.
 * #1003: only an issue nothing else blocks (gateWorthy), and not for a rejected review (the gate does not replace it). A context / issue read error = a gate problem (fail closed).
 */
export async function loadGates(gh, issues, wq, { closedOrMerged = new Set(), prs = [], now = new Date(), stage = '🟢', paths = [], releaseLabels, project, files, actors = [], loadContext = loadGateContext } = {}) {
  const gates = {};
  if (!validatorConfig(wq)) return gates;
  const snap = { issues, closedOrMerged, prs, now };
  const need = issues.filter((i) => labelsOf(i).includes(wq.labels.state.pripraveno) && reviewProblems(i, wq, actors).length > 0 && !rejectedReview(reviewProblems(i, wq, actors))
    && gateWorthy(i, snap, { wq, stage, paths, releaseLabels, actors }));
  if (need.length === 0) return gates;
  let ctx;
  try { ctx = await loadContext(gh, { project, files }); } catch (err) { ctx = err instanceof Error ? err : new Error(String(err)); }
  for (const i of need) gates[i.number] = await gateViaApi(gh, i, { cfg: wq, ctx });
  return gates;
}

/** VETO-WF-R2C (#1381): `riskB.workflowVeto === true` AND workflowVetoEligible over `/pulls/N/files` from the API; otherwise / a missing patch / an exception = false (fail closed). */
export function workflowPlanOk(rawFiles, train) {
  try {
    if (train?.riskB?.workflowVeto !== true || !Array.isArray(rawFiles) || rawFiles.length === 0 || rawFiles.length >= PR_FILES_CAP) return false;
    const patchByFile = Object.fromEntries(rawFiles.filter((f) => typeof f?.filename === 'string' && typeof f.patch === 'string').map((f) => [f.filename, f.patch]));
    return workflowVetoEligible({ files: rawFiles.map((f) => ({ filename: f?.filename, status: f?.status, previous_filename: f?.previous_filename })), patchByFile, tapFiles: train.riskB.workflowTapFiles })?.eligible === true;
  } catch { return false; }
}

/** Risk from the head content -> { level, reasons }; `[shared]` or an error = B without reasons (the veto plan is then false). POUCENI(#2021): classifyPr returns an object, compare `.kind`. */
export async function riskOf(gh, p, files, riskCfg, train) {
  try {
    if (classifyPr({ title: p.title ?? '', files }, train).kind === 'shared') return { level: 'B', reasons: [] };
    const cand = contentCandidates(files, riskCfg);
    const [h, b] = cand.length ? [await loadContents(gh, cand, p.head?.sha), await loadContents(gh, cand, p.base?.sha)] : [new Map(), new Map()];
    const r = classifyRisk(files, riskCfg, { readFile: readerOf(h), readBase: readerOf(b) });
    return { level: r.level, reasons: Array.isArray(r.reasons) ? r.reasons : [] };
  } catch { return { level: 'B', reasons: [] }; }
}
