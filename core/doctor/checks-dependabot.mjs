// core/doctor/checks-dependabot.mjs — `dependabot` check (T74a, #637): Dependabot moves the Teamwain pins of the installed workflows by a pull request (no token).
// Pure: reads `facts.dependabot` (the text of `.github/dependabot.yml`, null = missing; undefined = not collected, nothing to say). A warning, never an error.
import { warn } from './finding.mjs';
import { trOf } from './msg.mjs';

/** `package-ecosystem: github-actions` as a YAML value (quotes and a trailing comment allowed), on a line that is not a comment. */
const ECOSYSTEM = /^[ \t-]*package-ecosystem:[ \t]*["']?github-actions["']?[ \t]*(?:#.*)?$/m;

export function checkDependabot(facts) {
  if (facts.dependabot === undefined) return [];
  const tr = trOf(facts);
  if (facts.dependabot === null) return [warn('dependabot', tr('doctor.dependabot.missing'))];
  return ECOSYSTEM.test(facts.dependabot) ? [] : [warn('dependabot', tr('doctor.dependabot.noEcosystem'))];
}
