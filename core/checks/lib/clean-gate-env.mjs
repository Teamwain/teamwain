// Ported from <upstream> scripts/lib/cleanGateEnv.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// scripts/lib/cleanGateEnv.mjs — prostředí pro podprocesy brány (check:full, merge-pr.sh, pre-push)
// BEZ proměnných, které bránu přepínají (WEB-155, WEB-146).
//
// POUCENI(#1645): brána běží s FORCE_FULL=1/NOMERGE a podprocesy testů je zdědí → v každém podprocesu testu
// použij `cleanGateEnv()` (maže GIT_* i přepínače brány), ne jen `cleanGitEnv()`.
// Hlídá: checkFullCache.test.mjs, clean-env-pouceni.test.mjs. (původně záludnost 72)
//
// PROČ: `cleanGitEnv()` maže jen `GIT_*`. Testy brány ale spouštějí skutečné `local-checks.mjs`
// a `merge-pr.sh` v dočasných repech a ty čtou i další proměnné. Test, který je zdědí z procesu,
// ve kterém běží (typicky uvnitř `NOMERGE=1 scripts/pr/merge-pr.sh` nebo `FORCE_FULL=1 npm run check:full`),
// pak neměří bránu, ale prostředí volajícího:
//   NOMERGE=1    → simulovaný merge-pr.sh nezavolá `gh pr merge`, test sloučení nevidí (WEB-155)
//   FORCE_FULL=1 → vnitřní check:full obejde cache, `runs` je 2 místo 1 (WEB-146)
// Každý test, který takovou proměnnou potřebuje, ji nastaví VÝSLOVNĚ (extraEnv) — nikdy ne děděním.

import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';

/**
 * Proměnné, které mění chování brány. Seznam hlídá test `checkFullCache.test.mjs`
 * (sken zdrojů brány): nová proměnná čtená v bráně, která tu chybí, shodí test.
 */
export const GATE_ENV_VARS = [
  'NOMERGE', // merge-pr.sh: vše kromě samotného sloučení
  'KEEP_BRANCH', // merge-pr.sh: nemazat větev po sloučení
  'GEN_WEB', // merge-pr.sh: generování webu před bránou
  'SKIP_FULL', // merge-pr.sh: přeskočení check:full (nouzově)
  'FORCE_FULL', // local-checks.mjs: obejde cache check:full
  'FULL_ON_PUSH', // pre-push-gate.mjs: plná sada i mimo master
  'GITHUB_ACTIONS', // local-checks.mjs: v CI se testy nástrojů nepouští pod uid 65534 (GATE-PARITY-1)
];

/** Kopie `env` bez `GIT_*` (viz cleanGitEnv) a bez přepínačů brány (GATE_ENV_VARS). */
export function cleanGateEnv(env = process.env) {
  const out = cleanGitEnv(env);
  for (const k of GATE_ENV_VARS) delete out[k];
  return out;
}
