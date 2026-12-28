// Ported from <upstream> scripts/deploy/lib/deploy-notes.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Notes on a deploy plan (T2 upstream). A PURE function, no disk and no network.
//
// The plan (`bin/plan.mjs`) says WHAT changed. These notes say what the plan does not solve and what has surprised before:
//   - a function that needs the web SSR bundle (a registry `ssrBlog`-like entry): the fast deploy runs without predeploy, so the web build + copy must be
//     done beforehand (lib/server-bundle.mjs)
//   - a function outside the build-account list (a new function): its build account is the compute account, which the server deployer may not use
//     (403 actAs) - the first deploy of a new function goes another way and the window lists it as "manual"
//
// Generalised: the upstream text named two project scripts (`npm --prefix web ...`, `deploy-new-fn.yml`) and the project file `deploy/build-sa-migrated.json`;
// the port names none of them (project data): the list is called "the build-account list (files.buildMigrated)" and the sentences are generic.
// The web source prefix of `extraInputs` (a constant upstream) is project data the CALLER passes as `webPrefix` (lib/server-bundle.mjs has no built-in layout);
// without it the SSR-bundle note is off - the config has no key for it yet (docs/rozhodnuti/T2g4b0-cli-napojeni.md), the other notes work.
import { STATUS } from './plan.mjs';
import { functionsNeedingServerBundle } from './server-bundle.mjs';

const DEPLOYABLE = new Set([STATUS.new, STATUS.moved, STATUS.changed]);

/**
 * @param plan            output of `planDeploy` / `plan.mjs --json` (`{ rows }`)
 * @param registry        the function registry (`files.functionsRegistry`)
 * @param buildMigrated   Set of names with the build account, or null (the list cannot be read)
 * @param only            optionally only these functions (e.g. `--only` of a fast deploy)
 * @param webPrefix       optional: the web source prefix of `extraInputs` (project data); null = the SSR-bundle note is off
 * @returns `{ serverBundle: string[], outsideBuildList: string[], lines: string[] }`
 */
export function deployNotes({ plan, registry, buildMigrated = null, only = null, webPrefix = null }) {
  const wanted = only ? new Set(only) : null;
  const names = plan.rows.filter((r) => DEPLOYABLE.has(r.status) && (!wanted || wanted.has(r.name))).map((r) => r.name);
  const serverBundle = webPrefix ? functionsNeedingServerBundle(registry, names, { webPrefix }) : [];
  const outsideBuildList = buildMigrated ? names.filter((n) => !buildMigrated.has(n)).sort() : [];
  const lines = [];
  if (serverBundle.length) {
    lines.push(`⚠️  ${serverBundle.join(', ')} serves the web SSR bundle: the web build + copy must run BEFORE the deploy `
      + '(the fast deploy runs without predeploy and would deploy the old bundle as a new one).');
  }
  if (outsideBuildList.length) {
    lines.push(`⚠️  Outside the build-account list (files.buildMigrated; the build account is the compute account): ${outsideBuildList.join(', ')}. `
      + "The server deployer cannot deploy them in the window (403 actAs).");
  }
  if (buildMigrated === null) {
    lines.push('⚠️  The build-account list (files.buildMigrated) cannot be read - the build accounts of functions are not checked.');
  }
  return { serverBundle, outsideBuildList, lines };
}
