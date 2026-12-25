// Ported from <upstream> deploy/server/release-timer/dispatch.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — token file and the GitHub read helpers.
// The token is read from a file (mode 600) and never printed; every request goes to the configured API only (a `next` link elsewhere = an error).
import { readFileSync, statSync } from 'node:fs';
import { redactValue } from '#core/redact/index.mjs';

export class TimerExit extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** Token from `file`: mode must be 600 (POSIX only), content non-empty. Throws TimerExit(2). */
export function readToken(file, { platform = process.platform, warn = () => {} } = {}) {
  let token;
  try {
    const mode = statSync(file).mode & 0o777;
    if (platform === 'win32') warn('warning: Windows has no POSIX permissions, the mode 600 check was skipped (it is strict on the Linux server)');
    else if (mode & 0o077) throw new TimerExit(2, `${file} has mode ${mode.toString(8)}, it must be 600 (chmod 600)`);
    token = readFileSync(file, 'utf8').trim();
  } catch (err) {
    if (err instanceof TimerExit) throw err;
    throw new TimerExit(2, `the token cannot be read from ${file}: ${err.code ?? err.message}`);
  }
  if (!token) throw new TimerExit(2, `${file} is empty`);
  return token;
}

/** A short error text from GitHub without anything secret (the token is cut out although the API does not return it). */
export const briefOf = (token) => (text) => redactValue(text, token, { marker: '***' }).replace(/\s+/g, ' ').slice(0, 300);

/** GET helpers over an injected `fetch`. `api` has no trailing slash. */
export function githubReader({ api, repo, token, fetchImpl = fetch }) {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'teamwain-release-timer' };
  async function getJson(url) {
    const r = await fetchImpl(url, { headers });
    if (!r.ok) throw new Error(`HTTP ${r.status} ${url.slice(api.length).split('?')[0]}`);
    return { body: await r.json(), link: r.headers.get('link') };
  }
  /** A paged list (array); the next page only from a link to the same API, at most `max` pages. */
  async function getAll(url, max = 10) {
    const out = [];
    let next = url;
    for (let i = 0; next && i < max; i += 1) {
      const { body, link } = await getJson(next);
      if (!Array.isArray(body)) throw new Error('unexpected response (not an array)');
      out.push(...body);
      next = /<([^>]+)>;\s*rel="next"/.exec(link ?? '')?.[1] ?? null;
      if (next && !next.startsWith(`${api}/`)) throw new Error('the link to the next page points outside the API');
    }
    return out;
  }
  const runsOf = async (url) => {
    const list = (await getJson(url)).body?.workflow_runs;
    if (!Array.isArray(list)) throw new Error('run list without workflow_runs');
    return list;
  };
  const jobsOf = async (id) => {
    const jobs = (await getJson(`${api}/repos/${repo}/actions/runs/${Number(id)}/jobs?per_page=100&filter=latest`)).body?.jobs;
    if (!Array.isArray(jobs)) throw new Error('job list without jobs');
    return jobs;
  };
  /** Text of a job log (the only non-JSON read). */
  const jobLog = async (id) => {
    const res = await fetchImpl(`${api}/repos/${repo}/actions/jobs/${Number(id)}/logs`, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status} job log`);
    return res.text();
  };
  return { headers, getJson, getAll, runsOf, jobsOf, jobLog };
}
