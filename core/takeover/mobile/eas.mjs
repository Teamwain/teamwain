// core/takeover/mobile/eas.mjs: what an `eas.json` says (T95f1, #923). PURE. A build profile is one workflow; `submit` of the same name says where the app goes.
// The file does not say how a build starts, nor that `submit` is ever run: both stay unknown and are asked about.
import { readEasJson } from '#core/mobile/version-files.mjs';
import { fits, newBudget } from './budget.mjs';
import { trackOf } from './codemagic.mjs';
import { namesOf, safeId } from './words.mjs';
import { YAML_LIMITS } from './yaml-read.mjs';

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const map = (v) => (isMap(v) ? v : {});
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);

/** A profile with everything it `extends`; null = it extends something that is not there, or itself. */
function whole(profiles, name, seen = []) {
  const p = own(profiles, name);
  if (!isMap(p) || seen.includes(name) || seen.length > 20) return null;
  if (p.extends === undefined) return p;
  const base = typeof p.extends === 'string' ? whole(profiles, p.extends, [...seen, name]) : null;
  if (!base) return null;
  const merged = { ...base, ...p };
  for (const k of ['env', 'android', 'ios']) if (isMap(base[k]) && isMap(p[k])) merged[k] = { ...base[k], ...p[k] };
  return merged;
}

const DRAFT = Object.freeze({ draft: true, completed: false, inProgress: false });

function deliveriesOf(build, submit) {
  const out = [];
  if (build.distribution === 'internal') out.push({ platform: null, to: 'link', draft: false, review: null });
  if (submit === null) out.push({ platform: null, to: 'unknown', draft: null, review: null });
  if (isMap(submit?.android)) {
    const a = submit.android;
    out.push({ platform: 'android', to: a.track === undefined ? 'internal' : trackOf(a.track), draft: (typeof a.releaseStatus === 'string' ? own(DRAFT, a.releaseStatus) : null) ?? null, review: null, ...(a.changesNotSentForReview === true ? { held: true } : {}) });
  }
  if (isMap(submit?.ios)) out.push({ platform: 'ios', to: 'testflight', draft: false, review: null });
  if (!out.length && build.developmentClient !== true) out.push({ platform: null, to: 'unknown', draft: null, review: null }); // `eas submit` also works without a profile here
  return out;
}

const xcodeOf = (image) => { const m = /xcode-(\d+)\.\d/.exec(typeof image === 'string' ? image : ''); return m ? Number(m[1]) : null; };

/** @returns the same shape as `readCodemagic`; null when the text is not a readable JSON object */
export function readEas(text, budget = newBudget()) {
  if (text.length > YAML_LIMITS.chars) return null;
  let root;
  try { root = JSON.parse(text); } catch { return null; }
  if (!isMap(root)) return null;
  const builds = map(root.build);
  const submits = map(root.submit);
  const buildNumber = readEasJson(text).some((r) => r.remote) ? 'service' : 'project';
  let incomplete = !isMap(root.build) || (root.submit !== undefined && !isMap(root.submit));
  const read = new Set();
  const workflows = Object.keys(builds).flatMap((id) => {
    const build = budget.left > 0 ? whole(builds, id) : null;
    const submit = !build || own(submits, id) === undefined ? undefined : whole(submits, id);
    if (!build || !fits([build, submit], budget)) { incomplete = true; return []; }
    read.add(id);
    const xcode = xcodeOf(map(build.ios).image);
    const named = ['android', 'ios'].filter((p) => isMap(build[p]) || isMap(submit?.[p]));
    return [{
      id: safeId(id), name: safeId(id), line: null,
      trigger: { on: ['unknown'], tags: [], branches: [], condition: false },
      platforms: named.length === 2 ? named : [], // a profile can build both; one named phone does not say the other is not built
      deliveries: deliveriesOf(build, submit),
      buildNumber, groups: namesOf([build.environment]), variables: namesOf(Object.keys(map(build.env))),
      unpinned: xcode === null ? ['xcode'] : [], xcode,
      androidFirst: false, machine: 'unknown', tests: { unit: null, trial: null },
    }];
  });
  // `eas submit --profile x` also takes a profile that has no build of the same name: it builds nothing, but it sends the app
  const apart = Object.keys(submits).filter((id) => !read.has(id)).flatMap((id) => {
    const submit = budget.left > 0 ? whole(submits, id) : undefined;
    if (submit === undefined || !fits(submit, budget)) { incomplete = true; return []; }
    return [{
      id: safeId(id), name: safeId(id), line: null,
      trigger: { on: ['unknown'], tags: [], branches: [], condition: false },
      platforms: [], deliveries: deliveriesOf({}, submit), buildNumber, groups: [], variables: [], unpinned: [], xcode: null,
      androidFirst: false, machine: 'unknown', tests: { unit: null, trial: null },
    }];
  });
  return { service: 'eas', separate: true, workflows: [...workflows, ...apart], incomplete }; // the service builds each phone on its own machine
}
