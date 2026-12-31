// T2e1b: hardening of what the port made configurable - HTTP-check hosts, realpath of codebase roots and local packages, `unchecked`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import adapter from '../index.mjs';
import { loadHttpChecks } from '../lib/http-checks.mjs';
import { resolveOptions } from '../lib/options.mjs';
import { makeProject, CONFIG } from './fixture.mjs';

const withOpts = (over) => ({ ...CONFIG, adapterOptions: { 'deploy-firebase': { ...CONFIG.adapterOptions['deploy-firebase'], ...over } } });
const check = (url) => ({ checks: [{ function: 'fn', url, expectStatus: 200 }] });
const opts = resolveOptions({ config: CONFIG });

test('HTTP kontroly: host mimo allowedHosts je chyba; host ze šablony a z allowedHosts projde', () => {
  assert.throws(() => loadHttpChecks(check('https://evil.example/x'), opts), /not in allowedHosts/);
  assert.equal(loadHttpChecks(check('https://acme.example/x'), opts)[0][1], 'https://acme.example/x');
  assert.equal(loadHttpChecks(check('https://europe-west3-acme-demo.cloudfunctions.net/fn'), opts).length, 1);
  assert.throws(() => loadHttpChecks(check('https://acme.example/x'), resolveOptions({ config: withOpts({ allowedHosts: [] }) })), /not in allowedHosts/);
});

test('HTTP kontroly: IP literál, userinfo a port jsou chyba (i když host je v seznamu)', () => {
  const o = resolveOptions({ config: withOpts({ allowedHosts: ['acme.example'] }) });
  for (const [url, re] of [
    ['https://127.0.0.1/x', /IP literal/], ['https://169.254.169.254/latest', /IP literal/], ['https://[::1]/x', /IP literal/], ['https://2130706433/x', /IP literal/],
    ['https://user:pw@acme.example/x', /userinfo/], ['https://user@acme.example/x', /userinfo/],
    ['https://acme.example:8443/x', /port/], ['https://acme.example:443/x', /port/], ['http://acme.example/x', /https/],
  ]) assert.throws(() => loadHttpChecks(check(url), o), re, url);
});

test('allowedHosts v options: IP literál nebo schéma jsou chyba při načtení', () => {
  for (const h of ['127.0.0.1', 'https://acme.example', 'Acme.Example', 'acme.example:8443']) {
    assert.throws(() => resolveOptions({ config: withOpts({ allowedHosts: [h] }) }), /allowedHosts/, h);
  }
});

test('šablona functionUrlTemplate s portem nebo userinfo je chyba při načtení souboru kontrol', () => {
  const o = resolveOptions({ config: withOpts({ functionUrlTemplate: 'https://{projectId}.example.com:8443/{name}' }) });
  assert.throws(() => loadHttpChecks({ checks: [{ function: 'fn', expectStatus: 200 }] }, o), /port/);
});

test('httpChecks vrací `unchecked` pro funkce bez kontroly', async () => {
  const root = makeProject();
  const ctx = { root, config: parseProjectConfig(CONFIG) };
  const checks = await adapter.httpChecks({ units: [{ name: 'fnPublic' }, { name: 'fnFrozen' }, { name: 'aaa' }], ctx });
  assert.deepEqual(checks.map((c) => c.name), ['fnPublic']);
  assert.deepEqual(checks.unchecked, ['aaa', 'fnFrozen']);
  const { publicEndpoints, ...files } = CONFIG.files;
  const none = parseProjectConfig({ ...CONFIG, files });
  assert.deepEqual((await adapter.httpChecks({ units: [{ name: 'x' }], ctx: { root, config: none } })).unchecked, ['x']);
});

test('codebaseRoots: symlink kořene ven z projektu je chyba; uvnitř projektu projde', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'teamwain-out-'));
  mkdirSync(join(outside, 'src'), { recursive: true });
  const root = makeProject();
  symlinkSync(outside, join(root, 'evil'));
  const ctx = (roots) => ({ root, config: parseProjectConfig(withOpts({ codebaseRoots: roots })) });
  await assert.rejects(adapter.secretsUsed(ctx(['evil'])), /resolves outside the project root/);
  await assert.rejects(adapter.dependenciesOf('fnPublic', ctx(['evil'])), /resolves outside/);
  assert.deepEqual(await adapter.secretsUsed(ctx(['backend'])), ['MAIL_KEY']);
});

test('codebaseRoots s `/*`: rodič i podsložka jako symlink ven jsou chyba', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'teamwain-out-'));
  const ctxOf = (root) => ({ root, config: parseProjectConfig(withOpts({ codebaseRoots: ['mods/*'] })) });
  const a = makeProject();
  mkdirSync(join(a, 'mods'));
  symlinkSync(outside, join(a, 'mods', 'x'));
  await assert.rejects(adapter.secretsUsed(ctxOf(a)), /resolves outside/);
  const b = makeProject();
  symlinkSync(outside, join(b, 'mods'));
  await assert.rejects(adapter.secretsUsed(ctxOf(b)), /resolves outside/);
});

test('localPackages: symlink ven z projektu je chyba při načtení options', () => {
  const outside = mkdtempSync(join(tmpdir(), 'teamwain-out-'));
  const root = makeProject();
  mkdirSync(join(root, 'packages'));
  symlinkSync(outside, join(root, 'packages', 'core'));
  const ctx = { root, config: withOpts({ localPackages: { '@acme/core': 'packages/core' } }) };
  assert.throws(() => resolveOptions(ctx), /localPackages.*outside the project root/);
  mkdirSync(join(root, 'packages', 'ok'));
  assert.ok(resolveOptions({ root, config: withOpts({ localPackages: { '@acme/ok': 'packages/ok' } }) }));
});

test('codebaseRoots s `/*`: symlink uvnitř projektu se přeskočí jako upstream (není druhá codebase)', async () => {
  const root = makeProject();
  mkdirSync(join(root, 'mods'));
  symlinkSync(join(root, 'backend'), join(root, 'mods', 'link'));
  const ctx = { root, config: parseProjectConfig(withOpts({ codebaseRoots: ['mods/*'] })) };
  assert.deepEqual(await adapter.secretsUsed(ctx), []);
});

// Review of PR #39 (Opus attacker): parser differentials, entry points one level down, run-time validation of the template inputs.
test('URL kontroly: zpětné lomítko, bílé a řídicí znaky jsou chyba; vrací se normalizovaný href', () => {
  for (const u of ['https://acme.example\\@evil.example/', 'https://ac\tme.example/x', 'https://acme.example/\nfoo', ' https://acme.example/x']) {
    assert.throws(() => loadHttpChecks(check(u), opts), /backslashes, whitespace or control/, JSON.stringify(u));
  }
  assert.equal(loadHttpChecks(check('https://ACME.example'), opts)[0][1], 'https://acme.example/');
});

test('vstupní body codebase a balíčku (src, src/index.ts, package.json) nesmí vést ven', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'teamwain-out-'));
  mkdirSync(join(outside, 'src'));
  writeFileSync(join(outside, 'src', 'index.ts'), "export { leak } from './leak';\n");
  const a = makeProject();
  rmSync(join(a, 'backend', 'src'), { recursive: true });
  symlinkSync(join(outside, 'src'), join(a, 'backend', 'src'));
  const ctx = (root) => ({ root, config: parseProjectConfig(withOpts({ codebaseRoots: ['backend'] })) });
  await assert.rejects(adapter.secretsUsed(ctx(a)), /resolves outside/);
  const b = makeProject();
  rmSync(join(b, 'backend', 'src', 'index.ts'));
  symlinkSync(join(outside, 'src', 'index.ts'), join(b, 'backend', 'src', 'index.ts'));
  await assert.rejects(adapter.secretsUsed(ctx(b)), /resolves outside/);
  const c = makeProject();
  mkdirSync(join(c, 'packages', 'core'), { recursive: true });
  symlinkSync(join(outside, 'src'), join(c, 'packages', 'core', 'src'));
  assert.throws(() => resolveOptions({ root: c, config: withOpts({ localPackages: { '@acme/core': 'packages/core' } }) }), /outside the project root/);
});

test('allowedHosts a host šablony: jen veřejná jména; projectId, region a šablona se kontrolují i bez schématu', () => {
  for (const h of ['localhost', 'metadata.google.internal', 'a', 'x.local', '0x7f.0.0.1', '1e1']) {
    assert.throws(() => resolveOptions({ config: withOpts({ allowedHosts: [h] }) }), /allowedHosts/, h);
  }
  assert.throws(() => resolveOptions({ config: withOpts({ projectId: 'evil.example/' }) }), /projectId/);
  assert.throws(() => resolveOptions({ config: withOpts({ region: 'x/../y' }) }), /region/);
  assert.throws(() => resolveOptions({ config: withOpts({ functionUrlTemplate: 'https://{name}.acme.example/' }) }), /\{name\} in the host/);
  assert.throws(() => loadHttpChecks(check('https://acme.example/x'), resolveOptions({ config: withOpts({ functionUrlTemplate: 'https://metadata.google.internal/{name}' }) })), /not a public host/);
});

// Verifier of PR #39: JSON leaves of the graph and secrets.ts must stay inside the project; the template host is name-independent.
test('JSON list grafu a secrets.ts jako symlink ven jsou chyba', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'teamwain-out-'));
  writeFileSync(join(outside, 'secret.json'), '{"k":"OUT_KEY"}');
  writeFileSync(join(outside, 'secrets.ts'), "export const X = defineSecret('OUTSIDE_NAME');\n");
  const ctx = (root) => ({ root, config: parseProjectConfig(withOpts({ codebaseRoots: ['backend'] })) });
  const a = makeProject();
  symlinkSync(join(outside, 'secret.json'), join(a, 'backend', 'src', 'leak.json'));
  writeFileSync(join(a, 'backend', 'src', 'util.ts'), "import d from './leak.json';\nexport const u = d;\n");
  await assert.rejects(adapter.secretsUsed(ctx(a)), /resolves outside/);
  const b = makeProject();
  rmSync(join(b, 'backend', 'src', 'secrets.ts'), { force: true });
  symlinkSync(join(outside, 'secrets.ts'), join(b, 'backend', 'src', 'secrets.ts'));
  await assert.rejects(adapter.secretsUsed(ctx(b)), /resolves outside/);
});

test('šablona: {name} v hostu ani přes https://// , userinfo a port jsou chyba; files.* `..foo` uvnitř projektu projde', () => {
  const hostsOf = (t) => loadHttpChecks(check('https://acme.example/x'), resolveOptions({ config: withOpts({ functionUrlTemplate: t }) }));
  assert.throws(() => hostsOf('https:////{name}.acme.example/'), /\{name\}/);
  assert.throws(() => hostsOf('https://acme.example@evil.example/{name}'), /userinfo or port/);
  for (const h of ['kubernetes.default.svc', 'router.lan', 'foo.home.arpa']) assert.throws(() => resolveOptions({ config: withOpts({ allowedHosts: [h] }) }), /allowedHosts/, h);
  const root = makeProject();
  mkdirSync(join(root, '..foo'));
  writeFileSync(join(root, '..foo', 'p.json'), '{"checks":[]}');
  return adapter.httpChecks({ units: [], ctx: { root, config: { ...CONFIG, files: { ...CONFIG.files, publicEndpoints: '..foo/p.json' } } } }).then((r) => assert.deepEqual([...r], []));
});
