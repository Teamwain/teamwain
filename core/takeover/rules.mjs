// core/takeover/rules.mjs — T94k (#966): the rules a project has today (what is sensitive, who approves) turned into the data of Teamwain. PURE: paths and a function that reads go in, plain data come out.
// One direction only: a rule of today is added to the blank ones of Teamwain, never taken away. Rules we do not fully understand, or understand and do not carry over, make EVERYTHING risk B and are named. How a risk B change may be
// approved is not taken over: Teamwain starts with the strictest way, a person approves every one of them.
import { levelOf } from '#core/approval/require.mjs';
import { STARTER_FILES } from '#core/init/starter.mjs';
import { isSafeGlob, validateRisk } from '#core/risk/risk.mjs';
import { widened, withFolder } from './globs.mjs';
import { SCRIPT, ownMerging } from './own-merging.mjs';
import { EVERYTHING, OWNER_FILES, ownersOf } from './owners.mjs';
import { mentions } from './references.mjs';
import { isMap, isNote, mergeTrain, onlyKnown, readableTrain, trainLeft, trainPaths } from './rules-train.mjs';

const LEVELS = Object.freeze(['A', 'B', 'C']);

/** Files other tools read their rules of merging and approving from. We do not read them, so they count as "not understood". */
const FOREIGN_RULES = /^(?:\.github\/)?(?:\.?mergify\.ya?ml|\.?kodiak\.toml|\.?policy\.ya?ml|\.?bulldozer\.ya?ml|\.?pullapprove\.ya?ml|settings\.ya?ml)$|^\.(?:mergify\/config\.ya?ml|gitlab\/CODEOWNERS)$/i;
/** Such a name in other letters: GitHub may or may not use the file. */
const OWNERS_NAME = /^(?:\.github\/|docs\/)?CODEOWNERS$/i;
/** Data of ours that decide about checks and about the main branch and that we do not carry over: with own ones everything is risk B. */
const RULES_LEFT = Object.freeze(['gateRisk', 'ruleset']);

/** The sensitive part of a risk file in the shape of Teamwain. */
function riskOf(data) {
  onlyKnown(data, ['b']);
  validateRisk(data);
  onlyKnown(data.b, ['paths', 'accounts', 'contentScope', 'contentPatterns', 'testWeakening']);
  return { ...data.b, paths: data.b.paths.map(widened), ...(data.b.contentScope ? { contentScope: data.b.contentScope.map(widened) } : {}) };
}

const withoutNotes = (data) => Object.fromEntries(Object.entries(data).filter(([k]) => !isNote(k)));
/**
 * Steps and their levels, and the level today's file gives a step (`today`): also one it does not name, for that is its answer too. A step it refuses waits for a person at least.
 * `levelOf` refuses what it does not understand.
 */
function tiersOf(data) {
  const tiers = withoutNotes(data);
  if (tiers.B !== undefined && !isMap(tiers.B)) throw new Error('section B');
  levelOf('merge-pr', { ...tiers, B: undefined }); // checks the shape of the sections, also when the file names no step
  return {
    steps: Object.fromEntries(LEVELS.flatMap((level) => Object.entries(tiers[level] ?? {}).map(([step, note]) => [step, { level: levelOf(step, tiers), note }]))),
    today: (step) => { try { return levelOf(step, tiers); } catch { return 'B'; } },
  };
}

const textOf = (read, path) => { const text = read(path); if (typeof text !== 'string' || text.includes('\0')) throw new Error('unreadable'); return text; };
const dataOf = (read, path) => { const data = JSON.parse(textOf(read, path)); if (!isMap(data)) throw new Error('not an object'); return data; };

/** In such a folder the scripts belong together: with one of them the whole folder is sensitive (what it loads decides as well). */
const SCRIPT_FOLDERS = /(?:^|\/)(?:scripts?|bin|tools?|\.?ci|ops|infra|deploy|release)(?=\/|$)/i;
const SHIPS = /deploy|release|publish|migrat/i;

/** Files that deploy the app or keep its data, and the scripts its automation starts: a change of them can do as much as a change of the automation itself. */
function actingPaths({ files, read, report }, merging) {
  const sources = report.workflows.map((w) => [w.path, read(w.path) ?? '']);
  for (const path of files.filter((f) => /(?:^|\/)package\.json$/.test(f))) {
    try { sources.push([path, Object.entries(dataOf(read, path).scripts ?? {}).filter((s) => SHIPS.test(s.join(' '))).map(([, command]) => command).join('\n')]); } catch { /* the inspection asks about a damaged one */ }
  }
  const started = files.filter((f) => SCRIPT.test(f) && (merging.includes(f) || sources.some(([from, text]) => mentions(from, text, f))));
  const wide = started.map((f) => { const folder = f.split('/').slice(0, -1).join('/'); return SCRIPT_FOLDERS.test(folder) ? `${folder}/**` : f; });
  const kept = [...report.deployments, ...report.data].flatMap((d) => d.files).flatMap((f) => (files.includes(f) ? [f] : [f, `${f}/**`]));
  return [...new Set([...kept, ...wide])].filter(isSafeGlob).sort();
}

/** `files.<key>` -> how the file of today is read into the result. */
const READERS = Object.freeze({
  risk(out, data, { files }) { const { paths, accounts, ...rest } = riskOf(data); Object.assign(out.b, rest, { paths: [...out.b.paths, ...paths.flatMap((p) => withFolder(p, files))], accounts: [...out.b.accounts, ...accounts] }); },
  approvalTiers(out, data) { Object.assign(out, tiersOf(data)); },
  releaseTrain(out, data, { path, files }) {
    const keys = trainLeft(data); // throws before anything is taken
    out.train = readableTrain(data, files); // also what we write must hold no pattern Teamwain reads in another way
    out.b.paths.push(...trainPaths(out.train));
    if (keys.length) out.left.push({ path, keys });
  },
});
const keyOfPath = (path) => STARTER_FILES.find((f) => f.path === path.toLowerCase())?.key;
const holdsRules = (path) => FOREIGN_RULES.test(path) || OWNERS_NAME.test(path) || Boolean(READERS[keyOfPath(path)]) || RULES_LEFT.includes(keyOfPath(path));
/** Is there anything we did not understand or do not carry over? Then every change waits for a person. */
const isUnsure = ({ unread, left }) => unread.length > 0 || left.length > 0;

/**
 * @param {{ files: string[], links?: string[], read: (path: string) => string | undefined, report: object }} o `links` = symbolic links, never followed; `report` of `inspectProject`
 * @returns {{ b: object, steps: object, today?: (step: string) => string, train: object, used: string[], unread: string[], left: { path: string, keys: string[] }[] }}
 *   `b` = additions to the sensitive part of the risk file (also what deploys, keeps the data or is started by the automation), `steps` = levels of the steps, `today` = the level the project gives any step, `train` = its merging data,
 *   `used` = files the rules came from, `unread` = files with rules we did not understand, `left` = what we understood and do not carry over (`keys: []` = the whole file); with any of these two everything is risk B
 */
export function rulesOf({ files, links = [], read, report }) {
  const out = { b: { paths: [], accounts: [] }, steps: {}, train: {}, used: [], unread: [...files.filter((f) => FOREIGN_RULES.test(f)), ...links.filter(holdsRules)], left: [] };
  const seen = new Set();
  for (const path of files) {
    const key = keyOfPath(path);
    if (RULES_LEFT.includes(key)) out.left.push({ path, keys: [] });
    if (!READERS[key] && !OWNERS_NAME.test(path)) continue;
    try {
      if (READERS[key]) {
        if (seen.has(key)) throw new Error('two files of one name in other letters: we do not know which one holds');
        seen.add(key);
        READERS[key](out, dataOf(read, path), { path, files });
      } else {
        if (!OWNER_FILES.includes(path)) throw new Error('a name GitHub may not use');
        out.b.paths.push(...ownersOf(textOf(read, path)).globs);
      }
      out.used.push(path);
    } catch { out.unread.push(path); }
  }
  const own = ownMerging({ files, links, read }); // what merges by itself may have rules in itself
  out.unread = [...new Set([...out.unread, ...own.unread])].sort();
  out.b.paths = [...new Set([...(isUnsure(out) ? [EVERYTHING] : []), ...out.b.paths, ...own.merging, ...actingPaths({ files, read, report }, own.merging)])].filter(isSafeGlob);
  return out;
}

/** The data files of Teamwain with the rules of today in them: `key` of `files.*` -> what becomes of the blank one. Every other data file stays blank. */
export const WITH_RULES = Object.freeze({
  risk(blank, { b }) {
    const data = { ...blank, b: { ...blank.b, ...b, paths: [...new Set([...b.paths, ...blank.b.paths])], accounts: [...blank.b.accounts, ...b.accounts] } };
    validateRisk(data);
    return data;
  },
  approvalTiers(blank, rules) {
    const { steps, today = () => 'A' } = rules;
    const all = {};
    const add = (step, level, note) => { if (!all[step] || level > all[step].level) all[step] = { level, note }; }; // the stricter of the two
    for (const level of LEVELS) for (const [step, note] of Object.entries(blank[level] ?? {})) for (const l of [level, today(step), ...(isUnsure(rules) ? ['B'] : [])]) add(step, l, note);
    for (const [step, { level, note }] of Object.entries(steps)) add(step, level, note);
    return { schemaVersion: blank.schemaVersion, ...Object.fromEntries(LEVELS.map((level) => [level, Object.fromEntries(Object.entries(all).filter(([, s]) => s.level === level).map(([step, s]) => [step, s.note]))])) };
  },
  releaseTrain: (blank, { train }) => (Object.keys(train).length ? mergeTrain(blank, train) : blank),
});
