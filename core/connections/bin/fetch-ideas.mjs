#!/usr/bin/env node
// core/connections/bin/fetch-ideas.mjs — T100g (#1121): downloads ideas with ALL pages of their comments for `claim-input.mjs --ideas yes` and `connections.mjs`. Reads only, writes files into --out.
//   node core/connections/bin/fetch-ideas.mjs --repo <owner/name> --out <dir> --raw <raw.json>   every idea the tasks in raw.json were made from
//   node core/connections/bin/fetch-ideas.mjs --repo <owner/name> --out <dir> --idea <N>          one idea
// -> <dir>/idea-<N>.json and <dir>/idea-comments-<N>.json. An idea that no longer exists = { "number": N, "gone": true }, one moved to another repository has "moved": true (and its text only when it can be read); one that could not be read has no files, so its tasks wait.
// `curl` like the other steps of the roles (the session has no token, its proxy signs), then `gh api`. Exit 0 = every idea was read or is missing on purpose (a line says which), 2 = wrong arguments.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ideaSourceOf } from '#core/dispatch/dispatch-zadavatel.mjs';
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

function withComments(data, base, n, get) {
  const comments = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { data: items } = get(`${base}/issues/${n}/comments?per_page=${PAGE}&page=${page}`);
    if (!Array.isArray(items)) return null;
    comments.push(...items);
    if (items.length < PAGE) return { issue: data, comments };
  }
  return null; // longer than we read: the newest answer is not known
}

export async function main(argv, { write = (s) => console.log(s), get = read } = {}) {
  const a = {};
  for (let i = 0; i < argv.length; i += 2) a[argv[i]] = argv[i + 1];
  const one = Number(a['--idea']);
  if (!/^[\w.-]+\/[\w.-]+$/.test(a['--repo'] ?? '') || !a['--out'] || !(a['--raw'] ? !a['--idea'] : Number.isSafeInteger(one) && one > 0)) { write('CHYBA: --repo <owner/name> --out <dir> --raw <file> | --idea <N>'); return 2; }
  let list = [one];
  if (a['--raw']) {
    try { list = [...new Set(JSON.parse(readFileSync(a['--raw'], 'utf8')).map((i) => ideaSourceOf(i?.body)).filter(Boolean))]; } catch (err) { write(`CHYBA: ${a['--raw']}: ${err.message}`); return 2; }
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
  write(`ideas: ${ok}/${list.length}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await main(process.argv.slice(2));
