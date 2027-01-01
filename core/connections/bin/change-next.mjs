#!/usr/bin/env node
// core/connections/bin/change-next.mjs — CH30: two questions of the hourly task about a finished change (decisions: core/approval/change-next.mjs). Reads only.
//   node core/connections/bin/change-next.mjs outcome --findings <n> --train <yes|no|unknown>   a review of risk B without the mark of a Chat: first line `chat` | `fix` | `person`, below `person` the heading of the comment
//   node core/connections/bin/change-next.mjs returns --repo <owner/name> --train <yes|no|unknown>   `none`, or JSON [{ number, comment }]: open changes under which a person wrote what they want differently, or whose findings nobody repairs; unclear words get one question instead (only where `outcome` does not say `chat`)
// The settings are those of TEAMWAIN_PROJECT_ROOT (the default branch). Exit 0 = the output holds, 1 = it does not.
import { fileURLToPath } from 'node:url';
import { read } from './fetch-ideas.mjs';
import { loadProjectConfig, loadProjectFile, projectRoot } from '#core/config/index.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { nextOf, outcomeB, personMerges } from '#core/approval/change-next.mjs';

const TRAIN = { yes: true, no: false, unknown: undefined };
const PAGE = 100, PAGES = 30, REPO = /^[\w.-]+\/[\w.-]+$/;
const got = (path) => { const { data } = read(path); if (data === null) throw new Error(`GitHub did not answer: ${path.split('?')[0]}`); return data; };
/** Every page, or an error: an unread end could hold the takeover of a comment. */
function all(get, path) {
  const out = [];
  for (let page = 1; page <= PAGES; page += 1) { const list = get(`${path}${path.includes('?') ? '&' : '?'}per_page=${PAGE}&page=${page}`); out.push(...list); if (list.length < PAGE) return out; }
  throw new Error(`too many pages: ${path}`);
}

/** The settings of the repairs; `opravar2` = the label of the last one: with it nobody takes another return. */
export const repairRules = (root) => { const { labels, ignore } = loadProjectFile('prRepair', root); return { labels: { ...labels, opravar2: labels.opravarAttempts.at(-1), ready: loadProjectFile('releaseTrain', root).labels.ready }, ignore }; };

export function main(argv, { write = (s) => console.log(s), get = got, root = projectRoot(), config = loadProjectConfig(root), rules } = {}) {
  try {
    const [command, ...rest] = argv, flags = Object.fromEntries(Array.from({ length: Math.ceil(rest.length / 2) }, (_, i) => rest.slice(i * 2, i * 2 + 2))), lang = pickLanguage({ config }), known = Object.hasOwn(TRAIN, flags['--train'] ?? ''), train = TRAIN[flags['--train']];
    if (command === 'outcome' && /^\d{1,4}$/.test(flags['--findings'] ?? '') && known) {
      const how = outcomeB({ config, train, findings: Number(flags['--findings']) });
      write(how === 'person' ? `person\n${emit('review.person', lang)}` : how); return 0;
    }
    if (command !== 'returns' || !REPO.test(flags['--repo'] ?? '') || !known) throw new Error('use: outcome --findings <n> --train <yes|no|unknown>, or returns --repo <owner/name> --train <yes|no|unknown>');
    if (!personMerges(config, train)) { write('none'); return 0; }
    const base = `/repos/${flags['--repo']}`, { labels, ignore } = rules ?? repairRules(root), { actors = [] } = config.trust ?? {};
    const out = all(get, `${base}/pulls?state=open`).map((pr) => ({ number: pr.number, comment: nextOf({ pr, comments: all(get, `${base}/issues/${pr.number}/comments`), actors, labels, ignore, lang }) })).filter((x) => x.comment !== null);
    write(out.length ? JSON.stringify(out, null, 2) : 'none');
    return 0;
  } catch (err) { write(`CHYBA: ${err.message}`); return 1; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
