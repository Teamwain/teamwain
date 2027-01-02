// T5a2 (issue #162): REPORT written by the BOT of a sessions adapter (codex / agent-cli publish `## REPORT pro Chat` via GITHUB_TOKEN = github-actions[bot];
// the Copilot cloud agent writes it into the body of its own PR). A new, NARROW trust: `trust.sessionBots` counts ONLY as the report, never as an actor.
// 🔴 Nothing here is exported to the places that decide approval (chat-ok, review, tap, veto, STOP, reviewer code): those keep using `isActor` over `trust.actors`.
import { createHash } from 'node:crypto';
import { isActor } from '#core/approval/recenzent-code.mjs';

/** A bot login as GitHub writes it: `name[bot]`. Anything else (a person, an empty string, a non-string) is never a session bot. */
export const BOT_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\[bot\]$/;

/**
 * T5a3 (#168): exact allowlist of KNOWN bot logins that do not have the `name[bot]` shape. The REST `user.login` of a PR opened by the Copilot cloud agent is NOT confirmed in the
 * official GitHub docs (it is `copilot-swe-agent[bot]` as an assignee; `Copilot`, type `Bot`, is the commonly reported author login), so both exact forms are allowed. Never a pattern.
 */
export const KNOWN_BOT_LOGINS = Object.freeze(['Copilot']);

/** The login has an allowed bot shape: `name[bot]`, or exactly one of `KNOWN_BOT_LOGINS`. */
export const isBotShaped = (login) => typeof login === 'string' && (BOT_LOGIN_RE.test(login) || KNOWN_BOT_LOGINS.includes(login));

/**
 * Is `login` a session bot? Fail closed: a missing / non-array list = nobody; the login must have an allowed bot shape (`name[bot]` or a known login); a login that is ALSO an actor is NOT
 * a session bot here (the actor path decides; doctor reports the overlap as an error).
 */
export const isSessionBot = (login, sessionBots, actors) => isBotShaped(login)
  && Array.isArray(sessionBots) && sessionBots.includes(login) && !isActor(login, actors);

/**
 * T5a3 (#168): may a PR of this author be SELECTED for the Chat watch / the bulk listing? An actor, or a session bot. 🔴 Selection only ("the PR is visible to the watch"):
 * every cue, STOP, chat-ok, Opravář and approval still reads comments through `isActor` over `trust.actors`, so a bot comment on such a PR is never a cue.
 */
export const isWatchedAuthor = (login, actors, sessionBots) => isActor(login, actors) || isSessionBot(login, sessionBots, actors);

/**
 * The bot logins that publish the REPORT / open the PR for each sessions adapter (T5a2, T5a3): codex and agent-cli publish through the `publish` job with GITHUB_TOKEN, the Copilot cloud agent writes
 * its own PR (login `copilot-swe-agent[bot]` or `Copilot`, see KNOWN_BOT_LOGINS). Used by `teamwain init` (fills `trust.sessionBots` with ALL of them) and `teamwain doctor` (the adapter needs all of them).
 * `claude-routines` / none publish as a trusted actor, so they need none.
 */
export const SESSION_BOT_BY_ADAPTER = Object.freeze({ codex: Object.freeze(['github-actions[bot]']), 'agent-cli': Object.freeze(['github-actions[bot]']), 'github-copilot': Object.freeze(['copilot-swe-agent[bot]', 'Copilot']) });

const ms = (iso) => Date.parse(iso ?? '');
const norm = (b) => String(b ?? '').replace(/\r\n?/g, '\n');

/** The author may write a REPORT: an actor, or a session bot. Used ONLY by the report finders (freshReportFor, reportAfter). */
export const byReporter = (c, actors, sessionBots) => isActor(c?.user?.login, actors) || isSessionBot(c?.user?.login, sessionBots, actors);

/** The section `## REPORT pro Chat…` of a PR body: from the line that starts with `mark` to the end; null when the body has no such line. */
export function reportSection(body, mark) {
  const text = norm(body);
  const alt = [].concat(mark).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'); // `mark`: a string or a list of accepted variants (core/protocol)
  const m = new RegExp(`(?:^|\\n)((?:${alt})[^\\n]*(?:\\n[\\s\\S]*)?)$`).exec(text);
  return m ? m[1] : null;
}

/**
 * The body of a PR as a synthetic "comment" - ONLY when the PR author is a session bot, the body has the REPORT section and the PR was updated AFTER the head (`pr.updated_at` > `pr.headDate`,
 * the same freshness as a comment). Without `user` / `updated_at` / `headDate` = null (fail closed). A body has no creation time of its own, so the synthetic time is `headDate` + 1 ms (the review
 * comment that follows is always newer, so it never loops), and the cue `id` is a hash of the section (an edited REPORT = a new cue; a label / comment that only touches `updated_at` = the same cue).
 * 🔴 `pr.user` is the login string of the snapshot (dispatcher-snapshot.mjs) or `{ login }` (raw API pull); both are read.
 */
export function prBodyReport(pr, mark, actors, sessionBots) {
  const login = typeof pr?.user === 'string' ? pr.user : pr?.user?.login;
  if (!isSessionBot(login, sessionBots, actors)) return null;
  if (!Number.isFinite(ms(pr.headDate)) || !(ms(pr.updated_at) > ms(pr.headDate))) return null;
  const section = reportSection(pr.body, mark);
  if (section === null) return null;
  const id = `pr-body-${createHash('sha256').update(section).digest('hex').slice(0, 12)}`;
  return { id, user: { login }, body: section, created_at: new Date(ms(pr.headDate) + 1).toISOString(), synthetic: 'pr-body' };
}

/** T257 (#1580): a branch the job `publish` of a session makes (Codex, agent-cli); the number of the task is in its name. The one source, scripts/workflows/session-repair.mjs puts it into the workflows. */
export const SESSION_BRANCH = /^(?:codex\/|agent\/(?:codex|opencode|gemini|aider|muse)-)issue-([1-9][0-9]{0,9})-[0-9]{1,20}$/;
/** Start of the comment of the workflow "the repair did not start, because …" (written once per review and head). */
export const REPAIR_NO_MARK = '<!-- teamwain-repair-no:';
/** A change made by a session workflow: its Fixer takes no edited review (somebody else may have changed the text), so the Dispatcher and the Chat watch keep the same rule. `pr` = the snapshot. */
export const isSessionPr = (pr, actors, sessionBots) => SESSION_BRANCH.test(pr?.head?.ref ?? '') && isSessionBot(pr?.user, sessionBots, actors);
