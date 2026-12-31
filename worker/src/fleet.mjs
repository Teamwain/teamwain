// worker/src/fleet.mjs — T35l (#1170, part 3 of the proposal in #490): the shared queue of several projects on one AI subscription. A task waits under the label `waiting`; this check gives it the label
// `ready`, on which the AI of the project starts, only when there is a free place. fleet-pick.mjs decides who is next.
// Off unless FLEET_MODE is exactly `shadow` (reads and writes a log) or `live`. No page can make a group yet (T35m), so nothing happens even then. Not verified live.
// Kept in KV: numbers of projects and tasks, the order, the limits and times. The text of a task is read, never kept and never logged.
// One group = the projects of ONE owner on GitHub (one installation of the app) on ONE account of an AI, so one token reaches the group and nothing else.
import { appJwt } from './crypto.mjs';
import { MAX_PROJECTS, pick } from './fleet-pick.mjs';
import { collide, headerOf, isCzech, LABELS, stateOf, swapped, TASK_LABEL } from './fleet-task.mjs';
import { createComment, gh, GitHubError, permissionOf } from './github.mjs';

/** Its own Cron Trigger: the other checks may use all 50 calls Cloudflare Free allows for one invocation. It is not in wrangler.toml until the queue is switched on (a comment there says how). */
export const FLEET_CRON = '7,22,37,52 * * * *';
export const FLEET_CALLS = 45;
export const GROUP_PREFIX = 'fleet:group:';
const CURSOR = 'fleet:cursor';
const MINUTE = 60_000;
const PAGE = 100;
const MAX_PAGES = 2; // of the open tasks of one project
const MAX_DEPENDS = 5;
/** A task that cannot start costs calls at every check, so it is set aside for a while, each time twice as long: many of them would leave none for the others. An edited one is looked at again at once. */
const ASIDE_MS = Object.freeze({ depends: 60 * MINUTE, other: 360 * MINUTE, most: 24 * 60 * MINUTE });
/** Cloudflare takes one write of a KV key in a second. */
export const KV_GAP_MS = 1100;
/** The task again, the permission of its author, the change of the label, its dependencies. */
export const CALLS_PER_START = 3 + MAX_DEPENDS;
/** How long an AI may take to pick up what was started. `event` = it starts on the label, `hourly` = an hourly task looks for work. */
export const PICK_UP_MS = Object.freeze({ event: 15 * MINUTE, hourly: 75 * MINUTE });
/** A task nobody has touched for so long takes no place any more, otherwise one dead session would stop the group for ever (mirror of `stuckAfterHours` in templates/starter/work-queue.json). */
export const STUCK_MS = 4 * 60 * MINUTE;
/** So many starts in a row nobody picked up, in one project and in the group: from then on one try in PROBE_MS, until the AI takes something. */
export const LOST_MAX = Object.freeze({ project: 2, group: 3 });
export const PROBE_MS = 60 * MINUTE;
const MESSAGE = Object.freeze({
  cs: 'AI si připravené úkoly nebere. Společná fronta proto počká a zkusí to znovu jednou za hodinu. Zkontrolujte, jestli je pro tento projekt v nastavení vaší AI zapnutá úloha a jestli vám nedošel limit předplatného.',
  en: 'The AI does not pick up the tasks that are ready. The shared queue therefore waits and tries again once an hour. Please check that the task for this project is switched on in the settings of your AI and that your subscription has not run out.',
});

export const fleetMode = (env) => (['shadow', 'live'].includes(env?.FLEET_MODE) ? env.FLEET_MODE : 'off');
const isId = (v) => Number.isSafeInteger(v) && v > 0;
const isCount = (v) => Number.isSafeInteger(v) && v >= 0;

/** `{ limit, pickUp, projects: [{ id, order, cap }] }` as T35m will store it, or null: a damaged group starts nothing. */
export function parseGroup(raw) {
  let g;
  try { g = JSON.parse(raw); } catch { return null; }
  if (g?.v !== 1 || !isCount(g.limit) || !Object.hasOwn(PICK_UP_MS, g.pickUp) || !Array.isArray(g.projects) || !g.projects.length || g.projects.length > MAX_PROJECTS) return null;
  if (!g.projects.every((p) => isId(p?.id) && Number.isFinite(p.order) && isCount(p.cap)) || new Set(g.projects.map((p) => p.id)).size !== g.projects.length) return null;
  return { limit: g.limit, pickUp: g.pickUp, projects: g.projects.map(({ id, order, cap }) => ({ id, order, cap })) };
}

/**
 * What the last checks saw. `seen` = since when a task waits, `aside` = until when it is not looked at again (`tries` = how many times already, `edited` = its last change then), `started` = what we started and
 * nobody has picked up yet, `lost` = such starts in a row, `last` = the last start, both by project and for the `group`; `told` = the projects whose person knows about it; `held` = the places a project took when it was last read (`heldAt`).
 */
const KEPT = ['seen', 'aside', 'tries', 'edited', 'started', 'lost', 'last', 'told', 'held', 'heldAt'];
function parseMemory(raw) {
  const times = (o) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([, v]) => Number.isFinite(v)));
  let m = null;
  try { m = JSON.parse(raw ?? 'null'); } catch { /* damaged: every task waits from now */ }
  return Object.fromEntries(KEPT.map((k) => [k, times(m?.[k])]));
}

/** One token for the projects of the group -> `{ token, names }` (project number -> `owner/name`). A project that left the installation spoils the whole request, so then each one is asked about alone. */
async function openGroup({ fetch, live, log }, jwt, installation, ids) {
  const ask = (repositoryIds) => gh(fetch, { token: jwt, method: 'POST', path: `/app/installations/${installation}/access_tokens`, code: 'installation-token', allow: [422], body: { repository_ids: repositoryIds, permissions: { issues: live ? 'write' : 'read' } } });
  let r = await ask(ids);
  if (r?.status === 422) {
    const left = [];
    for (const id of ids) if ((await ask([id]))?.token) left.push(id); else log(`project ${id} is not reachable any more`);
    r = left.length ? await ask(left) : null;
  }
  if (typeof r?.token !== 'string' || !Array.isArray(r.repositories)) throw new GitHubError('installation-token', 502);
  return { token: r.token, names: new Map(r.repositories.filter((x) => /^[\w.-]+\/[\w.-]+$/.test(x?.full_name ?? '')).map((x) => [x.id, x.full_name])) };
}

const listOf = (fetch, token, name, label, page) => gh(fetch, { token, path: `/repos/${name}/issues?state=open&labels=${label}&per_page=${PAGE}&page=${page}`, code: 'issues', allow: [403, 404, 410, 451] });
/** `{ tasks, fixes }` of a project: every open task, and the changes that are being repaired (the fixer works on the change, not on the task). `{ many }` = more than we read, so nobody knows how many are running; `{ status }` = GitHub does not show them. */
async function openTasks(fetch, token, name) {
  const tasks = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = await listOf(fetch, token, name, TASK_LABEL, page);
    if (!Array.isArray(r)) return { status: r?.status };
    tasks.push(...r); // changes among them have no state (fleet-task.mjs `stateOf`)
    if (r.length < PAGE) {
      const fixing = await listOf(fetch, token, name, LABELS.fixing[0], 1);
      return Array.isArray(fixing) ? { tasks, fixes: fixing.filter((i) => i.pull_request) } : { status: fixing?.status };
    }
  }
  return { many: true };
}

const keyOf = (project, number) => `${project}#${number}`;
/** false = GitHub refuses the change (an archived project, a locked task): the others go on. */
async function setLabels(fetch, token, name, number, labels) {
  const r = await gh(fetch, { token, method: 'PUT', path: `/repos/${name}/issues/${number}/labels`, body: { labels }, code: 'labels', allow: [403, 404, 410, 422] });
  return Array.isArray(r);
}
const readTask = (fetch, token, name, number) => gh(fetch, { token, path: `/repos/${name}/issues/${number}`, code: 'issue-read', allow: [404, 410] });

/** What was started and nobody took goes back to the queue; whatever the AI took ends the waiting. Changes `memory` and the tasks it returns to the queue. */
async function settle({ fetch, now, log }, token, group, projects, memory) {
  for (const [key, at] of Object.entries(memory.started)) {
    const [id, number] = key.split('#').map(Number), p = projects.get(id), task = p?.tasks.find((t) => t.number === number), state = task && stateOf(task);
    if (!p) { if (now - at > STUCK_MS || !group.projects.some((x) => x.id === id)) delete memory.started[key]; continue; } // not read this time (not for ever), or not in the group any more
    if (state === 'ready' && now - at <= PICK_UP_MS[group.pickUp]) continue;
    const fresh = state === 'ready' ? await readTask(fetch, token, p.name, number) : task, freshState = fresh && stateOf(fresh);
    if (freshState !== 'ready') {
      if (freshState !== 'waiting') for (const o of [memory.lost, memory.told]) { delete o[id]; delete o.group; } // somebody works on it, or it is done; `waiting` = a person has returned it
      delete memory.started[key];
      if (task) Object.assign(task, fresh ? { labels: fresh.labels, state: fresh.state, updated_at: fresh.updated_at } : { state: 'closed' }); // it was taken after the list was read: it has its place already now
      continue;
    }
    const back = swapped(fresh, 'ready', 'waiting'), moved = await setLabels(fetch, token, p.name, number, back);
    delete memory.started[key]; // only now: after an error it is tried again
    if (!moved) { log(`${key}: GitHub refused the label`); continue; }
    task.labels = back;
    memory.seen[key] = now; // behind the others of its project: a task no AI takes must not stand in front of them for ever
    for (const scope of [id, 'group']) memory.lost[scope] = (memory.lost[scope] ?? 0) + 1;
    log(`${key}: nobody picked it up, back to the queue`);
    if (memory.told[id] || !(isLost(memory, id) || isGroupLost(memory, group))) continue;
    try { await createComment(fetch, token, ...p.name.split('/'), number, MESSAGE[isCzech(task) ? 'cs' : 'en']); } catch (err) { log(`${key}: the message could not be written ${err?.status ?? ''}`.trimEnd()); continue; }
    for (const other of isGroupLost(memory, group) ? group.projects : [p]) memory.told[other.id] = now; // nothing was taken in the whole group: one message is enough for all
  }
}
const isLost = (memory, id) => (memory.lost[id] ?? 0) >= LOST_MAX.project;
/** The whole account of the AI: starts were lost in more than one project. One project whose AI is switched off must not hold the others. */
const isGroupLost = (memory, group) => (memory.lost.group ?? 0) >= LOST_MAX.group && group.projects.filter((p) => memory.lost[p.id] > 0).length > 1;
/** While nobody picks anything up, one try in an hour: `ids` = projects with something to start -> those that may. In a stalled group the turn goes to the one that has waited for its try the longest. */
function mayTry(memory, group, ids, now) {
  const rested = (id) => now - (memory.last[id] ?? 0) >= PROBE_MS;
  if (!isGroupLost(memory, group)) return ids.filter((id) => !isLost(memory, id) || rested(id));
  return rested('group') ? [...ids].sort((a, b) => (memory.last[a] ?? 0) - (memory.last[b] ?? 0)).slice(0, 1) : [];
}

/** One that nobody has touched for a long time takes no place. */
const isBusy = (task, state, { now, pickUp }) => now - Date.parse(task.updated_at) <= (state === 'ready' ? PICK_UP_MS[pickUp] : STUCK_MS);

const SAME_FILES = 'it would change the same files as another one', LATER = 'it waits for another task';
/** Work in progress of a project: its files are taken, whether it takes a place or not. */
const holdsFiles = (task) => ['running', 'fixing', 'ready', 'review', 'parked'].includes(stateOf(task));
/** The header of every task is read once: a check of Cloudflare Free has 10 ms of the processor. */
function headers() {
  const known = new WeakMap();
  return { of: (task) => { if (!known.has(task)) known.set(task, headerOf(task.body)); return known.get(task); }, forget: (task) => known.delete(task) };
}
/** What the lists already say costs no call: another task it waits for is open, or its files are taken. */
function plain(task, open, others, heads) {
  const header = heads.of(task);
  if (header?.depends.some((n) => open.has(n))) return LATER;
  return header && others.some((t) => collide(header, heads.of(t))) ? SAME_FILES : null;
}
/** Asks GitHub again right before the start; a reason it must not start, or the task as it is now. Whoever may only report a problem in a public project could otherwise let the AI work for them. */
async function check(fetch, token, name, number, others, heads) {
  const task = await readTask(fetch, token, name, number);
  if (stateOf(task) !== 'waiting') return { why: 'it does not wait any more', aside: 0 };
  const header = headerOf(task.body);
  if (!header) return { why: 'its header cannot be read' };
  if (others.some((t) => collide(header, heads.of(t)))) return { why: SAME_FILES, aside: 0 };
  if (header.depends.length > MAX_DEPENDS) return { why: 'too many dependencies' };
  const [owner, repo] = name.split('/');
  if (task.author_association !== 'OWNER' && !['admin', 'write'].includes(await permissionOf(fetch, token, owner, repo, task.user?.login ?? ''))) return { why: 'its author may not write into the project' };
  for (const n of header.depends) {
    const other = await readTask(fetch, token, name, n);
    if (other?.state !== 'closed' || other.state_reason === 'not_planned') return { why: LATER, aside: ASIDE_MS.depends };
  }
  return { task };
}

/** One group. `left()` = calls to GitHub that remain. */
async function serve(ctx, jwt, installation, group, memory) {
  const { fetch, live, now, log, left, save } = ctx;
  const { token, names } = await openGroup(ctx, jwt, installation, group.projects.map((p) => p.id));
  const projects = new Map();
  for (const p of group.projects) {
    if (!names.has(p.id)) continue;
    const { tasks, fixes, many, status } = await openTasks(fetch, token, names.get(p.id));
    if (many) { log(`project ${p.id} has too many tasks, nothing starts`); return; }
    if (!tasks) { log(`project ${p.id} cannot be read ${status}`); continue; } // the others go on; what was started there still takes a place
    projects.set(p.id, { ...p, name: names.get(p.id), tasks, fixes });
  }
  await settle(ctx, token, group, projects, memory);

  const waiting = [...projects.values()].flatMap((p) => p.tasks.filter((t) => stateOf(t) === 'waiting').map((t) => keyOf(p.id, t.number)));
  const unread = group.projects.filter((p) => !projects.has(p.id)).map((p) => keyOf(p.id, '')), known = new Set([...waiting, ...Object.keys(memory.started)]);
  const isKept = (k) => known.has(k) || unread.some((u) => k.startsWith(u)); // what a project knew stays while GitHub does not show it
  memory.seen = { ...Object.fromEntries(waiting.map((k) => [k, now])), ...Object.fromEntries(Object.entries(memory.seen).filter(([k]) => isKept(k))) };

  const changed = new Map([...projects.values()].flatMap((p) => p.tasks.map((t) => [keyOf(p.id, t.number), Date.parse(t.updated_at)]))); // when each task was changed
  for (const [k, edited] of Object.entries(memory.edited)) if (!isKept(k) || (changed.has(k) && changed.get(k) !== edited)) for (const kept of [memory.aside, memory.tries, memory.edited]) delete kept[k];
  for (const [k, until] of Object.entries(memory.aside)) if (until <= now) delete memory.aside[k];

  const refused = new Set(Object.keys(memory.aside)), heads = headers(); // tasks this check will not start
  const setAside = (key, task, ms = ASIDE_MS.other) => {
    memory.tries[key] = (memory.tries[key] ?? 0) + 1; memory.edited[key] = Date.parse(task.updated_at);
    memory.aside[key] = now + Math.min(ms * 2 ** (memory.tries[key] - 1), ASIDE_MS.most);
  };
  const counts = (p) => {
    const busy = p.tasks.filter((t) => ['running', 'fixing', 'ready'].includes(stateOf(t)) && isBusy(t, stateOf(t), { now, pickUp: group.pickUp }));
    const of = (state) => busy.filter((t) => stateOf(t) === state).length;
    return { starting: of('ready'), running: of('running'), fixing: of('fixing') + p.fixes.filter((t) => isBusy(t, 'fixing', { now, pickUp: group.pickUp })).length };
  };
  const hold = (p) => { const c = counts(p); memory.held[p.id] = c.starting + c.running + c.fixing; memory.heldAt[p.id] = now; };
  for (const p of projects.values()) hold(p);
  for (const kept of [memory.held, memory.heldAt]) for (const id of Object.keys(kept)) if (!group.projects.some((p) => p.id === Number(id))) delete kept[id];
  // a project GitHub does not show now: what ran there still runs, but it takes the places only as long as a dead session would
  const elsewhere = group.projects.filter((p) => !projects.has(p.id) && now - (memory.heldAt[p.id] ?? -Infinity) <= STUCK_MS).reduce((sum, p) => sum + (memory.held[p.id] ?? 0), 0);
  const sift = (p) => {
    const open = new Set(p.tasks.filter((t) => t.state !== 'closed').map((t) => t.number)), others = p.tasks.filter(holdsFiles);
    for (const t of p.tasks) {
      const key = keyOf(p.id, t.number), why = stateOf(t) === 'waiting' && !refused.has(key) && plain(t, open, others, heads);
      if (why) { refused.add(key); log(`${key}: ${why}`); }
    }
  };
  for (const p of projects.values()) sift(p);
  while (left() >= CALLS_PER_START) {
    const ready = new Map([...projects.values()].map((p) => [p.id, p.tasks.filter((t) => stateOf(t) === 'waiting' && !refused.has(keyOf(p.id, t.number)))]));
    const taken = new Map([...projects.values()].map((p) => [p.id, counts(p)])), hasRoom = (p) => p.cap > taken.get(p.id).starting + taken.get(p.id).running + taken.get(p.id).fixing;
    const may = new Set(mayTry(memory, group, [...projects.values()].filter((p) => ready.get(p.id).length && hasRoom(p)).map((p) => p.id), now));
    const { start, error } = pick({ now, limit: Math.max(0, group.limit - elsewhere), projects: [...projects.values()].map((p) => ({
      id: p.id, order: p.order, cap: p.cap, ...taken.get(p.id), waiting: may.has(p.id) ? ready.get(p.id).map((t) => ({ id: t.number, queuedAt: memory.seen[keyOf(p.id, t.number)] })) : [],
    })) });
    if (error) log(`wrong input: ${error}`);
    if (!start.length) return;
    const { project, task: number } = start[0], p = projects.get(project), key = keyOf(project, number), task = p.tasks.find((t) => t.number === number);
    const checked = await check(fetch, token, p.name, number, p.tasks.filter((t) => t !== task && holdsFiles(t)), heads);
    if (checked.why) {
      refused.add(key); log(`${key}: ${checked.why}`);
      if (checked.aside !== 0) setAside(key, task, checked.aside);
      continue;
    }
    const labels = swapped(checked.task, 'waiting', 'ready'), before = { labels: task.labels, body: task.body, updated_at: task.updated_at };
    Object.assign(task, { labels, body: checked.task.body, updated_at: new Date(now).toISOString() }); heads.forget(task);
    if (live) {
      const undo = () => { delete memory.started[key]; Object.assign(task, before); heads.forget(task); hold(p); };
      Object.assign(memory.started, { [key]: now }); Object.assign(memory.last, { [project]: now, group: now }); hold(p);
      try { await save(); } catch (err) { undo(); throw err; } // written down first: when the connection breaks, GitHub may have changed the label already
      if (!(await setLabels(fetch, token, p.name, number, labels))) { undo(); refused.add(key); setAside(key, task); log(`${key}: GitHub refused the label`); continue; }
    }
    log(`${key}: ${live ? 'started' : 'would start'}`);
    sift(p);
  }
  log('the calls of this check are used up, the rest waits for the next one');
}

/** Writes the memory of a group: never twice in a second, once more after an error. */
function writer({ kv, key, memory, wait, clock }) {
  let written = JSON.stringify(memory), at = -Infinity;
  const put = async (text) => { const rest = at + KV_GAP_MS - clock(); if (rest > 0) await wait(rest); at = clock(); await kv.put(key, text); };
  return async () => {
    const text = JSON.stringify(memory);
    if (text === written) return;
    try { await put(text); } catch { await put(text); }
    written = text;
  };
}

/** One run of the Cron Trigger: as many groups as fit, in turns. Never throws. */
export async function runFleetCron({ fetch, kv, env, now, sink, wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); }), clock = Date.now }) {
  const mode = fleetMode(env);
  if (mode === 'off') return;
  const say = (line) => sink.log(`fleet ${mode} ${line}`);
  if (!env.GH_APP_ID || !env.GH_APP_PRIVATE_KEY || String(env.GH_APP_ID).startsWith('SET_')) { say('the app is not set up'); return; }
  let used = 0;
  const counted = (...a) => { if (++used > FLEET_CALLS) throw new GitHubError('subrequest-budget'); return fetch(...a); };
  const left = () => FLEET_CALLS - used;
  try {
    const all = (await kv.list({ prefix: GROUP_PREFIX })).keys.map((k) => Number(k.name.slice(GROUP_PREFIX.length))).filter(isId).sort((a, b) => a - b);
    const last = Number(await kv.get(CURSOR)) || 0;
    const turns = [...all.filter((id) => id > last), ...all.filter((id) => id <= last)];
    const jwt = turns.length ? await appJwt(env.GH_APP_ID, env.GH_APP_PRIVATE_KEY, Math.floor(now / 1000)) : '';
    let served = last;
    for (const id of turns) {
      const group = parseGroup(await kv.get(`${GROUP_PREFIX}${id}`)), log = (line) => say(`${id} ${line}`);
      if (!group) { log('the group cannot be read'); served = id; continue; }
      if (used && left() < 1 + (MAX_PAGES + 1) * group.projects.length + CALLS_PER_START) break; // the next run starts with it
      const key = `fleet:${mode}:${id}`, memory = parseMemory(await kv.get(key));
      const save = writer({ kv, key, memory, wait, clock });
      try { await serve({ fetch: counted, live: mode === 'live', now, log, left, save }, jwt, id, group, memory); } catch (err) { log(`error ${err?.code ?? err?.name ?? 'error'} ${err?.status ?? ''}`.trimEnd()); }
      try { await save(); } catch { log('what it knows could not be written'); } // also after an error; the next group gets its turn whatever happens here
      served = id;
    }
    if (served !== last) await kv.put(CURSOR, String(served));
  } catch (err) { say(`run failed ${err?.code ?? err?.name ?? 'error'}`); }
}
