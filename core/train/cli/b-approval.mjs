// Ported from <upstream> scripts/release/captain-b-approval.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// SHIP-B-1: one tap on a list of PRs with risk B (release-train docs § 2.4d). Code from the PR is NOT run (GitHub API, a clone without a work tree and the adapters only). The HMAC key is a secret of the workflows environment.
//   --request  b_request (slots `riskB.tapSlots` and a live manual run): PRs from the plan output `riskb` pass the same check as job verify (review bound to the SHA, trusted actor, risk recomputed over the head),
//              get a pending status and ONE request goes through `approve.deliver`; skipped PRs are reported through `notify`. Env: GH_TOKEN, RELEASE_APPROVAL_HMAC_KEY, PLAN_RISKB (JSON array), PLAN_RISK (JSON).
//   --tap      the tap workflow (the channel starts it after a tap): verifies AGAIN and writes success / failure; only an actor from trust.actors. Inputs (action, prs, run, nonce) come from the event
//              file ($GITHUB_EVENT_PATH), never from a step `env:` (SHIP-B-2).
// Port wiring: allowlist + stavPaths into reviewPr / tapStillValid / chainVeto, `defaultBranch`, risk / runtimeSa data from the default branch, delivery ONLY through the `approve` adapter,
// messages ONLY through `notify`. Deferred (docs/rozhodnuti/T2c2b2-kapitan-cli.md): TAP-STITEK-1 label wait (`labelWaitPrs`, rules of the work queue) — no PR gets a label from a tap here.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readDispatchInputs } from '#core/train/dispatch-inputs.mjs';
import { makeGit, authEnv } from '#core/merge/conflict-resolve.mjs';
import { gitRemote } from '#core/github/host.mjs';
import { reviewPr } from '#core/approval/review-verify.mjs';
import { baseRef } from '#core/approval/review-record.mjs';
import { fetchObjects } from '#core/github/review-clone.mjs';
import { checkEnvironment } from '#core/train/workflows-path.mjs';
import { B_MAX_PRS, B_KEY_NAME, requestApprovals, parseTapInputs, applyTap, reviewVerdict, whatChanges, tapActor } from '#core/approval/b-approval.mjs';
import { needsRequest, isManualRun, skippedMessage, tapStillValid, chainVeto } from '#core/approval/b-approval-pending.mjs';
import { tapMessage } from '#core/messages/b-tap.mjs';
import { parseArgs, outputsTo, summaryTo, runUrlOf, parseJson, clientOf, loadNotify, loadApprove, makeNotify, announceSettled } from './common.mjs';
import { loadTrainContext } from './context.mjs';

/** Lowest PR numbers one request carries (≤ B_MAX_PRS); the channel may take fewer (`sent: false`), the rest gets a request next time. */
export const fitPrs = (prs) => [...new Set(prs.map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b).slice(0, B_MAX_PRS);

async function request({ env, deps, ctx, gh, key, notify, approve, summary }) {
  const { cfg, defaultBranch, allowlist, stavPaths } = ctx;
  const manual = isManualRun(env.GITHUB_EVENT_NAME, readDispatchInputs(env.GITHUB_EVENT_PATH ?? ''));
  // A listing that cannot be read whole = empty (the request is missing → rather one more message than a PR without a request).
  const statusesOf = async (sha) => { try { return await gh.paginate(`/commits/${sha}/statuses`, { strict: true }); } catch { return []; } };
  const candidates = parseJson(env.PLAN_RISKB, []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!candidates.length) { console.log('Žádné PR s rizikem B nečeká na klepnutí.'); return 0; }
  if (!key || key.length < 32) { console.log(`::notice::žádost o klepnutí se neposílá — v environmentu ${ctx.names.environment} chybí secret ${ctx.names.hmacSecret}`); return 0; }
  const e = await checkEnvironment(gh, { names: ctx.names, defaultBranch });
  if (!e.ok) { console.log(`::notice::žádost o klepnutí se neposílá — ${e.reason}`); return 0; }
  const noGate = { ...cfg, riskB: { ...cfg.riskB, requireTap: false } };
  const planRisk = parseJson(env.PLAN_RISK, {});
  const base = baseRef(defaultBranch);
  const dir = deps.git ? null : mkdtempSync(join(env.RUNNER_TEMP ?? tmpdir(), 'captain-b-'));
  const items = [];
  const skipped = [];
  const skip = (n, reason) => { skipped.push({ n, reason }); console.log(`#${n}: do žádosti nejde — ${reason}`); };
  try {
    let git = deps.git;
    if (!git) {
      git = makeGit(dir, authEnv(env.GH_TOKEN));
      git(['init', '-q']);
      git(['remote', 'add', 'origin', gitRemote(gh.repo)]);
      git(['fetch', '-q', '--no-tags', '--filter=blob:none', 'origin', `+refs/heads/${defaultBranch}:refs/remotes/origin/${defaultBranch}`]);
    }
    for (const n of candidates) {
      try {
        // Same check as job verify, without the B gate: review bound to the SHA, trusted actor, risk over the head must stay B. `vetoOk: undefined` = no veto verifier here.
        const o = await (deps.reviewPr ?? reviewPr)({ gh, git, cfg: noGate, defaultBranch, key, planRisk, riskConfig: ctx.riskConfig, allowlist, stavPaths, fetchObjects: (deps.fetchObjects ?? fetchObjects)(git, n), vetoOk: undefined }, n);
        if (o.kind !== 'accept') { skip(n, o.reason); continue; }
        if (o.risk.level === 'A') { skip(n, 'riziko je A'); continue; }
        // VETO-B2-1 (#1013): a veto (b-reject / Reject) on the head or in the chain → no request.
        const veto = await (deps.chainVeto ?? chainVeto)({ gh, git, sha: o.sha, base, allowlist, stavPaths });
        if (veto) { skip(n, `${veto} na hlavě nebo v řetězu, žádost se neposílá`); continue; }
        // B-TAP-FIX-2: when the tap is still valid (derived through a clean merge of the default branch) no request is needed.
        if (await (deps.tapStillValid ?? tapStillValid)({ gh, git, key, n, sha: o.sha, base, allowlist, stavPaths })) { skip(n, 'klepnutí platí (i odvozeně přes čistý merge výchozí větve), PR půjde do slotu'); continue; }
        // SHIP-B-SLOTY-1 (no spam): a PR with a valid waiting request is not put into a new message; a manual run sends it again.
        if (!needsRequest(manual ? [] : await statusesOf(o.sha), { manual })) { skip(n, 'platná žádost už čeká na klepnutí, do nové zprávy nejde'); continue; }
        const comments = await gh.paginate(`/issues/${n}/comments`);
        items.push({ n, sha: o.sha, what: whatChanges(o.risk.reasons), verdict: reviewVerdict(comments, o.sha, cfg.trust) });
      } catch (err) {
        skipped.push({ n, reason: `kontrola pro žádost selhala, PR přijde příště (${String(err.message).slice(0, 100)})` });
        console.log(`::warning::#${n}: kontrola pro žádost selhala, PR přijde příště (${String(err.message).slice(0, 160)})`);
      }
    }
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
  const reportSkipped = async () => {
    if (!skipped.length) return;
    const text = skippedMessage(skipped, { manual });
    if (text) await notify(text, { level: 'info' });
    else summary(`### Nenabídnuto k klepnutí (riziko B)\n${skipped.map((s) => `- #${s.n}: ${s.reason}`).join('\n')}`);
  };
  if (!items.length) { console.log('Žádné PR s rizikem B nepotřebuje novou žádost (vazba review, riziko, nebo už čeká platná žádost).'); await reportSkipped(); return 0; }
  const fit = new Set(fitPrs(items.map((i) => i.n)));
  const chosen = items.filter((i) => fit.has(i.n)).sort((a, b) => a.n - b.n);
  const more = items.length - chosen.length;
  const runUrl = runUrlOf(env);
  const r = await requestApprovals(gh, chosen, { key, runId: env.GITHUB_RUN_ID, runUrl, repo: gh.repo, more, deliver: (req) => approve.deliver(req) });
  for (const n of r.changed) skipped.push({ n, reason: 'hlava se mezitím změnila' });
  if (r.status !== 'sent') for (const n of chosen.map((i) => i.n).filter((x) => !r.changed.includes(x))) skipped.push({ n, reason: `žádost neodeslána (${r.status})` });
  for (const i of items) if (!fit.has(i.n)) skipped.push({ n: i.n, reason: 'nevešlo se do zprávy (strop), přijde příště' });
  const line = r.status === 'sent' ? `žádost odeslána: ${r.prs.map((n) => `#${n}`).join(', ')}${more ? ` (+${more} příště, strop ${B_MAX_PRS})` : ''}${r.changed.length ? `; vypadlo (nová hlava): ${r.changed.map((n) => `#${n}`).join(', ')}` : ''}` : `žádost neodeslána (${r.status}): ${r.reason ?? ''}`;
  console.log(line);
  summary(`### Žádost o klepnutí (riziko B)\n${line}`);
  await reportSkipped();
  outputsTo(env)({ result: JSON.stringify({ status: r.status, prs: r.prs }) });
  return 0;
}

async function tap({ env, deps, ctx, gh, key, notify, summary }) {
  const { cfg, defaultBranch } = ctx;
  const inputs = readDispatchInputs(env.GITHUB_EVENT_PATH ?? '');
  const nonce = inputs.nonce ?? '';
  if (nonce) console.log(`::add-mask::${nonce}`);
  const input = parseTapInputs({ action: inputs.action, prs: inputs.prs, run: inputs.run, nonce });
  if (!input) { console.error('Neplatné vstupy klepnutí (action, prs, run, nonce) v souboru události.'); return 2; }
  // The actor of the tap = GITHUB_ACTOR (and GITHUB_TRIGGERING_ACTOR) from trust.actors; anyone else = nothing is written.
  const actor = tapActor(env, cfg.trust);
  if (!actor) { console.log('Klepnutí se nepoužilo — běh nespustil aktér z trust.actors.'); return 1; }
  const e = await checkEnvironment(gh, { names: ctx.names, defaultBranch });
  if (!e.ok || !key || key.length < 32) { console.log(`Klepnutí se nepoužilo — ${e.ok ? `chybí secret ${ctx.names.hmacSecret}` : e.reason}`); return 1; }
  const tapWorkflowFile = ctx.names.tapWorkflow;
  // A run of the tap workflow that already handled this request (run title `r=<run> `) makes the request settled even if someone rewrote an old pending status.
  const usedBefore = async (run) => {
    const runs = await gh.call('GET', `/actions/workflows/${encodeURIComponent(tapWorkflowFile)}/runs?event=workflow_dispatch&per_page=100`);
    return (runs?.workflow_runs ?? []).some((r) => String(r.id) !== String(env.GITHUB_RUN_ID) && String(r.display_title ?? '').includes(` r=${run} `));
  };
  const runUrl = runUrlOf(env);
  const r = await applyTap(gh, cfg, { ...input, key, runUrl, usedBefore, actor });
  // The second tap finds the status settled: writes nothing and does not bother the approver (log and run summary only).
  const noisy = r.dropped.filter((d) => !/^už vyřízeno/.test(d.reason));
  const text = tapMessage({ action: input.action, done: r.done, labeled: r.labeled, dropped: noisy });
  console.log(`klepnutí ${input.action}: hotovo ${r.done.map((n) => `#${n}`).join(', ') || '—'}; štítek ${r.labeled.map((n) => `#${n}`).join(', ') || '—'}; vypadlo ${r.dropped.map((d) => `#${d.n} (${d.reason})`).join(', ') || '—'}`);
  summary(`### Klepnutí (riziko B, ${input.action})\n${text}`);
  // POUCENI(#1538): the tap confirmation is the answer to the approver — it must never be dropped.
  if (r.done.length || noisy.length) await notify(text, { detail: runUrl, level: 'info' });
  outputsTo(env)({ approved: String(input.action === 'approve' && r.done.length > 0) });
  // A refused tap also ends with 0, but its request still waits on GitHub: only a written result settles it. One code belongs to the whole request, so one written PR is enough (the code cannot be used again: `usedBefore`).
  if (r.done.length) await announceSettled({ kind: 'b', nonce, ctx, env, deps });
  return 0;
}

export async function main({ argv, env, deps = {} }) {
  const { flag } = parseArgs(argv);
  if (!flag('--request') && !flag('--tap')) { console.error('Použití: captain-b-approval.mjs --request | --tap'); return 2; }
  // POUCENI(#616): the key leaves the environment before git runs (PR objects are data, not code, but the key must not be within their reach).
  const key = env[B_KEY_NAME] ?? '';
  delete env[B_KEY_NAME];
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef });
  const notify = makeNotify(await loadNotify(ctx.project, deps));
  const summary = summaryTo(env);
  if (flag('--request')) return request({ env, deps, ctx, gh, key, notify, approve: await loadApprove(ctx.project, deps), summary });
  return tap({ env, deps, ctx, gh, key, notify, summary });
}
