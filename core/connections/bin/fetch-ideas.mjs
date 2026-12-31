#!/usr/bin/env node
// core/connections/bin/fetch-ideas.mjs — T100g (#1121): downloads ideas with ALL pages of their comments for `claim-input.mjs --ideas yes` and `connections.mjs`. Reads only, writes files into --out.
//   node core/connections/bin/fetch-ideas.mjs --repo <owner/name> --out <dir> --raw <raw.json>   every idea the tasks in raw.json were made from
//   node core/connections/bin/fetch-ideas.mjs --repo <owner/name> --out <dir> --idea <N>          one idea
// -> <dir>/idea-<N>.json and <dir>/idea-comments-<N>.json. An idea that no longer exists = { "number": N, "gone": true }, one moved to another repository has "moved": true (and its text only when it can be read); one that could not be read has no files, so its tasks wait.
// T152 (#1338): with --raw also <dir>/history-<T>.json = the comments and label events of every task that may start now.
// `curl` like the other steps of the roles (the session has no token, its proxy signs), then `gh api`. Exit 0 = every idea was read or is missing on purpose (a line says which), 2 = wrong arguments.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ideaSourceOf } from '#core/dispatch/dispatch-zadavatel.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { isMoved } from '../closed.mjs';

const PAGE = 100;
const MAX_PAGES = 30;
const GONE = [404, 410];
const MOVED = 301;
const quiet = { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], timeout: 120_000 };

const VIA = {
  curl: (path, run) => {
    const out = run('curl', ['-sS', '--max-time', '60', '-w', '\\n%{http_code}', `https://api.github.com${path}`], quiet), at = out.lastIndexOf('\n'), status = Number(out.slice(at + 1)) || 0;
    return { status, data: status === 200 ? JSON.parse(out.slice(0, at)) : null };
  },
  gh: (path, run) => {
    try { return { status: 200, data: JSON.parse(run('gh', ['api', path.slice(1)], { ...quiet, stdio: ['ignore', 'pipe', 'pipe'] })) }; } catch (err) { return { status: Number(/\(HTTP (\d{3})\)/.exec(String(err?.stderr ?? ''))?.[1] ?? 0), data: null }; }
  },
};
/** GET of the REST API, `curl` first, then `gh`: { data, said } where `said` = what every tool that did not get it answered ({ curl: 404, gh: 502 }, 0 = no answer). */
export function read(path, { run = execFileSync, tools = Object.keys(VIA) } = {}) {
  const said = {};
  for (const tool of tools) {
    let got = { status: 0, data: null };
    try { got = VIA[tool](path, run); } catch { /* the other tool may still know */ }
    if (got.status === 200 && got.data !== null) return { data: got.data, said };
    said[tool] = got.status;
  }
  return { data: null, said };
}

/** One idea, or null when it cannot be told what is in it. A "not found" or "moved" holds only from a tool that can read the repository itself: to one without the right to it GitHub answers the same. */
export async function fetchIdea(repo, n, get = read) {
  const base = `/repos/${repo}`, { data, said } = get(`${base}/issues/${n}`);
  if (data === null) {
    const sure = (codes) => Object.entries(said).some(([tool, status]) => codes.includes(status) && get(base, { tools: [tool] }).data?.full_name);
    if (sure(GONE)) return { issue: { number: n, gone: true }, comments: [] };
    return sure([MOVED]) ? { issue: { number: n, moved: true }, comments: [] } : null;
  }
  let moved;
  try { moved = await isMoved(data, repo, () => { const name = get(base).data?.full_name; if (!name) throw new Error('unknown'); return name; }); } catch { return null; } // renamed, or moved? not known
  if (!moved) return data.number === n ? withComments(data, base, n, get) : null;
  const whole = withComments(data, base, n, get);
  return whole ? { ...whole, issue: { ...data, number: n, moved } } : { issue: { number: n, moved }, comments: [] };
}

/** All pages of a list, or null when they are not all known. */
function pagesOf(path, get) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { data: items } = get(`${path}?per_page=${PAGE}&page=${page}`);
    if (!Array.isArray(items)) return null;
    all.push(...items);
    if (items.length < PAGE) return all;
  }
  return null; // longer than we read: the newest answer is not known
}
function withComments(data, base, n, get) {
  const comments = pagesOf(`${base}/issues/${n}/comments`, get);
  return comments ? { issue: data, comments } : null;
}

/** T152 (#1338): who started a task is said by its comments and its label events; T155: a review that says no stands there too, so also for a task without an idea. Only for tasks that may be taken now (a draft or a finished one waits for nobody). */
const NOT_NOW = ['navrh', 'bezi', 'review', 'slouceno'].flatMap((s) => LANGUAGES.map((l) => emit(`label.${s}`, l)));
const mayStart = (i) => Number.isSafeInteger(i?.number) && !(i.labels ?? []).some((l) => NOT_NOW.includes(l?.name ?? l));
function saveHistory(repo, out, n, get) {
  const file = join(out, `history-${n}.json`), at = `/repos/${repo}/issues/${n}`;
  rmSync(file, { force: true });
  const comments = pagesOf(`${at}/comments`, get), events = comments && pagesOf(`${at}/events`, get);
  if (events) writeFileSync(file, JSON.stringify({ comments, events }));
  return Boolean(events);
}

export async function main(argv, { write = (s) => console.log(s), get = read } = {}) {
  const a = {};
  for (let i = 0; i < argv.length; i += 2) a[argv[i]] = argv[i + 1];
  const one = Number(a['--idea']);
  if (!/^[\w.-]+\/[\w.-]+$/.test(a['--repo'] ?? '') || !a['--out'] || !(a['--raw'] ? !a['--idea'] : Number.isSafeInteger(one) && one > 0)) { write('CHYBA: --repo <owner/name> --out <dir> --raw <file> | --idea <N>'); return 2; }
  let list = [one], tasks = [];
  if (a['--raw']) {
    try { const raw = JSON.parse(readFileSync(a['--raw'], 'utf8')); list = [...new Set(raw.map((i) => ideaSourceOf(i?.body)).filter(Boolean))]; tasks = raw.filter(mayStart).map((i) => i.number); } catch (err) { write(`CHYBA: ${a['--raw']}: ${err.message}`); return 2; }
  }
  let ok = 0;
  for (const n of list) {
    const files = { issue: join(a['--out'], `idea-${n}.json`), comments: join(a['--out'], `idea-comments-${n}.json`) };
    for (const f of Object.values(files)) rmSync(f, { force: true });
    const idea = await fetchIdea(a['--repo'], n, get);
    if (!idea) { write(`idea #${n}: not downloaded`); continue; }
    for (const [k, f] of Object.entries(files)) writeFileSync(f, JSON.stringify(idea[k]));
    ok += 1;
  }
  for (const n of tasks) if (!saveHistory(a['--repo'], a['--out'], n, get)) write(`task #${n}: its history not downloaded`);
  write(`ideas: ${ok}/${list.length}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await main(process.argv.slice(2));
