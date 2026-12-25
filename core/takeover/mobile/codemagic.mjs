// core/takeover/mobile/codemagic.mjs: what a `codemagic.yaml` says: how each workflow starts, what it builds and where the app goes (T95f1, #923). PURE.
// What the file does not say, or says by a variable, is `unknown` / null, never a guess. The shape of a workflow is described in index.mjs.
import { fits, newBudget } from './budget.mjs';
import { isMap, lineOf, readYaml } from './yaml-read.mjs';
import { buildAt, buildNumberIn, commandsOf, maySend, testsIn } from './signs.mjs';
import { namesOf, safeId, safeName } from './words.mjs';

/** The GitHub App of the service (public id, seen on a working app 2026-12-23). The check it writes has the name of the workflow. */
export const CODEMAGIC_APP = Object.freeze({ id: 34548, slug: 'codemagic-ci-cd' });
const EVENTS = Object.freeze({ push: 'branch', pull_request: 'pullRequest', pull_request_labeled: 'pullRequest', tag: 'tag' });
const SMALL = new Set(['mac_mini', 'mac_mini_m1', 'mac_mini_m2']);
const BIG = /^(?:mac_mini_m[3-9]|mac_studio|mac_pro|linux_x\d|windows)/;
/** Android tracks of Google Play; any other name is a closed test of its own. */
const TRACKS = Object.freeze({ internal: 'internal', alpha: 'closed', beta: 'open', production: 'production' });
/** Keys of `publishing` that send no app anywhere. */
const SILENT = new Set(['email', 'slack']);
/** Keys of `publishing` that are read as a mapping, and their phone; in another shape we do not know where the app goes. */
const STORES = Object.freeze({ google_play: 'android', app_store_connect: 'ios', firebase: null });

const map = (v) => (isMap(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v : []);
/** true / false as written; missing = the documented default false; anything else (a variable) = null, not known. */
const flag = (v) => (v === undefined ? false : typeof v === 'boolean' ? v : null);
export const trackOf = (v) => (typeof v !== 'string' || !/^[\w.-]+$/.test(v) ? 'unknown' : Object.hasOwn(TRACKS, v) ? TRACKS[v] : 'closed');

const patternsOf = (v) => list(v).map((p) => ({ pattern: safeName(typeof p === 'string' ? p : map(p).pattern), include: flag(map(p).include ?? true) }));

function triggerOf(wf) {
  if (wf.triggering === undefined) return { on: ['manual'], tags: [], branches: [], condition: wf.when !== undefined };
  const t = map(wf.triggering);
  const events = t.events === undefined || t.events === null ? [] : Array.isArray(t.events) ? t.events : [t.events];
  const on = [...new Set(events.map((e) => (typeof e === 'string' && Object.hasOwn(EVENTS, e) ? EVENTS[e] : 'unknown')))];
  const readable = isMap(wf.triggering);
  return { on: !readable ? ['unknown'] : on.length ? on : ['manual'], tags: patternsOf(t.tag_patterns), branches: patternsOf(t.branch_patterns), condition: wf.when !== undefined };
}

/** Who gives the app to people after the check of Apple: true = it goes out by itself, false = a person. The default could not be checked in the documentation, so a missing value is not known. */
const RELEASE = Object.freeze({ MANUAL: false, AFTER_APPROVAL: true, SCHEDULED: true });
const releaseOf = (v) => (typeof v === 'string' && Object.hasOwn(RELEASE, v) ? RELEASE[v] : null);

/** A step written as a text or as `{ script }`; any other shape has no commands we could read (`script: null`). */
const stepsOf = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [null]).map((s) => (typeof s === 'string' ? { script: s } : map(s)));
const unreadable = (steps) => steps.some((s) => typeof s.script !== 'string');
const textOf = (steps) => commandsOf(steps.map((s) => (typeof s.script === 'string' ? s.script : '')));

function deliveriesOf(wf, vars, steps) {
  const p = wf.publishing;
  const out = [];
  const add = (platform, to, more = {}) => out.push({ platform, to, draft: null, review: null, ...more });
  if (p !== undefined && p !== null && !isMap(p)) add(null, 'unknown');
  for (const [key, given] of Object.entries(map(p))) {
    const v = map(given);
    if (SILENT.has(key)) continue;
    if (Object.hasOwn(STORES, key) && !isMap(given)) add(STORES[key], 'unknown');
    else if (key === 'google_play') {
      const held = v.changes_not_sent_for_review === true;
      // the variable GOOGLE_PLAY_TRACK wins over the track in the file
      add('android', Object.hasOwn(vars, 'GOOGLE_PLAY_TRACK') ? trackOf(vars.GOOGLE_PLAY_TRACK) : trackOf(v.track), { draft: flag(v.submit_as_draft), ...(held ? { held } : {}) });
    } else if (key === 'app_store_connect') {
      add('ios', 'testflight', { draft: false, review: flag(v.submit_to_testflight) });
      const store = flag(v.submit_to_app_store);
      if (store !== false) add('ios', 'app-store', { draft: false, review: store, release: releaseOf(v.release_type) });
    } else if (key === 'firebase') {
      const phones = ['android', 'ios'].filter((x) => v[x] !== undefined);
      if (phones.length) phones.forEach((x) => add(x, 'firebase', { draft: false })); else add(null, 'unknown');
    } else if (key === 'scripts') {
      const after = stepsOf(given);
      if (unreadable(after) || maySend(textOf(after))) add(null, 'unknown');
    } else add(null, 'unknown');
  }
  if (unreadable(steps) || maySend(textOf(steps))) add(null, 'unknown');
  return out;
}

const exact = (key, v) => typeof v === 'string' && ((key === 'flutter' && v === 'fvm') || /^v?\d+(?:\.\d+)+$/.test(v));

/** What is tried before the upload. A step whose failure is ignored stops nothing: `ignored` = what runs only in such steps. A value of `ignore_failure` we do not know proves nothing either way. */
function triesOf(steps, vars) {
  const kept = Object.values(vars).filter((v) => typeof v === 'string' && /\s/.test(v)); // a command may be kept in a variable
  const tried = (test) => testsIn([textOf(steps.filter((s) => test(s.ignore_failure ?? false))), ...kept].join('\n'));
  const all = tried(() => true);
  if (steps.every((s) => (s.ignore_failure ?? false) === false)) return { ...all, ignored: [] };
  const sure = tried((v) => v === false);
  const maybe = tried((v) => v !== true);
  const one = (k) => (sure[k] === true ? true : maybe[k] !== false || all[k] === null ? null : false);
  return { unit: one('unit'), trial: one('trial'), ignored: ['unit', 'trial'].filter((k) => all[k] === true && sure[k] !== true) };
}

function workflowOf(id, wf, line) {
  const env = map(wf.environment);
  const vars = map(env.vars);
  const steps = stepsOf(wf.scripts);
  const commands = textOf(steps);
  const deliveries = deliveriesOf(wf, vars, steps);
  const at = buildAt(commands);
  const made = list(wf.artifacts).filter((a) => typeof a === 'string').join('\n');
  const has = {
    android: at.android >= 0 || env.android_signing !== undefined || /\.(?:aab|apk)\b/.test(made) || deliveries.some((d) => d.platform === 'android'),
    ios: at.ios >= 0 || env.ios_signing !== undefined || /\.ipa\b/.test(made) || deliveries.some((d) => d.platform === 'ios'),
  };
  const machine = wf.instance_type;
  return {
    id: safeId(id), name: safeName(wf.name), line,
    trigger: triggerOf(wf),
    platforms: ['android', 'ios'].filter((p) => has[p]),
    deliveries,
    buildNumber: buildNumberIn(commands),
    groups: namesOf(env.groups), variables: namesOf(Object.keys(vars)),
    unpinned: [...(/\bflutter\b/.test(commands) && !exact('flutter', env.flutter) ? ['flutter'] : []), ...(has.ios && !exact('xcode', env.xcode) ? ['xcode'] : [])],
    xcode: exact('xcode', env.xcode) ? Number.parseInt(env.xcode, 10) : null,
    androidFirst: at.android >= 0 && at.ios > at.android,
    machine: SMALL.has(machine) ? 'small' : typeof machine === 'string' && BIG.test(machine) ? 'big' : 'unknown',
    tests: triesOf(steps, vars),
  };
}

/** @returns {{ service: string, separate: boolean | null, workflows: object[], incomplete: boolean }} throws `YamlProblem` when the file cannot be read for sure */
export function readCodemagic(text, budget = newBudget()) {
  const root = readYaml(text);
  if (!isMap(root) || !isMap(root.workflows)) return { service: 'codemagic', separate: null, workflows: [], incomplete: true };
  const entries = Object.entries(root.workflows);
  const workflows = entries.filter(([, wf]) => isMap(wf) && fits(wf, budget)).map(([id, wf]) => workflowOf(id, wf, lineOf(root.workflows, id) ?? null));
  const both = workflows.some((w) => w.platforms.length > 1);
  const all = new Set(workflows.flatMap((w) => w.platforms));
  const unsure = workflows.some((w) => w.platforms.length === 0) || workflows.length < entries.length;
  return { service: 'codemagic', separate: both ? false : all.size < 2 || unsure ? null : true, workflows, incomplete: workflows.length < entries.length };
}
