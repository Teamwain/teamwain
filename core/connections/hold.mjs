// core/connections/hold.mjs — T100g (#1121): nothing is built from more files until a person confirmed how they belong together. A sentence in the prompt of a role is not a guarantee, so both places that start a build ask here:
// the Dispatcher (connectionsStep, every provider) and `claim` of the hourly task (heldByClaim). Not known = not started.
import { ideaSourceOf, isFirstWinFromBot, taskRisk } from '#core/dispatch/dispatch-zadavatel.mjs';
import { IDEA_LABEL, WAITING_LABEL } from '#core/human/constants.mjs';
import { labelsOf } from '#core/dispatch/work-shared.mjs';
import { t } from '#core/i18n/index.mjs';
import { CLAUDE_SIGNATURE } from '#core/init/ai-text.mjs';
import { parseMeta } from '#core/queue/prompt-issue.mjs';
import { isMoved, noteText, wasTold } from './closed.mjs';
import { connectionState, mayBuild } from './state.mjs';

const GONE = [404, 410];
const FOOT = `\n\n---\n${CLAUDE_SIGNATURE}`;
/** The command only instructions that know the question contain; it stands in the templates of the role in every language (templates/<lang>/routines/zadavatel.md). */
const ROLE_COMMAND = '/core/connections/bin/connections.mjs';
/** Files with the instructions of the role, on the default branch. */
const ROLE_FILES = ['.claude/routines/zadavatel.md', 'AGENTS.md'];

/** Do the instructions of this project know the question? A project with older ones could never get an answer, so there everything stays as it was. Any other failure than "no such file" is thrown. */
async function projectAsks(client) {
  for (const file of ROLE_FILES) {
    try {
      const { content } = await client.call('GET', `/contents/${file}`);
      if (Buffer.from(String(content ?? ''), 'base64').toString('utf8').includes(ROLE_COMMAND)) return true;
    } catch (err) { if (!GONE.includes(err?.status)) throw err; }
  }
  return false;
}

/** T102 (#1197): does this project build only from a confirmed plan? New projects do (`plan.first`, written by `init`); an older one works as before until its owner switches it on. */
export const planFirst = (config) => config?.plan?.first === true;
/**
 * One small step needs no plan (a single task of risk A, by its own word and by the files it wants to touch). The first idea of the installation always needs one, however small its only task is (T128, #1279): it is the whole app the person described in the wizard. `tasks` = every open task made from the idea, `whole` = we really see all of them.
 * Nothing here is believed to the AI, except one thing: a task that does not say which idea it is from looks like one written by a person, and those need no plan.
 */
export const needsPlan = ({ first, wq, riskCfg, whole = false }, idea, tasks) => Boolean(first)
  && !(!isFirstWinFromBot(idea) && whole && tasks.length === 1 && parseMeta(tasks[0].body, wq).meta?.risk === 'A' && taskRisk(tasks[0].body, { wq, riskCfg }).level === 'A');

const NOTHING = Object.freeze({ idea: null, state: 'none', pass: true });
/** What one idea says about its tasks: `pass` = they may be built, `reason` = nobody can be asked there (closed | moved). `known` = false: a moved idea whose text we do not have. */
function verdict(idea, comments, actors, { moved = false, known = true, tasks = [], ...rules } = {}) {
  if (!known) return { idea, state: 'moved', pass: false, plan: Boolean(rules.first), reason: 'moved' };
  const plan = needsPlan(rules, idea, tasks), found = connectionState(idea, comments, actors, { plan }), pass = mayBuild(found);
  if (pass) return { idea, state: found.state, pass };
  return moved ? { idea, state: 'moved', pass, plan, reason: 'moved' } : { idea, state: found.state, pass, plan, reason: idea.state === 'closed' ? 'closed' : null };
}

/** An idea that no longer exists can never be confirmed and holds nothing. */
async function readIdea(client, n, actors, more) {
  try {
    const idea = await client.call('GET', `/issues/${n}`), moved = await isMoved(idea, client.repo, async () => (await client.call('GET', `/repos/${client.repo}`)).full_name);
    if (!moved && idea.number !== n) throw new Error('another issue');
    return verdict(idea, await client.paginate(`/issues/${n}/comments`, { strict: true }), actors, { moved, ...more }); // strict: comments that were not read may hold the newest answer
  } catch (err) { if (GONE.includes(err?.status)) return NOTHING; throw err; }
}

/** The labels an open idea needs to go on: the role starts only with its own one, and while the person is waited for it has to be seen on the idea. Only what is missing is written. */
async function giveLabels(client, n, { idea, state }) {
  const missing = [IDEA_LABEL, ...(state === 'waiting' ? [WAITING_LABEL] : [])].filter((l) => !labelsOf(idea).includes(l));
  if (missing.length) await client.call('POST', `/issues/${n}/labels`, { labels: missing });
}

/**
 * Takes the ready tasks of an idea that is not confirmed, or whose confirmation the role has not put into the tasks yet, out of this tick (in the snapshot only: later they go on by themselves). The idea gets its labels back
 * (`write`), so the role goes on or the person sees that it waits; `snap.askAgain` = the role skipped the question, start it although the idea is marked as done. Nobody is asked in a closed or moved idea: the task gets one sentence. Never throws; lines carry only numbers.
 */
export async function connectionsStep({ client, snap, wq, actors, write, lang = 'cs', first = false, riskCfg = null }) {
  const lines = [], ready = wq.labels.state.pripraveno, ideas = new Map();
  let asks = null;
  const made = (snap.issues ?? []).filter((i) => ideaSourceOf(i.body)), tasks = made.filter((i) => labelsOf(i).includes(ready));
  for (const issue of tasks) {
    const n = ideaSourceOf(issue.body);
    let found = ideas.get(n);
    if (!found) {
      try {
        found = await readIdea(client, n, actors, { first, wq, riskCfg, whole: true, tasks: made.filter((i) => ideaSourceOf(i.body) === n) });
        if (!found.pass && !(asks ??= await projectAsks(client))) {
          if (found.plan) lines.push(`nápad #${n}: staví se bez potvrzeného plánu, pokyny projektu se na něj neumí zeptat (pusťte \`teamwain sync\`)`);
          found = NOTHING;
        }
        if (!found.pass && !found.reason) {
          if (found.state === 'ask') snap.askAgain = new Set([...(snap.askAgain ?? []), n]);
          if (write) await giveLabels(client, n, found);
        }
      } catch (err) { found = found && !found.pass && asks ? found : { state: `HTTP ${err?.status ?? '?'}`, pass: false }; }
      ideas.set(n, found);
    }
    if (found.pass) continue;
    issue.labels = labelsOf(issue).filter((l) => l !== ready);
    lines.push(`zadání #${issue.number}: čeká na ${found.plan ? '„ano“ k plánu' : 'potvrzení souvislostí'} v nápadu #${n} (${found.state})${WHY[found.reason] ?? ''}`);
    if (write && found.reason) {
      try {
        if (!wasTold(found.reason, await client.paginate(`/issues/${issue.number}/comments`), actors)) await client.call('POST', `/issues/${issue.number}/comments`, { body: noteText(found.reason, n, { heading: wq.nightShift.noteHeading, lang, plan: found.plan }) + FOOT });
      } catch (err) { lines.push(`zadání #${issue.number}: komentář o nápadu nejde zapsat (HTTP ${err?.status ?? '?'})`); }
    }
  }
  return { lines };
}
const WHY = { closed: ', nápad je zavřený', moved: ', nápad je v jiném repozitáři' };

/**
 * The same for `claim` over downloaded files. `ideas` = { "<N>": { issue, comments } }; undefined = the instructions of the project are older and download none (as before). An idea that was not downloaded holds its tasks, one that no longer exists (`issue.gone`, bin/fetch-ideas.mjs) does not.
 * The part in brackets is the same in every language, the roles read it: `(#5: waiting)`, `(#5: ask, closed)`, `(#5: moved)`.
 * @returns {{ issues: object[], lines: string[] }} the held tasks without the ready label
 */
export function heldByClaim(issues, { ideas, actors, ready, lang = 'cs', ...rules }) {
  if (ideas === undefined) return { issues, lines: [] };
  const lines = [];
  const list = issues.map((i) => {
    const n = ideaSourceOf(i.body);
    if (!n || !labelsOf(i).includes(ready)) return i;
    const { issue, comments } = ideas?.[n] ?? {};
    if (issue?.gone === true) return i;
    const found = issue && Array.isArray(comments) ? verdict(issue, comments, actors, { moved: issue.moved === true, known: issue.moved !== true || 'body' in issue, ...rules, tasks: issues.filter((x) => ideaSourceOf(x.body) === n) }) : { state: 'missing', pass: false };
    if (found.pass) return i;
    lines.push(`  #${i.number}: ${t(found.plan ? 'connections.plan.held' : 'connections.held', { state: `#${n}: ${found.state}${found.reason === 'closed' ? ', closed' : ''}` }, lang)}`);
    return { ...i, labels: labelsOf(i).filter((l) => l !== ready) };
  });
  return { issues: list, lines };
}
