// bin/commands/profile.mjs — `teamwain profile set <id> [--repo owner/name] [--dry-run] [--json]` and `teamwain profile advise <issue> [--repo owner/name]` (T14k, issue #325).
// `set`: changes the profile of the project = a DRAFT PR that changes only `app.*` of teamwain.config.json + a checklist of manual steps. `--dry-run` prints the plan, writes nothing.
// `advise`: the role "poradce" for one issue labelled `teamwain:poradce` (validated result block -> the same draft PR). Nothing here merges or marks a PR ready.
// Exit: 0 = done (PR open / nothing to change / dry-run), 1 = not done (invalid result, waiting, GitHub refused), 2 = bad usage / config, 3 = no token or no access.
import { CATALOG, PROFILE_IDS } from '#core/profiles/catalog.mjs';
import { planChange } from '#core/profiles/change.mjs';
import { openProfilePr } from '#core/profiles/change-pr.mjs';
import { runPoradce } from '#core/profiles/poradce.mjs';
import { describeProfile } from '#core/profiles/text.mjs';
import { pickLanguage, t } from '#core/i18n/index.mjs';
import { clientOf, configOf, parse, prNumber, redact, rootOf } from './common.mjs';

export const USAGE = `teamwain profile set <${PROFILE_IDS.join('|')}> [--repo owner/name] [--dry-run] [--json] [--dir P] | teamwain profile advise <issue> [--repo owner/name] [--dir P]`;
const OPTIONS = { repo: { type: 'string' }, 'dry-run': { type: 'boolean', default: false }, json: { type: 'boolean', default: false } };
const EXIT = { ok: 0, notDone: 1, usage: 2, noAccess: 3 };

export async function main(argv, { env = process.env, deps = {}, write = (s) => console.log(s) } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  const [sub, arg] = positionals ?? [];
  if (error || positionals.length !== 2 || !['set', 'advise'].includes(sub)) { write(`${error ?? 'bad arguments'}\nusage: ${USAGE}`); return EXIT.usage; }
  let config; let root;
  try { root = rootOf(values, env); config = configOf(root); } catch (e) { write(`${redact(e)}\nusage: ${USAGE}`); return EXIT.usage; }
  const lang = pickLanguage({ config });
  const repo = values.repo ?? env.GITHUB_REPOSITORY ?? config.project.repo;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) { write(`repo must look like owner/name\nusage: ${USAGE}`); return EXIT.usage; }
  if (sub === 'set') {
    if (!Object.hasOwn(CATALOG, arg)) { write(t('profiles.change.unknownProfile', { value: JSON.stringify(String(arg).slice(0, 40)), allowed: PROFILE_IDS.join(', ') }, lang)); return EXIT.usage; }
    if (values['dry-run']) {
      const plan = planChange(config, arg);
      write(values.json ? JSON.stringify(plan, null, 2) : [t('profiles.change.fromTo', { from: describeProfile(plan.from, lang).title, to: describeProfile(plan.to, lang).title }, lang), t(`profiles.change.verdict.${plan.verdict}`, {}, lang), t(`profiles.change.risk.${plan.risk}`, {}, lang), ...plan.checklist.map((c) => `- [ ] ${t(`profiles.change.check.${c}`, {}, lang)}`)].join('\n'));
      return EXIT.ok;
    }
  } else if (!prNumber(arg)) { write(`issue must be a number\nusage: ${USAGE}`); return EXIT.usage; }
  let gh;
  try { if (!deps.gh && !env.GH_TOKEN) throw new Error('GH_TOKEN is missing'); gh = clientOf(deps, env, repo); } catch (e) { write(t('profiles.change.noToken', { detail: redact(e) }, lang)); return EXIT.noAccess; }
  try {
    const r = sub === 'set' ? await openProfilePr(gh, { repo, target: arg, lang }) : await runPoradce(gh, { repo, issueNumber: prNumber(arg), actors: config.trust?.actors ?? [], lang });
    write(values.json ? JSON.stringify(r, null, 2) : t(`profiles.change.result.${r.status}`, { url: r.url ?? '', detail: r.detail ?? '' }, lang));
    return ['same', 'created', 'exists', 'done'].includes(r.status) ? EXIT.ok : EXIT.notDone;
  } catch (e) {
    write(t('profiles.change.failed', { detail: redact(e) }, lang));
    return e?.status === 401 || e?.status === 403 || e?.status === 404 ? EXIT.noAccess : EXIT.notDone;
  }
}
