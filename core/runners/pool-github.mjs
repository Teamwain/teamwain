// core/runners/pool-github.mjs — port of the upstream runner pool (see docs/rozhodnuti/T4a-server-runnery.md), part 1: the I/O helpers of the pool manager
// (log line, token file, /proc readers, GitHub GET client). Node built-ins only (the file is copied to the server next to pool.mjs and decide.mjs).
import { readFileSync, statSync } from 'node:fs';

export const log = (event, data = {}) => console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...data }));

/** Token stays in this process (root); never logged, never passed on to children. */
export function readToken(file, { stat = statSync, read = readFileSync } = {}) {
  const st = stat(file);
  if (st.uid !== 0 || (st.mode & 0o077) !== 0) throw new Error(`${file} must be root and 600`);
  const t = String(read(file, 'utf8')).replace(/\s+/g, '');
  if (!/^github_pat_[A-Za-z0-9_]+$/.test(t)) throw new Error(`${file} is not a github_pat_… token`);
  return t;
}

/** /proc readers; parse functions are pure (tested). */
export const parseLoadavg = (s) => Number(String(s).trim().split(/\s+/)[0]);
export const parsePsiSomeAvg10 = (s) => Number((/^some\s+avg10=([\d.]+)/m.exec(String(s)) || [])[1]);
export const parseMemAvailable = (s) => Number((/^MemAvailable:\s+(\d+)\s+kB/m.exec(String(s)) || [])[1]) * 1024;
export function readLoad(read = (p) => readFileSync(p, 'utf8')) {
  const load = {
    loadavg1: parseLoadavg(read('/proc/loadavg')),
    psiCpuSomeAvg10: parsePsiSomeAvg10(read('/proc/pressure/cpu')),
    memAvailableBytes: parseMemAvailable(read('/proc/meminfo')),
  };
  for (const [k, v] of Object.entries(load)) if (!Number.isFinite(v)) throw new Error(`cannot read ${k}`);
  return load;
}

/** GitHub GET client: If-None-Match/ETag cache, hourly call cap, exponential pause on 403/429. */
export function makeGitHub({ token, fetchImpl = fetch, api = 'https://api.github.com', maxCallsPerHour, now = Date.now }) {
  const cache = new Map();
  let hourStart = now();
  let calls = 0;
  let pausedUntil = 0;
  let strikes = 0;
  return {
    get state() { return { calls, pausedUntil, strikes }; },
    async get(path) {
      const t = now();
      if (t - hourStart >= 3_600_000) { hourStart = t; calls = 0; }
      if (t < pausedUntil) throw Object.assign(new Error('paused'), { code: 'paused' });
      if (calls >= maxCallsPerHour) throw Object.assign(new Error('hourly call cap'), { code: 'cap' });
      calls += 1;
      const hit = cache.get(path);
      const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${token}` };
      if (hit) headers['If-None-Match'] = hit.etag;
      const res = await fetchImpl(`${api}${path}`, { headers });
      // 304 does not count against the GitHub rate limit, so it does not count against our cap either.
      if (res.status === 304 && hit) { strikes = 0; calls -= 1; return hit.body; }
      if (res.status === 403 || res.status === 429) {
        strikes += 1;
        const retry = Number(res.headers.get('retry-after')) * 1000;
        pausedUntil = t + Math.max(Number.isFinite(retry) ? retry : 0, Math.min(900_000, 15_000 * 2 ** (strikes - 1)));
        throw Object.assign(new Error(`GitHub ${res.status}`), { code: 'throttled' });
      }
      if (!res.ok) throw Object.assign(new Error(`GitHub ${res.status} ${path}`), { code: 'http' });
      strikes = 0;
      const body = await res.json();
      const etag = res.headers.get('etag');
      if (etag) cache.set(path, { etag, body });
      return body;
    },
  };
}

