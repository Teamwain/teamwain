// bin/commands/team.mjs — `teamwain team [audit] [--repo owner/repo] [--json] [--dir P]` — READ ONLY (T8e, issue #220).
// Thin wrapper over core/team: who is in trust.actors x who has access to the repository (GitHub roles), who works on what now, where the two disagree.
// Only GET calls through the `gh` CLI; nothing is written anywhere. A missing token / no access is an ERROR with instructions, never a report that looks fine.
// Exit: 0 = report without errors, 1 = differences or an incomplete read (listed), 2 = bad usage / config, 3 = cannot read (token, access, gh missing).
import { loadProjectFile } from '#core/config/index.mjs';
import { pickLanguage, t } from '#core/i18n/index.mjs';
import { EXIT, TeamReadError, ghGetApi, renderReport, reportCode, teamAudit } from '#core/team/index.mjs';
import { configOf, parse, redact, rootOf } from './common.mjs';

export const USAGE = 'teamwain team [audit] [--repo owner/repo] [--json] [--dir P]';
const OPTIONS = { repo: { type: 'string' }, json: { type: 'boolean', default: false } };

export async function main(argv, { env = process.env, deps = {}, write = (s) => console.log(s) } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  if (error || positionals.length > 1 || (positionals[0] && positionals[0] !== 'audit')) { write(`${error ?? `unknown argument: ${positionals.join(' ')}`}\nusage: ${USAGE}`); return EXIT.usage; }
  let config;
  let root;
  try { root = rootOf(values, env); config = configOf(root); } catch (e) { write(`${redact(e)}\nusage: ${USAGE}`); return EXIT.usage; }
  const lang = pickLanguage({ config });
  const repo = values.repo ?? env.GITHUB_REPOSITORY ?? config.project.repo;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) { write(`repo must look like owner/name\nusage: ${USAGE}`); return EXIT.usage; }
  let wq;
  try { wq = loadProjectFile('workQueue', root); } catch { /* no queue data: the label names then come from the tokens alone */ }
  try {
    const report = await teamAudit(deps.teamApi ?? ghGetApi(deps.exec), { config, wq, repo, root, ...(deps.now ? { now: deps.now } : {}) }); // T8i: `root` = where the usage section finds the dispatch ledger
    write(values.json ? JSON.stringify(report, null, 2) : renderReport(report, lang).join('\n'));
    return reportCode(report);
  } catch (e) {
    if (!(e instanceof TeamReadError)) throw e;
    const message = t(`team.error.${e.kind}`, { what: e.what, repo }, lang);
    write(values.json ? JSON.stringify({ error: { kind: e.kind, what: e.what, status: e.status }, message }, null, 2) : message);
    return EXIT.unreadable;
  }
}
