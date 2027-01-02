// bin/commands/overview.mjs — `teamwain overview [--status] [--dir P] [--language en|cs]` (T9g, #246): what the installation does and who does what; `--status` marks every item ✅ / ⬜ / ⚠️.
// Without --status nothing is read from GitHub. --status reads only (GET through `gh`); ⚠️ = cannot be verified (never a false ✅). Exit: 0 ok, 2 bad input / no installed project.
import { loadProject } from '#core/init/project.mjs';
import { overviewLines } from '#core/setup/overview.mjs';
import { installItems, profileOfConfig, statusLines, verifyItems } from '#core/setup/checklist.mjs';
import { ghApi, realExec } from '#core/setup/steps/exec.mjs';
import { isLanguage, pickLanguage } from '#core/i18n/index.mjs';
import { parse, rootOf } from './common.mjs';

export const USAGE = 'teamwain overview [--status] [--language en|cs] [--dir P]';
const OPTIONS = { status: { type: 'boolean', default: false }, language: { type: 'string' } };

export async function main(argv, { env = process.env, deps = {}, write = (s) => console.log(s) } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  if (error || positionals.length) { write(`${error ?? `unknown argument: ${positionals.join(' ')}`}\nusage: ${USAGE}`); return 2; }
  if (values.language !== undefined && !isLanguage(values.language)) { write(`overview: unknown language ${values.language}`); return 2; }
  const root = rootOf(values, env);
  let project;
  try { project = loadProject(root); } catch (e) { write(`overview: ${String(e.message).split('\n')[0]}`); return 2; }
  const lang = pickLanguage({ config: project.config, flag: values.language });
  const profile = profileOfConfig(project.config, root);
  if (!values.status) { for (const l of overviewLines(profile, lang)) write(l); return 0; }
  const exec = deps.exec ?? realExec;
  const rows = await verifyItems(installItems(profile), { api: (m, p, b) => ghApi(exec, m, p, b), repo: profile.repo, root, config: project.config, releaseTrain: project.releaseTrain, profile });
  for (const l of statusLines(rows, lang)) write(l);
  return 0;
}
