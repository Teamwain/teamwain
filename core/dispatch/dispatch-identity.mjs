// Ported from <upstream> scripts/ops/lib/dispatch-identity.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l1a) are listed in docs/rozhodnuti/T2l1a-spousteni.md
// IDENTITA-AGENTU-2 (#1694): which GitHub identity the Dispatcher writes with.
// Port change (T2l1a): `identity.keyFileEnv` names an environment variable that holds the path of the private key file (absolute). T94m (#968): the older notation `identity.keyFile` = that path itself is read too.
// Only one write kind may go through the GitHub App: the body rewrite of the factory state issue
// (state-issue.mjs, PATCH /issues/{stateIssue.number} { body }). Statuses, labels, comments, ready-to-ship and anything
// else always use the PAT (docs/platform/identita-agentu.md § 2a, 2b). Default `identity.mode` = "pat" (today's behaviour).
// POUCENI(#1694): the App client is wrapped by stateIssueOnly() — any other method, path or payload throws before a request,
// and a missing / unreadable key or a token error is one line, never a crashed tick.
// T94m: the fall back to the PAT needs `identity.patFallback: true`. Not set = allowed only for the notation used so far (`keyFileEnv`; doctor warns); otherwise the write does not happen.
// Guarded by core/dispatch/__tests__/dispatch-identity.test.mjs (mutation: App for a status or comment = red).
import { readFileSync, statSync } from 'node:fs';
import { ghClient } from '#core/github/gh.mjs';
import { isAbsPath } from '#core/config/dispatch-legacy.mjs';
import { getInstallationToken } from './app-token.mjs';

/** Write kinds the App may ever perform. Adding one widens the App's role — it needs its own task and trust decision. */
export const APP_KINDS = Object.freeze(['state-issue']);
/** The narrowest token: body edit of one issue needs Issues: write and nothing else. */
export const APP_PERMISSIONS = Object.freeze({ issues: 'write' });
export const APP_UNAVAILABLE = 'App nedostupná — zápis pod PAT';
export const APP_REQUIRED = 'App nedostupná — zápis pod PAT není povolen (identity.patFallback)';

const isId = (v) => Number.isSafeInteger(v) && v > 0;

const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * `cfg.identity` normalized; only exactly `mode: "app"` with valid ids and a key file is App, anything else = PAT. The key file = the absolute path in the variable named by `keyFileEnv`
 * (`env`, default process.env; missing / relative = PAT), or the older `keyFile` when `keyFileEnv` is not set.
 */
export function identityOf(cfg, env = process.env) {
  const id = cfg?.identity ?? {};
  if (id.mode !== 'app' || !isId(id.appId) || !isId(id.installationId)) return { mode: 'pat' };
  if (id.keyFileEnv === undefined) return isAbsPath(id.keyFile) ? { mode: 'app', appId: id.appId, installationId: id.installationId, keyFile: id.keyFile } : { mode: 'pat' };
  if (typeof id.keyFileEnv !== 'string' || !ENV_NAME_RE.test(id.keyFileEnv)) return { mode: 'pat' };
  const keyFile = env?.[id.keyFileEnv];
  if (typeof keyFile !== 'string' || !keyFile.startsWith('/')) return { mode: 'pat' };
  return { mode: 'app', appId: id.appId, installationId: id.installationId, keyFile };
}

/** May an App that does not work be replaced by the PAT? `patFallback` decides; not set = yes only for the notation used so far (`keyFileEnv`), so today's projects keep their behaviour. */
export const patAllowed = (identity) => identity?.patFallback ?? identity?.keyFileEnv !== undefined;

/** A client that refuses every write (no request is made). */
const NO_WRITER = Object.freeze({ via: 'none', async call() { throw new Error('dispatch-identity: App unavailable, PAT not allowed'); } });

/**
 * App private key from a file: owner = Dispatcher's uid, mode exactly 600 (same guards as readGithubToken in dispatcher.mjs).
 * Errors never contain the file content.
 */
export function readKey(file, { uid = process.getuid?.(), fs = { readFileSync, statSync } } = {}) {
  const st = fs.statSync(file);
  if ((st.mode & 0o777) !== 0o600) throw new Error(`app key has mode ${(st.mode & 0o777).toString(8)}, expected 600`);
  if (uid !== undefined && st.uid !== uid) throw new Error('app key is not owned by the Dispatcher user');
  return String(fs.readFileSync(file, 'utf8'));
}

/**
 * Write client restricted to PATCH /issues/{n} with a payload of exactly { body } (string). Nothing else exists on it
 * (no paginate, raw, graphql) — a read or any other write throws before any request.
 */
export function stateIssueOnly(client, n) {
  if (!isId(n)) throw new Error('dispatch-identity: state issue number missing');
  return Object.freeze({
    via: 'app',
    async call(method, path, body) {
      const keys = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body) : [];
      if (method !== 'PATCH' || path !== `/issues/${n}` || keys.length !== 1 || keys[0] !== 'body' || typeof body.body !== 'string') {
        throw new Error(`dispatch-identity: App may not ${String(method)} ${String(path)}`);
      }
      return client.call('PATCH', `/issues/${n}`, { body: body.body });
    },
  });
}

/**
 * Write client for one kind of Dispatcher write. Returns `{ client, via: 'app'|'pat'|'none', line }`; `line` is set only when
 * the App was wanted but unavailable (written to `stav`); `none` = the PAT may not stand in (its client refuses every call). Never throws.
 * @param {string} kind e.g. 'state-issue', 'status', 'label', 'comment', 'ready-to-ship'
 */
export async function writerFor(kind, cfg, { pat, uid, fs, fetchImpl, env = process.env, getToken = getInstallationToken, makeClient = ghClient } = {}) {
  const id = identityOf(cfg, env);
  if (!APP_KINDS.includes(kind) || cfg?.identity?.mode !== 'app') return { client: pat, via: 'pat', line: null };
  try {
    if (id.mode !== 'app') throw new Error('no usable key'); // T94m: used to be silent
    const n = cfg?.stateIssue?.number;
    if (!isId(n)) throw new Error('no state issue');
    const { token } = await getToken({
      appId: id.appId, installationId: id.installationId, repository: String(cfg.repo).split('/')[1], permissions: APP_PERMISSIONS,
      readKey: () => readKey(id.keyFile, { uid, ...(fs ? { fs } : {}) }), ...(fetchImpl ? { fetchImpl } : {}),
    });
    const client = makeClient({ token, repo: cfg.repo, ...(fetchImpl ? { fetchImpl } : {}) });
    return { client: stateIssueOnly(client, n), via: 'app', line: null };
  } catch {
    return patAllowed(cfg.identity) === true ? { client: pat, via: 'pat', line: APP_UNAVAILABLE } : { client: NO_WRITER, via: 'none', line: APP_REQUIRED }; // reason dropped on purpose (may name the key file / HTTP body)
  }
}
