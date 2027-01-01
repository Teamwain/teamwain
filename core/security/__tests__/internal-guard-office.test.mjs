// T103a (#1203): the connection of an app to the office of the company comes only from the approved deploy command, never from the repository of the app. OFFLINE, invented data only.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url)), STARTER = 'templates/starter-app/web-internal', GUARD = 'core/security/internal-guard.mjs';
const AUD = 'a'.repeat(64), WATCH = `${'c'.repeat(32)}.access`, DB = '11111111-1111-4111-8111-111111111111';
const tmp = mkdtempSync(join(tmpdir(), 'guard-office-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const real = await import(pathToFileURL(join(ROOT, GUARD)).href);
let count = 0;

/** Checks one app: `toml` is what its repository adds, `flags` what the deploy command says. */
function office(guard, { flags = {}, toml = '', own = '', live = false } = {}) {
  const dir = join(tmp, `case-${count += 1}`), app = join(dir, 'app'), out = join(dir, 'ready'), card = { app, out, name: 'invoices', team: 'acme-test.cloudflareaccess.com', aud: AUD, watch: WATCH, d1: DB, ...flags }, log = [];
  cpSync(join(ROOT, STARTER), app, { recursive: true });
  writeFileSync(join(app, 'wrangler.toml'), readFileSync(join(app, 'wrangler.toml'), 'utf8').replace('SET_APP_SLUG', card.trial ?? card.name).replace('SET_ACCESS_AUD', live ? 'b'.repeat(64) : 'SET_ACCESS_AUD')); appendFileSync(join(app, 'wrangler.toml'), toml); appendFileSync(join(app, 'src/app.mjs'), own);
  const code = guard.main(Object.entries(card).flatMap(([k, v]) => (v ? [`--${k}`, v] : [])), { env: { SKIP_DEPENDENCY_INSTALL: '1', WORKERS_CI_BRANCH: card.branch ?? 'main' }, out: () => {}, err: (l) => log.push(l) });
  return { code, out, log: log.join('\n'), config: code === 0 ? JSON.parse(readFileSync(join(out, 'wrangler.json'), 'utf8')) : null };
}
const connects = (guard) => {
  const { config } = office(guard);
  assert.equal(config.vars.WATCH_ID, WATCH); assert.deepEqual(config.version_metadata, { binding: 'VERSION' }, 'the watcher sees which version answers');
  assert.deepEqual(config.services.slice(1), [{ binding: 'COMPANY', service: 'company-core', entrypoint: 'ForApps', props: { aud: AUD } }]);
};
const without = (guard) => { const { config } = office(guard, { flags: { watch: '' } }); assert.deepEqual([config.services.length, 'WATCH_ID' in config.vars, 'version_metadata' in config], [1, false, false]); };
const noNumber = (guard) => assert.equal(office(guard, { flags: { aud: 'SET_ACCESS_AUD' } }).config.services.length, 1);
const form = (guard) => assert.match(office(guard, { flags: { watch: 'x.access' } }).log, /--watch "x\.access" in the deploy command is not valid/);
const hiding = (guard) => assert.match(office(guard, { toml: `\n[[d1_databases]]\nbinding = "COMPANY"\ndatabase_name = "x"\ndatabase_id = "${DB}"\n` }).log, /two things have the same binding name/);
// T201 (#1412): the card of a trial. Its repository is the one of the live app, so its settings name the live app and its database.
const LIVE = '22222222-2222-4222-8222-222222222222', base = (id, name = 'invoices') => `\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "${name}"\ndatabase_id = "${id}"\n`;
const trial = (guard, flags = {}, more = {}) => office(guard, { flags: { name: 'invoices-zkouska', trial: 'invoices', branch: 'teamwain/zkouska', watch: '', 'live-d1': LIVE, ...flags }, ...more });
const trialBase = (guard) => assert.match(trial(guard, { d1: LIVE }).log, /is a database of the live app/);
const trialStore = (guard) => assert.match(trial(guard, { r2: 'eu/invoices' }).log, /it has no storage/);
const trialWatch = (guard) => assert.match(trial(guard, { watch: WATCH }).log, /reach the data of the company/);
const trialOnly = (guard) => assert.match(office(guard, { flags: { branch: 'teamwain/zkouska' } }).log, /only a trial may be put out from it/);
const trialRuns = (guard) => {
  const { code, log, config, out } = trial(guard, {}, { toml: `${base(LIVE)}\n[[r2_buckets]]\nbinding = "FILES"\nbucket_name = "invoices"\n`, live: true }); assert.equal(code, 0, log);
  assert.deepEqual([config.name, config.main, config.vars.ACCESS_AUD, config.services.length, config.r2_buckets, config.d1_databases], ['invoices-zkouska', 'src/teamwain-trial.mjs', AUD, 1, [], [{ binding: 'DB', database_name: 'invoices-zkouska', database_id: DB }]]);
  assert.ok(!JSON.stringify(config).includes(LIVE)); assert.ok(!JSON.stringify(config).includes('b'.repeat(64)), 'not the number of the live app');
  return out;
};
const names = (guard) => { for (const name of ['company-core', 'company-desk']) assert.match(office(guard, { flags: { name } }).log, /belongs to the administration of the company/); };

test('guard + office: the watcher and the connection, with the number of the app from the card', () => connects(real));
test('guard + office: the app may offer jobs in its own file (T170, #1372)', () => assert.equal(office(real, { own: "\nexport const jobs = [{ id: 'x', title: 'X', run: () => null }];\n" }).code, 0));
test('guard + office: a company without the office gets neither', () => without(real));
test('guard + office: an app without a number is nobody yet', () => noNumber(real));
test('guard + office: the card must hold a real machine sign-in', () => form(real));
test('guard + office: the app cannot hide the connection behind its own', () => hiding(real));
test('guard + office: names of the office are taken', () => names(real));
test('guard + office: the repository cannot ask for the connection or say who it is', () => {
  for (const toml of ['\n[[services]]\nbinding = "COMPANY"\nservice = "company-core"\nentrypoint = "ForApps"\n', `props = "${'b'.repeat(64)}"\n`, `\n[services.props]\naud = "${'b'.repeat(64)}"\n`]) assert.equal(office(real, { toml }).code, 1, toml);
});

test('T201: a card of a trial with the database of the live app is refused', () => trialBase(real));
test('T201: a card of a trial with a storage is refused', () => trialStore(real));
test('T201: a card of a trial with the watcher of the company is refused', () => trialWatch(real));
test('T201: the branch nobody approved is put out only as a trial, a trial only from it and under its own name', () => {
  trialOnly(real);
  for (const [flags, why] of [[{ branch: 'main' }, /only from the branch/], [{ name: 'invoices' }, /has to be called/], [{ name: 'people-zkouska' }, /has to be called/], [{ d1: '' }, /exactly one database/], [{ trial: 'A b' }, /--trial/]]) assert.match(trial(real, flags).log, why);
  assert.match(office(real, { flags: { 'live-d1': LIVE } }).log, /only to a trial/);
  assert.match(trial(real, {}, { toml: base(LIVE) + base(DB).replace('"DB"', '"DB2"') }).log, /more databases/);
  assert.match(trial(real, {}, { toml: '\n[[services]]\nbinding = "COMPANY"\nservice = "company-core"\n' }).log, /exactly one connection/);
});
test('T201: whatever database and number the repository names, the trial gets its own; storage is left out', () => { trialRuns(real); assert.equal(office(real, { toml: base(DB) }).config.main, 'src/index.mjs', 'a live app has no bar'); });
test('T201: every page of a trial says so, a failed app says why, the refusal of the lock stays as it is', async () => {
  const out = trialRuns(real), entry = join(out, 'src/teamwain-trial.mjs');
  writeFileSync(join(out, 'src/index.mjs'), 'export default { fetch: async (request, env) => env.made() };');
  const { default: worker } = await import(pathToFileURL(entry).href), asks = [];
  const ask = async (made, { n = 1, headers = { 'Sec-Fetch-Dest': 'document' }, method = 'GET' } = {}) => { const DB = { prepare: (sql) => { asks.push(sql); return { first: async () => ({ n }) }; } }, PEOPLE = { prepare: () => { throw new Error('no database'); } }; const res = await worker.fetch(new Request('https://x.example/', { method, headers: { 'Accept-Language': 'cs', ...headers } }), { made, DB, PEOPLE }, {}); return { status: res.status, type: res.headers.get('Content-Type'), etag: res.headers.get('ETag'), text: await res.text() }; };
  const html = (body, status = 200) => () => new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ETag: '"1"', 'X-Frame-Options': 'DENY' } }), BAR = 'Zkouška: vymyšlená data, nic odtud nejde k zákazníkům';
  const full = await ask(html('<!doctype html><title>x</title><body class="a"><h1>Sklad</h1>')); assert.match(full.text, new RegExp(`<body class="a"><div[^>]*>${BAR}</div><h1>`)); assert.equal(full.etag, null); assert.doesNotMatch(full.text, /prázdná/);
  assert.match((await ask(html('<!doctype html><h1>x</h1>'))).text, /^<!doctype html><div/); assert.match((await ask(html('<p>x</p>'))).text, /^<div/);
  assert.match((await ask(html('<body>'), { n: 0 })).text, /databáze je zatím prázdná/); assert.match((await ask(html('<body>'), { headers: { Accept: 'text/html' } })).text, /Zkouška/);
  const db = new DatabaseSync(':memory:'); assert.equal(db.prepare(asks[0]).get().n, 0); db.exec('CREATE TABLE _cf_KV (a); CREATE TABLE orders (a)'); assert.equal(db.prepare(asks[0]).get().n, 1, 'tables of Cloudflare do not count');
  assert.equal((await ask(html('<li>x</li>'), { headers: { 'Sec-Fetch-Dest': 'empty' } })).text, '<li>x</li>', 'a piece the page asks for');
  assert.equal((await ask(html('<body>Zamčeno', 403))).text, '<body>Zamčeno'); assert.equal((await ask(() => Response.json({ a: 1 }))).text, '{"a":1}');
  const failed = () => new Response(null, { status: 500 }), page = await ask(failed, { n: 0 }); assert.deepEqual([page.status, page.type], [500, 'text/html; charset=utf-8']); assert.match(page.text, new RegExp(`${BAR}[^]*Appka na zkoušce spadla[^]*vytvořit tabulky`));
  const data = await ask(failed, { headers: { 'Sec-Fetch-Dest': 'empty' } }); assert.match(data.text, /nemá úložiště souborů ani propojení/, 'its tables are there, so they are not the reason'); assert.deepEqual([data.status, data.type], [500, 'text/plain; charset=utf-8']); assert.match(data.text, /^Appka na zkoušce spadla/);
});

[
  ['T201: no live database', 'if (live.includes(d1[0]))', 'if (false)', trialBase], ['T201: no storage', 'if (r2.length) stop', 'if (false) stop', trialStore], ['T201: no watcher', 'if (watch) stop', 'if (false) stop', trialWatch], ['T201: the branch of the trials', 'if (branch === TRIAL_BRANCH) stop', 'if (false) stop', trialOnly], ['T201: its own database', 'database_id: card.d1[0]', 'database_id: e.database_id', trialRuns],
  ['who is asking', 'props: { aud: card.aud }', "props: { aud: 'x' }", connects], ['only with a watcher', 'const office = card.watch ?', 'const office = true ?', without], ['only with a number', 'card.aud === NO_AUD_YET ? []', 'false ? []', noNumber],
  ['the form of the sign-in', 'watch: /^[0-9a-f]{32}\\.access$/', 'watch: /./', form], ['no second COMPANY', "...(card.watch ? ['WATCH_ID', 'COMPANY', 'VERSION'] : []), ", '', hiding], ['taken names', ", 'company-desk', 'company-core']", ']', names],
].forEach(([name, from, to, check], i) => test(`guard + office is needed: ${name}`, async () => {
  const source = readFileSync(join(ROOT, GUARD), 'utf8'), copy = join(tmp, `broken-${i}`);
  assert.equal(source.split(from).length, 2, 'the original text must be there exactly once');
  mkdirSync(join(copy, 'core/security'), { recursive: true }); cpSync(join(ROOT, STARTER), join(copy, STARTER), { recursive: true });
  writeFileSync(join(copy, GUARD), source.replace(from, () => to));
  const broken = await import(pathToFileURL(join(copy, GUARD)).href);
  assert.throws(() => check(broken), (e) => ['AssertionError', 'TypeError'].includes(e.name));
}));
