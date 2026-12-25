// core/mobile/settings.mjs: settings of the release of a mobile app (config key `mobile.release`, T95c2, #924). Pure. No key or `enabled: false` = off: nothing is installed, read or sent.
// Names and public ids only; no key of a store or of the build service has a place here.
import { posix } from 'node:path';
import { redactSecrets } from '#core/redact/index.mjs';
import { ACTIONS_APP, PLATFORMS, SERVICE_URL, TAG_PATTERN, isPlatform } from './constants.mjs';
import { isPattern } from './tag.mjs';
import { READERS } from './version-files.mjs';

/** After how many minutes without a check the person is told that the build did not start, and when the watching ends. */
export const START_MINUTES = 15;
export const WATCH_MINUTES = 90;

export const isReleaseOn = (config) => config?.mobile?.release?.enabled === true;

/** T95c4 (#936): without a channel with buttons the request is an issue and a person answers it in words. Exactly one of the two ways exists in a project. */
export const answersByReply = (config) => isReleaseOn(config) && (config.adapters?.approve ?? 'none') === 'none';

/** @returns the settings with the defaults filled in, or null = off */
export function releaseSettings(config) {
  if (!isReleaseOn(config)) return null;
  const r = config.mobile.release;
  return {
    platforms: r.platforms ?? [...PLATFORMS], versionFiles: r.versionFiles ?? [], tests: r.tests ?? [], tagPattern: r.tagPattern ?? TAG_PATTERN,
    service: { app: r.service?.app ?? {}, serviceUrl: r.service?.url ?? SERVICE_URL, checks: r.service?.checks ?? {} },
    startMinutes: r.startMinutes ?? START_MINUTES, watchMinutes: r.watchMinutes ?? WATCH_MINUTES,
  };
}

const strings = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
const isServiceUrl = (url) => { if (!URL.canParse(url)) return false; const u = new URL(url); return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash; };
const isInside = (p) => typeof p === 'string' && p !== '' && !p.startsWith('/') && !p.split('/').includes('..') && !p.includes('\\');

/** What stops a release, as codes (`mobile.setup.<code>`); empty = ready. A code never carries a value. */
export function settingsProblems(s) {
  if (!s) return ['off'];
  const names = s.platforms.map((p) => s.service.checks[p]?.name);
  return [
    [s.platforms.length > 0 && s.platforms.every(isPlatform) && new Set(s.platforms).size === s.platforms.length, 'platforms'],
    [s.versionFiles.length > 0 && s.versionFiles.every((p) => isInside(p) && Object.hasOwn(READERS, posix.basename(p))), 'versionFiles'],
    [s.tests.length > 0 && s.tests.every((x) => typeof x === 'string' && x !== ''), 'tests'],
    [isPattern(s.tagPattern), 'tagPattern'],
    [s.service.app.id !== undefined || Boolean(s.service.app.slug), 'app'],
    [s.service.app.id !== ACTIONS_APP.id && String(s.service.app.slug ?? '').toLowerCase() !== ACTIONS_APP.slug, 'actionsApp'],
    [names.every((n) => typeof n === 'string' && n !== ''), 'checks'],
    [isServiceUrl(s.service.serviceUrl), 'url'],
    [s.startMinutes < s.watchMinutes, 'minutes'],
    [strings(s).every((x) => redactSecrets(x) === x), 'secret'],
  ].filter(([ok]) => !ok).map(([, code]) => code);
}
