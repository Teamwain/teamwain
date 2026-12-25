#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/deploy-auth.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Authentication of the deploy steps on the deploy server (DEPLOY-AUTH-1 upstream). Why: lib/deploy-auth.mjs.
//
//   deploy-auth.mjs probe [--label "Step 3/16"] [--attempts 3] [--pause 20] [--token-env NAME]
//       Checks that the caller provides an access token (the variable `--token-env`, default GCP_ACCESS_TOKEN), with retries.
//       Exit 0 = there is a token, exit 1 = not even after the retries (the output names the stage and kind of the error, redacted), 2 = usage.
//   deploy-auth.mjs classify <firebase-output.log>
//       Exit 0 = the step may be repeated: firebase failed on the login BEFORE it started to deploy, or on a transient "service identity" /
//       Google network error before the first function was touched (DEPLOY-AUTH-2/3 upstream); otherwise exit 1. A missing file = 1, no argument = 2.
//
// Generalised (written in docs/rozhodnuti/T2g4b0-cli-napojeni.md): upstream built the token itself from ADC (the credentials file of
// google-github-actions/auth) with `google-auth-library` taken from the project's `functions/node_modules`, and so tested the whole OIDC -> STS ->
// impersonation exchange. The port has no ADC and no ambient credentials: the token comes from the CALLER's environment (the auth action issues an
// access token), the exchange itself happens in that action, and the probe checks only that the token is there. The token is never printed.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DEFAULT_TOKEN_ENV, TOKEN_ENV_RE } from '../lib/cli-support.mjs';
import { isRetryableBeforeDeploy, probeAuth } from '../lib/deploy-auth.mjs';

const USAGE = 'usage: deploy-auth.mjs probe [--label X] [--attempts N] [--pause S] [--token-env NAME] | classify <file>';
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/** @returns the exit code. `env`, `sleep`, `readText` and the output are injected (tests); the entry point passes the real ones. */
export async function main(argv, { env = {}, sleep = sleepMs, readText = (f) => readFileSync(f, 'utf8'), stdout = console.log, stderr = console.error } = {}) {
  const [mode, ...args] = argv;
  const opt = (name, def) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def;
  };

  if (mode === 'classify') {
    const file = argv[1];
    if (!file) { stderr('classify: the file with the firebase output is missing'); return 2; }
    let text = '';
    try { text = readText(file); } catch { text = ''; }
    return isRetryableBeforeDeploy(text) ? 0 : 1;
  }

  if (mode === 'probe') {
    const attempts = Number(opt('attempts', '3'));
    const pauseSec = Number(opt('pause', '20'));
    const tokenEnv = opt('token-env', DEFAULT_TOKEN_ENV);
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 5) { stderr('--attempts: 1-5'); return 2; }
    if (!Number.isFinite(pauseSec) || pauseSec < 0 || pauseSec > 120) { stderr('--pause: 0-120 s'); return 2; }
    if (!TOKEN_ENV_RE.test(tokenEnv)) { stderr('--token-env must be the NAME of an environment variable (upper-case letters, digits, _)'); return 2; }
    const res = await probeAuth({
      label: opt('label', ''),
      attempts,
      pauseMs: pauseSec * 1000,
      sleep,
      // The token of the caller (no ADC lookup): an empty or missing variable is a failed attempt, which the probe retries and describes.
      getToken: async () => {
        const t = env?.[tokenEnv];
        if (typeof t !== 'string' || !t.trim()) throw new Error(`${tokenEnv} is empty or not set (the caller must provide an access token)`);
        return t;
      },
    });
    for (const l of res.lines) stdout(res.ok || !l.startsWith('⚠️') ? l : `::warning::${l}`);
    if (!res.ok) stdout(`::error::Login to GCP failed even after ${attempts} attempts - the step is NOT started (nothing deployed).`);
    return res.ok ? 0 : 1;
  }

  stderr(USAGE);
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), { env: process.env });
}
