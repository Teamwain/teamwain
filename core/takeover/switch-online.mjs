// core/takeover/switch-online.mjs — T94l (#967): reads and changes the switches on GitHub: the state of a workflow and the variables of the repository. Nothing else is ever written.
// The order is what keeps two of the same from running at once: what runs today is switched off and has to finish, only then the other one is switched on. Every step is read back.
import { createHash } from 'node:crypto';
import { PART_SWITCHES } from '#core/config/takeover.mjs';
import { readWorkflowStates } from '#core/doctor/checks-inactivity.mjs';
import { WORKFLOWS_DIR } from './switch-find.mjs';
import { isActive, isOn, recordOf, recorded, recordText } from './switch.mjs';

/** A run in one of these may still do something. In the order a run goes through them: one that moves on while we read is met again. */
const UNFINISHED = Object.freeze(['requested', 'waiting', 'pending', 'queued', 'in_progress']);
const AGAIN_MS = 2_000;
export const WAIT = Object.freeze({ rounds: 6, ms: 10_000 });

const blobSha = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
/** Same content; Windows may have changed the line ends of the copy. */
const isSame = (bytes, sha) => blobSha(bytes) === sha || blobSha(Buffer.from(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')) === sha;

/** Files of `paths` (and any workflow) that differ from the main branch: the decision reads the folder, GitHub runs the main branch. @param {(path: string) => Buffer | null} bytesOf */
async function staleOf(gh, { branch, paths, bytesOf }) {
  const tree = await gh.call('GET', `/git/trees/${encodeURIComponent(branch)}?recursive=1`);
  if (!Array.isArray(tree?.tree) || tree.truncated) throw new Error('the list of files on GitHub is not complete');
  const there = new Map(tree.tree.filter((f) => f.type === 'blob' && f.mode !== '120000').map((f) => [f.path, f.sha]));
  const isWorkflow = (path) => path.startsWith(WORKFLOWS_DIR) && /\.ya?ml$/.test(path);
  return [...new Set([...paths, ...[...there.keys()].filter(isWorkflow)])].filter((path) => {
    const bytes = bytesOf(path);
    return bytes === null || !there.has(path) ? bytes !== null || there.has(path) : !isSame(bytes, there.get(path));
  }).sort();
}

const valueOf = async (gh, name) => { try { return String((await gh.call('GET', `/actions/variables/${name}`))?.value ?? ''); } catch (e) { if (e?.status === 404) return null; throw e; } };
async function setVariable(gh, name, value) {
  try { await gh.call('PATCH', `/actions/variables/${name}`, { name, value }); } catch (e) { if (e?.status !== 404) throw e; await gh.call('POST', '/actions/variables', { name, value }); }
}
const setState = (gh, file, word) => gh.call('PUT', `/actions/workflows/${encodeURIComponent(file)}/${word}`);
const statesOf = async (gh) => new Map((await readWorkflowStates((m, p) => gh.call(m, p), gh.repo)).map((w) => [w.file, w.state]));

/** Which of the workflows have a run that is not finished. */
export async function busyOf(gh, files) {
  if (!files.length) return [];
  const busy = new Set();
  for (const status of UNFINISHED) for (const run of await gh.paginate(`/actions/runs?status=${status}`, { strict: true })) busy.add(String(run.path ?? '').split('@')[0].slice(WORKFLOWS_DIR.length));
  return files.filter((f) => busy.has(f));
}
async function waitFor(gh, files, { sleep, wait = WAIT }) {
  for (let round = 0; ; round += 1) {
    let busy = await busyOf(gh, files);
    if (!busy.length && files.length) { await sleep(AGAIN_MS); busy = await busyOf(gh, files); } // one empty answer may have missed a run that was just moving
    if (!busy.length || round >= wait.rounds) return busy;
    await sleep(wait.ms);
  }
}

/** Everything the decision needs to know. `files` = the ones whose runs matter now. */
export async function readNow(gh, { part, branch, paths = null, bytesOf }) {
  const { default_branch: real } = await gh.call('GET', '');
  const names = [...new Set([PART_SWITCHES[part], PART_SWITCHES.merge, PART_SWITCHES.deploy, recordOf(part)].filter(Boolean))];
  return {
    branch: real,
    states: await statesOf(gh),
    variables: Object.fromEntries(await Promise.all(names.map(async (n) => [n, await valueOf(gh, n)]))),
    stale: paths ? await staleOf(gh, { branch, paths, bytesOf }) : [],
  };
}

/** Is the part of Teamwain switched on now? */
async function oursOn(gh, { part, ours }) {
  if (PART_SWITCHES[part]) return isOn(await valueOf(gh, PART_SWITCHES[part]));
  const states = await statesOf(gh);
  return ours.some((f) => isActive(states.get(f)));
}
/** Ours off; true = GitHub confirms it. A part without a variable is switched off workflow by workflow. */
async function oursOff(gh, { part, ours }) {
  const name = PART_SWITCHES[part];
  if (name) {
    const was = await valueOf(gh, name);
    try { await setVariable(gh, name, 'false'); } catch (e) { if (was !== null) throw e; } // written also when it is missing: a variable of the whole organisation of the same name would count otherwise
    return !await oursOn(gh, { part, ours });
  }
  const states = await statesOf(gh);
  for (const f of ours.filter((x) => isActive(states.get(x)))) await setState(gh, f, 'disable');
  return !await oursOn(gh, { part, ours });
}

/** The record goes only when everything in it that still exists runs again, by a state read just before. Somebody may switch over in that very moment: then it is written again. @returns {Promise<boolean>} true = it could not be deleted */
async function dropRecord(gh, part) {
  const name = recordOf(part);
  const stopped = (states, files) => files.some((f) => states.has(f) && !isActive(states.get(f)));
  try {
    const left = recorded(await valueOf(gh, name));
    if (!left?.length || stopped(await statesOf(gh), left)) return false;
    await gh.call('DELETE', `/actions/variables/${name}`);
    if (stopped(await statesOf(gh), left) && !await valueOf(gh, name)) await setVariable(gh, name, recordText(left));
    return false;
  } catch (e) { return e?.status !== 404; }
}
/** The other half of the same race: a return that deletes the record while we switch over. */
async function keepRecord(gh, part, files) {
  const there = recorded(await valueOf(gh, recordOf(part))) ?? [];
  if (!files.every((f) => there.includes(f))) await setVariable(gh, recordOf(part), recordText([...there, ...files]));
}

/** How many times we give way to somebody who keeps switching ours on while we return. */
const YIELDS = 5;
/**
 * Back to the automation of the project: ours off, its runs finished, only then `files` on, and with them what the record names by then: somebody may have switched over after the decision was made.
 * `only` = exactly `files`. Somebody else may switch over while we wait, so ours is read again before and after.
 * @returns {Promise<{ done: boolean, on: string[], busy: string[], missing: string[], gone: string[], oursStillOn: boolean, taken: boolean, broken: string | null, recordLeft: boolean }>} `busy` = our runs that did not finish in time,
 *   `missing` = files that could not be switched on, `gone` = files that are not on GitHub any more, `taken` = somebody switched ours on meanwhile (then nothing of theirs is switched on), `broken` = GitHub failed after ours was off
 */
export async function goBack(gh, { part, ours, files: asked, only = false }, tools) {
  const none = { done: false, on: [], busy: [], missing: [], gone: [], oursStillOn: false, taken: false, broken: null, recordLeft: false };
  if (!await oursOff(gh, { part, ours })) return { ...none, oursStillOn: true };
  let files = asked; let unread = null;
  const readFiles = async () => {
    if (only) return;
    try { files = [...new Set([...files, ...recorded(await valueOf(gh, recordOf(part))) ?? []])]; unread = null; } catch (e) { unread = e; } // what we know of goes on anyway
  };
  const standing = async () => {
    const states = await statesOf(gh);
    return { ...none, on: files.filter((f) => isActive(states.get(f))), missing: files.filter((f) => states.has(f) && !isActive(states.get(f))), gone: files.filter((f) => !states.has(f)) };
  };
  try {
    const busy = await waitFor(gh, ours, tools);
    if (busy.length) return { ...none, busy };
    for (let round = 0; ; round += 1) {
      await readFiles();
      if (round === 0 && await oursOn(gh, { part, ours })) return { ...none, taken: true };
      const states = await statesOf(gh);
      for (const f of files.filter((x) => !isActive(states.get(x)))) { try { await setState(gh, f, 'enable'); } catch { /* the state below decides; the others must not wait for this one */ } }
      const result = await standing();
      if (!await oursOn(gh, { part, ours })) return unread ? { ...result, broken: tools.redact(unread) } : { ...result, recordLeft: await dropRecord(gh, part), done: !result.missing.length };
      // switched over in the very moment we were switching theirs on: ours gives way, theirs may be off again, and the record stays until that is certain
      if (round >= YIELDS || !await oursOff(gh, { part, ours })) return { ...result, oursStillOn: true };
      const late = await waitFor(gh, ours, tools);
      if (late.length) { await readFiles(); const now = await standing(); return { ...now, missing: now.on.length ? now.missing : [], busy: late }; } // with none of theirs on, they wait for ours as above
    }
  } catch (e) { return { ...none, missing: files, broken: tools.redact(e) }; }
}

/**
 * Over to Teamwain: `off` is switched off (and written down first, so that an interrupted run can be returned), the runs of `watch` finish, ours goes on. When anything fails, Teamwain goes off and everything in the
 * record runs again, also what an earlier switch had switched off: never two at once, never none without a word.
 * `before` = the record as it was read for the decision: when reading it again fails, the person still hears what stays off.
 * `ran` = workflows of ours that were on before, in a part without a variable: a failure must not take them away, so it returns exactly the state before (they stay, only `off` goes on again).
 * Only some of them on and a record there = an earlier switch stopped half way: that state is no good to return to, so everything in the record runs again and ours goes off.
 * @returns {Promise<{ done: true } | { done: false, why: string, busy: string[], files: string[], ran: string[], kept: string[], asleep: string[], back: Awaited<ReturnType<typeof goBack>> | null }>} `ran` = the ones left running, `kept` = those of them that GitHub says are on,
 *   `asleep` = workflows of the record that stay off, because ours does their work; `back` = null: even the return failed
 */
export async function goOver(gh, { part, ours, off, watch, before: known = [], ran = [] }, tools) {
  const name = PART_SWITCHES[part];
  let why = 'failed'; let busy = []; let earlier = known; let files = [...new Set([...known, ...off])];
  const readStates = async () => {
    const states = await statesOf(gh);
    const returned = watch.filter((f) => isActive(states.get(f)));
    if (returned.length) throw new Error(`somebody switched on meanwhile: ${returned.join(', ')}`);
    return states;
  };
  try {
    const before = recorded(await valueOf(gh, recordOf(part)));
    if (before === null) throw new Error(`${recordOf(part)} holds something else than a list of workflows`);
    earlier = before;
    files = [...new Set([...before, ...off])];
    if (off.length) await setVariable(gh, recordOf(part), recordText(files));
    for (const f of off) await setState(gh, f, 'disable');
    const now = await statesOf(gh);
    if (off.some((f) => isActive(now.get(f)))) throw new Error('a workflow of the project is still switched on');
    await keepRecord(gh, part, files);
    busy = await waitFor(gh, watch, tools);
    if (busy.length) { why = 'busy'; throw new Error('still running'); }
    let states = await readStates(); // the wait was long: theirs may be on again
    const asleep = ours.filter((f) => !isActive(states.get(f)));
    for (const f of asleep) await setState(gh, f, 'enable');
    if (name) { // only the variable starts ours, so it is the last step after the last look
      if (asleep.length) await readStates();
      await setVariable(gh, name, 'true');
    }
    states = await readStates();
    if (!ours.every((f) => isActive(states.get(f))) || (name && !isOn(await valueOf(gh, name)))) throw new Error('Teamwain is not switched on');
    await keepRecord(gh, part, files);
    return { done: true };
  } catch (e) {
    const stay = !earlier.length || ours.every((f) => ran.includes(f)) ? ran : [];
    const failed = { done: false, why, detail: why === 'busy' ? '' : tools.redact(e), busy, files, ran: stay, kept: [], asleep: [] };
    try {
      const back = await goBack(gh, { part, ours: ours.filter((f) => !stay.includes(f)), files: stay.length ? off : files, only: stay.length > 0 }, tools);
      if (!stay.length) return { ...failed, back };
      const rest = files.filter((f) => !off.includes(f)); // the return above did not touch these
      if (back.broken) return { ...failed, asleep: rest, back };
      const states = await statesOf(gh);
      return { ...failed, kept: stay.filter((f) => isActive(states.get(f))), asleep: rest.filter((f) => states.has(f) && !isActive(states.get(f))), back };
    } catch { return { ...failed, back: null }; }
  }
}
