// core/mobile/checks.mjs: the state of a build read from the check runs on GitHub (T95c1, #912). Pure: the caller fetches, no key of any store or build service is needed.
// The names of the checks and the app that writes them are settings of the project, one shape for every build service. Whatever is not certain is `nezname`, never a success.
// A real check does not carry the tag. Without `{tag}` in its name only a check started at the time of the tag or later counts, so the result of an older attempt on the same commit is not taken over.
// What this cannot rule out: a build of a branch (or a repeated build of an older tag) on the same commit that started after the tag was made. It looks exactly like the build of the tag.
import { PLATFORMS, SERVICE_URL, SHA40, isPlatform, timeOf } from './constants.mjs';
import { STATE } from './states.mjs';

const RUNNING = Object.freeze(['queued', 'in_progress', 'waiting', 'requested', 'pending']);
const FAILED = Object.freeze(['failure', 'timed_out', 'startup_failure', 'cancelled']);
/** What a green check proves (setting `delivery`); without it a green build proves no delivery. */
const DELIVERED = Object.freeze({ testers: STATE.testers, draft: STATE.draft });
const unknown = (reason) => ({ state: STATE.unknown, reason });

/** Every given part of the app identity must match; no identity = no match. */
export function sameApp(app, want) {
  const parts = ['id', 'slug'].filter((k) => want?.[k] !== undefined);
  return parts.length > 0 && parts.every((k) => app?.[k] === want[k]);
}

/** `details_url` only when it leads to the build service (https, same host); anything else is dropped. */
function serviceLink(url, service = SERVICE_URL) {
  if (!URL.canParse(url) || !URL.canParse(service)) return undefined;
  const link = new URL(url);
  return link.protocol === 'https:' && link.origin === new URL(service).origin && !link.username && !link.password ? link.href : undefined;
}

/** One check for all platforms: it does not say which part failed, so no platform is called failed. */
function failed(check, shared, service) {
  const url = serviceLink(check.details_url, service);
  if (!shared) return { state: STATE.failed, reason: check.conclusion, ...(url ? { url } : {}) };
  return { ...unknown('sharedFailed'), ...(url ? { url } : {}) };
}

/**
 * @param {object} o
 * @param {object[]} o.checks check runs as GitHub returns them (`check_runs`)
 * @param {{ sha: string, tag: string, tagSha: string, tagAt?: string | Date }} o.release `sha` = the approved commit, `tagSha` = the commit the tag points to now,
 *   `tagAt` = when the tag was made (the caller supplies it; needed unless the name of the check contains `{tag}`)
 * @param {string} o.platform android | ios
 * @param {{ app: { id?: number, slug?: string }, serviceUrl?: string, checks: Record<string, { name: string, delivery?: 'testers'|'draft' }> }} o.settings
 *   `name` may contain `{tag}`; the same name for both platforms = one shared check.
 *   `delivery` = what a green check means: `testers` = the testers have it, `draft` = uploaded, a person must still release it in the store
 * @returns {{ state: string, reason?: string, url?: string }}
 */
export function stateFromChecks({ checks, release, platform, settings }) {
  if (!isPlatform(platform)) throw new TypeError(`unknown platform: ${platform}`);
  const want = settings?.checks?.[platform];
  if (typeof want?.name !== 'string' || !want.name || !(settings.app?.id ?? settings.app?.slug)) return unknown('notConfigured');
  const { sha, tag, tagSha, tagAt } = release ?? {};
  if (!SHA40.test(sha ?? '') || typeof tag !== 'string' || !tag) return unknown('noRelease');
  if (tagSha !== sha) return unknown('tagMoved');
  const name = want.name.replaceAll('{tag}', () => tag);
  const named = (Array.isArray(checks) ? checks : []).filter((c) => c?.name === name && c.head_sha === sha && sameApp(c.app, settings.app));
  if (named.length === 0) return unknown('noCheck');
  const byTime = !want.name.includes('{tag}');
  if (byTime && ![tagAt, ...named.map((c) => c.started_at)].every((x) => Number.isFinite(timeOf(x)))) return unknown('noTime');
  const own = byTime ? named.filter((c) => timeOf(c.started_at) >= timeOf(tagAt)) : named;
  if (own.length === 0) return unknown('noCheck');
  if (own.length > 1 && !own.every((c) => Number.isSafeInteger(c.id))) return unknown('ambiguous');
  const last = own.reduce((a, b) => (b.id > a.id ? b : a)); // a repeated build is a newer check run with a higher id
  if (RUNNING.includes(last.status)) return { state: STATE.building };
  if (last.status !== 'completed') return unknown('unclear');
  if (FAILED.includes(last.conclusion)) return failed(last, PLATFORMS.every((p) => settings.checks[p]?.name === want.name), settings.serviceUrl);
  if (last.conclusion !== 'success') return unknown('unclear');
  return Object.hasOwn(DELIVERED, want.delivery ?? '') ? { state: DELIVERED[want.delivery] } : unknown('noDelivery');
}
