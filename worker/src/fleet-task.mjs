// worker/src/fleet-task.mjs — T35l (#1170, part 3 of the proposal in #490): what the shared queue needs to know about one task. Pure: no network, no clock.
// The Worker cannot load core (it reads files), so two rules live here again: the header of a task (core/queue/prompt-issue.mjs `parseMeta`) and "do two tasks change the same files"
// (core/risk/risk.mjs `touchesCollide`). A test runs both on many inputs: what collides in core collides here, and both read the same header. The allowed values of a header are checked by the project itself.

/** Mirror of the labels of core/protocol/tokens.mjs (cs, en) and of the fixer label. `waiting` comes with T35k (#1169). */
export const LABELS = Object.freeze({
  waiting: Object.freeze(['prompt:ve-fronte', 'prompt:queued']),
  ready: Object.freeze(['prompt:pripraveno', 'prompt:ready']),
  running: Object.freeze(['prompt:bezi', 'prompt:running']),
  review: Object.freeze(['prompt:review']),
  merged: Object.freeze(['prompt:slouceno', 'prompt:merged']),
  blocked: Object.freeze(['prompt:blokovano', 'prompt:blocked']),
  fixing: Object.freeze(['needs-fix']),
  person: Object.freeze(['teamwain:ceka-na-info']), // the AI has asked and waits for a person: it takes no place
});
/** Every task has it, whatever its state. */
export const TASK_LABEL = 'prompt';

const labelsOf = (issue) => (Array.isArray(issue?.labels) ? issue.labels : []).map((l) => String(l?.name ?? l).toLowerCase());
const hasOne = (names, list) => list.some((l) => names.includes(l));

/** running | fixing | ready take a place, `review` and `parked` (work in progress that waits for a person, or is blocked) only hold their files, `waiting` may start; null = none of these. */
export function stateOf(issue) {
  const names = labelsOf(issue);
  if (issue?.pull_request || issue?.state === 'closed' || hasOne(names, LABELS.merged)) return null;
  const work = ['running', 'fixing', 'ready', 'review'].find((s) => hasOne(names, LABELS[s]));
  if (hasOne(names, LABELS.person) || hasOne(names, LABELS.blocked)) return work ? 'parked' : null;
  return work ?? (hasOne(names, LABELS.waiting) ? 'waiting' : null);
}

/** The labels of the task after it moved between `waiting` and `ready`, in the language it has; every other label stays. */
export function swapped(issue, from, to) {
  const names = (issue.labels ?? []).map((l) => String(l?.name ?? l)), at = LABELS[from].findIndex((l) => names.some((n) => n.toLowerCase() === l));
  if (at < 0) throw new Error(`fleet: the task has no label "${from}"`);
  return [...names.filter((n) => ![...LABELS[from], ...LABELS[to]].includes(n.toLowerCase())), LABELS[to][at]];
}
export const isCzech = (issue) => ['waiting', 'ready'].some((s) => labelsOf(issue).includes(LABELS[s][0]));

const isSafe = (p) => p !== '' && !/[\0\\]/.test(p) && !p.startsWith('/') && !/^[A-Za-z]:/.test(p) && p.replace(/\/$/, '').split('/').every((s) => !['', '.', '..'].includes(s));

/** The header of a task -> `{ depends, touches, shared }`; null = no header, a broken one, or one that does not say what it changes: such a task never starts by itself. */
export function headerOf(body) {
  const text = String(body ?? '').replace(/\r\n?/g, '\n'), open = text.indexOf('<!--'), close = open < 0 ? -1 : text.indexOf('-->', open);
  if (close < 0) return null;
  const [first, ...lines] = text.slice(open + 4, close).split('\n');
  if (!/^\s*prompt-meta\s+v1\s*$/.test(first)) return null;
  const fields = new Map();
  for (const line of lines.map((l) => l.trim()).filter(Boolean)) {
    const m = /^([A-Za-z][A-Za-z0-9]*)\s*:\s*(.*)$/.exec(line);
    if (!m || fields.has(m[1])) return null;
    fields.set(m[1], m[2]);
  }
  const list = (key) => (fields.get(key) ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const depends = list('depends'), touches = list('touches').map((x) => x.replace(/^\+/, '')), shared = list('shared');
  if (!touches.length || ![...touches, ...shared].every(isSafe) || !depends.every((d) => /^#?[1-9]\d{0,6}$/.test(d))) return null;
  return { depends: depends.map((d) => Number(d.replace('#', ''))), touches, shared };
}

const trim = (p) => p.replace(/\/$/, '');
/** Up to the first * or ?. A pattern is compared by this part only, so it collides more often than in core. */
const start = (p) => trim(p).split(/[*?]/)[0];
function meet(a, b) {
  const [x, y] = [start(a), start(b)];
  if (/[*?]/.test(a + b)) return x.startsWith(y) || y.startsWith(x);
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}
/** Would the two tasks change the same file? An unreadable header (null) may change anything; a path counts as shared only when both say so (core/queue/day-claim.mjs `sharedBoth`). */
export function collide(a, b) {
  if (!a || !b) return true;
  const other = new Set(b.shared.map(trim)), skip = new Set(a.shared.map(trim).filter((p) => other.has(p))), own = (t) => t.touches.filter((p) => !skip.has(trim(p)));
  return own(a).some((x) => own(b).some((y) => meet(x, y)));
}
