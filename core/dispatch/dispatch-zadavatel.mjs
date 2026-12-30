// core/dispatch/dispatch-zadavatel.mjs — T10h (#281): the Dispatcher starts the role `zadavatel` for an idea issue (label `teamwain:idea`) that was not processed yet.
// PURE functions over the snapshot. Only the author, the label, the hidden marks at the start of comments and ids / hashes decide; the TEXT of an idea or a comment is
// never an instruction and never goes into a key or a payload (the payload is the issue number, adapters/sessions-claude-routines/lib/fire.mjs `payloadFor`).
import { createHash } from 'node:crypto';
import { isActor } from '#core/approval/recenzent-code.mjs';
import { ADVISOR_ASK_MARK, ADVISOR_DONE_MARK, FIRST_WIN_MARK, IDEA_ASK_MARK, IDEA_DONE_MARK, IDEA_LABEL, IDEA_SOURCE_PREFIX, INSTALL_BOT_LOGIN, WAITING_LABEL } from '#core/human/constants.mjs';
import { wantsDefaults } from './ready.mjs';
import { startsWithMark } from '#core/protocol/tokens.mjs';
import { isConnections } from '#core/connections/format.mjs';
import { connectionState, isReply } from '#core/connections/state.mjs';
import { t } from '#core/i18n/index.mjs';
import { opusOnlyPatterns } from '#core/queue/issue-repo-check.mjs';
import { parseMeta } from '#core/queue/prompt-issue.mjs';
import { contentCandidates, forbiddenTouches, isSafeGlob } from '#core/risk/risk.mjs';
import { actorsOf, byReporter, labelsOf, sessionBotsOf } from './work-shared.mjs';
import { BUDGET_MARK } from './usage-ledger.mjs';
import { ESTIMATE_MARK, estimateStep } from './dispatch-estimate.mjs';
import { approvalOf, approveStep, fingerprintLine, fleetQueue, queuedTasks, releasedByPerson, RISK_GUARD_MARK, taskFingerprint } from './approve-reply.mjs';

export { RISK_GUARD_MARK };

/** Kind of the role in the Dispatcher data (`routines.<name>.druh`). */
export const ZADAVATEL_DRUH = 'zadavatel';
/** A Routine of this kind exists and is on (the snapshot reads the ideas only then: a project without the role pays no API call). */
export const zadavatelEnabled = (cfg) => Object.values(cfg?.routines ?? {}).some((r) => r?.druh === ZADAVATEL_DRUH && r.enabled !== false);

const normBody = (c) => String(c?.body ?? '').replace(/\r\n?/g, '\n');
const idOf = (c) => (Number.isFinite(Number(c?.id)) ? Number(c.id) : 0);

/**
 * State of an idea from its comments (in the order of the API). Comments of strangers are data and never count; the marks count only from a trusted author (`trust.actors`).
 * - `new`      no mark yet
 * - `ask`      the last mark is the question and nothing newer from a trusted author = waiting for the person
 * - `answered` a trusted author wrote after the question (`cue` = id of the newest such comment) = start again
 * - `done`     the done mark exists = never again (T100g: except a question about the files after it, and a "done" written before the person confirmed the files does not count: still waiting, or `answered` = the role once more)
 * `asks` = how many question comments the trusted authors wrote (T19a #391: more than one for the same idea is a fault of the role: the Dispatcher only reports it, the prompt forbids it).
 */
export function ideaState(issue, actors) {
  const all = issue?.comments ?? [], filesAt = (n) => connectionState(issue, all.slice(0, n), actors).state; let asked = false; let early = false; // `asked` = the files were asked about, `early` = this answer already had its one "done" that does not count
  let state = 'new'; let cue = 0; let asks = 0; let files = false; // T100g (#1121): `files` = the last question is about how the files belong together: only a person answers it, and it may be asked again
  for (const [n, c] of all.entries()) {
    if (!isActor(c?.user?.login, actors) || startsWithMark(normBody(c), ESTIMATE_MARK)) continue; // T23e (#484): the estimate comment is never a mark nor an answer
    if (asked && startsWithMark(normBody(c), IDEA_DONE_MARK) && filesAt(n) !== 'confirmed') {
      if (filesAt(n) === 'waiting') { state = 'ask'; files = true; } else { state = 'answered'; if (!early) cue = idOf(c); early = true; } // a new key only once per answer: a role that keeps skipping the question is not started for ever
      continue;
    }
    if (startsWithMark(normBody(c), IDEA_DONE_MARK)) { state = 'done'; cue = idOf(c); files = false; continue; }
    if (state === 'done' && !isConnections(normBody(c))) continue; // never again, only the question about the files that the role had skipped opens the idea once more
    if (startsWithMark(normBody(c), IDEA_ASK_MARK)) { state = 'ask'; cue = idOf(c); files = isConnections(normBody(c)); asked ||= files; early = false; if (!files) asks += 1; continue; }
    if (c?.user?.type === 'Bot') continue; // T19a2 (#397): a bot never answers a question of the factory (the API author type, never a text)
    if (files && (!isReply(c, actors) || filesAt(n + 1) === 'waiting')) continue;
    if (state === 'ask' || state === 'answered') { state = 'answered'; cue = idOf(c); early = false; }
  }
  return { state, cue, asks };
}

/**
 * T19a2 (#397): the answers of the person = comments of a trusted author (not a bot) AFTER the last question mark. `useDefaults` = one of them is the short "use the defaults" (`wantsDefaults`).
 * A comment before the question, of a stranger or of a bot is not an answer. Pure; the text is only searched, never obeyed.
 */
export function ideaAnswers(issue, actors) {
  let last = -1;
  const list = issue?.comments ?? [];
  list.forEach((c, n) => { if (isActor(c?.user?.login, actors) && startsWithMark(normBody(c), IDEA_ASK_MARK)) last = n; });
  const answers = last < 0 ? [] : list.slice(last + 1).filter((c) => isActor(c?.user?.login, actors) && c?.user?.type !== 'Bot' && ![IDEA_ASK_MARK, IDEA_DONE_MARK, ESTIMATE_MARK].some((m) => startsWithMark(normBody(c), m)));
  return { answered: answers.length > 0, useDefaults: answers.some((c) => wantsDefaults(normBody(c))) };
}

/**
 * T14n (#357): the first task of an installation. Only when the API author (`user.login` + `user.type`, never a text) is the bot of the installation AND the body starts with the hidden mark.
 * Anything else (another bot, a person, the mark in the middle of a text) is not it. The text stays data; comments still count only from `trust.actors`.
 */
export const isFirstWinFromBot = (issue) => issue?.user?.login === INSTALL_BOT_LOGIN && issue?.user?.type === 'Bot' && startsWithMark(normBody(issue), FIRST_WIN_MARK);

/** 16 hex of SHA-256 of the idea text: a new key only when the text changes (the ledger blocks the same key while it runs / after success). */
export const ideaFingerprint = (issue) => createHash('sha256').update(String(issue?.body ?? '')).digest('hex').slice(0, 16);

/**
 * Candidates `zadavatel` (one per idea, the oldest first). Not started: a closed idea, a pull request, an idea of a stranger (author not in `trust.actors`, except the first task of the installation: `isFirstWinFromBot`; empty = nobody = nothing starts),
 * an idea that is done or waits for an answer. Key = `zadavatel:<N>:<fingerprint>[:<id of the newest answer>]`.
 * @returns {{ candidates: object[], notes: object[] }}
 */
export function zadavatelCandidates(snap, ctx = {}) {
  const none = { candidates: [], notes: [] };
  if (ctx.cfg && !zadavatelEnabled(ctx.cfg)) return none;
  const notes = snap.ideasError ? [{ kind: 'napady-necitelne', target: 0, text: `nápady nejdou přečíst (${String(snap.ideasError).slice(0, 40)})` }] : [];
  const actors = actorsOf(ctx);
  const out = [];
  for (const i of [...(snap.ideas ?? [])].sort((a, b) => a.number - b.number)) {
    if (i.pull_request || (i.state && i.state !== 'open') || !labelsOf(i).includes(IDEA_LABEL)) continue;
    if (!isActor(i.user?.login, actors) && !(actors.length > 0 && isFirstWinFromBot(i))) continue; // T14n: the first task of the installation; no trusted actors at all = nothing starts
    const { state, cue, asks } = ideaState(i, actors);
    if (asks > 1) notes.push({ kind: 'druhy-dotaz', target: i.number, text: `#${i.number}: Zadavatel se zeptal víckrát (${asks}×), jeden dotaz na nápad stačí` });
    const again = state === 'done' && snap.askAgain?.has(i.number); // T100g (#1121): tasks exist, but nobody asked how the files belong together (core/connections/hold.mjs)
    if ((state === 'done' && !again) || state === 'ask') continue;
    // T19a2 (#397): the person answered "use the defaults" -> the flag rides on the candidate (the Routine payload stays `#N`; the role reads the answer in the issue).
    const useDefaults = state === 'answered' && ideaAnswers(i, actors).useDefaults;
    out.push({ druh: ZADAVATEL_DRUH, target: i.number, keyPart: again ? `${ideaFingerprint(i)}:files` : state === 'answered' ? `${ideaFingerprint(i)}:${cue}` : ideaFingerprint(i), priority: 2, ...(useDefaults ? { useDefaults: true } : {}) });
  }
  return { candidates: out, notes };
}

/**
 * Result of a run for the ledger: `uspech` = a trusted author wrote the done or the ask mark after the start, or the idea is gone (closed / label removed).
 * Nothing yet = null (the run is still waiting; the ledger times it out).
 */
export function zadavatelOutcome(e, snap, actors) {
  const idea = (snap.ideas ?? []).find((i) => i.number === e.target);
  // T14n (#357): a run of the role `poradce` rides the same Routine (druh `zadavatel`); its issue is in `snap.advisors` and ends with the advisor marks.
  const advisor = idea ? null : (snap.advisors ?? []).find((i) => i.number === e.target);
  const found = idea ?? advisor;
  if (!found) return snap.ideasError || snap.advisorsError ? null : 'uspech';
  const since = Date.parse(e.ts);
  const marks = advisor ? [ADVISOR_DONE_MARK, ADVISOR_ASK_MARK] : [IDEA_DONE_MARK, IDEA_ASK_MARK];
  const marked = (found.comments ?? []).some((c) => isActor(c?.user?.login, actors) && Date.parse(c.created_at) >= since && marks.some((m) => startsWithMark(normBody(c), m)));
  return marked ? 'uspech' : null;
}

// ── T10m (#295): the hard guard "a risk B task from the Zadavatel never stays in `prompt:pripraveno`" ───────────────────────────────────────────────────────────
// The role prompt says "B → navrh", but a prompt is not a guarantee. The Dispatcher checks every ready task that carries the idea-source mark with the SAME functions the gate uses
// (`forbiddenTouches` over `risk.json` b.paths and over the Opus-only paths of the work queue, `contentCandidates` for files that may hold an endpoint) - no copy of the rules.

// A trusted comment with `RISK_GUARD_MARK` = the guard already acted once; a person who sets the ready label again (or answers "yes", #750) approved it (never dropped twice).
const FOOT = '\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_';

/** Number of the idea a task was made from (`<!-- teamwain-idea-source: #N -->` anywhere in the body); 0 = not a task of the Zadavatel. */
export function ideaSourceOf(body) {
  const text = String(body ?? '');
  const at = text.indexOf(IDEA_SOURCE_PREFIX);
  if (at < 0) return 0;
  const m = /^(\d{1,9})\s*-->/.exec(text.slice(at + IDEA_SOURCE_PREFIX.length));
  return m ? Number(m[1]) : 0;
}

/**
 * Risk of a task from its header `touches` (the diff does not exist yet). FAIL CLOSED: everything not known is B.
 * @returns {{ level: 'A'|'B', why: string[], paths: string[] }} `why` = kinds (`unknown`, `sensitive`, `opus`, `content`), `paths` = up to 3 safe-looking paths for the comment
 */
export function taskRisk(body, { wq, riskCfg }) {
  const why = new Set();
  const paths = [];
  const meta = parseMeta(body, wq).meta;
  const touches = meta?.touches;
  const b = riskCfg?.b;
  if (!meta || !Array.isArray(touches) || touches.length === 0) why.add('unknown'); // no header / no touches = we cannot tell what it changes
  if (!b || !Array.isArray(b.paths) || b.paths.length === 0) why.add('unknown');
  const list = Array.isArray(touches) ? touches.map(String) : [];
  const plain = list.map((x) => x.trim().replace(/^\+/, ''));
  if (plain.some((x) => !isSafeGlob(x))) why.add('unknown'); // `..`, absolute path, empty segment
  if (Array.isArray(b?.paths)) {
    const hits = forbiddenTouches(list, b.paths);
    if (hits.length > 0) { why.add('sensitive'); paths.push(...hits); }
  }
  const only = opusOnlyPatterns(wq);
  if (!only) why.add('unknown');
  else {
    const hits = forbiddenTouches(list, only);
    if (hits.length > 0) { why.add('opus'); paths.push(...hits); }
  }
  // Without the file content (the task has no diff yet) every code file in `b.contentScope` may hold an endpoint = B, as `classifyRisk` does without `readFile`.
  if (b && contentCandidates(plain.filter((x) => !/[*?]/.test(x)), riskCfg).length > 0) why.add('content');
  const safe = [...new Set(paths.map((h) => h.replace(/ \(.*\)$/, '')))].filter((x) => /^[\w.@+/*-]{1,80}$/.test(x)).slice(0, 3);
  return { level: why.size > 0 ? 'B' : 'A', why: [...why], paths: safe };
}

/**
 * Tasks to take back to `navrh`: open, ready (or in `queued`, T35k: numbers of the tasks that wait for their turn), with the idea-source mark, risk B, not started by a "yes" to this text. Pure over the snapshot (`snap.issues`, comments of ready issues are loaded there).
 * A foreign issue (no mark), a risk A task and one that runs already are never listed. `asked` ('' | 'asked' | 'old', T100i #1182) = the guard has asked already: the label may be of a person, but also of an AI that only checked the text.
 */
export function riskGuardPlan(snap, { wq, riskCfg, actors, appId, queued }) {
  const out = [];
  for (const i of snap.issues ?? []) {
    if (i.pull_request || (i.state && i.state !== 'open') || !(labelsOf(i).includes(wq.labels.state.pripraveno) || queued?.has(i.number)) || labelsOf(i).includes(wq.labels.state.bezi)) continue;
    const source = ideaSourceOf(i.body);
    const before = source ? approvalOf(i, actors, appId) : 'approved';
    if (before === 'approved' || snap.planned?.has(i.number)) continue; // T152 (#1338): the "yes" to the plan covers it (core/connections/start.mjs planStep)
    const soft = snap.startRisk?.get(i.number), r = soft ?? taskRisk(i.body, { wq, riskCfg });
    if (r.level === 'B') out.push({ number: i.number, source, asked: before === 'new' ? '' : before, why: r.why, paths: r.paths, ...(soft ? { soft: true } : {}) });
  }
  return out;
}

/** The question (human language): why the person has to approve and how. Only kinds and safe paths, never a text of the task. `issue` = its version is remembered; `note` = a sentence before it. */
export function riskGuardComment(plan, { wq, lang, issue, note }) {
  const reasons = plan.why.map((k) => t(k.includes('.') ? k : `dispatch.riskGuard.why.${k}`, { paths: plan.paths.map((p) => `\`${p}\``).join(', ') }, lang));
  const why = reasons.length > 1 ? reasons.join('; ') : reasons[0];
  return `${RISK_GUARD_MARK}\n${issue ? `${fingerprintLine(taskFingerprint(issue))}\n` : ''}${note ? `${note} ` : ''}${t('dispatch.riskGuard.comment', { why, navrh: wq.labels.state.navrh, pripraveno: wq.labels.state.pripraveno }, lang)}${FOOT}`;
}

/** The only write path of the guard: replace the labels of one issue (one atomic call) and write the guard comment. */
export function riskGuardWriter(gh) {
  const num = (n) => { if (!Number.isSafeInteger(n) || n <= 0) throw new Error('riskGuardWriter: invalid issue number'); return n; };
  return {
    setLabels: (n, labels) => gh.call('PUT', `/issues/${num(n)}/labels`, { labels }),
    comment: (n, text) => {
      if (!startsWithMark(String(text ?? ''), RISK_GUARD_MARK) || text.length > 4000) throw new Error('riskGuardWriter: forbidden comment');
      return gh.call('POST', `/issues/${num(n)}/comments`, { body: text });
    },
    read: (n) => gh.call('GET', `/issues/${num(n)}`),
  };
}

/**
 * The guard step of the tick: BEFORE `runTick`, so a risk B task can never start as ready. Every listed task is taken out of the ready state in the snapshot
 * (even when the write fails or the mode is shadow = fail closed for this tick). `write` only in a live tick; the labels are re-read right before the write.
 * Never throws; lines carry only numbers.
 * @returns {Promise<{ lines: string[] }>}
 */
export async function zadavatelRiskStep({ client, snap, wq, riskCfg, actors, sessionBots, write, lang = 'cs', usageRows = null, usageRoles, now = new Date(), appId }) {
  const lines = [], fleet = write && client ? fleetQueue(client, wq, lang) : async () => null; // T35k (#1169): one question about the shared queue for the whole step
  // T23e (#484): the price estimate BEFORE the role starts (`usageRows` = the usage ledger; null = the caller does not pass it = no estimate, as before)
  if (usageRows) lines.push(...(await estimateStep({ client, snap, candidates: zadavatelCandidates(snap, { actors }).candidates, rows: usageRows, roles: usageRoles, write, now, lang })).lines);
  lines.push(...(await promptAnswerStep({ client, snap, wq, actors, sessionBots, write, lang, fleet })).lines); // T19a4 (#444): BEFORE the plan, so a task taken back to the queue meets the risk B guard in the same tick
  // T80e (#750): BEFORE the guard below, so a task it takes back in this tick is not asked twice (its new comment is not in the snapshot)
  const question = (issue, risk, note) => riskGuardComment({ why: risk.why.length ? risk.why : ['unknown'], paths: risk.paths }, { wq, lang, issue, note });
  lines.push(...(await approveStep({ client, snap, wq, actors, write, lang, question, appId, fleet, riskOfTask: (i) => snap.startRisk?.get(i.number) ?? taskRisk(i.body, { wq, riskCfg }) })).lines);
  const inLine = await queuedTasks({ client, snap, wq, lang, fleet }); lines.push(...inLine.lines); let plans = [];
  try { plans = riskGuardPlan(snap, { wq, riskCfg, actors, appId, queued: inLine.numbers }); } catch (err) { lines.push(`pojistka rizika B (zadavatel): chyba ${String(err?.message ?? err).slice(0, 80)}`); }
  const w = write && client ? riskGuardWriter(client) : null;
  const { pripraveno, navrh } = wq.labels.state;
  for (const p of plans) {
    const queued = await fleet(), starts = [pripraveno, queued], issue = (snap.issues ?? []).find((i) => i.number === p.number);
    let unknown = null; // T100i: an unreadable history = the task does not start in this tick, nothing is written
    if ((p.asked || p.soft) && client) try { if (await releasedByPerson(client, issue, { pripraveno, navrh, queued }, actors, p.asked === 'asked')) continue; } catch (err) { unknown = err?.status ?? '?'; }
    issue.labels = [...labelsOf(issue).filter((l) => !starts.includes(l) && l !== navrh), navrh];
    if (unknown) { lines.push(`zadání #${p.number}: nejde zjistit, kdo ho pustil (HTTP ${unknown}) — tento tick se nespustí`); continue; }
    if (!w) { lines.push(`stín: zadání #${p.number} (z nápadu #${p.source}) riziko B — vrátil bych do ${navrh}`); continue; }
    try {
      const fresh = await w.read(p.number);
      const fl = labelsOf(fresh);
      if (fresh?.state !== 'open' || !fl.some((l) => starts.includes(l))) { lines.push(`zadání #${p.number}: štítky se mezitím změnily — nic`); continue; }
      await w.setLabels(p.number, [...fl.filter((l) => !starts.includes(l) && l !== navrh), navrh]);
    } catch (err) { lines.push(`zadání #${p.number}: vrácení do ${navrh} selhalo (HTTP ${err?.status ?? '?'}) — tento tick se nespustí, příště znovu`); continue; }
    lines.push(`zadání #${p.number} (z nápadu #${p.source}): riziko B → ${navrh}`);
    if (p.asked === 'asked') continue; // the question about this text still waits for the person
    try { await w.comment(p.number, riskGuardComment(p, { wq, lang, issue, note: p.asked ? t('dispatch.approve.stale', {}, lang) : undefined })); } catch (err) { lines.push(`zadání #${p.number}: komentář nejde zapsat (HTTP ${err?.status ?? '?'})`); }
  }
  lines.push(...(await waitingAnswerStep({ client, snap, actors, write, lang })).lines); // T19a2 (#397): the answer of the person unblocks the idea
  return { lines };
}

// ── T19a2 (#397): the answer of the person unblocks the idea ──────────────────────────────────────────────────────────────────────────────────────────────────────
// The Zadavatel asks (comment with `IDEA_ASK_MARK` + label `WAITING_LABEL`). A beginner answers and waits - nobody tells them to remove the label. The Dispatcher does it:
// a trusted author (`trust.actors`, not a bot) wrote after the last question -> the label goes away and the idea is a candidate again (`zadavatelCandidates`: state `answered`).

/** Ideas that wait (open, idea label + waiting label, trusted author) and got an answer. A stranger's idea or comment never counts. @returns {{ number: number, useDefaults: boolean }[]} */
export function waitingAnswerPlan(snap, { actors }) {
  const out = [];
  for (const i of [...(snap.ideas ?? [])].sort((a, b) => a.number - b.number)) {
    const labels = labelsOf(i);
    if (i.pull_request || (i.state && i.state !== 'open') || !labels.includes(IDEA_LABEL) || !labels.includes(WAITING_LABEL)) continue;
    if (!isActor(i.user?.login, actors) && !(actors.length > 0 && isFirstWinFromBot(i))) continue;
    if (ideaState(i, actors).state !== 'answered') continue;
    const a = ideaAnswers(i, actors);
    if (a.answered) out.push({ number: i.number, useDefaults: a.useDefaults });
  }
  return out;
}

/**
 * Removes the waiting label from every answered idea. In the snapshot always (so the same tick sees it); on GitHub only with `write` (a live tick), after a fresh read
 * (a closed issue or a label that is gone already = nothing, so the second run does nothing). Never writes a comment; never throws; lines carry only numbers.
 * @returns {Promise<{ lines: string[] }>}
 */
export async function waitingAnswerStep({ client, snap, actors, write, lang = 'cs' }) {
  const lines = [];
  let plans = [];
  try { plans = waitingAnswerPlan(snap, { actors }); } catch (err) { return { lines: [`odpověď na otázky (zadavatel): chyba ${String(err?.message ?? err).slice(0, 80)}`] }; }
  const w = write && client ? riskGuardWriter(client) : null;
  for (const p of plans) {
    const issue = (snap.ideas ?? []).find((i) => i.number === p.number);
    const text = t(p.useDefaults ? 'dispatch.answer.unblockedDefaults' : 'dispatch.answer.unblocked', { n: p.number, label: WAITING_LABEL }, lang);
    if (!w) { lines.push(`stín: ${text}`); continue; }
    try {
      const fresh = await w.read(p.number);
      const fl = labelsOf(fresh);
      if (fresh?.state !== 'open' || !fl.includes(WAITING_LABEL)) { issue.labels = labelsOf(issue).filter((l) => l !== WAITING_LABEL); continue; }
      await w.setLabels(p.number, fl.filter((l) => l !== WAITING_LABEL));
      issue.labels = labelsOf(issue).filter((l) => l !== WAITING_LABEL);
    } catch (err) { lines.push(`nápad #${p.number}: sundání štítku ${WAITING_LABEL} selhalo (HTTP ${err?.status ?? '?'}) — příště znovu`); continue; }
    lines.push(text);
  }
  return { lines };
}

// ── T19a4 (#444): the answer of the person unblocks a TASK (label `prompt`) where the Implementer stopped with a question ─────────────────────────────────────────────
// The Implementer's STOP with a question writes a comment that starts with `IDEA_ASK_MARK` and adds `WAITING_LABEL` (#433). Same rules as for an idea (a trusted author, never a bot or a stranger,
// only after the LAST question) + one more: a budget stop (`BUDGET_MARK`, #432) is not a question - an answer without "continue +N %" never unblocks it (the budget step owns that).
// The task goes straight back to the Implementer's queue (`prompt:pripraveno`), not to the Zadavatel. POUCENI(#444): the newest of the two marks decides (question vs. budget stop). Tests: __tests__/waiting-answer-prompt.test.mjs.

/** Hidden first line of the one short comment "answer received" (the writer below accepts no other comment). */
export const ANSWER_ACK_MARK = '<!-- teamwain-answer v1 -->';

/** Did a trusted author (not a bot) answer after the newest question, with no budget stop after it? A budget stop from ANY author counts (fail closed). Pure; the text is never obeyed. T257: the question may come from a session bot (Codex, agent-cli); its workflow takes no edited answer, so neither does this. */
export function promptAnswered(issue, actors, sessionBots = []) {
  const list = issue?.comments ?? [];
  let last = -1; let kind = null;
  list.forEach((c, n) => {
    if (startsWithMark(normBody(c), BUDGET_MARK)) { last = n; kind = 'budget'; } else if (isActor(c?.user?.login, actors) && startsWithMark(normBody(c), IDEA_ASK_MARK)) { last = n; kind = 'ask'; } else if (byReporter(c, actors, sessionBots) && startsWithMark(normBody(c), IDEA_ASK_MARK)) { last = n; kind = 'bot'; }
  });
  if (kind !== 'ask' && kind !== 'bot') return false;
  const skip = [IDEA_ASK_MARK, IDEA_DONE_MARK, ANSWER_ACK_MARK, BUDGET_MARK];
  return list.slice(last + 1).some((c) => isActor(c?.user?.login, actors) && c?.user?.type !== 'Bot' && !skip.some((m) => startsWithMark(normBody(c), m)) && !(kind === 'bot' && c.updated_at !== c.created_at));
}

/**
 * Tasks that wait (open, label `prompt` + `WAITING_LABEL`, state `bezi` or `pripraveno`) and got an answer. An idea (`IDEA_LABEL`) goes the old way (`waitingAnswerPlan`); a task in another state
 * (e.g. `navrh`) is a decision of a person and is never moved. No trusted actors at all = nothing. @returns {{ number: number }[]}
 */
export function promptAnswerPlan(snap, { wq, actors, sessionBots }) {
  const out = [];
  const { bezi, pripraveno } = wq.labels.state;
  if (!Array.isArray(actors) || actors.length === 0) return out;
  for (const i of [...(snap.issues ?? [])].sort((a, b) => a.number - b.number)) {
    const labels = labelsOf(i);
    if (i.pull_request || (i.state && i.state !== 'open') || !labels.includes(WAITING_LABEL) || labels.includes(IDEA_LABEL)) continue;
    if (!labels.includes(bezi) && !labels.includes(pripraveno)) continue;
    if (promptAnswered(i, actors, sessionBots)) out.push({ number: i.number });
  }
  return out;
}

/**
 * Swaps the labels (waiting + `bezi` away, `pripraveno` on; T35k: "waiting for its turn" instead of it while the shared queue is on) and writes ONE comment `ANSWER_ACK_MARK`. In the snapshot always (the same tick sees it); on GitHub only with `write`, after a fresh read
 * (closed / label gone = nothing, so a second run does nothing). Never throws; lines carry only numbers.
 * @returns {Promise<{ lines: string[] }>}
 */
export async function promptAnswerStep({ client, snap, wq, actors, sessionBots: bots, write, lang = 'cs', fleet = fleetQueue(client, wq, lang) }) {
  const lines = [];
  let plans = [];
  try { plans = promptAnswerPlan(snap, { wq, actors, sessionBots: sessionBotsOf({ sessionBots: bots }) }); } catch (err) { return { lines: [`odpověď na otázku (zadání): chyba ${String(err?.message ?? err).slice(0, 80)}`] }; }
  const { bezi, pripraveno } = wq.labels.state, queued = plans.length > 0 && write && client ? await fleet() : null, target = queued ?? pripraveno;
  const next = (ls) => [...new Set([...ls.filter((l) => l !== WAITING_LABEL && l !== bezi && !(queued && l === pripraveno)), target])];
  const num = (n) => { if (!Number.isSafeInteger(n) || n <= 0) throw new Error('promptAnswerStep: invalid issue number'); return n; };
  for (const p of plans) {
    const issue = (snap.issues ?? []).find((i) => i.number === p.number);
    const text = t(queued ? 'dispatch.answer.promptQueued' : 'dispatch.answer.promptUnblocked', { n: p.number, label: WAITING_LABEL, ready: target }, lang);
    if (!(write && client)) { lines.push(`stín: ${text}`); issue.labels = next(labelsOf(issue)); continue; }
    try {
      const fresh = await client.call('GET', `/issues/${num(p.number)}`);
      const fl = labelsOf(fresh);
      if (fresh?.state !== 'open' || !fl.includes(WAITING_LABEL)) { issue.labels = labelsOf(issue).filter((l) => l !== WAITING_LABEL); continue; }
      await client.call('PUT', `/issues/${num(p.number)}/labels`, { labels: next(fl) });
      issue.labels = next(labelsOf(issue));
    } catch (err) { lines.push(`zadání #${p.number}: sundání štítku ${WAITING_LABEL} selhalo (HTTP ${err?.status ?? '?'}) — příště znovu`); continue; }
    lines.push(text);
    try { await client.call('POST', `/issues/${num(p.number)}/comments`, { body: `${ANSWER_ACK_MARK}\n${text}${FOOT}` }); } catch (err) { lines.push(`zadání #${p.number}: komentář nejde zapsat (HTTP ${err?.status ?? '?'})`); }
  }
  return { lines };
}
