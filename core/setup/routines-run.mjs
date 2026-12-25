// core/setup/routines-run.mjs — T9f: `teamwain routines`: the ready package of every Routine (rendered prompt, model, connectors, variables) as text and as the file `.teamwain/routines-setup.md`.
// Reads the project, writes that file and its record in the manifest (T94h1; never a value of a secret). Exit: 0 ok, 2 the project cannot be read / is not `claude-routines`.
import { buildPlan } from '#core/init/plan.mjs';
import { loadProject } from '#core/init/project.mjs';
import { readText, realRoot, stateOf, writeSafe } from '#core/init/fs-safe.mjs';
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { recordExtra } from '#core/init/record.mjs';
import { pickLanguage, translator } from '#core/i18n/index.mjs';
import { ACTIONS_SECRETS, TEMPLATE_BY_KIND, kindsOf, packageOf, renderSetup, rolesOf } from './routines.mjs';

export const SETUP_FILE = '.teamwain/routines-setup.md';
export const secretUrlOf = (repo) => `https://github.com/${repo}/settings/secrets/actions`;
/** Where the package is read in the repository (T10j #284: a beginner without a terminal opens this page; `HEAD` = the default branch). */
export const routinesPackageUrl = (repo) => `https://github.com/${repo}/blob/HEAD/${SETUP_FILE}`;

/** @returns {{ code: number, lines: string[], packages?: object[], file?: string }} `write: false` = print only. */
export function runRoutines({ dir, write = true, teamwainRef } = {}) {
  let root; let project; let plan;
  try {
    root = realRoot(dir);
    project = loadProject(root);
    plan = buildPlan({ ...project.config, agent: 'both' }, { vars: project.vars, ref: teamwainRef ?? 'routines', releaseTrain: project.releaseTrain, dispatch: project.dispatch }); // `both`: the routine files are rendered whatever `agent` says
  } catch (e) { return { code: 2, lines: [String(e.message).split('\n')[0]] }; }
  const lang = pickLanguage({ config: project.config });
  const tr = translator(lang);
  if (project.config.adapters?.sessions !== 'claude-routines') return { code: 2, lines: [tr('setup.routines.error.sessions')] };
  if (plan.missing.length || plan.errors.length) return { code: 2, lines: [...plan.missing.map((m) => `missing template variable: ${m}`), ...plan.errors] };
  const roles = rolesOf(project.dispatch);
  if (roles.length === 0) return { code: 2, lines: [tr('setup.routines.error.noRoles')] };
  const texts = Object.fromEntries(plan.files.filter((f) => f.path.startsWith('.claude/routines/')).map((f) => [f.path.slice('.claude/routines/'.length), f.text]));
  const repo = project.config.project.repo;
  const packages = [];
  for (const role of roles) {
    const routine = project.dispatch.routines[role];
    const kinds = kindsOf(project.dispatch, role);
    const parts = kinds.map((k) => texts[TEMPLATE_BY_KIND[k]]);
    const missing = kinds.find((k, i) => parts[i] === undefined);
    if (missing) return { code: 2, lines: [tr('setup.routines.error.template', { role, reason: `kind ${missing}` })] };
    // T28b: a Routine that serves several kinds gets ONE short prompt: the Dispatcher writes `role: <kind>` on the first line of the run text, the prompt only points at the role prompt of that kind
    // (the files `.claude/routines/*.md` of the repository, read from the default branch) - no glued giant text; the role prompts stay the single source of the rules.
    const branch = project.config.project.defaultBranch;
    const rows = kinds.map((k) => tr('setup.routines.shared.row', { kind: k, file: `.claude/routines/${TEMPLATE_BY_KIND[k]}` }));
    const prompt = kinds.length === 1 ? parts[0] : [tr('setup.routines.shared.intro', { kinds: kinds.join(', '), branch }), ...rows, '', tr('setup.routines.shared.outro')].join('\n');
    packages.push(packageOf({ role, routine, prompt, repo, base: project.config.project.defaultBranch, kinds }));
  }
  const text = renderSetup({ packages, repo, secretName: ACTIONS_SECRETS.env, secretUrl: secretUrlOf(repo), tr });
  const lines = text.split('\n');
  if (!write) return { code: 0, lines, packages };
  let before;
  try { before = stateOf(root, SETUP_FILE) === 'missing' ? null : readText(root, SETUP_FILE); writeSafe(root, SETUP_FILE, text, { overwrite: true }); } catch (e) { return { code: 2, lines: [String(e.message).split('\n')[0]] }; }
  lines.push(tr('setup.routines.written', { file: SETUP_FILE }));
  try { recordExtra(root, SETUP_FILE, before, text); } catch (e) { lines.push(`${MANIFEST_FILE} could not be updated (${String(e.message).split('\n')[0]}); \`takeover remove\` will keep ${SETUP_FILE}`); }
  return { code: 0, lines, packages, file: SETUP_FILE };
}
