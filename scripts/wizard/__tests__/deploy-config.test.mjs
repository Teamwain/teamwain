// T28h (#476): the deploy of the wizard Worker by GitHub Actions — the config filler (deploy-config.mjs) and the guard rails of .github/workflows/deploy-worker.yml.
// No network, no run of the workflow. Each protection has a mutant: switching it off must fail the test that guards it.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.mjs';

const SCRIPT = join(ROOT, 'scripts', 'wizard', 'deploy-config.mjs');
const TOML = readFileSync(join(ROOT, 'worker', 'wrangler.toml'), 'utf8');
const WF = readFileSync(join(ROOT, '.github', 'workflows', 'deploy-worker.yml'), 'utf8');
const mod = await import(pathToFileURL(SCRIPT).href);
const { fillConfig, CONFIG_VARS } = mod;
// Values are built from parts so no secret-shaped literal sits in the repo; they are recognisable in a leak check.
const GOOD = Object.fromEntries(CONFIG_VARS.map((n) => [n, `https://v-${n.toLowerCase()}.example`]));
const SECRETS = ['GH_APP_PRIVATE_KEY', 'GH_APP_CLIENT_SECRET', 'SESSION_KEY', 'CLOUDFLARE_API_TOKEN'];

/** Loads deploy-config.mjs with `from` replaced by `to` (must occur once): a mutant with one protection off. */
async function mutant(from, to) {
  const src = readFileSync(SCRIPT, 'utf8');
  assert.equal(src.split(from).length, 2, `mutation anchor must occur once: ${from}`);
  const dir = mkdtempSync(join(tmpdir(), 'deploy-config-mutant-'));
  const f = join(dir, 'm.mjs');
  writeFileSync(f, src.replace(from, to));
  return import(pathToFileURL(f).href);
}

describe('deploy-config: the placeholders of wrangler.toml', () => {
  test('the variables of the script are exactly the SET_ placeholders of the file (no drift)', () => {
    const inFile = [...new Set(TOML.match(/SET_[A-Z0-9_]+/g))].map((s) => s.slice(4)).sort();
    assert.deepEqual([...CONFIG_VARS].sort(), inFile.filter((n) => n !== 'REPLACEMENT'));
    assert.ok(!/SET_[A-Z]/.test(fillConfig(TOML, GOOD).toml), 'every SET_ placeholder is replaced');
  });

  test('all placeholders are replaced and the values land in the right keys', () => {
    const { toml, filled } = fillConfig(TOML, GOOD);
    assert.deepEqual(filled.sort(), [...CONFIG_VARS].sort());
    assert.match(toml, /^GH_APP_ID = "https:\/\/v-gh_app_id\.example"$/m);
    assert.match(toml, /^id = "https:\/\/v-kv_namespace_id\.example"$/m);
  });

  test('a missing or empty variable = an error that names it (all of them), and nothing is returned', () => {
    const env = { ...GOOD, GH_APP_SLUG: undefined, WIZARD_URL: '' };
    assert.throws(() => fillConfig(TOML, env), (e) => /GH_APP_SLUG/.test(e.message) && /WIZARD_URL/.test(e.message) && !/WIZARD_ORIGIN/.test(e.message));
  });

  test('a value with a space, a newline, a quote or a backslash is refused; the message has the name, never the value', () => {
    for (const bad of ['a b', 'a\nb', 'a"b', "a'b", 'a\\b', 'a\tb']) {
      assert.throws(() => fillConfig(TOML, { ...GOOD, GH_APP_ID: bad }), (e) => /GH_APP_ID/.test(e.message) && !e.message.includes(bad), JSON.stringify(bad));
    }
  });

  test('a value is written literally (no `$&` replacement patterns) and an unknown placeholder is an error', () => {
    assert.match(fillConfig(TOML, { ...GOOD, GH_APP_SLUG: 'x$&y' }).toml, /GH_APP_SLUG = "x\$&y"/);
    assert.throws(() => fillConfig(`${TOML}\nEXTRA = "SET_SOMETHING_NEW"\n`, GOOD), /SOMETHING_NEW/);
  });

  test('the CLI rewrites the file and prints names only: no value reaches stdout or stderr', () => {
    const dir = mkdtempSync(join(tmpdir(), 'deploy-config-'));
    const f = join(dir, 'wrangler.toml');
    writeFileSync(f, TOML);
    const out = execFileSync(process.execPath, [SCRIPT, f], { env: { ...GOOD, PATH: process.env.PATH }, encoding: 'utf8' });
    assert.ok(!Object.values(GOOD).some((v) => out.includes(v)), 'a value was printed');
    assert.ok(!/SET_[A-Z]/.test(readFileSync(f, 'utf8')));
    const bad = spawnSync(process.execPath, [SCRIPT, f], { env: { ...GOOD, GH_APP_ID: 'a b', PATH: process.env.PATH }, encoding: 'utf8' });
    assert.notEqual(bad.status, 0);
    assert.ok(/GH_APP_ID/.test(bad.stderr) && !bad.stderr.includes('a b'));
  });

  test('mutants: no check of missing values / no check of unsafe values / values echoed in the error are noticed', async () => {
    const noMissing = await mutant("typeof env[n] !== 'string' || env[n] === ''", 'false');
    assert.throws(() => fillConfig(TOML, { ...GOOD, GH_APP_SLUG: undefined }), /GH_APP_SLUG/);
    assert.ok(noMissing.fillConfig(TOML, { ...GOOD, GH_APP_SLUG: undefined }).toml.includes('GH_APP_SLUG = "undefined"'), 'the mutant would deploy the text "undefined"');
    const noUnsafe = await mutant('!SAFE_VALUE.test(env[n])', 'false');
    const out = noUnsafe.fillConfig(TOML, { ...GOOD, GH_APP_ID: 'a"\nb' });
    assert.throws(() => fillConfig(TOML, { ...GOOD, GH_APP_ID: 'a"\nb' }));
    assert.ok(out.toml.includes('a"\nb'), 'the mutant lets a broken value through, the real one does not');
  });
});

/** Top-level `on:` triggers of a workflow text (2-space keys under `on:`). */
export const triggers = (text) => {
  const m = text.match(/^on:\n((?:[ ]{2,}.*\n|\n)*)/m);
  return m ? [...m[1].matchAll(/^ {2}([a-z_]+):/gm)].map((x) => x[1]) : [];
};
/** Lines that print or expand a secret outside an `env:` mapping line (a redirect to a file or a pipe is not printing). */
export const secretLeaks = (text) => text.split('\n').flatMap((l, i) => {
  const inEnv = /^\s+[A-Z_]+: \$\{\{ (secrets|vars|inputs)\.[A-Za-z_]+ \}\}$/.test(l);
  const out = [];
  if (/\$\{\{\s*secrets\./.test(l) && !inEnv) out.push(`${i + 1}: secrets expression outside env`);
  if (/\b(echo|printf)\b[^|>\n]*\$\{?(GH_APP_PRIVATE_KEY|GH_APP_PRIVATE_KEY_PEM|GH_APP_CLIENT_SECRET|SESSION_KEY|CLOUDFLARE_API_TOKEN)\b[^|>\n]*$/.test(l) && !/::add-mask::/.test(l)) out.push(`${i + 1}: prints a secret`);
  if (/\bset\s+-[a-z]*x/.test(l) || /\bcat\b[^\n]*\bworker-secrets\.json/.test(l)) out.push(`${i + 1}: trace or dump`);
  return out;
});

describe('deploy-worker.yml: guard rails', () => {
  test('only workflow_dispatch, read-only token, one concurrency group, Node 22', () => {
    assert.deepEqual(triggers(WF), ['workflow_dispatch']);
    assert.match(WF, /^permissions:\n {2}contents: read\n/m);
    assert.match(WF, /^concurrency:\n {2}group: deploy-worker\n/m);
    assert.match(WF, /node-version: 22/);
    assert.ok(!/^\s+permissions:/m.test(WF.replace(/^permissions:[\s\S]*?\n\n/m, '')), 'no job widens the permissions');
  });

  test('no secret is printed: secrets only in env mappings, nothing echoed, no `set -x`, no dump of the secrets file', () => {
    assert.deepEqual(secretLeaks(WF), []);
    for (const n of SECRETS) assert.ok(WF.includes(`${n}: `) || n === 'SESSION_KEY', `${n} reaches a step through env`);
    assert.match(WF, /::add-mask::\$SESSION_KEY/);
  });

  test('every step that needs a secret gets it through its own `env:` (not the job or the workflow)', () => {
    assert.ok(!/^env:/m.test(WF) && !/^ {4}env:/m.test(WF), 'no workflow-level or job-level env');
  });

  test('order: tests before any deploy; deploy before the secrets; smoke last; the key file is removed (trap + final step)', () => {
    const at = (s) => WF.indexOf(s);
    assert.ok(at('npm test') < at('wrangler deploy') && at('wrangler deploy') < at('wrangler secret bulk') && at('wrangler secret bulk') < at('Smoke test'));
    assert.ok(at('deploy-config.mjs') < at('wrangler deploy'), 'the config is filled before the deploy');
    assert.match(WF, /trap 'rm -f [^']*app\.pem[^']*app-pkcs8\.pem[^']*' EXIT/);
    assert.match(WF, /if: always\(\)\n\s+run: \|\n\s+rm -f [^\n]*app-pkcs8\.pem/);
    assert.match(WF, /openssl pkcs8 -topk8 -nocrypt/);
    assert.match(WF, /\[ "\$code" = "401" \]/);
  });

  test('SESSION_KEY: kept when the Worker has one, replaced only by rotate_session_key; wrangler never fetched on the fly', () => {
    assert.match(WF, /\[ "\$ROTATE" = "true" \] \|\| ! npx --no-install wrangler secret list/);
    assert.ok(!/npx (?!--no-install)[^\n]*wrangler/.test(WF), 'every wrangler call is `npx --no-install`');
    assert.match(WF, /rotate_session_key:\n\s+description:[^\n]*\n\s+type: boolean\n\s+default: false/);
  });

  test('wrangler is pinned to an exact version in worker/package.json (and the lockfile agrees)', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'worker', 'package.json'), 'utf8'));
    assert.match(pkg.devDependencies.wrangler, /^\d+\.\d+\.\d+$/);
    const lock = JSON.parse(readFileSync(join(ROOT, 'worker', 'package-lock.json'), 'utf8'));
    assert.equal(lock.packages['node_modules/wrangler'].version, pkg.devDependencies.wrangler);
  });

  test('KV: a missing KV_NAMESPACE_ID is looked up or created and reported in the summary; the id is validated before it reaches GITHUB_ENV', () => {
    assert.match(WF, /kv namespace create SESSIONS/);
    assert.match(WF, /grep -qE '\^\[0-9a-f\]\{32\}\$'/);
    assert.match(WF, /Save its id into the repository variable KV_NAMESPACE_ID/);
  });

  test('the rotation data knows CLOUDFLARE_API_TOKEN (name, term, link)', () => {
    const e = JSON.parse(readFileSync(join(ROOT, 'teamwain.secret-rotation.json'), 'utf8')).secrets.find((s) => s.name === 'CLOUDFLARE_API_TOKEN');
    assert.ok(e && e.maxAgeDays > 0 && /^https:\/\//.test(e.rotateAt));
  });

  test('mutants: a pull_request trigger, a printed secret, `set -x` and an inline secrets expression are all noticed', () => {
    assert.deepEqual(triggers(WF.replace('on:\n  workflow_dispatch:', 'on:\n  pull_request:\n  workflow_dispatch:')), ['pull_request', 'workflow_dispatch']);
    assert.deepEqual(triggers(WF.replace('on:\n  workflow_dispatch:', 'on:\n  push:\n  workflow_dispatch:')).includes('push'), true);
    assert.equal(secretLeaks(`${WF}\n          echo "$GH_APP_CLIENT_SECRET"\n`).length, 1);
    assert.equal(secretLeaks(`${WF}\n          set -euxo pipefail\n`).length, 1);
    assert.equal(secretLeaks(`${WF}\n        run: echo \${{ secrets.CLOUDFLARE_API_TOKEN }}\n`).length >= 1, true);
  });
});

describe('T24f: shared github.io origin warning (audit S6)', () => {
  test('warns for <owner>.github.io, silent for an own domain, a bad value or a missing one (names only, the value never appears)', async () => {
    const { originWarnings } = await import(pathToFileURL(join(ROOT, 'scripts/wizard/deploy-config.mjs')).href);
    const w = originWarnings({ WIZARD_ORIGIN: 'https://teamwain.github.io' });
    assert.equal(w.length, 1);
    assert.match(w[0], /WIZARD_ORIGIN.*shared github\.io origin/);
    assert.doesNotMatch(w[0], /teamwain/);
    assert.deepEqual(originWarnings({ WIZARD_ORIGIN: 'https://wizard.example.com' }), []);
    assert.deepEqual(originWarnings({ WIZARD_ORIGIN: 'https://evilgithub.io' }), []);
    assert.deepEqual(originWarnings({ WIZARD_ORIGIN: 'not a url' }), []);
    assert.deepEqual(originWarnings({}), []);
  });
});

// T69g (#655): the Cron Trigger starts in shadow mode and has a 5-field schedule.
test('wrangler.toml: TICK_CRON_MODE defaults to shadow and the cron is a 5-field expression', () => {
  assert.match(TOML, /^TICK_CRON_MODE = "shadow"$/m);
  const m = /^\[triggers\]\s*\ncrons = \["([^"]+)"\]$/m.exec(TOML);
  assert.ok(m, '[triggers] crons present');
  assert.equal(m[1].trim().split(/\s+/).length, 5);
});

describe('deploy-config: WORKER_DOMAIN (T61, optional own domain)', () => {
  const ENV = { ...GOOD, WORKER_ORIGIN: 'https://api.example.com' };
  test('unset = byte-identical to the output before T61 (no routes)', () => {
    const out = fillConfig(TOML, ENV).toml;
    assert.ok(!/^routes/m.test(out));
    assert.equal(out, TOML.split('"SET_WIZARD_ORIGIN"').join(`"${ENV.WIZARD_ORIGIN}"`).split('"SET_WIZARD_URL"').join(`"${ENV.WIZARD_URL}"`).split('"SET_WORKER_ORIGIN"').join('"https://api.example.com"')
      .split('"SET_GH_APP_ID"').join(`"${ENV.GH_APP_ID}"`).split('"SET_GH_APP_CLIENT_ID"').join(`"${ENV.GH_APP_CLIENT_ID}"`).split('"SET_GH_APP_SLUG"').join(`"${ENV.GH_APP_SLUG}"`).split('"SET_KV_NAMESPACE_ID"').join(`"${ENV.KV_NAMESPACE_ID}"`)
      .replace(/"SET_(BUILD_[A-Z]+)"/g, (_, n) => `"${ENV[n]}"`));
    assert.equal(fillConfig(TOML, { ...ENV, WORKER_DOMAIN: '' }).toml, out);
  });
  test('a matching domain writes routes with custom_domain, workers_dev stays true', () => {
    const out = fillConfig(TOML, { ...ENV, WORKER_DOMAIN: 'api.example.com' }).toml;
    assert.match(out, /^routes = \[\{ pattern = "api\.example\.com", custom_domain = true \}\]$/m);
    assert.match(out, /^workers_dev = true/m);
  });
  test('mismatch, scheme, port, upper case = a clear error that does not echo the value', () => {
    for (const d of ['other.example.com', 'https://api.example.com', 'api.example.com:443', 'API.example.com', 'api.example.com/x']) {
      assert.throws(() => fillConfig(TOML, { ...ENV, WORKER_DOMAIN: d }), (e) => /WORKER_DOMAIN/.test(e.message) && !e.message.includes(d), d);
    }
  });
  test('mutants: routes without the variable / no origin match are caught', async () => {
    const m1 = await mutant("if (d === undefined || d === '') return '';", "if (d === undefined) return '';");
    assert.throws(() => m1.fillConfig(TOML, { ...ENV, WORKER_DOMAIN: '' }), /WORKER_DOMAIN/); // the real one returns a config (test 1 would fail on a mutant that writes routes)
    const m2 = await mutant('if (host !== d) throw', 'if (false) throw');
    assert.doesNotThrow(() => m2.fillConfig(TOML, { ...ENV, WORKER_DOMAIN: 'other.example.com' }));
    assert.throws(() => fillConfig(TOML, { ...ENV, WORKER_DOMAIN: 'other.example.com' }));
    const m3 = await mutant('if (d === undefined || d === \'\') return \'\';', "if (false) return '';");
    assert.throws(() => m3.fillConfig(TOML, ENV), /WORKER_DOMAIN|Cannot/);
  });
  test('T61: the workflow passes WORKER_DOMAIN to the filler (else routes are never written)', () => {
    const fill = WF.split('- name: Fill wrangler.toml')[1].split('- name:')[0];
    assert.match(fill, /^ {10}WORKER_DOMAIN: \$\{\{ vars\.WORKER_DOMAIN \}\}$/m);
  });
});

describe('deploy-config: HANDOVER (T73h, #843)', () => {
  test('unset, empty or off = the file stays off; on = on; anything else stops the deploy without echoing the value', () => {
    for (const HANDOVER of [undefined, '', 'off']) assert.match(fillConfig(TOML, { ...GOOD, HANDOVER }).toml, /^HANDOVER = "off"$/m);
    const on = fillConfig(TOML, { ...GOOD, HANDOVER: 'on' }).toml;
    assert.match(on, /^HANDOVER = "on"$/m);
    assert.equal(on.replace('HANDOVER = "on"', 'HANDOVER = "off"'), fillConfig(TOML, GOOD).toml);
    for (const HANDOVER of ['ON', 'true', 'on"\nX = "1']) assert.throws(() => fillConfig(TOML, { ...GOOD, HANDOVER }), (e) => /HANDOVER/.test(e.message) && !e.message.includes(HANDOVER));
    assert.throws(() => fillConfig(TOML.replace('HANDOVER = "off"\n', ''), { ...GOOD, HANDOVER: 'on' }), /HANDOVER/);
  });
  test('the workflow passes the variable to the filler', () => {
    assert.match(WF.split('- name: Fill wrangler.toml')[1].split('- name:')[0], /^ {10}HANDOVER: \$\{\{ vars\.HANDOVER \}\}$/m);
  });
});

describe('deploy-config: DESK (T86b4, #977)', () => {
  test('exactly `on` switches the overview on and touches nothing else; unset and `off` leave it off; anything else stops the deploy without the value', () => {
    for (const DESK of [undefined, '', 'off']) assert.equal(fillConfig(TOML, { ...GOOD, DESK }).toml, fillConfig(TOML, GOOD).toml);
    assert.equal(fillConfig(TOML, { ...GOOD, DESK: 'on' }).toml.replace('DESK = "on"', 'DESK = "off"'), fillConfig(TOML, GOOD).toml);
    assert.match(fillConfig(TOML, { ...GOOD, DESK: 'on' }).toml, /^DESK = "on"$/m);
    for (const DESK of ['ON', 'true', 'on"\nX = "1']) assert.throws(() => fillConfig(TOML, { ...GOOD, DESK }), (e) => /DESK/.test(e.message) && !e.message.includes(DESK));
    assert.match(WF.split('- name: Fill wrangler.toml')[1].split('- name:')[0], /^ {10}DESK: \$\{\{ vars\.DESK \}\}$/m);
  });
});

describe('deploy-config: INVITES (T92n, #1042)', () => {
  const INVITES_D1_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
  test('no id: the file is as without it; on: the switch and the binding, nothing else; switched off again: the binding stays, so the deleting goes on (T92v)', () => {
    for (const INVITES of [undefined, '', 'off']) assert.equal(fillConfig(TOML, { ...GOOD, INVITES }).toml, fillConfig(TOML, GOOD).toml);
    assert.doesNotMatch(fillConfig(TOML, GOOD).toml, /INVITES_DB"|d1_databases/);
    const on = fillConfig(TOML, { ...GOOD, INVITES: 'on', INVITES_D1_ID }).toml;
    const block = on.slice(on.indexOf('[[d1_databases]]'));
    assert.equal(block, `[[d1_databases]]\nbinding = "INVITES_DB"\ndatabase_name = "teamwain-invites"\ndatabase_id = "${INVITES_D1_ID}"\nmigrations_dir = "migrations"\n`);
    assert.equal(on.replace(`\n${block}`, '').replace('INVITES = "on"', 'INVITES = "off"'), fillConfig(TOML, GOOD).toml);
    for (const INVITES of [undefined, 'off']) assert.equal(fillConfig(TOML, { ...GOOD, INVITES, INVITES_D1_ID }).toml, on.replace('INVITES = "on"', 'INVITES = "off"'));
  });
  test('on without the id of a database, or another word, stops the deploy without the value', () => {
    for (const id of [undefined, '', 'teamwain-invites', `${INVITES_D1_ID}"\nX = "1`]) assert.throws(() => fillConfig(TOML, { ...GOOD, INVITES: 'on', INVITES_D1_ID: id }), (e) => /INVITES_D1_ID/.test(e.message) && !(id && e.message.includes(id)));
    assert.throws(() => fillConfig(TOML, { ...GOOD, INVITES: 'off', INVITES_D1_ID: 'teamwain-invites' }), (e) => /^INVITES_D1_ID is not/.test(e.message));
    for (const INVITES of ['ON', 'true']) assert.throws(() => fillConfig(TOML, { ...GOOD, INVITES, INVITES_D1_ID }), /INVITES must be/);
  });
  test('the workflow hands both over and prepares the right database before the deploy', () => {
    const steps = WF.split('- name: ');
    const fill = steps.find((x) => x.startsWith('Fill wrangler.toml'));
    for (const n of ['INVITES', 'INVITES_D1_ID']) assert.match(fill, new RegExp(`^ {10}${n}: \\$\\{\\{ vars\\.${n} \\}\\}$`, 'm'));
    const at = (name) => steps.findIndex((x) => x.startsWith(name));
    const db = steps[at('Database of the invitations')];
    assert.ok(at('Fill wrangler.toml') < at('Database of the invitations') && at('Database of the invitations') < at('Deploy\n'));
    assert.match(db, /if: \$\{\{ vars\.INVITES == 'on' \|\| vars\.INVITES_D1_ID != '' \}\}/);
    assert.ok(db.indexOf('.name == "teamwain-invites"') < db.indexOf('migrations apply INVITES_DB --remote'));
  });
});
