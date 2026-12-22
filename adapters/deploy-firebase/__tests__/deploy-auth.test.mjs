// Deploy authentication (lib/deploy-auth.mjs) - node --test. Ported from the upstream deploy-auth test: the classification of
// CLI output, the token-exchange probe and the redacted error description. The workflow guard, the CLI and the bash loop
// simulation of the upstream test belong to the workflow templates / CLI, not to this module.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isPreDeployAuthFailure, isPreDeployTransientFailure, isPreDeployNetworkFailure, isRetryableBeforeDeploy, authStage, describeAuthError, probeAuth, withTimeout,
} from '../lib/deploy-auth.mjs';

const ESC = '\x1b';

// Krok 9/16, nasazení 38357179755 — jediný výstup nástroje (s ANSI barvami jako v logu).
const KROK9 = `\n${ESC}[1m${ESC}[31mError:${ESC}[39m${ESC}[22m Failed to authenticate, have you run ${ESC}[1mfirebase login${ESC}[22m?\n`;
// Pád PO začátku nasazení (přihlášení prošlo) — opakovat se NESMÍ.
const AFTER_START = `\n${ESC}[1m${ESC}[37m===${ESC}[39m Deploying to 'acme-demo'...${ESC}[22m\n\ni  deploying functions\nError: Failed to authenticate, have you run firebase login?\n`;
const OTHER = `=== Deploying to 'acme-demo'...\nError: There was an error deploying functions\n`;

test('classify: krok 9/16 z 13. 10. = selhání přihlášení před nasazením → smí se zopakovat', () => {
  assert.equal(isPreDeployAuthFailure(KROK9), true);
});

test('classify: pád po „Deploying to“ nebo jiná chyba → NEopakovat', () => {
  assert.equal(isPreDeployAuthFailure(AFTER_START), false);
  assert.equal(isPreDeployAuthFailure(OTHER), false);
  assert.equal(isPreDeployAuthFailure(''), false);
  assert.equal(isPreDeployAuthFailure('Error: HTTP Error: 403, Permission denied'), false);
});

// DEPLOY-AUTH-2 — krok 36/36 z okna 24. 10. 2026 (run 40138785263): „Deploying to“ už je, ale nástroj spadl na service identity
// dřív, než sáhl na funkci. Výřez skutečného logu (ANSI barvy jako ve výstupu firebase).
const KROK36 = `\n${ESC}[1m${ESC}[37m===${ESC}[39m Deploying to 'acme-demo'...${ESC}[22m\n\n${ESC}[36m${ESC}[1mi ${ESC}[22m${ESC}[39m deploying ${ESC}[1mfunctions${ESC}[22m
${ESC}[36m${ESC}[1mi  functions:${ESC}[22m${ESC}[39m packaged /work/acme-demo/functions (9.5 MB) for uploading
${ESC}[36m${ESC}[1mi  functions:${ESC}[22m${ESC}[39m generating the service identity for ${ESC}[1mpubsub.googleapis.com${ESC}[22m...
${ESC}[36m${ESC}[1mi  functions:${ESC}[22m${ESC}[39m generating the service identity for ${ESC}[1meventarc.googleapis.com${ESC}[22m...
${ESC}[1m${ESC}[31mError:${ESC}[39m${ESC}[22m Error generating the service identity for eventarc.googleapis.com.\n`;
// Stejná chyba, ale nástroj už měnil funkci (řádky z úspěšného kroku téhož runu) — opakovat se NESMÍ.
const touched = (line) => KROK36.replace(/(?=\x1b\[1m\x1b\[31mError)/, `${line}\n`);
const UPDATING = `${ESC}[36m${ESC}[1mi  functions:${ESC}[22m${ESC}[39m updating Node.js 22 (2nd Gen) function ${ESC}[1msomeFunction(eu-west1)${ESC}[22m...`;

test('classify (DEPLOY-AUTH-2): krok 36/36 z 24. 10. = přechodná chyba service identity před funkcí → smí se zopakovat', () => {
  assert.equal(isPreDeployTransientFailure(KROK36), true);
  assert.equal(isPreDeployAuthFailure(KROK36), false, 'první třída to nechytá (Deploying to už bylo)');
  assert.equal(isRetryableBeforeDeploy(KROK36), true);
});

test('classify (DEPLOY-AUTH-2): service identity po začátku změn funkcí → NEopakovat (částečné nasazení)', () => {
  for (const line of [
    UPDATING,
    'i  functions: creating Node.js 22 (2nd Gen) function other(eu-west1)...',
    'i  functions: deleting Node.js 22 (2nd Gen) function old(eu-west1)...',
    '✔  functions[x(eu-west1)] Successful update operation.',
    '✔  functions[x(eu-west1)] Successful create operation.',
    '✔  functions[x(eu-west1)] Successful delete operation.',
  ]) {
    assert.equal(isPreDeployTransientFailure(touched(line)), false, line);
    assert.equal(isRetryableBeforeDeploy(touched(line)), false, line);
  }
});

test('classify (DEPLOY-AUTH-2): jiná chyba po „Deploying to“ nebo bez service identity → NEopakovat', () => {
  assert.equal(isRetryableBeforeDeploy(OTHER), false);
  assert.equal(isRetryableBeforeDeploy(`${OTHER}Error: HTTP Error: 403, Permission denied\n`), false);
  assert.equal(isRetryableBeforeDeploy(KROK36.replace('Error generating the service identity', 'Error generating the thing')), false);
  assert.equal(isPreDeployTransientFailure(''), false);
});

test('fáze výměny tokenu podle adresy chyby', () => {
  assert.match(authStage({ config: { url: 'https://sts.googleapis.com/v1/token' } }), /^STS/);
  assert.match(authStage({ config: { url: 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/x:generateAccessToken' } }), /^service account impersonation/);
  assert.match(authStage({ config: { url: 'https://pipelinesghubeus1.actions.githubusercontent.com/abc/idtoken?audience=x' } }), /^GitHub OIDC token/);
  assert.match(authStage(new Error('x')), /^undetermined/);
  assert.match(authStage({ config: { url: 'nesmysl' } }), /^undetermined/);
});

test('popis chyby je zredigovaný (token, JWT, query) a jednořádkový', () => {
  const err = Object.assign(new Error('Request failed: Bearer ya29.a0AfB_byC1234567890abcdef token eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.sig12345\nstack'), {
    code: 'ECONNRESET',
    response: { status: 504 },
    config: { url: 'https://pipelinesghubeus1.actions.githubusercontent.com/abc/idtoken?audience=secret-aud' },
  });
  const d = describeAuthError(err);
  assert.match(d, /stage: GitHub OIDC token · HTTP 504 · ECONNRESET · Request failed/);
  assert.ok(!/ya29\.a0/.test(d) && !/eyJhbGci/.test(d) && !d.includes('\n') && !d.includes('secret-aud'), d);
});

test('sonda: první pokus OK → 1 pokus, bez čekání', async () => {
  const sleeps = [];
  const r = await probeAuth({ getToken: async () => 'ya29.x', label: 'Step 1/2', sleep: async (ms) => sleeps.push(ms) });
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 1);
  assert.deepEqual(sleeps, []);
  assert.match(r.lines[0], /^Login OK \(Step 1\/2\): attempt 1\/3/);
  assert.ok(!r.lines.join('').includes('ya29'), 'token se nevypisuje');
});

test('sonda: přechodná chyba → opakuje s pauzou a uspěje', async () => {
  let n = 0;
  const sleeps = [];
  const r = await probeAuth({
    getToken: async () => { if (++n < 3) throw Object.assign(new Error('Gateway Timeout'), { response: { status: 504 }, config: { url: 'https://sts.googleapis.com/v1/token' } }); return 't'; },
    pauseMs: 20_000, sleep: async (ms) => sleeps.push(ms),
  });
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 3);
  assert.deepEqual(sleeps, [20_000, 20_000]);
  assert.match(r.lines[0], /Login failed: attempt 1\/3, \d+ ms - stage: STS .* HTTP 504/);
});

test('sonda: trvalá chyba / prázdný token → ok=false po všech pokusech, bez pauzy po posledním', async () => {
  const sleeps = [];
  const r = await probeAuth({ getToken: async () => null, attempts: 2, sleep: async (ms) => sleeps.push(ms) });
  assert.equal(r.ok, false);
  assert.equal(r.lines.length, 2);
  assert.deepEqual(sleeps, [20_000]);
});

test('sonda: zaseknutá výměna skončí timeoutem (nečeká na celé okno)', async () => {
  const r = await probeAuth({ getToken: () => new Promise(() => {}), attempts: 1, timeoutMs: 20, sleep: async () => {} });
  assert.equal(r.ok, false);
  assert.match(r.lines[0], /ETIMEDOUT · token exchange: timeout/);
  await assert.rejects(withTimeout(new Promise(() => {}), 5), /timeout/);
});

// Incident of the upstream window 13 Nov 2026, step 4/4 (run 43492698579): Google network after "Deploying to", before the first function.
const NET = `=== Deploying to 'acme-demo'...\ni  deploying functions\nError: Failed to make request to https://cloudresourcemanager.googleapis.com/v1/projects/acme-demo\n`;

test('classify (DEPLOY-AUTH-3): přechodná chyba sítě Googlu před funkcí → smí se zopakovat', () => {
  assert.equal(isPreDeployNetworkFailure(NET), true);
  assert.equal(isRetryableBeforeDeploy(NET), true);
});

test('classify (DEPLOY-AUTH-3): síť Googlu po sáhnutí na funkci → NEopakovat (částečné nasazení)', () => {
  const touched = `${NET.split('Error:')[0]}i  functions: updating Node.js 22 (2nd Gen) function X(us-east1)...\nError: Failed to make request to https://cloudresourcemanager.googleapis.com/v1/x\n`;
  assert.equal(isPreDeployNetworkFailure(touched), false);
  assert.equal(isRetryableBeforeDeploy(touched), false);
});

test('classify (DEPLOY-AUTH-3): jiný hostitel než *.googleapis.com → NEopakovat', () => {
  const other = NET.replace(/https:\/\/[^\n]*/, 'https://example.com/');
  assert.equal(isPreDeployNetworkFailure(other), false);
  assert.equal(isRetryableBeforeDeploy(other), false);
  assert.equal(isPreDeployNetworkFailure(NET.replace('googleapis.com', 'googleapis.com.evil.test')), false);
});

test('classify (DEPLOY-AUTH-3): s ANSI barvami → smí se zopakovat', () => {
  const colored = NET.replace('Error:', `${ESC}[1m${ESC}[31mError:${ESC}[39m${ESC}[22m`).replace('=== Deploying', `${ESC}[1m${ESC}[37m===${ESC}[39m Deploying`);
  assert.equal(isPreDeployNetworkFailure(colored), true);
  assert.equal(isRetryableBeforeDeploy(colored), true);
});

test('#1256: describeAuthError - a secret across the 300 character cut is not printed (redaction before the cut)', () => {
  const secret = 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC2eF4hJ6kL8nP0rS2tU4vX6zA8cD0fG';
  const out = describeAuthError(new Error(`${'x '.repeat(135)}${secret}`));
  for (let i = 0; i + 9 <= secret.length; i += 1) assert.ok(!out.includes(secret.slice(i, i + 9)), `leaked: ${secret.slice(i, i + 9)}`);
  const bearer = describeAuthError(new Error(`${'y'.repeat(295)} Bearer abcdefghijklmnopqrstuvwxyz0123456789`));
  assert.ok(!/abcdefgh/.test(bearer));
});
