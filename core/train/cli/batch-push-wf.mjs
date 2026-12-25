// Ported from <upstream> scripts/release/batch-push-wf.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — job `push_wf` (#1262).
//   CAPTAIN_WORKFLOWS_TOKEN=… GITHUB_REPOSITORY=… MANIFEST='{…}' BUNDLE=<file> RUN=<run_id> node core/train/bin/batch-push-wf.mjs
// A batch with a PR whose default branch brought a workflow (`needsWf`) cannot be pushed with `github.token` (no `workflows` right). Job `prepare` stores a `git bundle`;
// this command (environment of the workflows token, checkout of the default branch only) VERIFIES the bundle and pushes exactly `+<tip>:refs/heads/release/batch-<RUN>`.
// Nothing else: no PR checkout, no generators, no npm, no PR code. The bundle is untrusted input; any mismatch = exit 1 (fail closed).
// Verified: bundle verify, a single head refs/heads/batch, the fetched commit == manifest.tip, base == origin/<default branch>, the first-parent chain base..tip == the manifest commits in order, branch == release/batch-<RUN>.
// Port: `defaultBranch` from the configuration instead of master; the manifest shape is validated BEFORE anything is fetched.
import { validateManifest } from '#core/train/batch-manifest.mjs';
import { makeGit, authEnv } from '#core/merge/conflict-resolve.mjs';
import { clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { readManifest } from './batch-common.mjs';

const SHA_RE = /^[0-9a-f]{40}$/;
export const BATCH_REF = 'refs/heads/batch';
const LOCAL_TIP = 'refs/batch/tip';
const BRANCH_RE = /^release\/batch-[\w.-]+$/; // jako batch-manifest.mjs (validateManifest)

const fail = (reason) => ({ ok: false, reason });

/**
 * @param git       makeGit(...) nad klonem masteru (fetch-depth 0); v testech falešný git
 * @param manifest  manifest dávky z jobu prepare
 * @param bundle    cesta k souboru bundle z artefaktu
 * @param run       GITHUB_RUN_ID (větev musí být release/batch-<run>)
 * @param token     CAPTAIN_WORKFLOWS_TOKEN (jen kontrola přítomnosti; git ho má v env z authEnv)
 * @returns { ok: true, refspec } | { ok: false, reason }
 */
export function pushWf({ git, manifest, bundle, run, token, defaultBranch }) {
  if (typeof defaultBranch !== 'string' || !defaultBranch) return fail('chybí výchozí větev projektu (fail closed)');
  if (!token) return fail('chybí CAPTAIN_WORKFLOWS_TOKEN (secret environmentu captain-workflows) — dávka s needsWf nejde pushnout');
  const v = validateManifest(manifest);
  if (!v.ok) return fail(`manifest neplatný: ${v.problems.join('; ')}`);
  const branch = `release/batch-${run}`;
  if (!run || !BRANCH_RE.test(branch) || manifest.branch !== branch) return fail(`větev manifestu ${manifest.branch} není ${branch}`);
  if (!bundle) return fail('chybí soubor bundle');

  // Předpoklady bundlu: base (master) a hlavy PR z manifestu. Fetch dat je bezpečný (nic se nespouští, nic se necheckoutuje).
  const heads = [...new Set(manifest.entries.map((e) => e.head))];
  if (git(['fetch', '-q', '--no-tags', 'origin', ...heads], { allowFail: true }).code !== 0) return fail('hlavy PR z manifestu nejde načíst (mezitím force push?)');
  const master = git(['rev-parse', '--verify', '-q', `refs/remotes/origin/${defaultBranch}^{commit}`], { allowFail: true }).stdout.trim();
  if (master !== manifest.base) return fail(`master ${master.slice(0, 8) || '?'} (výchozí větev) není base dávky ${manifest.base.slice(0, 8)} (master se pohnul)`);

  if (git(['bundle', 'verify', '-q', bundle], { allowFail: true }).code !== 0) return fail('git bundle verify selhal');
  const refs = git(['bundle', 'list-heads', bundle], { allowFail: true }).stdout.split('\n').filter(Boolean).map((l) => l.split(' ')[1]);
  if (refs.length !== 1 || refs[0] !== BATCH_REF) return fail(`bundle musí mít jedinou hlavu ${BATCH_REF} (má: ${refs.join(', ') || 'nic'})`);
  if (git(['fetch', '-q', '--no-tags', bundle, `+${BATCH_REF}:${LOCAL_TIP}`], { allowFail: true }).code !== 0) return fail('fetch z bundlu selhal');

  const tip = git(['rev-parse', '--verify', '-q', `${LOCAL_TIP}^{commit}`], { allowFail: true }).stdout.trim();
  if (!SHA_RE.test(tip) || tip !== manifest.tip) return fail(`commit v bundlu ${tip.slice(0, 8) || '?'} není tip manifestu ${manifest.tip.slice(0, 8)}`);
  if (git(['merge-base', '--is-ancestor', manifest.base, tip], { allowFail: true }).code !== 0) return fail(`tip ${tip.slice(0, 8)} není potomkem base ${manifest.base.slice(0, 8)}`);
  const chain = git(['rev-list', '--first-parent', '--reverse', `${manifest.base}..${tip}`], { allowFail: true }).stdout.split('\n').filter(Boolean);
  const want = manifest.entries.map((e) => e.commit);
  if (chain.join(',') !== want.join(',')) return fail(`řetěz prvních rodičů base..tip (${chain.length}) nesedí s položkami manifestu (${want.length})`);

  const refspec = `+${tip}:refs/heads/${branch}`;
  const push = git(['push', '-q', 'origin', refspec], { allowFail: true });
  if (push.code !== 0) return fail(`push větve dávky odmítnut: ${(push.stderr + push.stdout).trim().split('\n').slice(-2).join(' ').slice(0, 200)}`);
  return { ok: true, refspec };
}


export async function main({ env, deps = {} }) {
  const token = env.CAPTAIN_WORKFLOWS_TOKEN;
  let ctx;
  try { ctx = await loadTrainContext({ gh: clientOf(deps, env), env, root: deps.root, readRef: deps.readRef }); } catch (err) { console.log(`::error::push_wf: konfigurace výchozí větve nejde přečíst (${String(err?.message ?? err).slice(0, 120)})`); return 1; }
  const m = readManifest(env);
  if (!m.ok) { console.log(`::error::push_wf: manifest dávky: ${m.reason}`); return 1; }
  const run = env.RUN || env.GITHUB_RUN_ID;
  const git = deps.git ?? makeGit(deps.cwd ?? process.cwd(), authEnv(token));
  const r = pushWf({ git, manifest: m.manifest, bundle: env.BUNDLE, run, token, defaultBranch: ctx.defaultBranch });
  if (!r.ok) { console.log(`::error::push_wf: ${r.reason}`); return 1; }
  console.log(`✅ větev dávky pushnuta tokenem s právem workflows: ${r.refspec}`);
  return 0;
}
