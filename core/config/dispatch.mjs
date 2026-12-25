// Dispatcher data of the project (files.dispatch, T2l1b). New in the port: upstream read deploy/dispatch.json from its own checkout.
// The project file holds routines and the values it wants to change; everything else defaults to the upstream values (DISPATCH_DEFAULTS).
// The time zone of the token watch (weekReset, workWeek) is `project.timezone` unless the file sets its own. Never reads outside the project root (loadProjectFile).
import { loadProjectConfig, projectRoot, readDispatchSource } from './index.mjs';
import { upgradeDispatch } from './dispatch-legacy.mjs';
import { dispatchProblems, problemText } from './dispatch-shape.mjs';
import { pickLanguage, translator } from '#core/i18n/index.mjs';
import { validateDispatch } from '#core/dispatch/dispatch-model.mjs';
import { BUDGET_DEFAULTS, validateTokenBudget } from '#core/dispatch/usage-ledger.mjs';

/** Upstream values (deploy/dispatch.json @ the imported SHA) of the sections whose numbers are policy, not project data. Frozen copy; `timezone` is filled in per project. Not defaulted: routines, `captain`, `chat`, `revize`, `label` (human gates, model-only paths, rule files, canary), `factoryRepos` (project data). T2l3: the watches (upstream deploy/dispatch.json) - the owner's own workflow in `mergeWatch.allowed` is project data. */
export const DISPATCH_DEFAULTS = Object.freeze({
  models: { small: 'haiku', medium: 'sonnet', large: 'opus' }, // T2l2: tier → model (planning is done in tiers; defaults = the upstream models)
  model: { extraOpusPaths: [], escalateAfterFailures: 2, order: ['haiku', 'sonnet', 'opus'] },
  tick: { maxFiresPerTick: 30, maxParallelHelpers: 4, inFlightTimeoutMin: 90, cooldownMin: 30, fireTimeoutMs: 15000, ledgerRetentionDays: 60, maxFailuresPerHead: 2 },
  adaptive: {
    enabled: true, hardMax: 999, sessionHours: 1, trainSlack: 1.5, helperRatio: 1, defaultTempo: 'naplno',
    tempo: { usporne: { underPlan: false, maxImpl: 1 }, normalne: { underPlanGapPct: 20, forecastMarginPct: 15, underPlanMinImpl: 3 }, naplno: { underPlanGapPct: 0, forecastMarginPct: 0, unlimited: true, helpersAtMax: true } },
  },
  stallWatch: { enabled: true, minQueue: 5, limits: { 'fronta-prazdna': 30, 'ceka-na-chat': 20, 'oprava-stoji': 30, 'chat-ok-bez-stitku': 30, 'ready-nesloucene': 90, blokovane: 30, 'fronta-mala': 30 } },
  mergeWatch: { enabled: true, allowed: { 'github-actions[bot]': 'any' } },
  flowWatch: { enabled: true, live: true, limits: { zadani: 1440, 've-fronte': 360, session: 180, 'recenze-A': 60, 'ceka-na-chat': 20, opravar: 60, 'needs-human': 30, 'chat-ok': 30, ready: 75, 'ceka-na-klepnuti-B': 480, brana: 40, nasazeni: 60, overeno: 1440, sirotek: 1440 } },
  canaryWatch: { enabled: true },
  metrics: { enabled: true, hour: 6 },
  // T2l4: the bot commands, the state issue, the signing of the B reviewer. Everything is OFF until the project sets it (no issue number, no key file = nothing is read or written).
  bot: { maxParallelSessionsCeiling: 6 },
  stateIssue: { number: null },
  commands: { enabled: false, issue: null, maxAgeMin: 60, keyFile: null },
  sign: { socket: null, keyFile: null },
  tokenBudget: { ...BUDGET_DEFAULTS }, // T23c (#431): per-task limit - % of the week and the number of rounds (Implementer + Fixer); `budgetPct:` in an issue header may override the %
  tokenWatch: {
    mode: 'owner',
    safetyPct: 90,
    askAfterH: 4,
    askAt: ['09:00', '13:00', '17:00'],
    workWeek: { days: [1, 2, 3, 4, 5] },
    weekReset: { weekday: 1, time: '22:00' },
    dailyPacePct: 25,
    reservePct: 10,
    milestoneSharePct: 70,
    opusSharePlan: 0.35,
    opusShareMinUsedPct: 10,
    opusShareMinRuns: 8,
    opusShareAffectsStage: false,
    pctPerUnitInitial: 0.25,
    ewmaAlpha: 0.3,
    unitsPerRun: { 'implementator:sonnet': 4, 'implementator:opus': 10, 'recenzent:sonnet': 1, 'recenzent:opus': 3, 'chat:opus': 3, 'chat:sonnet': 1, 'opravar:sonnet': 2, 'opravar:opus': 5, 'dorovnani:sonnet': 1, 'dorovnani:haiku': 0.5, 'opravar:haiku': 1, 'recenzent:haiku': 0.5, 'revize:sonnet': 1, 'zadavatel:sonnet': 2 },
    thresholds: { yellowAheadPct: 10, yellowEarlyPct: 50, yellowEarlyDay: 2, redPct: 80, stopPct: 95, maxMeasureAgeH: 24, freshMeasureH: 6 },
    endgame: { hours: 48, redPct: 95, stopPct: 99, reserveHours: 12, reservePct: 3 },
  },
});

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Deep merge of plain objects (project wins); arrays and scalars are replaced, never merged. */
function merge(base, over) {
  if (!isPlain(base) || !isPlain(over)) return over === undefined ? structuredClone(base) : over;
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(over)) out[k] = k in out ? merge(out[k], v) : v;
  return out;
}

/** The project's dispatch data with defaults filled in (pure; no validation). */
export function withDispatchDefaults(raw, { timezone = 'UTC' } = {}) {
  const base = structuredClone(DISPATCH_DEFAULTS);
  base.tokenWatch.weekReset.timezone = timezone;
  base.tokenWatch.workWeek.timezone = timezone;
  return merge(base, isPlain(raw) ? raw : {});
}

/** Validated dispatch config of the project; throws when `files.dispatch` is not set, unreadable or invalid. */
export function loadDispatchConfig(root = projectRoot()) {
  const config = loadProjectConfig(root);
  if (!config.files.dispatch) throw new Error('files.dispatch is not set in teamwain.config.json (the Dispatcher has no data)');
  // T94m: a field nobody reads stops the start instead of being ignored; the first problem fits the one line of the Dispatcher, `teamwain doctor` lists them all
  const source = readDispatchSource(root, config);
  const problems = dispatchProblems(source, { defaults: DISPATCH_DEFAULTS, repo: config.project.repo });
  if (problems.length) throw new Error(`${problems[0].file ?? config.files.dispatch}${problems.length > 1 ? ` (${problems.length}x, teamwain doctor)` : ''}: ${problemText(problems[0], translator(pickLanguage({ config })))}`);
  const cfg = validateDispatch(withDispatchDefaults(upgradeDispatch(source.raw, source.registry).data, { timezone: config.project.timezone }));
  validateTokenBudget(cfg.tokenBudget); // T23c: an invalid budget = a configuration error (fail closed: the tick does not start)
  return cfg;
}
