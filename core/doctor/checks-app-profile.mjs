// core/doctor/checks-app-profile.mjs — `app-profile` check (T14d, issue #318; design docs/rozhodnuti/2026-12-14-poradce-a-profily.md § 6).
// Offline (facts; only the profile flutter also reads project files, read-only): a config WITHOUT `app` = nothing is checked (today's behaviour). With it:
//  1. an unknown profile ID / an `undecided` with another profile = error (the schema refuses both; the check names the fix even for a hand-built config);
//  2. a profile of a later phase (decision D2: native Swift) = warning: it needs a Mac and the paid Apple membership and is not built yet.
//  3. T16d (#426): profile flutter, files of the project (read-only, regular files only): pubspec.yaml, pubspec.lock, design/tokens.json listed as an asset, codemagic.yaml (missing = warning; present = a note that iPhone builds go through Codemagic).
//     Other profiles: silence. Codemagic's token is never read (the factory does not hold it).
//  3b. T17d (#435): profile python-data, files of the project (read-only): requirements.txt with a sha256 hash for every package (the build installs with --require-hashes), pyproject.toml and src/app/main.py (the entry the scheduled run starts; missing = warning);
//     a note about the scheduled run (`app.schedule`, workflow app-schedule: cron, report issue; an invalid cron = warning) and about the GitHub environment `app-schedule` that holds the keys (a note: secrets cannot be read offline, never read at all).
//  4. T14i2: profile ios-swift with `runners.macos` naming your own (self-hosted) runner = a note (info); a hosted one is silent offline (see the online part for the cost).
// Online (GET only): the repository variable TEAMWAIN_PROFILE (the fast path of the profile gate) must be empty or equal the profile of the config: a different value
// skips the workflows of the REAL profile before their gate reads the config (error). A private repository with a web profile on Pages = warning (Pages on a private
// repository needs a paid GitHub plan; doctor cannot read the plan).
import { CATALOG, CONFIG_PROFILE_IDS, ENABLED_PHASE, appConfigProblems } from '#core/profiles/catalog.mjs';
import { PROFILE_VARIABLE, activeProfile, variableProblem } from '#core/profiles/gate.mjs';
import { DEFAULT_MACOS_RUNNER, isHostedMacos, macosRunner } from '#core/config/runners-macos.mjs';
import { stateOf, readText } from '#core/init/fs-safe.mjs';
import { appScheduleCron, appScheduleReportIssue } from '#core/init/workflows.mjs';
import { error, info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

const ID = 'app-profile';

/** The design tokens file the Flutter starter loads as an asset (`pubspec.yaml` -> `flutter: assets:`). One place for the path. */
export const FLUTTER_TOKENS_ASSET = 'design/tokens.json';
export const FLUTTER_FILES = Object.freeze({ pubspec: 'pubspec.yaml', lock: 'pubspec.lock', codemagic: 'codemagic.yaml' });

/** 'file' | 'missing' | 'unreadable' (a symlink or a directory in its place is NOT a file the build can use). Never throws. */
function fileState(root, rel) {
  if (typeof root !== 'string') return 'missing';
  try { return stateOf(root, rel); } catch { return 'unreadable'; }
}

/** Is the tokens file a list item of the pubspec (a commented line does not count)? */
const listsTokensAsset = (pubspecText) => pubspecText.split('\n').some((l) => new RegExp(`^\\s*-\\s*["']?${FLUTTER_TOKENS_ASSET.replace(/[./]/g, '\\$&')}["']?\\s*(#.*)?$`).test(l));

/** Offline findings of the profile `flutter` (T16d): the files the CI build and the Codemagic workflow need. */
function checkFlutterFiles(facts, t) {
  const root = facts.root;
  const out = [];
  const st = (rel) => fileState(root, rel);
  const pubspec = st(FLUTTER_FILES.pubspec);
  if (pubspec !== 'file') out.push(warn(ID, t('doctor.appProfile.flutterNoPubspec', { file: FLUTTER_FILES.pubspec })));
  else {
    if (st(FLUTTER_FILES.lock) !== 'file') out.push(warn(ID, t('doctor.appProfile.flutterNoLock', { file: FLUTTER_FILES.lock })));
    let text = '';
    try { text = readText(root, FLUTTER_FILES.pubspec); } catch { /* unreadable = treated like an empty file, the asset finding below says what to fix */ }
    if (st(FLUTTER_TOKENS_ASSET) !== 'file') out.push(warn(ID, t('doctor.appProfile.flutterNoTokensFile', { file: FLUTTER_TOKENS_ASSET })));
    else if (!listsTokensAsset(text)) out.push(warn(ID, t('doctor.appProfile.flutterNoTokensAsset', { file: FLUTTER_TOKENS_ASSET, pubspec: FLUTTER_FILES.pubspec })));
  }
  if (st(FLUTTER_FILES.codemagic) !== 'file') out.push(warn(ID, t('doctor.appProfile.flutterNoCodemagic', { file: FLUTTER_FILES.codemagic })));
  else out.push(info(ID, t('doctor.appProfile.flutterIosCodemagic', { file: FLUTTER_FILES.codemagic })));
  return out;
}

/** The files of the Python starter the build and the scheduled run need (one place for the paths). The environment is the one `templates/workflows/app-schedule.yml` names. */
export const PYTHON_FILES = Object.freeze({ lock: 'requirements.txt', project: 'pyproject.toml', entry: 'src/app/main.py', environment: 'app-schedule', secrets: 'APP_API_KEY, APP_BOT_TOKEN' });

/** Names of the packages of a pip requirements file that have no `--hash=sha256:` (a comment or a blank line is ignored). */
export function packagesWithoutHash(text) {
  const missing = [];
  let current = null;
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const pkg = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:==|>=|<=|~=|!=|>|<|@|;|\\|$)/);
    if (pkg && !line.startsWith('--')) { current = { name: pkg[1], hashed: false }; missing.push(current); continue; }
    if (current && /^--hash=sha256:[0-9a-f]{64}\s*\\?$/.test(line)) current.hashed = true;
  }
  return missing.filter((p) => !p.hashed).map((p) => p.name);
}

/** Offline findings of the profile `python-data` (T17d): the files of the starter, the scheduled run and the environment of the keys. */
function checkPythonFiles(facts, t) {
  const root = facts.root;
  const out = [];
  const st = (rel) => fileState(root, rel);
  if (st(PYTHON_FILES.lock) !== 'file') out.push(warn(ID, t('doctor.appProfile.pythonNoLock', { file: PYTHON_FILES.lock })));
  else {
    let text = '';
    try { text = readText(root, PYTHON_FILES.lock); } catch { /* unreadable = no package found, the finding above would be a guess */ }
    const bare = packagesWithoutHash(text);
    if (bare.length) out.push(warn(ID, t('doctor.appProfile.pythonNoHash', { file: PYTHON_FILES.lock, packages: bare.slice(0, 5).join(', ') + (bare.length > 5 ? ', ...' : '') })));
  }
  for (const rel of [PYTHON_FILES.project, PYTHON_FILES.entry]) if (st(rel) !== 'file') out.push(warn(ID, t('doctor.appProfile.pythonNoProject', { file: rel })));
  try {
    const cron = appScheduleCron(facts.config);
    const issue = appScheduleReportIssue(facts.config);
    out.push(info(ID, t(issue ? 'doctor.appProfile.pythonSchedule' : 'doctor.appProfile.pythonScheduleNoReport', { cron, issue })));
  } catch (e) {
    out.push(warn(ID, t('doctor.appProfile.pythonScheduleBad', { detail: String(e?.message ?? e).slice(0, 200) })));
  }
  out.push(info(ID, t('doctor.appProfile.pythonEnvironment', { name: PYTHON_FILES.environment, secrets: PYTHON_FILES.secrets })));
  return out;
}

export function checkAppProfile(facts) {
  const app = facts.config?.app;
  if (app === undefined) return [];
  const t = trOf(facts);
  if (app.profile !== undefined && !CONFIG_PROFILE_IDS.includes(app.profile)) {
    return [error(ID, t('doctor.appProfile.unknown', { value: JSON.stringify(String(app.profile).slice(0, 40)), allowed: CONFIG_PROFILE_IDS.join(', ') }))];
  }
  if (appConfigProblems(app).length) return [error(ID, t('doctor.appProfile.undecided'))];
  const profile = activeProfile(facts.config);
  const p = CATALOG[profile];
  const out = [];
  if (p.phase > ENABLED_PHASE) out.push(warn(ID, t(p.requiresMac ? 'doctor.appProfile.laterPhaseMac' : 'doctor.appProfile.laterPhase', { profile })));
  if (profile === 'flutter') out.push(...checkFlutterFiles(facts, t));
  if (profile === 'python-data') out.push(...checkPythonFiles(facts, t));
  // the job `ios` runs only for ios-swift: a note about an own runner (never a secret value: labels only)
  if (profile === 'ios-swift' && !isHostedMacos(macosRunner(facts.config))) out.push(info(ID, t('doctor.appProfile.macosOwnRunner', { value: JSON.stringify(macosRunner(facts.config)) })));
  return out;
}

/** Online part over a read-only client. Without the `app` section a missing / unreadable variable says nothing (the feature is not used); a SET variable is still compared. */
export async function checkAppProfileOnline(gh, facts) {
  const t = trOf(facts);
  const { config } = facts;
  const hasApp = config.app !== undefined;
  const repo = config.project.repo;
  const out = [];
  let value;
  try { value = (await gh.call('GET', `/repos/${repo}/actions/variables/${PROFILE_VARIABLE}`))?.value; } catch (e) {
    if (e?.status !== 404 && hasApp) out.push(warn('online-app-profile', t('doctor.online.cannotRead', { what: t('doctor.online.what.profileVariable', { name: PROFILE_VARIABLE }), status: e?.status ?? String(e?.message ?? e).slice(0, 60) })));
  }
  const problem = variableProblem(value, config);
  if (problem) out.push(error('online-app-profile', t(problem.kind === 'unknown' ? 'doctor.appProfile.variableUnknown' : 'doctor.appProfile.variableMismatch', { name: PROFILE_VARIABLE, profile: problem.profile, allowed: CONFIG_PROFILE_IDS.join(', ') })));
  const profile = activeProfile(config);
  const pagesPreview = hasApp && config.adapters?.deploy === 'pages' && CATALOG[profile].preview === 'pages-url';
  // T14i2: a macOS build on a GitHub-hosted runner costs minutes of a private repository (a higher rate than Linux; the message names no number); an own runner costs none
  const macosCost = hasApp && profile === 'ios-swift' && isHostedMacos(macosRunner(config));
  if (pagesPreview || macosCost) {
    let data;
    try { data = await gh.call('GET', `/repos/${repo}`); } catch { data = null; } // unreadable: the visibility is not judged (the Pages check reports what it can)
    if (data?.private === true) {
      if (pagesPreview) out.push(warn('online-app-profile', t('doctor.appProfile.privatePages', { repo })));
      if (macosCost) out.push(warn('online-app-profile', t('doctor.appProfile.macosCost', { repo, runner: DEFAULT_MACOS_RUNNER === macosRunner(config) ? DEFAULT_MACOS_RUNNER : JSON.stringify(macosRunner(config)) })));
    }
  }
  return out;
}
