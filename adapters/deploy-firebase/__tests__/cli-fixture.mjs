// Helpers of the live-GCP CLI tests (T2g4a2): a FAKE HTTP client (no network), captured output, a sample project with a config file.
import { join } from 'node:path';
import { makeProject, PROJECT_ID } from './fixture.mjs';

export const TOKEN = 'fake-bearer-for-tests-0123456789abcdef';
export const ENV = { GCP_ACCESS_TOKEN: TOKEN };
export const REGION = 'europe-west3';
export const noSleep = async () => {};

/** `handler({ method, url, body, headers })` -> `{ status?, json?, text? }`; every call is recorded in `calls`. */
export function fakeFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const call = { method: init.method ?? 'GET', url: String(url), body: init.body ? JSON.parse(init.body) : null, headers: init.headers ?? {} };
    calls.push(call);
    const r = await handler(call);
    if (r instanceof Error) throw r;
    const status = r.status ?? 200;
    const text = r.text ?? JSON.stringify(r.json ?? {});
    return { ok: status >= 200 && status < 300, status, text: async () => text };
  };
  return { fetchImpl, calls };
}

/** Captured output of a CLI: `{ out, err, all }` arrays + the `stdout` / `stderr` functions to inject. */
export function capture() {
  const out = []; const err = [];
  return { out, err, stdout: (l) => out.push(String(l)), stderr: (l) => err.push(String(l)), text: () => [...out, ...err].join('\n') };
}

/** A sample project (fixture.mjs) with extra files; returns its root and the config path. */
export function project(over = {}) {
  const root = makeProject(over);
  return { root, config: join(root, 'teamwain.config.json') };
}
export { PROJECT_ID };
