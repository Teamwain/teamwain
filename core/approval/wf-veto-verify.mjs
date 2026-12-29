// Ported from <upstream> scripts/release/wf-veto-verify.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// wf-veto-verify.mjs — VETO-WF-R2B-ZAPOJENI (#1267): may a workflow PR be merged through veto instead of a human tap? Decision logic only (T2v2):
// the CLI (`--plan` / `--verify` / `--recheck`), `planVeto` (notice with /veto_N, waiting, workflow_dispatch) and `vetoNotice` are the captain's
// orchestration → T2c2b / adapter notify (T2f); see docs/rozhodnuti/T2v2-veto-workflow.md.
//
// `veto` only when ALL hold: riskB.workflowVeto === true, riskB.mode `veto`, PR open with head = S, workflowVetoEligible over the patches
// from the API (every changed file under .github/workflows/**, `tapFiles` = riskB.workflowTapFiles), valid reviewer signature on the EXACT head,
// now ≥ nb (vetoMin), no b-reject and no head event in the timeline since the signature. Anything unclear = `tap` (fail closed).
// #1441: no signature on the exact head → the signature of an earlier head S counts only across ≤ 3 clean merges of the default branch with the same
// +/- and context lines (wf-veto-carry.mjs); b-reject on S OR on the head = blocked. Only GET, at most +6 calls (PR commits, ≤ 3× statuses, branch, compare).

import { workflowVetoEligible } from './wf-veto.mjs';
import { fetchVetoInputs, vetoReady } from './b-veto.mjs';
import { PR_FILES_CAP } from '#core/risk/pr-risk.mjs';
import { checkSigned, rejectSeen, RECENZENT_CONTEXT } from './recenzent-sign.mjs';
import { vetoReason } from './b-approval-ok.mjs';
import { carryFrom, mergeHops } from './wf-veto-carry.mjs';
import { gateStampOk } from './workflows-approval.mjs';

export const SHA_RE = /^[0-9a-f]{40}$/;
/** Text that captain-report treats as quiet (notify.mjs › SHIP_QUIET_RE) — a merged / closed PR is not an error. */
export const CLOSED_REASON = 'PR už není otevřené';
const BRANCH_RE = /^[\w][\w./-]*$/;

const tap = (reason) => ({ decision: 'tap', reason });

/** `riskB.workflowVeto` is a switch: only the exact boolean `true` turns it on (missing, "true", 1 … = tap). */
export const workflowVetoOn = (cfg) => cfg?.riskB?.workflowVeto === true;

/** Recenzent context on the head other than success / pending (Recenzent turned the head down) — such a head never takes a carried signature. */
const recenzentFailed = (statuses) => !Array.isArray(statuses) || statuses.some((s) => s?.context === RECENZENT_CONTEXT && s?.state !== 'success' && s?.state !== 'pending');

/**
 * Pure decision over inputs read from the API. `files` = GET /pulls/N/files (all pages), `pull` = GET /pulls/N read AFTER the files.
 * `carry` (#1441) = `{ signedSha, signedStatuses }` after `carryFrom` said ok: the signature is checked on `signedSha`, the owner's veto on both.
 * @returns {{ decision: 'veto'|'wait'|'blocked'|'tap', reason: string, nb?: number, carriedFrom?: string }}
 */
export function decideWorkflowVeto({ cfg, n, sha, repo, pull, files, statuses, events, now, carry } = {}) {
  try {
    if (!workflowVetoOn(cfg)) return tap('riskB.workflowVeto vypnuto');
    if (!Number.isSafeInteger(n) || n <= 0 || !SHA_RE.test(sha ?? '')) return tap('neplatné číslo PR nebo SHA');
    if (pull?.state !== 'open') return tap(CLOSED_REASON);
    if (pull?.head?.sha !== sha) return tap(`hlavička PR se změnila (${sha.slice(0, 8)} → ${String(pull?.head?.sha ?? '?').slice(0, 8)})`);
    if (!Array.isArray(files) || files.length === 0 || files.length >= PR_FILES_CAP) return tap('seznam souborů PR chybí nebo je neúplný');
    const el = workflowVetoEligible(eligibilityInput(files, cfg));
    if (!el.eligible) return tap(`nejde vetem: ${String(el.reasons[0] ?? '?').slice(0, 160)}`);
    if (carry) {
      // POUCENI(#1441): veto vlastníka (b-reject / Zamítnout) platí na S i na hlavě — zápis /veto_N mohl dopadnout na kteroukoli z nich.
      if (rejectSeen(statuses) || vetoReason(statuses)) return { decision: 'blocked', reason: 'vlastník dal veto (/veto nebo Zamítnout) — nesloučí se' };
      if (recenzentFailed(statuses)) return tap('Recenzent B hlavu odmítl (failure / error)');
      const s = carry.signedSha;
      if (!SHA_RE.test(s ?? '') || s === sha) return tap('neplatná podepsaná SHA');
      const c = vetoReady({ statuses: carry.signedStatuses, events, repo, n, sha: s, cfg, now });
      if (c.ok) return { decision: 'veto', nb: c.nb, carriedFrom: s, reason: `veto: podpis z ${s.slice(0, 8)} přenesen přes čisté dorovnání` };
      if (c.block === 'veto') return { decision: 'blocked', reason: 'vlastník dal veto (/veto nebo Zamítnout) — nesloučí se' };
      if (c.wait) return { decision: 'wait', nb: c.nb, carriedFrom: s, reason: c.reason };
      return tap(`přenos z ${s.slice(0, 8)}: ${c.reason}`);
    }
    const r = vetoReady({ statuses, events, repo, n, sha, cfg, now });
    if (r.ok) return { decision: 'veto', nb: r.nb, reason: 'veto: podpis Recenzenta B na hlavě, lhůta uplynula, bez veta' };
    if (r.block === 'veto') return { decision: 'blocked', reason: 'vlastník dal veto (/veto nebo Zamítnout) — nesloučí se' };
    if (r.wait) return { decision: 'wait', nb: r.nb, reason: r.reason };
    return tap(r.reason);
  } catch (err) {
    return tap(`rozhodnutí selhalo: ${String(err?.message ?? err).slice(0, 120)} (fail closed)`);
  }
}

/** Reads PR, files, statuses and timeline (head checked again after the files) and decides. Read error = `tap`. */
export async function gatherDecision(gh, { n, sha, cfg, defaultBranch, now = () => new Date() }) {
  try {
    if (!workflowVetoOn(cfg)) return tap('riskB.workflowVeto vypnuto');
    const first = await gh.call('GET', `/pulls/${n}`);
    if (first?.state !== 'open' || first?.head?.sha !== sha) return decideWorkflowVeto({ cfg, n, sha, repo: gh.repo, pull: first, now: now() });
    const files = await gh.paginate(`/pulls/${n}/files`, { strict: true });
    const { statuses, events } = await fetchVetoInputs(gh, { n, sha });
    const pull = await gh.call('GET', `/pulls/${n}`);
    const args = { cfg, n, sha, repo: gh.repo, pull, files, statuses, events };
    const d = decideWorkflowVeto({ ...args, now: now() });
    if (d.decision !== 'tap' || pull?.state !== 'open' || pull?.head?.sha !== sha || recenzentFailed(statuses)) return { ...d, statuses };
    if (signedOnHead({ statuses, cfg, repo: gh.repo, n, sha, now: now() })) return { ...d, statuses };
    if (!workflowVetoEligible(eligibilityInput(files, cfg)).eligible) return { ...d, statuses };
    const carry = await readCarry(gh, { n, sha, files, cfg, defaultBranch, now });
    if (!carry.ok) return { ...d, reason: `${d.reason}; přenos podpisu: ${carry.reason}`, statuses };
    return { ...decideWorkflowVeto({ ...args, now: now(), carry }), statuses: carry.signedStatuses };
  } catch (err) {
    return tap(`čtení z GitHubu selhalo: ${String(err?.message ?? err).slice(0, 120)} (fail closed)`);
  }
}

function eligibilityInput(files, cfg) {
  const tapFiles = cfg?.riskB?.workflowTapFiles;
  const patchByFile = {};
  for (const f of files ?? []) if (typeof f?.filename === 'string' && typeof f.patch === 'string') patchByFile[f.filename] = f.patch;
  return { files: (files ?? []).map((f) => ({ filename: f?.filename, status: f?.status, previous_filename: f?.previous_filename })), patchByFile, tapFiles };
}

/** List limits of the single-call reads below: a full page may be incomplete → no carry (fail closed). */
const PAGE = 100;
const COMPARE_FILES_CAP = 300;

/**
 * #1441: read what `carryFrom` needs, GET only, at most 6 calls: PR commits (1) → statuses of the candidates nearest first until one carries
 * a valid signature or the owner's veto (≤ 3) → default branch history (1) → files of S via compare (1). Read error = exception (caller: tap).
 * @returns {{ ok: boolean, reason: string, signedSha?: string, signedStatuses?: object[] }}
 */
export async function readCarry(gh, { n, sha, files, cfg, defaultBranch, now }) {
  // Port: `defaultBranch` (config.project.defaultBranch) replaces the hard-coded `master`; missing / invalid = no carry (fail closed).
  if (typeof defaultBranch !== 'string' || !BRANCH_RE.test(defaultBranch) || defaultBranch.includes('..')) return { ok: false, reason: 'chybí platný defaultBranch' };
  const commits = await gh.call('GET', `/pulls/${n}/commits?per_page=${PAGE}`);
  if (!Array.isArray(commits) || commits.length >= PAGE) return { ok: false, reason: 'výpis commitů PR chybí nebo je neúplný' };
  const hops = mergeHops(sha, commits);
  if (hops.length === 0) return { ok: false, reason: 'hlava nevznikla dorovnáním (žádný merge commit)' };
  let found = null;
  for (let i = 0; i < hops.length && !found; i++) {
    const cand = hops[i].parents[0];
    const st = await gh.paginate(`/commits/${cand}/statuses`, { strict: true });
    if (rejectSeen(st) || vetoReason(st) || signedOnHead({ statuses: st, cfg, repo: gh.repo, n, sha: cand, now: now() })) found = { signedSha: cand, signedStatuses: st, chain: hops.slice(0, i + 1) };
  }
  if (!found) return { ok: false, reason: `podpis Recenzenta B není ani na ${hops.length} předchozí hlavě / hlavách` };
  const master = await gh.call('GET', `/commits?sha=${defaultBranch}&per_page=${PAGE}`);
  if (!Array.isArray(master) || master.length === 0) return { ok: false, reason: 'historie výchozí větve chybí' };
  const masterAncestors = new Set(master.map((c) => c?.sha).filter((s) => typeof s === 'string'));
  const cmp = await gh.call('GET', `/compare/${defaultBranch}...${found.signedSha}`);
  const filesSigned = cmp?.files;
  if (!Array.isArray(filesSigned) || filesSigned.length >= COMPARE_FILES_CAP) return { ok: false, reason: 'soubory podepsané hlavy chybí nebo jsou neúplné' };
  const c = carryFrom({ head: sha, signedSha: found.signedSha, chain: found.chain, masterAncestors, filesNow: files, filesSigned });
  return c.ok ? { ok: true, reason: c.reason, signedSha: found.signedSha, signedStatuses: found.signedStatuses } : { ok: false, reason: c.reason };
}

/**
 * VETO-JADRO-ZUZENI-R2 (#1373): did the reviewer daemon already announce this head? The daemon signs only AFTER its /veto_N message
 * was accepted by the notify channel (POUCENI(#1007)), so a valid `veto` signature on the EXACT head = notice sent.
 * Anything unreadable / signature on another head / no signature = false (the captain sends the notice: two notices beat none).
 */
export function signedOnHead({ statuses, cfg, repo, n, sha, now }) {
  try {
    return checkSigned(statuses, { repo, n, sha, now, publicKey: cfg?.riskB?.recenzent?.publicKey, maxAgeDays: cfg?.riskB?.recenzent?.maxAgeDays, vetoMin: cfg?.riskB?.vetoMin }).ok === true;
  } catch {
    return false;
  }
}

/**
 * verify / merge_r*: environment + gate stamp + decision `veto`. Recheck (merge job) = decision only.
 * Port: the environment check (upstream workflows-path.mjs › checkEnvironment, the captain's) is an injected `checkEnvironment(gh)` → `{ ok, reason }`;
 * missing, throwing or returning anything but `{ ok: true }` = `ok: false` (fail closed). `defaultBranch` = config.project.defaultBranch (signature carry).
 */
export async function verifyVeto(gh, { n, sha, cfg, recheck = false, checkEnvironment, defaultBranch, now = () => new Date() }) {
  if (!recheck) {
    if (typeof checkEnvironment !== 'function') return { ok: false, reason: 'kontrola prostředí (checkEnvironment) chybí' };
    let env;
    try { env = await checkEnvironment(gh); } catch (err) { return { ok: false, reason: `kontrola prostředí selhala: ${String(err?.message ?? err).slice(0, 120)}` }; }
    if (env?.ok !== true) return { ok: false, reason: String(env?.reason ?? 'prostředí neověřeno') };
  }
  const d = await gatherDecision(gh, { n, sha, cfg, defaultBranch, now });
  if (d.decision !== 'veto') return { ok: false, quiet: d.reason === CLOSED_REASON, reason: d.reason };
  if (!recheck) {
    const stamp = await gateStampOk(gh, sha);
    if (!stamp.ok) return { ok: false, reason: `razítko brány pro ${sha.slice(0, 8)} chybí (${stamp.reason})` };
  }
  return { ok: true, reason: d.reason };
}
