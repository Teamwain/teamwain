// core/takeover/remove-outside.mjs — T94h1 (#921): what the removal of files does not undo: things on GitHub and at the AI provider, and what keeps running. Read from the files Teamwain
// installed, before they go. Nobody is asked over the network, so these are the names the project is set up for, not a proof that they exist. Of a secret only its NAME is ever read.
import { loadProjectConfig, loadProjectFile } from '#core/config/index.mjs';
import { desiredRulesets, loadRulesetSettings } from '#core/github/ruleset.mjs';
import { redactSecrets } from '#core/redact/index.mjs';
import { wantedEnvironments } from '#core/setup/steps/environments.mjs';
import { wantedLabels } from '#core/setup/steps/labels.mjs';
import { wantedSecrets } from '#core/setup/steps/secret-names.mjs';
import { readInside } from './disk.mjs';

/** The token GitHub makes for every run: nobody stored it. */
const BUILT_IN = 'GITHUB_TOKEN';
export const isWorkflow = (path) => path.startsWith('.github/workflows/');
/** A part of the settings may be missing or damaged; the rest is still worth naming. */
const attempt = (read, fallback) => { try { return read(); } catch { return fallback; } };
/** Sorted, once each. A value typed into the settings in the place of a name must not reach the output. */
const names = (list) => [...new Set(list)].filter((n) => typeof n === 'string' && redactSecrets(n) === n).sort();
const matches = (texts, re) => texts.flatMap((text) => [...text.matchAll(re)].map((m) => m[1]));
const textsOf = (root, paths) => paths.map((path) => readInside(root, path) ?? '');

/** @param {string[]} present recorded files that are still in the project @returns {{ labels: string[], environments: string[], secrets: string[], variables: string[], rulesets: string[], ai: string|null }} */
export function outsideSteps(root, present) {
  const config = attempt(() => loadProjectConfig(root), {});
  const texts = textsOf(root, present.filter(isWorkflow));
  const train = attempt(() => loadProjectFile('releaseTrain', root), undefined);
  const secrets = attempt(() => wantedSecrets(config, train), []);
  const sessions = config.adapters?.sessions;
  return {
    labels: names(attempt(() => wantedLabels(root).names, [])),
    environments: names([...attempt(() => wantedEnvironments(config), []).map((e) => e.name), ...secrets.filter((s) => s.scope === 'env').map((s) => s.env), ...matches(texts, /^\s*(?:[a-z]+-)*environment:\s*['"]?([A-Za-z0-9_][\w.-]*)['"]?\s*(?:#.*)?$/gm)]),
    secrets: names([...secrets.map((s) => s.name), ...matches(texts, /\bsecrets\.([A-Za-z_]\w*)/g)]).filter((n) => n !== BUILT_IN),
    variables: names(matches(texts, /\bvars\.([A-Za-z_]\w*)/g)),
    rulesets: names(attempt(() => desiredRulesets(loadRulesetSettings(root)).map((r) => r.name), [])),
    ai: sessions && sessions !== 'none' ? sessions : null,
  };
}

/** The workflows of `paths` that start by themselves. */
export const scheduledOf = (root, paths) => paths.filter((path) => isWorkflow(path) && /^\s*schedule:/m.test(attempt(() => readInside(root, path), null) ?? ''));

/** Does something of Teamwain run on a server of the person? */
export function runsOnServer(root) {
  const config = attempt(() => loadProjectConfig(root), {});
  return config.server !== undefined || config.servers !== undefined;
}
