// core/takeover/plan.mjs — T94f1 (#920): what taking an existing project over would add, BEFORE anything is written. PURE: the inspection, the answers and the read-only plan of the adoption
// (core/setup/adopt.mjs) go in, plain data come out. A file of the project is never planned to be replaced: a taken name is a conflict with another way or a question.
// The first takeover switches nothing on (`takeover.parts: []`): only the comparison runs, everything else of the installation is named in `later`.
import { CONFIG_FILE } from '#core/config/index.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { TAKEOVER_COMPARE_WORKFLOWS } from '#core/init/workflows.mjs';
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { COMMAND_KEYS } from '#core/init/node-project.mjs';
import { VARS_FILE } from '#core/init/project.mjs';
import { STARTER_FILES, withoutSecurityStarter } from '#core/init/starter.mjs';
import { PLACEHOLDER_REPO } from '#core/setup/answers.mjs';

/** Version of the shape below: the wizard reads it. */
export const PLAN_VERSION = 1;

/** The only workflow of the first takeover: after a pull request is closed it says whether Teamwain would have decided the same way. It only reads. */
export const COMPARE_PATH = `.github/workflows/${TAKEOVER_COMPARE_WORKFLOWS[0]}`;
/** Instruction files of the project: they always stay, Teamwain connects through files of its own (Claude Code loads `.claude/rules/` next to them). */
const INSTRUCTIONS = Object.freeze(['CLAUDE.md', 'AGENTS.md']);
/** With any of these the project has its instructions, so none are added (see core/init/instructions.mjs). */
const HAS_INSTRUCTIONS = Object.freeze([...INSTRUCTIONS, '.claude/CLAUDE.md', '.claude/AGENTS.md']);
const DATA = new Map(STARTER_FILES.map((f) => [`starter/${f.template}`, f.key]));

/** Why a file is added, or null = not in the first takeover. */
function whyOf({ path, template }) {
  if (template.startsWith('rules/')) return 'rules';
  if (INSTRUCTIONS.includes(path)) return 'instructions';
  return DATA.has(template) ? 'data' : null;
}

/** Commands that are certain: of the part in the main folder, read from the whole list, with one package manager. */
function commandFacts(report) {
  const root = report.parts.find((p) => p.path === '.');
  if (!root || !report.complete) return [];
  const unclear = (code) => report.questions.some((q) => q.code === code && q.items.includes('.'));
  const { install, build, check, checkFull, test } = root.commands;
  const found = { install: unclear('severalLocks') ? undefined : install, build, check, checkFull: checkFull ?? test };
  return COMMAND_KEYS.filter((k) => found[k]).map((k) => ({ key: `commands.${k}`, value: found[k], source: root.signals[0] }));
}

const sameValue = (key, a, b) => (['project.repo', 'trust.actors'].includes(key) ? String(a).toLowerCase() === String(b).toLowerCase() : a === b);

/** What we know about the project and from where. An answer of the person wins; when the project says something else, the fact carries it (`found`, `foundIn`). */
function factsOf({ report, git, answers, approvers }) {
  const found = [
    ...(git.repo ? [{ key: 'project.repo', value: git.repo, source: '.git/config' }] : []),
    ...(git.defaultBranch ? [{ key: 'project.defaultBranch', value: git.defaultBranch, source: '.git/refs/remotes/origin/HEAD' }] : []),
    ...(approvers ? [{ key: 'trust.actors', value: approvers.value, source: approvers.source }] : []),
    ...commandFacts(report),
  ];
  const said = [
    ['project.repo', answers.repo], ['project.defaultBranch', answers.defaultBranch], ['project.timezone', answers.timezone], ['trust.actors', answers.owner && [answers.owner]],
    ...COMMAND_KEYS.map((k) => [`commands.${k}`, answers.commands?.[k]]),
  ].filter(([, value]) => value).map(([key, value]) => {
    const other = found.find((f) => f.key === key && !sameValue(key, f.value, value));
    return { key, value, source: 'answer', ...(other ? { found: other.value, foundIn: other.source } : {}) };
  });
  return [...found.filter((f) => !said.some((s) => s.key === f.key)), ...said];
}

/** The proposed teamwain.config.json. A key we do not know is left out (it is a question): the default of the installation would look like a fact. */
function configOf({ facts, answers, moved, release, compare }) {
  const config = withoutSecurityStarter(starterConfig({ repo: PLACEHOLDER_REPO, language: answers.language, deploy: 'none' }));
  delete config.project.repo;
  delete config.project.defaultBranch;
  delete config.project.timezone;
  delete config.trust;
  config.commands = {};
  for (const { key, value } of facts) { const [section, name] = key.split('.'); (config[section] ??= {})[name] = value; }
  config.updates = { autoMerge: 'off' };
  config.takeover = { compare: compare ? 'on' : 'off', parts: [] };
  Object.assign(config.files, moved);
  if (release) config.mobile = { release: { ...release, enabled: false } }; // a proposal: a person fills in the rest and switches it on
  return config;
}

/** Key of the settings -> code of the question about it. */
const ASKED = Object.freeze({ 'project.repo': 'repo', 'project.defaultBranch': 'defaultBranch', 'project.timezone': 'timezone', 'trust.actors': 'approver' });
/** Keys of the settings we do not know. Without the repository the settings are not valid; for the others the reader of the settings would silently fill its own default. */
const missingKeysOf = (facts) => [...Object.keys(ASKED), ...COMMAND_KEYS.map((k) => `commands.${k}`)].filter((key) => !facts.some((f) => f.key === key));

/** Questions of the settings; several unknown commands are one question. */
function settingQuestions(missing) {
  const commands = COMMAND_KEYS.filter((k) => missing.includes(`commands.${k}`));
  return [
    ...missing.filter((key) => ASKED[key]).map((key) => ({ code: ASKED[key], items: [] })),
    ...(commands.length ? [{ code: 'commands', items: commands }] : []),
  ];
}

/** A free name next to a taken one, in the same folder (the risk rules cover `deploy/*.json`). */
function freeName(path, occupant) {
  const at = path.lastIndexOf('/') + 1;
  for (let n = 1; ; n += 1) {
    const name = `${path.slice(0, at)}teamwain-${n > 1 ? `${n}-` : ''}${path.slice(at)}`;
    if (!occupant(name)) return name;
  }
}

const EMPTY = Object.freeze({ add: [], stays: [], conflicts: [], later: [], facts: [], config: null, configComplete: false, configMissing: [], questions: [], blockers: [] });

/** Answers of `adoptPlan` for the same project: the known commands, the defaults of the installation for the rest (only paths of its result are used). */
export function adoptAnswers({ report, git, answers }) {
  const facts = Object.fromEntries(factsOf({ report, git, answers }).map((f) => [f.key, f.value]));
  const { commands } = starterConfig({ repo: PLACEHOLDER_REPO, deploy: 'none' });
  return {
    repo: facts['project.repo'] ?? PLACEHOLDER_REPO, projectLanguage: answers.language, deploy: 'none', packageJson: 'own',
    ...Object.fromEntries(COMMAND_KEYS.map((k) => [`${k}Command`, facts[`commands.${k}`] ?? commands[k]])),
  };
}

/** What stands where a planned file or its folder has to be and is not a file of the same name: a file instead of a folder, a link, a folder. A linked instruction file is no obstacle, it stays. */
function obstaclesOf(paths, occupant) {
  const found = paths.map((path) => ({ path, at: occupant(path) })).filter(({ path, at }) => at && at.is !== 'file' && !(at.is === 'link' && INSTRUCTIONS.includes(path)));
  return [...new Set(found.map(({ at }) => at.path))];
}

/** Real names of the files that have the name: the first one and the ones in other letters. */
const namesOf = (at) => [at.path, ...(at.also ?? [])];

/** The files of the first takeover: added, colliding, left out. */
function filesOf({ adoption, occupant, misnamed }) {
  const out = { add: [], conflicts: [], later: [], kept: [], moved: {}, ownConfig: false };
  const clash = (paths, way, to = []) => out.conflicts.push(...paths.map((path) => ({ path, way, to })));
  const blocked = (path) => misnamed(path).length > 0; // its folder has to be renamed first, nothing is planned there
  for (const [path, why] of [[CONFIG_FILE, 'config'], [VARS_FILE, 'vars'], [MANIFEST_FILE, 'manifest'], [COMPARE_PATH, 'compare']]) {
    const at = occupant(path);
    if (at) clash(namesOf(at), 'question'); else if (!blocked(path)) out.add.push({ path, why });
    if (at && path === CONFIG_FILE) out.ownConfig = true;
  }
  const hasInstructions = HAS_INSTRUCTIONS.some((path) => ['file', 'link'].includes(occupant(path)?.is));
  const taken = [...adoption.own, ...adoption.starterKept];
  for (const f of adoption.create) {
    if (occupant(f.path)?.is === 'file') { taken.push(f.path); continue; } // the same name in other letters: `adoptPlan` compares exactly
    const why = whyOf(f);
    if (why === 'instructions' && hasInstructions) continue;
    if (!why) out.later.push(f.path);
    else if (blocked(f.path)) continue;
    else out.add.push({ path: f.path, why });
  }
  for (const path of taken) {
    const at = occupant(path);
    const real = at ? namesOf(at) : [path];
    out.kept.push(...real);
    const data = STARTER_FILES.find((f) => f.path === path);
    if (INSTRUCTIONS.includes(path)) continue; // the caller names them, together with the ones that are links
    if (data && !blocked(path)) {
      const to = freeName(path, occupant);
      out.moved[data.key] = to;
      clash(real, 'beside', [to]);
      out.add.push({ path: to, why: 'data' });
    } else if (data || path.startsWith('.claude/rules/')) clash(real, 'question');
  }
  out.kept.push(...adoption.same.map((path) => occupant(path)?.path ?? path));
  return out;
}

/** Everything the first takeover needs a place for. */
const placesOf = (adoption) => [
  CONFIG_FILE, VARS_FILE, MANIFEST_FILE, COMPARE_PATH, ...adoption.create.filter(whyOf).map((f) => f.path), ...[...adoption.own, ...adoption.starterKept].filter((path) => STARTER_FILES.some((f) => f.path === path)),
];

/**
 * @param {{ report: object, installed?: boolean, adoption: object, git?: { repo?: string, defaultBranch?: string }, answers?: object, occupant: (path: string) => { path: string, is: string, also?: string[] } | undefined, misnamed?: (path: string) => string[] }} o
 *   `report` of `inspectProject`; `installed` = the project was taken over already; `adoption` = `adoptPlan` for the same project, or `{ error, path? }`; `occupant` = what has the name already, `misnamed` = folders in other letters than ours (both `occupantsOf`); `approvers` of `approversOf`
 * @returns {{ version: number, state: 'ready'|'installed'|'empty', add: { path: string, why: string }[], stays: { path: string, why: string }[], conflicts: { path: string, way: 'attach'|'beside'|'question', to: string[] }[], later: string[], facts: object[], config: object|null, configComplete: boolean, configMissing: string[], questions: object[], blockers: object[], mobile?: object }}
 *   `mobile` = how the mobile app is built today, with its own questions and the proposal of `mobile.release` (also in `config`, switched off); only when the project has a recipe
 *   `configComplete: false` = do not write or load `config` as it is: the keys in `configMissing` are not known yet, a folder has to be renamed first (blocker `folderCase`), or there is no `config` at all
 */
export function takeoverPlan({ report, installed = false, adoption, git = {}, answers = {}, occupant, misnamed = () => [], approvers }) {
  if (installed || report.kind === 'empty') return { version: PLAN_VERSION, state: installed ? 'installed' : 'empty', ...structuredClone(EMPTY) };
  const facts = factsOf({ report, git, answers, approvers });
  const missing = missingKeysOf(facts);
  const obstacles = adoption.error ? [adoption.path].filter(Boolean) : obstaclesOf(placesOf(adoption), occupant);
  const failed = Boolean(adoption.error) || obstacles.length > 0;
  const renames = adoption.error ? [] : [...new Set(placesOf(adoption).flatMap(misnamed))];
  const files = failed ? null : filesOf({ adoption, occupant, misnamed });
  const { add, conflicts, later, kept } = files ?? { add: [], conflicts: [], later: [], kept: [] };

  const rules = add.filter((f) => f.why === 'rules').map((f) => f.path);
  for (const at of INSTRUCTIONS.map(occupant)) if (['file', 'link'].includes(at?.is)) conflicts.push(...namesOf(at).map((path) => (rules.length ? { path, way: 'attach', to: rules } : { path, way: 'question', to: [] })));

  const stays = new Map(); // a file has one reason, the first one
  const stay = (paths, why) => { for (const path of paths) if (!stays.has(path)) stays.set(path, { path, why }); };
  stay(report.workflows.map((w) => w.path), 'workflow');
  stay(report.deployments.flatMap((d) => d.files), 'deployment');
  stay(report.aiFiles.map((f) => f.path), 'ai');
  stay([...kept, ...conflicts.map((c) => c.path)], 'other');

  const config = failed || files.ownConfig ? null : configOf({ facts, answers, moved: files.moved, release: report.mobile?.proposal, compare: add.some((f) => f.path === COMPARE_PATH) });
  return {
    version: PLAN_VERSION,
    state: 'ready',
    add,
    stays: [...stays.values()],
    conflicts,
    later,
    facts,
    config,
    configComplete: config !== null && !missing.length && !renames.length,
    configMissing: config ? missing : [],
    questions: [...settingQuestions(missing), ...report.questions],
    blockers: [...(failed ? [{ code: obstacles.length ? 'cannotPlan' : 'cannotPlanUnknown', level: 'stop', items: obstacles }] : []), ...(renames.length ? [{ code: 'folderCase', level: 'stop', items: renames }] : []), ...report.blockers],
    ...(report.mobile ? { mobile: report.mobile } : {}),
  };
}
