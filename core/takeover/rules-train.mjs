// core/takeover/rules-train.mjs — T94k (#966): the merging data a project has today, over the blank ones of Teamwain. Of two values the stricter one holds. A key or a shape we do not know throws:
// the file then counts as not understood. What we know and do not carry over is returned by name (`trainLeft`), never dropped in silence.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { validTapFiles } from '#core/approval/wf-veto.mjs';
import { validTimezone } from '#core/dispatch/ai-mode.mjs';
import { TEMPLATES_DIR } from '#core/init/plan.mjs';
import { isSafeGlob } from '#core/risk/risk.mjs';
import { widened, withFolder } from './globs.mjs';

const BLANK = JSON.parse(readFileSync(join(TEMPLATES_DIR, 'starter', 'release-train.json'), 'utf8'));
export const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const isTexts = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x !== '');
export const isNote = (key) => ['schemaVersion', '$schema'].includes(key) || /^[$_]?comment$/.test(key);
/** Throws on a key we do not know: it may be a rule we would silently drop. */
export const onlyKnown = (o, known) => { if (Object.keys(o).some((k) => !known.includes(k) && !isNote(k))) throw new Error('unknown key'); };

const must = (ok, what) => { if (!ok) throw new Error(what); };
/** A section of the file; missing = empty. */
const section = (data, key, known) => { const v = data[key] === undefined ? {} : data[key]; must(isMap(v), key); onlyKnown(v, known); return v; };
const number = (v) => { must(Number.isFinite(v) && v >= 0, 'number'); return v; };
const least = (ours, today) => (today === undefined ? ours : Math.min(ours, number(today)));
const most = (ours, today) => (today === undefined ? ours : Math.max(ours, number(today)));
const texts = (v = []) => { must(isTexts(v), 'list'); return v; };
const paths = (v) => { must(texts(v).every(isSafeGlob), 'path'); return v ?? []; };
const both = (ours, more) => [...new Set([...ours, ...more])];
const common = (ours, today) => ours.filter((x) => today.includes(x));
const times = (v) => { must(texts(v).every((x) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(x)), 'time'); return v; };
const only = (o, key, check) => (o[key] === undefined ? {} : { [key]: check(o[key]) });

const RECENZENT = ['maxFiles', 'maxAgeDays', 'signWaitMin'];
const RECENZENT_LEFT = ['publicKey', 'reviewShaContext', 'approvedMark', 'fixMark', 'reportMark', 'riskBMark'];
/** `mode`, `requireTap`, `workflowVeto` and `tapOnManual` may only make approving easier; ours is the strictest, a person approves every risk B change (the report says so). */
const RISK_B = ['mode', 'requireTap', 'workflowVeto', 'tapOnManual', 'vetoNight', 'vetoMin', 'vetoHours', 'tapSlots', 'tapPaths', 'vetoPaths', 'trustRoots', 'trustClosure', 'moneyWords', 'workflowTapFiles', 'recenzent'];

function riskBOf(ours, data) {
  const today = section(data, 'riskB', RISK_B);
  const recenzent = section(today, 'recenzent', [...RECENZENT, ...RECENZENT_LEFT]);
  if (today.moneyWords !== undefined) { must(typeof today.moneyWords === 'string' && today.moneyWords, 'moneyWords'); new RegExp(today.moneyWords); }
  const given = data.riskB !== undefined;
  const tapFiles = validTapFiles(today.workflowTapFiles); // a missing or damaged list = every workflow waits for a person
  return {
    ...ours,
    ...only(today, 'tapSlots', times), ...only(today, 'vetoHours', times), ...only(today, 'moneyWords', (v) => v),
    vetoNight: ours.vetoNight && (!given || today.vetoNight === true),
    vetoMin: most(ours.vetoMin, today.vetoMin),
    tapPaths: both(ours.tapPaths, paths(today.tapPaths)),
    vetoPaths: given ? common(ours.vetoPaths, paths(today.vetoPaths)) : ours.vetoPaths,
    trustRoots: both(ours.trustRoots, paths(today.trustRoots)),
    trustClosure: both(ours.trustClosure, paths(today.trustClosure)),
    workflowTapFiles: tapFiles.length ? both(ours.workflowTapFiles, tapFiles) : [],
    recenzent: { ...ours.recenzent, maxFiles: least(ours.recenzent.maxFiles, recenzent.maxFiles), maxAgeDays: least(ours.recenzent.maxAgeDays, recenzent.maxAgeDays), ...only(recenzent, 'signWaitMin', number) },
  };
}

/** The blank data with the rules of today in them. Throws on what we do not understand. */
export function mergeTrain(blank, data) {
  onlyKnown(data, ['timezone', 'windows', 'toleranceMin', 'labels', 'redCheckWatch', 'riskB', 'limits', 'docsOnly', 'shared', 'deploy', 'names']);
  const labels = data.labels === undefined ? {} : data.labels;
  must(isMap(labels) && isTexts(Object.values(labels)), 'labels');
  must(data.names === undefined || isMap(data.names), 'names');
  must(data.timezone === undefined || validTimezone(data.timezone), 'timezone');
  const windows = section(data, 'windows', ['captain', 'deploy']);
  const late = section(data, 'toleranceMin', Object.keys(blank.toleranceMin));
  const limits = section(data, 'limits', Object.keys(blank.limits));
  const docs = section(data, 'docsOnly', Object.keys(blank.docsOnly));
  const shared = section(data, 'shared', Object.keys(blank.shared));
  const deploy = section(data, 'deploy', ['workflow', 'mode', 'group', 'includeCritical', 'hotfixMaxFunctions']);
  return {
    ...blank,
    ...only(data, 'timezone', (v) => v), ...only(data, 'redCheckWatch', texts),
    windows: { ...blank.windows, ...only(windows, 'captain', times), ...only(windows, 'deploy', times) },
    toleranceMin: { ...blank.toleranceMin, ...Object.fromEntries(Object.entries(late).map(([k, v]) => [k, number(v)])) },
    labels: { ...blank.labels, ...labels },
    riskB: riskBOf(blank.riskB, data),
    limits: Object.fromEntries(Object.entries(blank.limits).map(([k, v]) => [k, least(v, limits[k])])),
    docsOnly: Object.fromEntries(Object.entries(blank.docsOnly).map(([k, v]) => [k, common(v, texts(docs[k]))])),
    shared: { titleTag: shared.titleTag === undefined ? blank.shared.titleTag : texts([shared.titleTag])[0], basenames: both(blank.shared.basenames, texts(shared.basenames)), prefixes: both(blank.shared.prefixes, texts(shared.prefixes)) },
    deploy: { ...blank.deploy, includeCritical: blank.deploy.includeCritical && deploy.includeCritical !== false, hotfixMaxFunctions: least(blank.deploy.hotfixMaxFunctions, deploy.hotfixMaxFunctions) },
  };
}

/** What a readable file says and we do not carry over: names of the keys. A value that is the same as ours is no loss. */
export function trainLeft(data) {
  mergeTrain(BLANK, data);
  const differs = (from, keys, today, ours) => keys.filter((k) => today?.[k] !== undefined && !isDeepStrictEqual(today[k], ours?.[k])).map((k) => `${from}${k}`);
  return [...differs('deploy.', ['workflow', 'mode', 'group'], data.deploy, BLANK.deploy), ...differs('', ['names'], data, BLANK), ...differs('riskB.recenzent.', RECENZENT_LEFT, data.riskB?.recenzent, BLANK.riskB.recenzent)];
}

/** Lists of places that wait for a person today also when an automation approves the rest. (`vetoPaths` are the opposite: only a pattern that is also ours stays.) */
const WAITING = Object.freeze(['tapPaths', 'trustRoots', 'trustClosure']);
/** The data with those lists in patterns Teamwain reads at least as wide. Throws on one we do not understand. */
export const readableTrain = (data, files) => (data.riskB === undefined ? data : { ...data, riskB: { ...data.riskB, ...Object.fromEntries(WAITING.filter((k) => data.riskB[k] !== undefined).map((k) => [k, data.riskB[k].map(widened).flatMap((p) => withFolder(p, files))])) } });
export const trainPaths = ({ riskB = {} }) => WAITING.flatMap((k) => riskB[k] ?? []);
