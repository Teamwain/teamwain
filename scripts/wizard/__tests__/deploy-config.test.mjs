// T28h (#476): the deploy of the wizard Worker by GitHub Actions — the config filler (deploy-config.mjs) and the guard rails of .github/workflows/deploy-worker.yml.
// No network, no run of the workflow. Each protection has a mutant: switching it off must fail the test that guards it.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { appAddress } from '../../../worker/src/solo-probe.mjs';
import { ROOT } from './helpers.mjs';

const SCRIPT = join(ROOT, 'scripts', 'wizard', 'deploy-config.mjs');
const TOML = readFileSync(join(ROOT, 'worker', 'wrangler.toml'), 'utf8');
const WF = readFileSync(join(ROOT, '.github', 'workflows', 'deploy-worker.yml'), 'utf8');
const mod = await import(pathToFileURL(SCRIPT).href);
const { fillConfig, watchWarnings, CONFIG_VARS } = mod;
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
test('wrangler.toml: TICK_CRON_MODE defaults to shadow and every cron is a 5-field expression', () => {
  assert.match(TOML, /^TICK_CRON_MODE = "shadow"$/m);
  const m = /^\[triggers\]\s*\ncrons = (\[.+\])$/m.exec(TOML);
  assert.ok(m, '[triggers] crons present');
  for (const cron of JSON.parse(m[1])) assert.equal(cron.trim().split(/\s+/).length, 5);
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

describe('deploy-config: SOLO_WATCH (T284, #1649)', () => {
  test('exactly `trial` and `on` land in their line and nothing else changes; anything else leaves off and only an unknown word warns, without the value', () => {
    for (const SOLO_WATCH of ['trial', 'on']) {
      const { toml } = fillConfig(TOML, { ...GOOD, SOLO_WATCH });
      assert.match(toml, new RegExp(`^SOLO_WATCH = "${SOLO_WATCH}"$`, 'm'));
      assert.equal(toml.replace(`SOLO_WATCH = "${SOLO_WATCH}"`, 'SOLO_WATCH = "off"'), fillConfig(TOML, GOOD).toml);
      assert.throws(() => fillConfig(TOML.replace('SOLO_WATCH = "off"\n', ''), { ...GOOD, SOLO_WATCH }), /SOLO_WATCH/);
    }
    assert.match(fillConfig(TOML, GOOD).toml, /^SOLO_WATCH = "off"$/m);
    const unknown = ['TRIAL', 'trial ', 'true', 'on"\nX = "1'];
    for (const SOLO_WATCH of [undefined, '', 'off', ...unknown]) assert.equal(fillConfig(TOML, { ...GOOD, SOLO_WATCH }).toml, fillConfig(TOML, GOOD).toml);
    for (const SOLO_WATCH of [undefined, '', 'off', 'trial', 'on']) assert.deepEqual(watchWarnings({ SOLO_WATCH }), []);
    for (const SOLO_WATCH of unknown) { const w = watchWarnings({ SOLO_WATCH }); assert.equal(w.length, 1); assert.ok(/^SOLO_WATCH /.test(w[0]) && !w[0].includes(SOLO_WATCH)); }
  });
  test('the CLI warns about an unknown word and goes on; the workflow passes the variable', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'deploy-config-')), 'wrangler.toml');
    writeFileSync(f, TOML);
    const out = execFileSync(process.execPath, [SCRIPT, f], { env: { ...GOOD, SOLO_WATCH: 'nonsense', PATH: process.env.PATH }, encoding: 'utf8' });
    assert.match(out, /^::warning::SOLO_WATCH /m); assert.ok(!out.includes('nonsense'));
    assert.match(readFileSync(f, 'utf8'), /^SOLO_WATCH = "off"$/m);
    assert.match(WF.split('- name: Fill wrangler.toml')[1].split('- name:')[0], /^ {10}SOLO_WATCH: \$\{\{ vars\.SOLO_WATCH \}\}$/m);
  });
});

describe('deploy-config: SOLO_WATCH_ONLY (T284, #1649)', () => {
  test('unset or empty = nobody; a list lands in its line and nothing else changes; a wrong name stops the deploy without the value', () => {
    for (const SOLO_WATCH_ONLY of [undefined, '', ' , ']) assert.equal(fillConfig(TOML, { ...GOOD, SOLO_WATCH_ONLY }).toml, fillConfig(TOML, GOOD).toml);
    const out = fillConfig(TOML, { ...GOOD, SOLO_WATCH_ONLY: 'Alice/shop, bob/bob.github.io,' }).toml;
    assert.equal(out.replace('SOLO_WATCH_ONLY = "Alice/shop,bob/bob.github.io"', 'SOLO_WATCH_ONLY = ""'), fillConfig(TOML, GOOD).toml);
    assert.match(out, /^SOLO_WATCH = "off"$/m);
    for (const bad of ['shop', 'alice/shop;bob/web', 'https://github.com/alice/shop', 'alice/shop"\nX = "1']) assert.throws(() => fillConfig(TOML, { ...GOOD, SOLO_WATCH_ONLY: bad }), (e) => /SOLO_WATCH_ONLY/.test(e.message) && !e.message.includes(bad), bad);
  });
  test('a project with SET_ in its name is no placeholder; the deploy takes exactly the names the Worker takes', () => {
    assert.match(fillConfig(TOML, { ...GOOD, SOLO_WATCH_ONLY: 'a/RESET_PASSWORD' }).toml, /^SOLO_WATCH_ONLY = "a\/RESET_PASSWORD"$/m);
    assert.throws(() => fillConfig(`${TOML}\nEXTRA = "SET_SOMETHING_NEW"\n`, { ...GOOD, SOLO_WATCH_ONLY: 'a/RESET_PASSWORD' }), /: SOMETHING_NEW$|: SET_SOMETHING_NEW$/);
    for (const name of ['a/.', 'a/..', 'a/...', 'a/.b', 'a/b.', 'a/..b', 'a/b_c-d', '-a/b', 'a_b/c', 'a/b/c', `${'a'.repeat(40)}/b`, `a/${'b'.repeat(101)}`]) {
      const fill = () => fillConfig(TOML, { ...GOOD, SOLO_WATCH_ONLY: name });
      if (appAddress(name)) assert.ok(fill().toml.includes(`SOLO_WATCH_ONLY = "${name}"`), name); else assert.throws(fill, /^Error: SOLO_WATCH_ONLY must be/, name);
    }
  });
  test('the workflow passes the list to the filler and compares the Cron Triggers after the deploy', () => {
    assert.match(WF.split('- name: Fill wrangler.toml')[1].split('- name:')[0], /^ {10}SOLO_WATCH_ONLY: \$\{\{ vars\.SOLO_WATCH_ONLY \}\}$/m);
    assert.ok(WF.indexOf('run: npx --no-install wrangler deploy\n') < WF.indexOf('run: node scripts/worker/cron-check.mjs worker/wrangler.toml\n'));
  });
});

describe('deploy-config: ORG_PROJECTS (T288, #1653)', () => {
  const ON = { ...GOOD, HANDOVER: 'on' }, PLAIN = fillConfig(TOML, ON).toml, trial = (ORG_PROJECTS_ONLY) => fillConfig(TOML, { ...ON, ORG_PROJECTS: 'trial', ORG_PROJECTS_ONLY }).toml;
  test('without the variable, or `off`, the file stays as it is, also with a list left there; the trial writes the two lines and nothing else', () => {
    assert.match(PLAIN, /^ORG_PROJECTS = "off"\nORG_PROJECTS_ONLY = ""$/m);
    for (const ORG_PROJECTS of [undefined, '', 'off']) assert.equal(fillConfig(TOML, { ...ON, ORG_PROJECTS, ORG_PROJECTS_ONLY: 'acme' }).toml, PLAIN);
    const back = (toml) => toml.replace(/^ORG_PROJECTS = "trial"\nORG_PROJECTS_ONLY = ".*"$/m, 'ORG_PROJECTS = "off"\nORG_PROJECTS_ONLY = ""');
    for (const [given, written] of [[undefined, ''], ['', ''], [' Acme ', 'Acme'], ['acme, pekarna-novak', 'acme,pekarna-novak']]) { const out = trial(given); assert.ok(out.includes(`ORG_PROJECTS = "trial"\nORG_PROJECTS_ONLY = "${written}"\n`)); assert.equal(back(out), PLAIN); }
  });
  test('any other word and a name that is none stop the deploy without the value', () => {
    for (const ORG_PROJECTS of ['ON', 'TRIAL', 'true', 'on ', 'trial"\nX = "1']) assert.throws(() => fillConfig(TOML, { ...ON, ORG_PROJECTS }), /^Error: ORG_PROJECTS must be exactly off, trial or on$/);
    for (const bad of ['ac_me', '-acme', '*', 'acme"\nX = "1', 'https://github.com/acme']) assert.throws(() => trial(bad), /^Error: ORG_PROJECTS_ONLY must be names of company accounts separated by commas$/);
    assert.throws(() => fillConfig(TOML.replace('ORG_PROJECTS = "off"', 'ORG_PROJECTS = "on"'), { ...ON, ORG_PROJECTS: 'trial' }), /ORG_PROJECTS/);
  });
  test('`on` = everybody: the list is not written, nothing else changes, and the page of the same deploy is switched on; by any other word it stays as in git', () => {
    for (const ORG_PROJECTS_ONLY of [undefined, 'acme', 'not a list!']) assert.equal(fillConfig(TOML, { ...ON, ORG_PROJECTS: 'on', ORG_PROJECTS_ONLY }).toml, PLAIN.replace('ORG_PROJECTS = "off"', 'ORG_PROJECTS = "on"'));
    assert.match(WF.split('- name: Deploy the wizard page')[1].split('- name:')[0], /^ {10}ORG_PROJECTS: \$\{\{ vars\.ORG_PROJECTS \}\}$/m);
    const inGit = JSON.parse(readFileSync(join(ROOT, 'wizard', 'config.json'), 'utf8')), script = join(ROOT, 'scripts', 'wizard', 'stage.mjs');
    for (const [word, on] of [['on', true], ['trial', false], ['off', false], ['', false], ['ON', false]]) {
      const dir = mkdtempSync(join(tmpdir(), 't288-'));
      try { execFileSync(process.execPath, [script, dir], { env: { ...process.env, ORG_PROJECTS: word, WIZARD_BACKEND_URL: 'https://api.example.test' } }); assert.deepEqual(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')), { ...inGit, backendUrl: 'https://api.example.test', companies: on, officeSetup: on }, word); } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  });
  test('without HANDOVER neither the trial nor `on` is deployed: the desk could not be set up', () => { for (const ORG_PROJECTS of ['trial', 'on']) for (const HANDOVER of [undefined, 'off']) assert.throws(() => fillConfig(TOML, { ...GOOD, HANDOVER, ORG_PROJECTS }), /^Error: ORG_PROJECTS needs HANDOVER = on/); });
  test('the workflow passes both to the filler', () => { const fill = WF.split('- name: Fill wrangler.toml')[1].split('- name:')[0]; for (const n of ['ORG_PROJECTS', 'ORG_PROJECTS_ONLY']) assert.match(fill, new RegExp(`^ {10}${n}: \\$\\{\\{ vars\\.${n} \\}\\}$`, 'm')); });
});
