// core/team/analyze.mjs — PURE: the raw snapshot (core/team/collect.mjs) + the project config -> the report object (T8e). No I/O, no clock.
// Only `trust.actors` decide whose comment counts (the same rule as the Dispatcher: exact, case-sensitive login; an empty list = nobody).
import { accepts, startsWithMark } from '#core/protocol/tokens.mjs';
import { isActor } from '#core/approval/recenzent-code.mjs';
import { QUEUE_STATES, LIMITS } from './constants.mjs';
import { findingsOf } from './findings.mjs';

const SHA40 = /^[0-9a-f]{40}$/;
const cut = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const stamp = (c) => c?.created_at ?? '';
const newest = (list) => list.reduce((best, c) => (!best || stamp(c) > stamp(best) || (stamp(c) === stamp(best) && Number(c.id ?? 0) > Number(best.id ?? 0)) ? c : best), null);
const hasMark = (c, kind, sha) => SHA40.test(sha) && c.body.includes(`<!-- ${kind}:${sha} -->`);

/** `{ state: { number, title, author, assignees }[] }` from the labels (`accepts`: every language + the project data `labels.state`). */
export function issuesByState(issues, wq) {
  const byLabel = new Map();
  for (const s of QUEUE_STATES) for (const l of accepts(`label.${s}`, wq)) if (!byLabel.has(l)) byLabel.set(l, s);
  const out = Object.fromEntries(QUEUE_STATES.map((s) => [s, []]));
  for (const i of issues) {
    const state = i.labels.map((l) => byLabel.get(l)).find(Boolean);
    if (state) out[state].push({ number: i.number, title: cut(i.title, LIMITS.titleWidth), author: i.author, assignees: i.assignees });
  }
  return out;
}

/** The newest review verdict (`## RECENZE …` / `## REVIEW …`) of an actor under a PR, and whether it names the CURRENT head. */
export function verdictOf(pr, actors) {
  const mine = pr.comments.filter((c) => isActor(c.user, actors) && startsWithMark(c.body, accepts('heading.review')));
  const c = newest(mine);
  if (!c) return null;
  return { by: c.user, at: c.created_at, line: cut(c.body.split('\n')[0].trim(), LIMITS.verdictWidth), current: hasMark(c, 'recenzent', pr.headSha) || hasMark(c, 'chat-ok', pr.headSha) };
}

/** Valid-looking `chat-ok` marks (an actor, starts with the OK heading, carries `<!-- chat-ok:<sha> -->`) of one PR, with whether the mark names the current head. */
const chatOksOf = (pr, actors) => pr.comments
  .filter((c) => isActor(c.user, actors) && startsWithMark(c.body, accepts('review.ok')))
  .map((c) => ({ c, sha: /<!-- chat-ok:([0-9a-f]{40}) -->/.exec(c.body)?.[1] }))
  .filter((x) => x.sha)
  .map(({ c, sha }) => ({ by: c.user, at: c.created_at, id: c.id, pr: pr.number, current: pr.state === 'open' && sha === pr.headSha }));

const waitsOn = (pr) => (pr.draft ? { kind: 'draft', who: [] } : pr.assignees.length ? { kind: 'assignee', who: pr.assignees } : pr.requested.length ? { kind: 'reviewer', who: pr.requested } : { kind: 'nobody', who: [] });

/**
 * @param {object} snap raw snapshot of collect()
 * @param {{ actors: string[], wq?: object, requiredEnvironments?: { name: string, reviewers: boolean }[] }} ctx
 */
export function analyze(snap, ctx) {
  const actors = Array.isArray(ctx.actors) ? ctx.actors : [];
  const roleByLogin = new Map(snap.collaborators.map((c) => [c.login, c]));
  const people = [...new Set([...actors, ...snap.collaborators.filter((c) => !c.bot).map((c) => c.login)])].sort().map((login) => {
    const c = roleByLogin.get(login);
    return { login, actor: actors.includes(login), role: c?.role ?? null, canPush: c?.canPush ?? false };
  });
  const pulls = snap.pulls.map((p) => ({ number: p.number, title: cut(p.title, LIMITS.titleWidth), author: p.author, draft: p.draft, waitsOn: waitsOn(p), verdict: verdictOf(p, actors) }));
  const marks = [...snap.pulls, ...snap.closed].flatMap((p) => chatOksOf(p, actors));
  const lastChatOk = marks.reduce((b, m) => (!b || m.at > b.at ? m : b), null);
  const approvals = [...snap.runs.approvals].sort((a, b) => b.at.localeCompare(a.at));
  const byState = issuesByState(snap.issues, ctx.wq);
  const environments = (snap.environments ?? []).map((e) => ({
    name: e.name,
    reviewers: e.reviewers.map((r) => (r.type === 'Team' ? { type: 'Team', slug: r.slug, members: snap.teamMembers[r.slug] ?? null } : { type: 'User', login: r.login })),
  }));
  const report = {
    repo: snap.repo, ownerType: snap.ownerType, actors, people, repoTeams: snap.repoTeams, environments,
    work: { byState, running: { issues: byState.bezi, runs: snap.runs.running }, pulls },
    approvals: { lastChatOk, recent: approvals.slice(0, 5), waiting: snap.runs.waiting },
    unreadable: snap.unreadable,
  };
  report.findings = findingsOf(snap, report, ctx);
  return report;
}
