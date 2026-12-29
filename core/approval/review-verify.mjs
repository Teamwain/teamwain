// Ported from <upstream> scripts/release/lib/review-verify.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/release/lib/review-verify.mjs — SHIP-SHA-1: rozhodnutí jobu `verify` pro JEDNO PR (volá ho captain-review.mjs ve smyčce přes PR).
//
// Výsledek (nic tu nepíše na GitHub, vedlejší efekty dělá volající):
//   { kind: 'skip',   reason }                        PR už není k sloučení (zavřené, fork, základ není master, štítek dolů) → tiše přeskočit,
//                                                     NIKDY ne „projde“: kdo štítek vrátí mezi verify a prepare, nesmí kontrolu obejít (#625 bod 1),
//   { kind: 'reject', rejectKind, reason, sha, title } hlava není zrevidované SHA ani od něj odvozená / záznam review chybí → štítek dolů,
//   { kind: 'defer',  reason, sha, risk }             riziko nad ověřeným SHA se liší od plánu, nebo čeká na schválení B → štítek zůstává,
//   { kind: 'accept', sha, by, via, steps, reviewed, risk, tapped, vetoed? } (tapped = riziko B odklepnuté klepnutím, SHIP-B-1;
//                                                     vetoed = { t, nb } přijato vetem B2 bez klepnutí, VETO-B2-4 #1009)
// Výjimka (síť, API) probublá k volajícímu: PR se v tomto běhu jen přeskočí a štítek zůstane (#625 bod 6).

import { verifyReview, baseRef } from './review-record.mjs';
import { computePrRisk, riskGate } from '#core/risk/pr-risk.mjs';
import { approvedChain, chainVetoReason } from './b-approval.mjs';
import { makeVetoOk } from './b-veto.mjs';

// SHIP-B-1: `tapOk(n, chain)` (volitelné; chain = hlava + předci přes čisté merge masteru) → true, když některý prvek nese success status release-train/b-approval
// s platným otiskem a žádný prvek nemá veto (`bApprovalChainOk`, core/approval/b-approval-ok.mjs).
// Bez něj (nebo když vrátí false) PR s rizikem B při `riskB.requireTap` čeká na klepnutí; výjimka (síť) probublá jako u ostatních kontrol.
// VETO-B2-4 (#1009): `vetoOk(n, sha, risk, pull)` (volitelné) → { t, nb } | null. Rozhraní pro T2v (podpis Recenzenta B, ověřovatel se vkládá): volá se jen při `requireTap`,
// riziku B, BEZ platného klepnutí, jen pro OVĚŘENOU hlavu `v.sha` a jen bez veta (b-reject / Zamítnout) v celém `approvedChain`; klepnutí má přednost.
// Bez `vetoOk` (ověřovatel není nainstalovaný) se podpis nikdy nepřijme = zamítnutí, fail closed. Bez něj = dnešní výsledek.
// T2v1: without an explicit `vetoOk`, the verifier of the Reviewer B signature (`makeVetoOk`, core/approval/b-veto.mjs) is installed when the caller passes `runtimeSa`
// (project data, files.runtimeSa); it exists only for `riskB.mode === 'veto'` with a valid `riskB.recenzent.publicKey`, otherwise nothing changes (T2r2 behaviour:
// no verifier = signature never accepted). An explicit `vetoOk` function always wins; a non-function value is ignored as before.
// `defaultBranch` = config.project.defaultBranch (PR must target it; the review clone compares against refs/remotes/origin/<defaultBranch>).
export async function reviewPr(args, n) {
  const { gh, git, cfg, defaultBranch, key, planRisk = {}, riskConfig, computeRisk = computePrRisk, fetchObjects, tapOk, vetoOk: vetoOkIn, runtimeSa, now, allowlist, stavPaths } = args;
  if (!defaultBranch) throw new Error('reviewPr: defaultBranch (config.project.defaultBranch) is required');
  const base = baseRef(defaultBranch);
  // Port fix (review PR #62): an explicit `vetoOk` key (null/false/undefined) switches veto OFF, like upstream captain-review passes `undefined`
  // on the workflows path; the verifier is auto-installed only when the key is absent AND both `runtimeSa` and `riskConfig` are given
  // (no hidden project-root read of risk.json).
  const autoVeto = !Object.hasOwn(args, 'vetoOk') && runtimeSa && riskConfig;
  const vetoOk = typeof vetoOkIn === 'function' ? vetoOkIn : (autoVeto ? makeVetoOk({ gh, cfg, runtimeSa, riskConfig, defaultBranch, ...(typeof now === 'function' ? { now } : {}) }) : undefined);
  const pull = await gh.call('GET', `/pulls/${n}`);
  if (pull.state !== 'open') return { kind: 'skip', reason: 'PR už není otevřené' };
  if (pull.head.repo?.full_name !== gh.repo) return { kind: 'skip', reason: 'PR z forku' };
  if (pull.base.ref !== defaultBranch) return { kind: 'skip', reason: `základ není ${defaultBranch} (${pull.base.ref})` };
  if (!pull.labels.some((l) => l.name === cfg.labels.ready)) return { kind: 'skip', reason: `štítek ${cfg.labels.ready} byl mezitím sundán` };

  const v = await verifyReview(gh, git, { n, pull, key, trust: cfg.trust, base, allowlist, stavPaths, fetchObjects });
  const chainOf = (sha) => approvedChain(git, sha, { base, allowlist, stavPaths });
  if (!v.ok) return { kind: 'reject', rejectKind: v.kind, reason: v.reason, sha: v.sha, title: pull.title };

  // Riziko znovu, nad OVĚŘENÝM SHA (pull.head.sha == v.sha): plán počítal nad hlavou, která se mezitím mohla změnit (#625 bod 3).
  const risk = await computeRisk(gh, pull, { riskConfig });
  // Klepnutí platí i pro hlavu odvozenou od odklepnuté čistým merge masteru (po update-branch kapitána, který se v tom běhu nedokončil).
  let tapApproved = false;
  if (cfg.riskB?.requireTap === true && risk?.level !== 'A' && typeof tapOk === 'function') {
    // VETO-B2-1 (#1013): the whole chain at once — a veto (b-reject / Zamítnout) on any element incl. the head overrides an ancestor's approval.
    tapApproved = await tapOk(n, chainOf(v.sha)) === true;
  }
  let vetoed = null;
  if (cfg.riskB?.requireTap === true && risk?.level !== 'A' && !tapApproved && typeof vetoOk === 'function' && pull.head.sha === v.sha
    && !(await chainVetoReason(gh, chainOf(v.sha)))) {
    const r = await vetoOk(n, v.sha, risk, pull);
    if (r && Number.isSafeInteger(r.t) && Number.isSafeInteger(r.nb)) vetoed = { t: r.t, nb: r.nb };
  }
  const gate = riskGate({ risk, planRisk: planRisk?.[n], requireTap: cfg.riskB?.requireTap, tapApproved: tapApproved || vetoed !== null });
  if (!gate.ok) return { kind: 'defer', reason: gate.reason, sha: v.sha, risk };
  return { kind: 'accept', sha: v.sha, by: v.by, via: v.via, steps: v.steps, reviewed: v.reviewed, risk, tapped: tapApproved, ...(vetoed ? { vetoed } : {}) };
}
