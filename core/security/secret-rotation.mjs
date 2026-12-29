// Ported from <upstream> scripts/ops/lib/secret-rotation.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - SEC-ROTATE-1 upstream. GENERALISED (T4g #171, rule 6: port + generalise).
// Upstream: a fixed catalogue of one product's keys with provider texts. Here: the list of secrets is DATA OF THE PROJECT (`files.secretRotation`): per secret the NAME, `maxAgeDays` and the DATE of the last rotation.
// This file is the PURE part (no disk, no network, no clock of its own): validation of that data and the age / due state. The plan text: secret-rotation-plan.mjs; the alert: core/ops/secret-rotation.mjs.
//
// NEVER A VALUE: the data holds names, dates and links only. Every string of the data is scanned with the secret scanner (core/security/secrets.mjs); a hit is an error (the value is not printed, only where it was).
// States of one secret: `ok` | `due-soon` (within `warnDays` of the limit) | `overdue` (older than `maxAgeDays`) | `no-date` (never recorded) | `future-date` (a date after today = a typo).
import { scanText } from './secrets.mjs';

export const NAME_RE = /^[A-Z][A-Z0-9_]{1,99}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_AGE_LIMITS = { min: 1, max: 3650 };
export const DEFAULT_WARN_DAYS = 14;
export const KINDS = ['bound', 'provider-only'];
// T24d (#568): `access` = what a leak lets someone do. A `write` secret (changes code, workflows, secrets, deploys) may live at most WRITE_MAX_AGE_DAYS; `read` has only the general limit.
export const ACCESS = ['write', 'read'];
export const WRITE_MAX_AGE_DAYS = 90;
// T24d: `trackedSince` = the day the secret entered the registry; a secret with NO rotation date for more than NO_DATE_GRACE_DAYS since then gets the louder warning with the how-to.
export const NO_DATE_GRACE_DAYS = 30;
const ALLOWED_KEYS = ['name', 'maxAgeDays', 'lastRotated', 'warnDays', 'kind', 'access', 'trackedSince', 'provider', 'rotateAt', 'expectedBytes', 'notes'];
const TEXT_FIELDS = ['provider', 'rotateAt', 'notes'];
const MAX_TEXT = 300;
export const STATE = Object.freeze({ ok: 'ok', dueSoon: 'due-soon', overdue: 'overdue', noDate: 'no-date', futureDate: 'future-date' });
const DAY_MS = 86_400_000;

/** A day `YYYY-MM-DD` as a number, null when the calendar has no such day. */
export const dayNumber = (iso) => { const [y, m, d] = iso.split('-').map(Number); const t = Date.UTC(y, m - 1, d); const back = new Date(t); return back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? Math.floor(t / DAY_MS) : null; };

/**
 * Validate the data `{ schemaVersion: 1, secrets: [...] }`. @returns `{ secrets, errors }` - `secrets` holds only the valid entries, every problem is a line in `errors` (names / paths, never a value).
 */
export function parseRotationData(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { secrets: [], errors: ['the data must be an object { schemaVersion: 1, secrets: [...] }'] };
  if (raw.schemaVersion !== 1) errors.push('schemaVersion must be 1');
  if (!Array.isArray(raw.secrets)) return { secrets: [], errors: [...errors, 'secrets must be an array'] };
  const seen = new Set();
  const secrets = [];
  raw.secrets.forEach((e, i) => {
    const at = `secrets[${i}]${typeof e?.name === 'string' ? ` (${e.name})` : ''}`;
    const bad = (m) => { errors.push(`${at}: ${m}`); };
    if (!e || typeof e !== 'object' || Array.isArray(e)) return bad('must be an object');
    const before = errors.length;
    for (const k of Object.keys(e)) if (!ALLOWED_KEYS.includes(k)) bad(`unknown key "${k}" (allowed: ${ALLOWED_KEYS.join(', ')})`);
    if (typeof e.name !== 'string' || !NAME_RE.test(e.name)) bad('name must be the NAME of the secret (UPPER_CASE letters, digits, _)');
    else if (seen.has(e.name)) bad('duplicate name'); else seen.add(e.name);
    if (!Number.isInteger(e.maxAgeDays) || e.maxAgeDays < MAX_AGE_LIMITS.min || e.maxAgeDays > MAX_AGE_LIMITS.max) bad(`maxAgeDays must be an integer ${MAX_AGE_LIMITS.min}-${MAX_AGE_LIMITS.max}`);
    if (e.lastRotated !== null && e.lastRotated !== undefined && (typeof e.lastRotated !== 'string' || !DATE_RE.test(e.lastRotated) || dayNumber(e.lastRotated) === null)) bad('lastRotated must be a date YYYY-MM-DD or null (= not recorded yet)');
    if (e.warnDays !== undefined && (!Number.isInteger(e.warnDays) || e.warnDays < 0 || e.warnDays > 365)) bad('warnDays must be an integer 0-365');
    if (e.kind !== undefined && !KINDS.includes(e.kind)) bad(`kind must be one of ${KINDS.join(', ')}`);
    if (e.access !== undefined && !ACCESS.includes(e.access)) bad(`access must be one of ${ACCESS.join(', ')}`);
    else if (e.access === 'write' && Number.isInteger(e.maxAgeDays) && e.maxAgeDays > WRITE_MAX_AGE_DAYS) bad(`a write secret may have maxAgeDays at most ${WRITE_MAX_AGE_DAYS} (a leak lets someone change things)`);
    if (e.trackedSince !== undefined && (typeof e.trackedSince !== 'string' || !DATE_RE.test(e.trackedSince) || dayNumber(e.trackedSince) === null)) bad('trackedSince must be a date YYYY-MM-DD');
    if (e.expectedBytes !== undefined && (!Number.isInteger(e.expectedBytes) || e.expectedBytes < 1 || e.expectedBytes > 100_000)) bad('expectedBytes must be a positive integer (a length, never a value)');
    for (const f of TEXT_FIELDS) {
      if (e[f] === undefined) continue;
      if (typeof e[f] !== 'string' || e[f].length > MAX_TEXT || /[\r\n]/.test(e[f])) bad(`${f} must be one line of text up to ${MAX_TEXT} characters`);
      else if (scanText(e[f]).length) bad(`${f} looks like a secret VALUE - the data holds names, dates and links only (the value is not printed)`);
    }
    if (errors.length === before) secrets.push({ kind: 'bound', warnDays: DEFAULT_WARN_DAYS, ...e, lastRotated: e.lastRotated ?? null });
  });
  return { secrets, errors };
}

/** `now` as a day number (UTC). */
export const today = (now = new Date()) => Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / DAY_MS);

/** State of one validated entry. @returns `{ name, state, ageDays, dueInDays, lastRotated, maxAgeDays }` (`ageDays` / `dueInDays` are null without a date). */
export function rotationStatus(entry, now = new Date()) {
  const base = { name: entry.name, lastRotated: entry.lastRotated, maxAgeDays: entry.maxAgeDays, ageDays: null, dueInDays: null, rotateAt: entry.rotateAt ?? null };
  // `noDateDays` = days since `trackedSince` (null without it): how long the secret has had no recorded rotation
  if (!entry.lastRotated) return { ...base, state: STATE.noDate, trackedSince: entry.trackedSince ?? null, noDateDays: entry.trackedSince ? Math.max(0, today(now) - dayNumber(entry.trackedSince)) : null };
  const age = today(now) - dayNumber(entry.lastRotated);
  if (age < 0) return { ...base, state: STATE.futureDate, ageDays: age };
  const due = entry.maxAgeDays - age;
  const state = due < 0 ? STATE.overdue : due <= entry.warnDays ? STATE.dueSoon : STATE.ok;
  return { ...base, state, ageDays: age, dueInDays: due };
}

/** All entries: `{ statuses, errors, counts }`; the order follows the data. */
export function evaluateRotation(raw, now = new Date()) {
  const { secrets, errors } = parseRotationData(raw);
  const statuses = secrets.map((s) => rotationStatus(s, now));
  const counts = Object.fromEntries(Object.values(STATE).map((k) => [k, statuses.filter((s) => s.state === k).length]));
  return { statuses, errors, counts };
}

/** One line per status (names, numbers, dates - never a value). */
export function statusLine(s) {
  if (s.state === STATE.noDate) return `${s.name}: no date of the last rotation recorded (limit ${s.maxAgeDays} days)`;
  if (s.state === STATE.futureDate) return `${s.name}: the recorded date ${s.lastRotated} is in the future - fix the date`;
  if (s.state === STATE.overdue) return `${s.name}: OVERDUE by ${-s.dueInDays} days (last rotated ${s.lastRotated}, limit ${s.maxAgeDays} days)`;
  if (s.state === STATE.dueSoon) return `${s.name}: due in ${s.dueInDays} days (last rotated ${s.lastRotated}, limit ${s.maxAgeDays} days)`;
  return `${s.name}: ok (${s.ageDays} of ${s.maxAgeDays} days)`;
}
