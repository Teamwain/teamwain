// core/mobile/approval.mjs: the approval of ONE release of the mobile app (T95c2, #924). The same model as core/train/newfn-approval.mjs: one-time codes of the buttons, HMAC marks in a commit status, everything checked again.
// The mark covers the repository, the version, the tag, the commit, the run of the request, the button and the time: a change of any of them needs a new approval. Who may tap is decided by `tapActor` (core/approval/b-approval.mjs), unchanged.
//   request  pending  `r=<run> t=<time> v=<version> g=<tag> n=<mark approve> x=<mark reject>`
//   tap      success  `v=<version> g=<tag> ok=<mark> r=<run of the tap> at=<time>` | failure
//   tag      `checkApproved` with the key, only inside the very run (and its first attempt) that wrote the approval
// One use: a final status cannot be deleted, and an approval works in the run that wrote it only.
import { randomBytes } from 'node:crypto';
import { B_KEY_NAME } from '#core/approval/b-approval.mjs';
import { hasKey, hmac, safeEqual, tapRunUrl } from '#core/approval/b-approval-ok.mjs';
import { safeDeliver } from '#core/approval/deliver.mjs';
import { SHA40, VERSION_RE } from './constants.mjs';

/** Statuses of approvals and of the train; they say nothing about the quality of the commit. */
export const STATUS_PREFIX = 'release-train/';
export const MR_CONTEXT = `${STATUS_PREFIX}mobile-release`;
export const MR_KEY_NAME = B_KEY_NAME; // one key for every tap
export const MR_TTL_MS = 12 * 3600 * 1000;
/** From the tap to the tag: minutes (the next job of the same run). */
export const OK_TTL_MS = 3600 * 1000;
const FUTURE_MS = 5 * 60 * 1000;
const CREATOR = 'github-actions[bot]';
const MAX_DESCRIPTION = 140;
const ACTIONS = ['approve', 'reject'];
const NONCE_RE = /^[A-Za-z0-9_-]{22}$/;
const RUN_RE = /^[1-9]\d{0,14}$/;
const TAG_RE = /^[\w./+-]{1,60}$/;
const PENDING_RE = /^r=([1-9]\d{0,14}) t=(\d{10}) v=([\d.]+) g=([\w./+-]+) n=([0-9a-f]{32}) x=([0-9a-f]{32})$/;
const OK_RE = /^v=([\d.]+) g=([\w./+-]+) ok=([0-9a-f]{32}) r=([1-9]\d{0,14}) at=(\d{10})$/;
const FINAL = ['success', 'failure', 'error'];

const no = (reason) => ({ ok: false, reason });
const latestOf = (statuses) => (statuses ?? []).find((s) => s?.context === MR_CONTEXT);
/** A final status since `from` (ms); one without a readable time counts (fail closed). */
const settledSince = (statuses, from) => (statuses ?? []).some((s) => s?.context === MR_CONTEXT && FINAL.includes(s.state) && !(Date.parse(s.created_at ?? '') < from));

/** Two projects may share a key and even a commit (a copy of a repository): a request of one never fits the other. Without a name there is no mark. */
const nameOf = (repo) => { if (typeof repo !== 'string' || !repo.includes('/')) throw new TypeError('a mark needs the name of the repository'); return repo.toLowerCase(); };
const askMark = (key, { repo, action, run, t, sha, version, tag, nonce }) => hmac(key, `mr:${nameOf(repo)}:${action}:${run}:${sha}:${version}:${tag}:${nonce}:${t}`);
const okMark = (key, { repo, sha, version, tag, run, at }) => hmac(key, `mr-ok:${nameOf(repo)}:${sha}:${version}:${tag}:${run}:${at}`);
const post = (gh, sha, state, description, url) => gh.call('POST', `/statuses/${sha}`, { state, context: MR_CONTEXT, description, ...(url ? { target_url: url } : {}) });

/** The inputs of the tap are foreign text: strict shapes. @returns { action, sha, run, nonce } | null */
export function parseTapInputs({ action, sha, run, nonce } = {}) {
  const fine = ACTIONS.includes(action) && SHA40.test(String(sha ?? '')) && RUN_RE.test(String(run ?? '')) && NONCE_RE.test(String(nonce ?? ''));
  return fine ? { action, sha, run: String(run), nonce } : null;
}

/**
 * Writes the pending status and sends ONE message with the two buttons; an undelivered request is closed at once.
 * @param {{ version: string, tag: string, sha: string, key: string, deliver: Function, runId: string, message: object, codes?: object }} o `message` = data for the text only (core/adapters/contract.mjs)
 *   `codes` = the codes of a request answered in words (core/mobile/reply.mjs): derived with the key and never sent anywhere; without them both are random and go to the buttons
 * @returns {{ status: 'sent'|'noKey'|'tooLong'|'unsent' }}
 */
export async function requestApproval(gh, { version, tag, sha, key, deliver, runId, runUrl = '', message = {}, codes, rand = randomBytes, now = Date.now() }) {
  if (!hasKey(key)) return { status: 'noKey' };
  if (!VERSION_RE.test(version) || !TAG_RE.test(tag) || !SHA40.test(sha) || !RUN_RE.test(String(runId ?? ''))) throw new TypeError('a release request needs a version, a tag, a commit and a run');
  const tokens = codes ?? Object.fromEntries(ACTIONS.map((a) => [a, rand(16).toString('base64url')]));
  if (tokens.approve === tokens.reject) throw new Error('the random source returned the same code twice');
  const t = Math.floor(now / 1000);
  const mark = (action) => askMark(key, { repo: gh.repo, action, run: runId, t, sha, version, tag, nonce: tokens[action] });
  const description = `r=${runId} t=${t} v=${version} g=${tag} n=${mark('approve')} x=${mark('reject')}`;
  if (description.length > MAX_DESCRIPTION) return { status: 'tooLong' };
  await post(gh, sha, 'pending', description, runUrl);
  const sent = await safeDeliver(deliver, { ...message, kind: 'release', repo: gh.repo, runUrl, items: [], more: 0, version, tag, sha, tokens });
  if (sent.sent) return { status: 'sent' };
  await post(gh, sha, 'error', 'not delivered', runUrl);
  return { status: 'unsent' };
}

/** The request of the run `run` on this commit and what came right after it; only for what is said and closed, it approves nothing. null = there is none. */
export function requestOf(statuses, run) {
  const own = (statuses ?? []).filter((s) => s?.context === MR_CONTEXT && s.creator?.login === CREATOR);
  const at = own.findIndex((s) => s.state === 'pending' && PENDING_RE.exec(String(s.description ?? ''))?.[1] === String(run));
  if (at < 0) return null;
  const d = PENDING_RE.exec(own[at].description);
  const next = own[at - 1]?.state ?? 'pending'; // the newest first
  return { version: d[3], tag: d[4], approved: next === 'success', waiting: next === 'pending' };
}

/** Does this button still open this request? `statuses` = the WHOLE list of the commit, the newest first. */
export function checkPending(statuses, { repo, key, sha, nonce, action, run }, { now = Date.now() } = {}) {
  const latest = latestOf(statuses);
  if (!latest) return no('noRequest');
  if (latest.state !== 'pending') return no('used');
  const d = PENDING_RE.exec(String(latest.description ?? ''));
  if (latest.creator?.login !== CREATOR || !d || !ACTIONS.includes(action)) return no('foreign');
  const [, askedIn, t, version, tag, approve, reject] = d;
  if (askedIn !== String(run) || !safeEqual(action === 'approve' ? approve : reject, askMark(key, { repo, action, run: askedIn, t, sha, version, tag, nonce }))) return no('foreign');
  const issued = Number(t) * 1000;
  if (now - issued > MR_TTL_MS || issued - now > FUTURE_MS) return no('expired');
  return settledSince(statuses, issued) ? no('used') : { ok: true, version, tag };
}

/**
 * Checks the tap again and writes its result. `recheck({ version, tag, sha })` = the state of the project right now (null = nothing changed since the request, else a reason).
 * `usedBefore(run)` = an EARLIER run already took this request: `running` | `done`, else falsy; either refuses the tap. `dead` = that run ended without an answer, so the button can never work again.
 * @returns {{ ok: true, action: string, version: string, tag: string } | { ok: false, reason: string }}
 */
export async function applyTap(gh, { action, sha, run, nonce, key, runId, recheck, usedBefore, now = Date.now() }) {
  const before = await usedBefore(run);
  if (before && before !== 'done') return no('used');
  const asked = checkPending(await gh.paginate(`/commits/${sha}/statuses`, { strict: true }), { repo: gh.repo, key, sha, nonce, action, run }, { now });
  if (before) return no(asked.ok || asked.reason === 'expired' ? 'dead' : 'used');
  if (!asked.ok) return asked;
  const { version, tag } = asked;
  const url = tapRunUrl(gh.repo, runId);
  if (action === 'reject') { await post(gh, sha, 'failure', 'rejected', url); return { ok: true, action, version, tag }; }
  const changed = await recheck({ version, tag, sha });
  if (changed) return { ...no(changed), version, tag };
  const at = Math.floor(now / 1000);
  await post(gh, sha, 'success', `v=${version} g=${tag} ok=${okMark(key, { repo: gh.repo, sha, version, tag, run: runId, at })} r=${runId} at=${at}`, url);
  return { ok: true, action, version, tag };
}

/** The approval written by the run `runId` on this commit, without the key: enough to watch, never enough to create a tag. */
export function readApproved(statuses, { repo, runId }) {
  const latest = latestOf(statuses);
  const d = OK_RE.exec(String(latest?.description ?? ''));
  if (latest?.state !== 'success' || latest.creator?.login !== CREATOR || !d || d[4] !== String(runId) || latest.target_url !== tapRunUrl(repo, runId)) return no('notApproved');
  return { ok: true, version: d[1], tag: d[2], mark: d[3], at: Number(d[5]) * 1000 };
}

/** May this very run create the tag now? With the key: version, tag, commit, run and time must fit the mark. `ttl` is longer only for a reader that creates no tag (trial.mjs). */
export function checkApproved(statuses, { key, sha, repo, runId, ttl = OK_TTL_MS, now = Date.now() }) {
  const a = readApproved(statuses, { repo, runId });
  if (!a.ok) return a;
  if (!SHA40.test(String(sha ?? '')) || !safeEqual(a.mark, okMark(key, { repo, sha, version: a.version, tag: a.tag, run: runId, at: a.at / 1000 }))) return no('notApproved');
  return now - a.at > ttl || a.at - now > FUTURE_MS ? no('expired') : a;
}
