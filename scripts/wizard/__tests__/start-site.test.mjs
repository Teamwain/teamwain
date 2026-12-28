// T61: the wizard on its own domain — backend override of stageWizard, the static Worker config and its shared CSP. No network, no deploy.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.mjs';
import { stageWizard } from '../stage.mjs';
import { headersFor, START_DOMAIN } from '../../../deploy/start/headers.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'start-site-'));
const cspOf = (html) => html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
const NEW = 'https://api.example.com';

describe('stageWizard backend override', () => {
  test('override lands in config.json and in the CSP of index.html', () => {
    const d = tmp();
    stageWizard(d, { backendUrl: NEW });
    assert.equal(JSON.parse(readFileSync(join(d, 'config.json'), 'utf8')).backendUrl, NEW);
    assert.match(cspOf(readFileSync(join(d, 'index.html'), 'utf8')), /connect-src 'self' https:\/\/api\.example\.com https:\/\/api\.github\.com;/);
  });
  test('an invalid override (http, path) is an error', () => {
    assert.throws(() => stageWizard(tmp(), { backendUrl: 'http://api.example.com' }), /plain https origin/);
    assert.throws(() => stageWizard(tmp(), { backendUrl: `${NEW}/x` }), /plain https origin/);
  });
  test('no override = today\'s output (config.json byte for byte, CSP of the file backendUrl)', () => {
    const d = tmp();
    stageWizard(d);
    assert.equal(readFileSync(join(d, 'config.json'), 'utf8'), readFileSync(join(ROOT, 'wizard', 'config.json'), 'utf8'));
    const origin = new URL(JSON.parse(readFileSync(join(ROOT, 'wizard', 'config.json'), 'utf8')).backendUrl).origin;
    assert.ok(cspOf(readFileSync(join(d, 'index.html'), 'utf8')).includes(`connect-src 'self' ${origin} https://api.github.com;`));
  });
});

describe('deploy/start', () => {
  const toml = readFileSync(join(ROOT, 'deploy', 'start', 'wrangler.toml'), 'utf8');
  test('static Worker: custom domain route, assets, no main', () => {
    assert.match(toml, /^routes = \[\{ pattern = "start\.teamwain\.app", custom_domain = true \}\]$/m);
    assert.match(toml, /^directory = "\.\.\/\.\.\/_site\/start"$/m);
    assert.match(toml, /^workers_dev = false$/m);
    assert.ok(!/^main\s*=/m.test(toml), 'no main');
    assert.ok(toml.includes(`"${START_DOMAIN}"`), 'domain constant equals the route');
  });
  test('_headers has the CSP of the staged index.html (shared function) and HSTS', () => {
    const d = tmp();
    stageWizard(d, { backendUrl: NEW });
    const h = headersFor(JSON.parse(readFileSync(join(d, 'config.json'), 'utf8')).backendUrl);
    assert.ok(h.includes(`Content-Security-Policy: ${cspOf(readFileSync(join(d, 'index.html'), 'utf8'))}; frame-ancestors 'none'`));
    assert.match(h, /Strict-Transport-Security: max-age=\d+/);
    assert.match(h, /X-Content-Type-Options: nosniff/);
    assert.match(h, /Referrer-Policy: no-referrer/);
  });
  test('mutation: a private copy of the CSP in headers.mjs is caught (no own policy string)', () => {
    const src = readFileSync(join(ROOT, 'deploy', 'start', 'headers.mjs'), 'utf8');
    assert.ok(!/default-src/.test(src), 'headers.mjs must not carry its own policy');
    assert.match(src, /wizardCsp\(/);
  });
  test('CLI writes _headers next to the staged site', async () => {
    const d = tmp();
    stageWizard(d, { backendUrl: NEW });
    const { spawnSync } = await import('node:child_process');
    const r = spawnSync(process.execPath, [join(ROOT, 'deploy', 'start', 'headers.mjs'), d], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(readFileSync(join(d, '_headers'), 'utf8').includes('connect-src \'self\' https://api.example.com https://api.github.com;'));
  });
});

// T61: the page is deployed by deploy-worker, after the backend smoke test, only with an own domain, from the variable of the environment.
describe('deploy-worker deploys the wizard page', () => {
  const wf = readFileSync(join(ROOT, '.github', 'workflows', 'deploy-worker.yml'), 'utf8');
  const step = (name) => { const i = wf.indexOf(`      - name: ${name}\n`); assert.ok(i > 0, name); const j = wf.indexOf('\n      - ', i + 1); return { at: i, text: wf.slice(i, j < 0 ? undefined : j) }; };
  test('order: backend smoke test, page, smoke test of the page', () => {
    const [a, b, c] = ['Smoke test', 'Deploy the wizard page', 'Smoke test of the wizard page'].map((n) => step(n).at);
    assert.ok(a < b && b < c);
  });
  test('only with WORKER_DOMAIN; backend = WORKER_ORIGIN; the config of deploy/start; pinned wrangler', () => {
    const { text } = step('Deploy the wizard page');
    assert.match(text, /if: \$\{\{ vars\.WORKER_DOMAIN != '' \}\}/);
    assert.match(text, /WIZARD_BACKEND_URL: \$\{\{ vars\.WORKER_ORIGIN \}\}/);
    assert.match(text, /stage\.mjs _site\/start[\s\S]*headers\.mjs _site\/start[\s\S]*npx --no-install wrangler deploy -c \.\.\/deploy\/start\/wrangler\.toml/);
    assert.deepEqual([...text.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]), ['CLOUDFLARE_API_TOKEN'], 'no key of the app reaches the page step');
  });
  test('the smoke test compares the backend of config.json with WORKER_ORIGIN and fails otherwise', () => {
    const { text } = step('Smoke test of the wizard page');
    assert.match(text, /want="\$\{WORKER_ORIGIN%\/\}"[\s\S]*"\$got" = "\$want"/);
    assert.match(text, /exit 1/);
  });
});
