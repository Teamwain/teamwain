// core/profiles/advisor-result.mjs — parse and validate the advisor result `teamwain-profile/1` (T14b, issue #316; design § 5). Pure: text in, verdict out, no I/O, no network.
// The text comes from an AI in somebody else's chat, so it is untrusted: the block is data, the profile is only a choice from the catalog,
// every parameter is a fixed enum, display texts are shown and NEVER used in `run:`, a shell or a path, and the rules (select.mjs) are re-evaluated here.
import {
  AUDIENCES, BLOCK_MARKER, BUDGETS, DATA_MODES, DEVICES, DISTRIBUTIONS, EXPERIENCES, HAS_KEYS, KINDS, LIMITS, NATIVE_FEATURES, OFFLINE_MODES,
  RESULT_SCHEMA, UNSURE_PROFILE, VISIBILITIES, appSection, isProfileId, simplerProfile,
} from './catalog.mjs';
import { selectProfile } from './select.mjs';

const TOP_KEYS = ['schema', 'profile', 'params', 'appName', 'firstWin', 'why'];
const REQUIRED_TOP = ['schema', 'profile', 'params', 'appName'];
const PARAM_KEYS = ['audience', 'devices', 'distribution', 'data', 'offline', 'visibility', 'has', 'budget', 'native', 'unknown', 'kind', 'experience', 'sameUi'];
const REQUIRED_PARAMS = ['audience', 'devices', 'distribution', 'data', 'offline', 'visibility', 'has', 'budget'];
const APP_NAME = /^[\p{L}\p{N}](?:[\p{L}\p{N} -]{0,38}[\p{L}\p{N}])?$/u;   // letters, digits, space, hyphen; max 40 (LIMITS.appNameMax)
const BAD_TEXT = /[\p{Cc}​-‏‪-‮⁠-⁩﻿]/u;  // control characters, zero-width and bidi overrides
const SAFE_PATH = /[^A-Za-z0-9_.[\]-]/g;
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** An error is `{ code, path }` (codes have texts `profiles.error.<code>`); the path only ever echoes a sanitised, shortened key, never a value. */
const err = (code, path = '') => ({ code, path: String(path).replace(SAFE_PATH, '?').slice(0, 60) });

/** Find the ONE result block in a text: the marker line, then a ```json fence. Returns `{ json }` or `{ errors }`. Line based, so a string inside the JSON cannot end the fence. */
export function extractBlock(text) {
  if (typeof text !== 'string') return { errors: [err('not-text')] };
  if (Buffer.byteLength(text, 'utf8') > LIMITS.inputMaxBytes) return { errors: [err('input-too-large')] };
  // Any other version of the marker is a clear error, never a guess (a v1 marker with odd spacing is simply "no block"). `-{2}`: Semgrep takes the plain spelling for an HTML comment and reads nothing of the file.
  if ([...text.matchAll(/<!-{2}\s*teamwain-profile\s+v(\S*?)\s*-->/g)].some((m) => m[1] !== '1')) return { errors: [err('unsupported-version')] };
  const count = text.split(BLOCK_MARKER).length - 1;
  if (count === 0) return { errors: [err('no-block')] };
  if (count > 1) return { errors: [err('multiple-blocks')] };
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const marks = lines.reduce((acc, l, n) => (l.trim() === BLOCK_MARKER ? [...acc, n] : acc), []);
  if (marks.length !== 1) return { errors: [err('no-block')] };   // the marker sits inside a line of prose
  let i = marks[0] + 1;
  while (i < lines.length && lines[i].trim() === '') i += 1;
  if (!/^```json\s*$/i.test(lines[i] ?? '')) return { errors: [err('no-fence')] };
  const body = [];
  for (i += 1; i < lines.length && lines[i].trim() !== '```'; i += 1) body.push(lines[i]);
  if (i >= lines.length) return { errors: [err('no-fence')] };
  const json = body.join('\n');
  if (Buffer.byteLength(json, 'utf8') > LIMITS.blockMaxBytes) return { errors: [err('block-too-large')] };
  return { json };
}

const inEnum = (v, set) => typeof v === 'string' && set.includes(v);
function checkKeys(obj, allowed, required, at, errors) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) errors.push(err('unknown-key', at ? `${at}.${k}` : k));
  for (const k of required) if (!Object.hasOwn(obj, k)) errors.push(err('missing-key', at ? `${at}.${k}` : k));
}
function checkSet(value, set, at, errors) {
  if (!Array.isArray(value)) return errors.push(err('bad-type', at));
  if (value.length > set.length) errors.push(err('too-many', at));
  if (new Set(value).size !== value.length) errors.push(err('duplicate-item', at));
  value.forEach((v, i) => { if (!inEnum(v, set)) errors.push(err('bad-value', `${at}[${i}]`)); });
  return undefined;
}
function checkText(value, max, at, errors) {
  if (typeof value !== 'string') return errors.push(err('bad-type', at));
  if ([...value].length > max) errors.push(err('too-long', at));
  if (BAD_TEXT.test(value)) errors.push(err('bad-chars', at));
  return undefined;
}

function checkParams(p, errors) {
  if (!plain(p)) return errors.push(err('bad-type', 'params'));
  checkKeys(p, PARAM_KEYS, REQUIRED_PARAMS, 'params', errors);
  for (const [k, set] of [['audience', AUDIENCES], ['distribution', DISTRIBUTIONS], ['data', DATA_MODES], ['offline', OFFLINE_MODES], ['visibility', VISIBILITIES], ['budget', BUDGETS], ['experience', EXPERIENCES], ['kind', KINDS]]) {
    if (Object.hasOwn(p, k) && !inEnum(p[k], set)) errors.push(err('bad-value', `params.${k}`));
  }
  if (Object.hasOwn(p, 'devices')) checkSet(p.devices, DEVICES, 'params.devices', errors);
  if (Object.hasOwn(p, 'native')) checkSet(p.native, NATIVE_FEATURES, 'params.native', errors);
  if (Object.hasOwn(p, 'unknown') && !(Number.isInteger(p.unknown) && p.unknown >= 0 && p.unknown <= LIMITS.unknownMax)) errors.push(err('bad-value', 'params.unknown'));
  if (Object.hasOwn(p, 'sameUi') && typeof p.sameUi !== 'boolean') errors.push(err('bad-type', 'params.sameUi'));
  if (Object.hasOwn(p, 'has')) {
    if (!plain(p.has)) errors.push(err('bad-type', 'params.has'));
    else {
      checkKeys(p.has, HAS_KEYS, HAS_KEYS, 'params.has', errors);
      for (const k of HAS_KEYS) if (Object.hasOwn(p.has, k) && typeof p.has[k] !== 'boolean') errors.push(err('bad-type', `params.has.${k}`));
    }
  }
  return undefined;
}

/**
 * T147 (#1329): shared data come later, from the last page of the wizard: `<!-- teamwain-shared-later v1 true -->` on a line of its own BESIDE the block. Not a key of the block on purpose:
 * a project made from an older template checks it with its own older version, which refuses an unknown key and stops the installation, while text around the block never mattered to any version.
 * @returns {{ value?: boolean, errors: object[] }} no line = no value; anything but one line with `true` or `false` is an error
 */
function sharedLaterOf(text) {
  const lines = text.split(/\r\n?|\n/).map((l) => l.trim()).filter((l) => /^<!--\s*teamwain-shared-later\b/.test(l));
  if (!lines.length) return { errors: [] };
  const said = lines.length === 1 ? /^<!-- teamwain-shared-later v1 (true|false) -->$/.exec(lines[0]) : null;
  return said ? { value: said[1] === 'true', errors: [] } : { errors: [err('bad-value', 'sharedLater')] };
}

/** Structural validation of a parsed result object. Returns `{ errors }` (empty = valid) and the normalised `result` (defaults filled, text NFC) when valid. */
export function validateResult(obj) {
  const errors = [];
  if (!plain(obj)) return { errors: [err('not-object')] };
  if (typeof obj.schema === 'string' && obj.schema !== RESULT_SCHEMA && /^teamwain-profile\/\S+$/.test(obj.schema)) return { errors: [err('unsupported-version', 'schema')] };
  if (obj.schema !== RESULT_SCHEMA) return { errors: [err('wrong-schema', 'schema')] };
  checkKeys(obj, TOP_KEYS, REQUIRED_TOP, '', errors);
  if (Object.hasOwn(obj, 'profile') && !(typeof obj.profile === 'string' && isProfileId(obj.profile))) errors.push(err('bad-value', 'profile'));
  if (Object.hasOwn(obj, 'params')) checkParams(obj.params, errors);
  if (Object.hasOwn(obj, 'appName')) {
    const name = typeof obj.appName === 'string' ? obj.appName.normalize('NFC') : null;
    if (name === null) errors.push(err('bad-type', 'appName'));
    else if (!APP_NAME.test(name) || [...name].length > LIMITS.appNameMax) errors.push(err('bad-app-name', 'appName'));
  }
  for (const k of ['firstWin', 'why']) if (Object.hasOwn(obj, k)) checkText(obj[k], LIMITS.textMax, k, errors);
  if (errors.length) return { errors };
  const { params } = obj;
  return {
    errors,
    result: {
      schema: RESULT_SCHEMA, profile: obj.profile, appName: obj.appName.normalize('NFC'),
      firstWin: (obj.firstWin ?? '').normalize('NFC'), why: (obj.why ?? '').normalize('NFC'),
      params: { ...params, devices: [...params.devices], native: [...(params.native ?? [])], unknown: params.unknown ?? 0, kind: params.kind ?? 'app', experience: params.experience ?? 'none', sameUi: params.sameUi ?? false, has: { ...params.has } },
    },
  };
}

/**
 * Re-evaluate the rules over the params and compare with what the AI claims (§ 5, decision D3): on a disagreement the SIMPLER profile wins, never a silent pick.
 * @returns {{ profile: string, claimed: string, computed: string, agreed: boolean, rule: string, notes: string[], deferredFrom?: string, app: { profile: string, undecided?: boolean } }}
 */
export function reconcile(result, opts = {}) {
  const sel = selectProfile({ ...result.params, sharedLater: result.sharedLater }, opts);   // T48a: opts.advanced = the old native rules (tests, a future advanced path); default = beginner
  const profile = sel.profile === result.profile ? sel.profile : simplerProfile(sel.profile, result.profile);
  return Object.freeze({
    profile, claimed: result.profile, computed: sel.profile, agreed: sel.profile === result.profile,
    rule: sel.rule, notes: sel.notes, ...(sel.deferredFrom ? { deferredFrom: sel.deferredFrom } : {}), app: appSection(profile),
  });
}

/**
 * Text -> verdict. `{ ok: true, result, decision }` or `{ ok: false, errors }` (errors are `{ code, path }`, texts via text.mjs).
 * Nothing is guessed: a missing block, a second block, another schema version, an unknown key or a bad value is an error.
 */
export function parseAdvisorResult(text, opts = {}) {
  const found = extractBlock(text);
  if (found.errors) return { ok: false, errors: found.errors };
  let obj;
  try { obj = JSON.parse(found.json); } catch { return { ok: false, errors: [err('bad-json')] }; }
  const checked = validateResult(obj), later = sharedLaterOf(text), errors = [...checked.errors, ...later.errors];
  if (errors.length) return { ok: false, errors };
  const result = later.value === undefined ? checked.result : { ...checked.result, sharedLater: later.value };
  return { ok: true, result, decision: reconcile(result, opts) };
}

/** The form field "advisor result": an EMPTY field means `unsure` (today's behaviour, backward compatible), anything else must parse. */
export function resolveAdvisorField(text) {
  if (text === undefined || text === null || (typeof text === 'string' && text.trim() === '')) {
    return { ok: true, empty: true, decision: Object.freeze({ profile: UNSURE_PROFILE, app: appSection(UNSURE_PROFILE), notes: Object.freeze([]), agreed: true }) };
  }
  return parseAdvisorResult(text);
}
