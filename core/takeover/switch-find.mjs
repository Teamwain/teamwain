// core/takeover/switch-find.mjs — T94l (#967): which automation of the project does today what a part of Teamwain would do. PURE, by reading only: what cannot be told is `unsure`, never "it does not".
import { filesOfPart, ourWorkflows, ownMergers, withoutSwitch } from '#core/doctor/checks-takeover.mjs';
import { SCRIPT, TEST, ownMerging } from './own-merging.mjs';
import { mentions } from './references.mjs';
import { hasUnknownStep, isService } from './switch-steps.mjs';
import { UNKNOWN, purposesOf } from './workflows.mjs';

export const WORKFLOWS_DIR = '.github/workflows/';
/** Two of them at once would do harm that cannot be undone. */
export const NEVER_TWICE = Object.freeze(['merge', 'deploy']);
/** Purpose of a workflow (workflows.mjs) -> part. The other parts have no sign: a person names the workflows. */
const PART_OF = Object.freeze({ tests: 'checks', ai: 'dispatch', deploy: 'deploy' });

/**
 * @param {{ files: string[], links?: string[], read: (path: string) => string | undefined }} project of `openProject` @param {object} manifest @param {string} part one of TAKEOVER_PARTS
 * @returns {{ ours: string[], checks: string[], loose: string[], own: { file: string, parts: string[], sure: boolean }[], scripts: string[] }} names of workflow files without the folder: `ours` = the installed ones of the part, `checks` = ours that test a change, `loose` = those that would run
 *   without its switch, `own` = every workflow of the project with the parts it does (`sure: false` = the asked part may be hidden in it), `scripts` = files that merge or deploy and no workflow starts them (a server or a person may), and the settings of services that do it
 */
export function findAutomation({ files, links = [], read }, manifest, part) {
  const names = files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f));
  const facts = { workflows: Object.fromEntries(names.map((f) => [f.slice(WORKFLOWS_DIR.length), read(f) ?? ''])), manifest };
  const ours = ourWorkflows(facts);
  const theirs = files.filter((f) => !ours.includes(f.slice(WORKFLOWS_DIR.length)) && !manifest?.files?.[f] && !manifest?.extras?.[f]);
  const directly = ownMergers(facts).map((o) => WORKFLOWS_DIR + o.file);
  const { merging } = ownMerging({ files: theirs, read });
  const deploying = theirs.filter((f) => SCRIPT.test(f) && !TEST.test(f)).filter((f) => { const text = read(f); return text !== undefined && purposesOf(text).includes('deploy'); });
  const started = new Set();
  const starts = (from, text, scripts) => { const found = scripts.filter((s) => s !== from && mentions(from, text, s)); for (const s of found) started.add(s); return found.length > 0; };
  const own = theirs.filter((f) => names.includes(f)).map((path) => {
    const text = read(path);
    const purposes = text === undefined ? [UNKNOWN] : purposesOf(text);
    const merges = [directly.includes(path) || merging.includes(path), starts(path, text ?? '', merging)].includes(true);
    const deploys = [purposes.includes('deploy'), starts(path, text ?? '', deploying)].includes(true);
    const parts = [...purposes.map((p) => PART_OF[p]).filter((p) => p && p !== 'deploy'), ...(merges ? ['merge'] : []), ...(deploys ? ['deploy'] : [])];
    return { file: path.slice(WORKFLOWS_DIR.length), parts, sure: parts.includes(part) || (!purposes.includes(UNKNOWN) && !hasUnknownStep(text ?? '', read)) };
  });
  const outside = { merge: merging, deploy: deploying }[part] ?? [];
  return {
    ours: filesOfPart(facts, part), checks: filesOfPart(facts, 'checks'), loose: withoutSwitch(facts, part), own: [...own, ...links.filter((f) => f.startsWith(WORKFLOWS_DIR)).map((f) => ({ file: f.slice(WORKFLOWS_DIR.length), parts: [], sure: false }))],
    scripts: [...new Set([...outside.filter((f) => !f.startsWith(WORKFLOWS_DIR) && !started.has(f)), ...theirs.filter((f) => isService(part, f, read))])].sort(),
  };
}
