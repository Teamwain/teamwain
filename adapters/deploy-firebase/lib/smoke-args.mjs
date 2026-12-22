// Ported from <upstream> scripts/deploy/lib/smoke-args.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Pure helpers of the smoke CLI: strict reading of option values and a fetch with a timeout over an INJECTED client.
//
// POUCENI(#1256) of upstream: `--only --no-http` must not mean `only = {'--no-http'}` (the smoke would check nothing and pass green), and a hung
// function must not hold a window step until the job timeout.

export const smokeFetchTimeoutMs = 45_000;

/**
 * The value of an option: no option -> null; a missing value or one starting with `--` -> an exception; an empty string is returned as ''.
 * @returns {string|null}
 */
export function optValue(argv, name) {
  const i = argv.indexOf(name);
  if (i < 0) return null;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error(`option ${name} needs a value`);
  return v;
}

/**
 * A request with a limit on the WHOLE request including reading the body (one signal). The client is required (the caller injects the real one).
 * @returns {Promise<{ status: number, body: string }>}
 */
export async function fetchWithTimeout(url, init = {}, { ms = smokeFetchTimeoutMs, fetchImpl } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl was not injected (there is no default client: fail closed)');
  const ctrl = new AbortController();
  const { signal } = ctrl;
  // an own timer (AbortSignal.timeout is unref'd - a pending promise would not keep the event loop alive)
  const timer = setTimeout(() => ctrl.abort(Object.assign(new Error(`timeout after ${ms} ms`), { name: 'TimeoutError' })), ms);
  const aborted = new Promise((_, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
  });
  aborted.catch(() => {}); // no unhandled rejection when the race is won earlier
  try {
    const res = await Promise.race([fetchImpl(url, { ...init, signal }), aborted]);
    const body = await Promise.race([res.text(), aborted]);
    return { status: res.status, body };
  } finally { clearTimeout(timer); }
}
