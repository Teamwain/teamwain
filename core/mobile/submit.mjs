// core/mobile/submit.mjs: may this exact build go to the store? (T95c1, #912). Pure; sends nothing. Only a recorded tap of a person opens it.
import { isActor } from '#core/approval/recenzent-code.mjs';
import { SHA40, VERSION_RE, isBuild, isPlatform, timeOf } from './constants.mjs';

const isTag = (tag) => typeof tag === 'string' && tag !== '';
const unknownBuild = (n) => n === undefined || n === null;
/** The service often picks the number itself: it is compared only when both sides know it. A senseless number never fits. */
const buildFits = (a, b) => [a, b].every((n) => unknownBuild(n) || isBuild(n)) && (unknownBuild(a) || unknownBuild(b) || a === b);

/** A tap opens one sending: it must be newer than the last sending or return, and not from the future. A time that cannot be read never fits. */
const timeFits = (at, now, lastMoveAt) => timeOf(at) <= timeOf(now) && (lastMoveAt === undefined || lastMoveAt === null || timeOf(at) > timeOf(lastMoveAt));

/**
 * `true` only with a record of a tap by a trusted person for exactly this version, tag, commit and platform; anything missing = `false`.
 * Only the build number may be unknown (say it to the person with `buildText`).
 * @param {{ version: string, tag: string, build?: number, platform: string, sha: string }} target
 * @param {{ action: string, version: string, tag: string, build?: number, platform: string, sha: string, at: string, by: { login: string, type: string, app?: string } }[]} taps
 *   `by.type` = the GitHub account type; `by.app` = the app that acted for the person (then it was not their tap)
 * @param {string[]} people logins that may send to a store (empty = nobody)
 * @param {string | Date} now the present time; without it always `false`
 * @param {string | Date} [lastMoveAt] when this version was last sent to the store or returned from it, whichever is later; leave out only when it never was
 */
export function canSubmit({ target, taps, people, now, lastMoveAt }) {
  if (!VERSION_RE.test(target?.version ?? '') || !isTag(target.tag) || !isPlatform(target.platform) || !SHA40.test(target.sha ?? '')) return false;
  return (Array.isArray(taps) ? taps : []).some((tap) => tap?.action === 'submit'
    && ['version', 'tag', 'platform', 'sha'].every((k) => tap[k] === target[k])
    && buildFits(target.build, tap.build)
    && timeFits(tap.at, now, lastMoveAt)
    && tap.by?.type === 'User' && !tap.by.app && isActor(tap.by.login, people));
}
