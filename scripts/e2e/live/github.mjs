// scripts/e2e/live/github.mjs - T22a (#420): a small GitHub REST client for the live test. No `gh`, no child process: the token lives ONLY in this closure
// (the Authorization header). It is never part of a URL, an argument of a command, an error text or a log line (`redact` is applied to every message that leaves this file).

export const redact = (text, token) => (token ? String(text).replaceAll(token, '[redacted]') : String(text));

export class GithubError extends Error {
  constructor(message, status) { super(message); this.name = 'GithubError'; this.status = status; }
}

/**
 * @param {{ token: string, fetchImpl?: typeof fetch, baseUrl?: string }} o
 * @returns {{ request: (method: string, path: string, body?: object) => Promise<{ status: number, data: any }> }}
 */
export function githubClient({ token, fetchImpl = globalThis.fetch, baseUrl = 'https://api.github.com' }) {
  if (!token) throw new Error('no token: the live test needs E2E_TOKEN in the environment');
  async function request(method, path, body, { allow = [] } = {}) {
    let res;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'teamwain-e2e-live', ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) { throw new GithubError(redact(`${method} ${path}: ${String(e.message).split('\n')[0]}`, token), 0); }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok && !allow.includes(res.status)) {
      const detail = data?.message ? `: ${String(data.message).slice(0, 200)}` : '';
      throw new GithubError(redact(`${method} ${path} -> ${res.status}${detail}`, token), res.status);
    }
    return { status: res.status, data };
  }
  return { request };
}
