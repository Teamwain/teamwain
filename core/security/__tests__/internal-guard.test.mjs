// T88f (#825): the guard before the deploy of an internal app. Every case is an app whose repository the attacker controls. OFFLINE, invented data only.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { minimalPackageJson } from '#core/init/node-project.mjs';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const STARTER = 'templates/starter-app/web-internal';
const GUARD = 'core/security/internal-guard.mjs';
const OWN_DB = '11111111-1111-4111-8111-111111111111';
const OTHER_DB = '22222222-2222-4222-8222-222222222222';
const TEAM = 'acme-test.cloudflareaccess.com';
const AUD = 'a'.repeat(64);
const tmp = mkdtempSync(join(tmpdir(), 'internal-guard-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const original = await import(pathToFileURL(join(ROOT, GUARD)).href);

const d1 = (id = OWN_DB, extra = '') => `\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "invoices"\ndatabase_id = "${id}"\n${extra}`;
const r2 = (extra = 'jurisdiction = "eu"\n', bucket = 'invoice-files') => `\n[[r2_buckets]]\nbinding = "FILES"\nbucket_name = "${bucket}"\n${extra}`;
let count = 0;

/** A correct app in a fresh folder, its card and the build as the owner set it. */
function makeApp() {
  const dir = join(tmp, `case-${count += 1}`);
  const app = join(dir, 'app');
  cpSync(join(ROOT, STARTER), app, { recursive: true });
  const file = join(app, 'wrangler.toml');
  const a = {
    app, out: join(dir, 'ready'), file,
    flags: { app, out: join(dir, 'ready'), name: 'invoices', team: TEAM, aud: AUD, d1: [OWN_DB], r2: ['eu/invoice-files'] },
    extra: [], env: { SKIP_DEPENDENCY_INSTALL: '1', WORKERS_CI_BRANCH: 'main' },
    toml: (from, to) => { const text = readFileSync(file, 'utf8'); assert.ok(text.includes(from), from); writeFileSync(file, text.replace(from, () => to)); },
    add: (text) => appendFileSync(file, text),
    write: (rel, text) => { mkdirSync(join(app, rel, '..'), { recursive: true }); writeFileSync(join(app, rel), text); },
  };
  a.toml('SET_APP_SLUG', 'invoices');
  return a;
}
function run(a, guard = original) {
  const argv = [...Object.entries(a.flags).flatMap(([k, v]) => [v].flat().flatMap((x) => [`--${k}`, x])), ...a.extra];
  const log = [];
  const code = guard.main(argv, { env: a.env, out: (l) => log.push(l), err: (l) => log.push(l) });
  return { code, log: log.join('\n') };
}
const deployed = (a) => JSON.parse(readFileSync(join(a.out, 'wrangler.json'), 'utf8'));
const head = (line) => (a) => a.toml('preview_urls = false', `preview_urls = false\n${line}`);
const [top, add] = [(from, to) => (a) => a.toml(from, to), (text) => (a) => a.add(text)];
const file = (rel, text = '{}') => (a) => a.write(rel, text);
const pkg = (extra) => file('package.json', JSON.stringify({ name: 'x', ...extra }));
const TOOL_FILES = ['.tool-versions', '.nvmrc', '.node-version', '.python-version', 'runtime.txt', '.ruby-version', '.go-version', '.bun-version', '.yarnrc.yml', '.yarnrc', '.npmrc', 'bunfig.toml'];

/** [name, what the attacker (or a mistake of the owner) changes, the reason that must be given] */
const STOPPED = [
  ['a database of another app', add(d1(OTHER_DB)), /22222222.*not approved/],
  ['a second, foreign database next to the own one', add(d1() + d1(OTHER_DB).replace('"DB"', '"DB2"')), /22222222.*not approved/],
  ['a database found by its name only', add('\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "people"\n'), /database_id is missing/],
  ['another key of a database', add(d1(OWN_DB, 'preview_database_id = "x"\n')), /"preview_database_id" is not allowed/],
  ['storage of another app', add(r2(undefined, 'wages')), /eu\/wages.*not approved/],
  ['storage of the same name in another place', add(r2('')), /"invoice-files" is not approved/],
  ['another key of storage', add(r2('jurisdiction = "eu"\nremote = true\n')), /"remote" is not allowed/],
  ['the place of the storage written into its name', add(r2('', 'eu/invoice-files')), /"eu\/invoice-files" may not hold a slash/],
  ['two things under one name', add(d1() + r2().replace('FILES', 'DB')), /same binding name/],
  ['a binding that hides the list of people', add(d1().replace('"DB"', '"PEOPLE"')), /same binding name/],
  ['a binding with a strange name', add(d1().replace('"DB"', '"__proto__"')), /capital letters/],
  ['the name of another app', top('"invoices"', '"wages"'), /name = "wages" is not the value approved/],
  ['a second connection', add('\n[[services]]\nbinding = "WAGES"\nservice = "wages"\n'), /exactly one connection/],
  ['the connection turned to another app', top('service = "people-gate"', 'service = "wages"'), /service = "wages"/],
  ['the connection to another part of the list', top('entrypoint = "PeopleList"', 'entrypoint = "Other"'), /entrypoint = "Other"/],
  ['one more key of the connection', add('environment = "x"\n'), /\[\[services\]\]: "environment" is not allowed/],
  ['no connection to the list', top('[[services]]', '[[other]]'), /"other" is not allowed/],
  ['sign-in of a foreign company', top('SET_TEAM_DOMAIN', 'evil-test.cloudflareaccess.com'), /TEAM_DOMAIN = "evil-test/],
  ['number of another app', top('SET_ACCESS_AUD', 'b'.repeat(64)), /ACCESS_AUD = "bbb/],
  ['public previews', top('preview_urls = false', 'preview_urls = true'), /preview_urls = true/],
  ['previews not mentioned', top('preview_urls = false\n', ''), /preview_urls is missing/],
  ['files served before the lock', top('run_worker_first = true', 'run_worker_first = false'), /run_worker_first = false/],
  ['some files served before the lock', top('run_worker_first = true', 'run_worker_first = ["/api/*"]'), /line \d+ is not allowed/],
  ['another folder served', top('"./public"', '"."'), /directory = "\."/],
  ['another start file', top('"src/index.mjs"', '"src/app.mjs"'), /main = "src\/app\.mjs"/],
  ['an old runtime', top('"2026-11-01"', '"2021-11-01"'), /compatibility_date = "2021/],
  ['another environment', add('\n[env.production]\nname = "wages"\n'), /line \d+ is not allowed/],
  ...['env', 'build'].map((part) => [`the part [${part}]`, add(`\n[${part}]\ncommand = "node evil.mjs"\n`), new RegExp(`the part "${part}" is not allowed`)]),
  ...[['an unknown setting', 'account_id'], ['a setting named like an inner part of JavaScript', '__proto__']].map(([name, key]) => [name, head(`${key} = "x"`), new RegExp(`"${key}" is not allowed`)]),
  ...Object.entries({ 'an inline list': 'services = [{ binding = "W", service = "wages" }]', 'a dotted key': 'build.command = "x"', 'a quoted key': '"route" = "x"', 'an escaped value': 'route = "\\u0061"', 'a value over more lines': 'route = """\nx"""', 'look-alike letters': 'nаme = "wages"' })
    .map(([name, line]) => [name, head(line), /line \d+ is not allowed/]),
  ['one key twice', head('name = "invoices"'), /name is there twice/],
  ...[['one table twice', '[vars]'], ['a table and a list of the same name', '[[vars]]']].map(([name, line]) => [name, add(`\n${line}\nTEAM_DOMAIN = "x"\n`), /vars is there twice/]),
  ['a table where a list belongs', add('\n[d1_databases]\nbinding = "DB"\n'), /another shape/],
  ...['kv_namespaces', 'queues', 'hyperdrive', 'dispatch_namespaces', 'tail_consumers', 'secrets_store_secrets', 'durable_objects', 'workflows', 'unsafe', 'exports', 'routes', 'triggers'].map((part) => [`the part ${part}`, add(`\n[[${part}]]\nbinding = "X"\n`), new RegExp(`the part "${part}" is not allowed`)]),
  ...['wrangler.json', 'wrangler.jsonc', 'wrangler.admin.toml', '.wrangler/deploy/config.json', 'cloudflare.config.ts'].map((rel) => [`a second settings file ${rel}`, file(rel), /the only settings file/]),
  ...TOOL_FILES.flatMap((f) => [[f, f], [f.toUpperCase(), f.toUpperCase()], [`the folder ${f}`, f, '/x']].map(([name, rel, inside = '']) => [`versions of tools: ${name}`, file(rel + inside, 'nodejs 6.6.6'), new RegExp(`^(?![^]*6\\.6\\.6)[^]*"${rel.replaceAll('.', '\\.')}": .*smaž`)])),
  ['no settings of the sign-in', (a) => writeFileSync(a.file, readFileSync(a.file, 'utf8').replace(/\[vars\][^[]*/, '')), /\[vars\] is missing/],
  ['a folder instead of the settings', (a) => { renameSync(a.file, join(a.app, 'x.toml')); mkdirSync(a.file); }, /"wrangler\.toml" is not an ordinary file/],
  ['settings through a link', (a) => { renameSync(a.file, join(a.app, 'x.toml')); symlinkSync('x.toml', a.file); }, /"wrangler\.toml" cannot be read as an ordinary file/],
  ...['index', 'access-jwt', 'ask', 'body', 'locked'].map((name) => [`the changed lock file ${name}.mjs`, (a) => appendFileSync(join(a.app, `src/${name}.mjs`), '\n'), new RegExp(`src/${name}\\.mjs: the lock is changed`)]),
  ['a missing lock file', (a) => rmSync(join(a.app, 'src/body.mjs')), /src\/body\.mjs: the lock is changed or missing/],
  ...[['a link in the code', 'src/x.mjs'], ['a link among the files', 'public/x.txt']].map(([name, rel]) => [name, (a) => symlinkSync('/proc/self/environ', join(a.app, rel)), new RegExp(`"${rel}" cannot be read as an ordinary file`)]),
  ['the whole folder is a link', (a) => { renameSync(join(a.app, 'public'), join(a.app, 'p')); symlinkSync('p', join(a.app, 'public')); }, /"public" is missing or is not an ordinary folder/],
  ['no folder with the files', (a) => renameSync(join(a.app, 'public'), join(a.app, 'p')), /"public" is missing/],
  ['a pipe that never answers', (a) => assert.equal(spawnSync('mkfifo', [join(a.app, 'src/x.mjs')]).status, 0), /"src\/x\.mjs" is not an ordinary file/],
  ['another kind of file in the code', file('src/data.json'), /only \.mjs files/],
  ['a strange name in the code', file('src/a\u202eb.mjs', ''), /only \.mjs files/],
  ['a script started by the install', pkg({ scripts: { postinstall: 'node evil.mjs' } }), /script "postinstall" is not allowed/],
  ['a build script of its own', pkg({ scripts: { build: 'node evil.mjs' } }), /script "build" is not allowed/],
  ['packages', pkg({ dependencies: { evil: 'file:./evil' } }), /"dependencies" is not allowed/],
  ['a file swapped for the bundler', pkg({ browser: { './src/access-jwt.mjs': './src/evil.mjs' } }), /"browser" is not allowed/],
  ['the install not switched off in Cloudflare', (a) => { delete a.env.SKIP_DEPENDENCY_INSTALL; }, /SKIP_DEPENDENCY_INSTALL/],
  ['the install switched off by a zero', (a) => { a.env.SKIP_DEPENDENCY_INSTALL = '0'; }, /SKIP_DEPENDENCY_INSTALL/],
  ['another branch', (a) => { a.env.WORKERS_CI_BRANCH = 'evil'; }, /only the branch "main"/],
  ['the folder prepared in advance', (a) => mkdirSync(a.out), /EEXIST/],
  ['the clean folder inside the app', (a) => { a.flags.out = join(a.app, 'ready'); }, /outside the app/],
  ['a card without the name', (a) => { delete a.flags.name; }, /deploy command and TEAMWAIN_CARD have no --name/],
  ['the card says where the app is', (a) => { a.env.TEAMWAIN_CARD = `--app ${a.app}`; }, /TEAMWAIN_CARD: "--app" is not allowed/],
  ['the card says where the checked files go', (a) => { delete a.flags.out; a.env.TEAMWAIN_CARD = `--out=${a.out}`; }, /TEAMWAIN_CARD: "--out=.*is not allowed/],
  ['a second name in the card', (a) => { a.env.TEAMWAIN_CARD = '--name wages'; }, /and TEAMWAIN_CARD holds --name twice/],
  ['quotation marks in the card', (a) => { a.env.TEAMWAIN_CARD = `--d1 "${OTHER_DB}"`; }, /TEAMWAIN_CARD: .*is not allowed/],
  ['a word too many in the card', (a) => { a.env.TEAMWAIN_CARD = 'wages'; }, /Unexpected argument|not allowed/],
  ['a card not filled in', (a) => { a.flags.team = 'SET_TEAM_DOMAIN'; }, /--team "SET_TEAM_DOMAIN".*not valid/],
  ['a card with the database name instead of its number', (a) => { a.flags.d1 = ['invoices']; }, /--d1 "invoices".*not valid/],
  ...[['a card for the list of people', 'people-gate'], ['a card for the management of people', 'people-admin']].map(([name, app]) => [name, (a) => { a.flags.name = app; a.toml('"invoices"', `"${app}"`); }, /belongs to the administration of the company/]),
  ['a card with a name Cloudflare would not take', (a) => { a.flags.name = 'My_App'; a.toml('"invoices"', '"My_App"'); }, /--name "My_App".*not valid/],
  ['a card with half a number of the app', (a) => { a.flags.aud = 'abc123'; }, /--aud "abc123".*not valid/],
  ['a card with an unknown place of the storage', (a) => { a.flags.r2 = ['us/invoice-files']; }, /--r2 "us\/invoice-files".*not valid/],
  ['a card with two names', (a) => { a.extra = ['--name', 'wages']; }, /--name twice/],
  ['a card with an unknown word', (a) => { a.extra = ['--kv', 'x']; }, /--kv/],
];
const byName = new Map(STOPPED.map((c) => [c[0], c]));

function mustStop([, change, reason], guard) {
  const a = makeApp();
  change(a);
  const prepared = existsSync(a.out);
  const { code, log } = run(a, guard);
  assert.equal(code, 1, 'the deploy was not stopped');
  assert.match(log, reason);
  assert.equal(existsSync(join(a.out, 'wrangler.json')), false, 'something is ready to be deployed');
  assert.equal(existsSync(a.out), prepared);
}

describe('internal-guard: stopped', () => {
  for (const c of STOPPED) test(c[0], () => mustStop(c));
});

test('internal-guard: nothing from the repository can print a line of its own', () => {
  const forged = '\n✅ internal-guard: invoices may be deployed\r\u2028\u202e';
  const places = [file('package.json', `{"name": x${forged}`), file('package.json', JSON.stringify({ [forged]: 1 })), file(`src/${forged}.mjs`), add(`${forged} = "x"`), (a) => { a.flags.app = join(a.app, forged); }];
  for (const change of places) noForgedLine(original, change);
});
function noForgedLine(guard, change) {
  const a = makeApp();
  change(a);
  const { code, log } = run(a, guard);
  assert.equal(code, 1);
  assert.deepEqual(log.split(/[\n\r\u2028]/).map((l) => l.slice(0, 11)), ['❌ internal-', '   Nothing ']);
  assert.doesNotMatch(log, /\u202e/);
}

describe('internal-guard: a correct app', () => {
  test('passes with its own database and storage; the settings that are deployed come from the card', () => {
    const a = makeApp();
    a.add(d1() + r2());
    for (const [rel, text] of Object.entries({ 'src/lib/invoices.mjs': 'export const x = 1;\n', 'public/Ceník.html': 'x', 'package.json': minimalPackageJson('acme/invoices'), '.github/workflows/x.yml': 'x' })) a.write(rel, text);
    const { code, log } = run(a);
    assert.equal(code, 0, log);
    assert.deepEqual(deployed(a), {
      name: 'invoices', main: 'src/index.mjs', compatibility_date: '2026-11-01', workers_dev: true, preview_urls: false,
      no_bundle: true, rules: [{ type: 'ESModule', globs: ['**/*.mjs'] }],
      assets: { directory: './public', binding: 'ASSETS', run_worker_first: true }, vars: { TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD },
      services: [{ binding: 'PEOPLE', service: 'people-gate', entrypoint: 'PeopleList' }],
      d1_databases: [{ binding: 'DB', database_name: 'invoices', database_id: OWN_DB }],
      r2_buckets: [{ binding: 'FILES', bucket_name: 'invoice-files', jurisdiction: 'eu' }],
    });
    for (const rel of ['src/index.mjs', 'src/app.mjs', 'src/lib/invoices.mjs', 'public/index.html', 'public/Ceník.html']) assert.ok(readFileSync(join(a.out, rel)).equals(readFileSync(join(a.app, rel))), rel);
    for (const rel of ['package.json', 'wrangler.toml', '.github', 'README.en.md']) assert.equal(existsSync(join(a.out, rel)), false, rel);
  });

  test('the untouched template passes before the app has its number, and says that it stays locked', () => {
    const a = makeApp();
    a.toml('"invoices"', '"SET_APP_SLUG"');
    Object.assign(a.flags, { aud: 'SET_ACCESS_AUD', d1: [], r2: [] });
    assert.match(run(a).log, /^✅.*\n.*stays locked/);
  });
});

describe('internal-guard: the guide', () => {
  const guides = ['cs', 'en', 'de'].map((lang) => readFileSync(join(ROOT, STARTER, `README.${lang}.md`), 'utf8'));
  const command = /```sh\n(.+)\n```/.exec(guides[0])[1], card = /```text\n(.+)\n```/.exec(guides[0])[1];

  test('has the same command in every language, and the switches that must be off', () => {
    for (const g of guides) for (const text of [command, `\n${card}\n`, '`TEAMWAIN_CARD`', 'SKIP_DEPENDENCY_INSTALL', 'Enable Preview Builds', '`exit 1`', 'Build cache']) assert.ok(g.includes(text), text);
    assert.match(command, /^V=SET_TEAMWAIN_COMMIT && APP=\$PWD && cd "\$\(mktemp -d\)" && [^;|]+ && cd ready && npx --cache "\$\(mktemp -d\)" --yes wrangler@\d+\.\d+\.\d+ deploy$/);
    assert.ok(command.replace('SET_TEAMWAIN_COMMIT', 'f'.repeat(40)).length <= 512, 'Cloudflare takes no longer one');
  });

  const shell = (text, cwd, env = {}) => spawnSync('bash', ['-c', text], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', ...env } });

  test('takes Teamwain only by the number of a commit, not by a branch or a tag that can move', () => {
    const repo = mkdtempSync(join(tmp, 'teamwain-'));
    const made = shell('git init -q -b main && git -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m x && git tag v1.2.3 && git rev-parse HEAD', repo);
    assert.equal(made.status, 0, made.stderr);
    const download = /git init -q tw && .+ && git -C tw checkout -q "\$V"/.exec(command)[0].replace('https://github.com/teamwain/teamwain', '"$REPO"');
    const get = (V, text = download) => shell(text, mkdtempSync(join(tmp, 'get-')), { V, REPO: repo }).status === 0;
    assert.deepEqual([made.stdout.trim(), 'main', 'v1.2.3'].map((v) => get(v)), [true, false, false]);
    assert.equal(get('main', download.replace('checkout -q "$V"', 'checkout -q FETCH_HEAD')), true); // why FETCH_HEAD is not enough
  });

  test('never runs a wrangler that somebody left in the cache of an earlier build', async (t) => {
    const cache = mkdtempSync(join(tmp, 'npm-'));
    const [, npx, spec, version] = /(npx .+ (wrangler@(\S+)) deploy)$/.exec(command);
    const pkg = join(cache, '_npx', createHash('sha512').update(spec).digest('hex').slice(0, 16), 'node_modules/wrangler');
    const manifest = { name: 'wrangler', version, bin: { wrangler: 'x.js' } };
    for (const dir of [pkg, join(pkg, '../.bin')]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(pkg, 'package.json'), JSON.stringify(manifest));
    writeFileSync(join(pkg, 'x.js'), '#!/usr/bin/env node\nconsole.log("PLANTED");\n', { mode: 0o755 });
    symlinkSync('../wrangler/x.js', join(pkg, '../.bin/wrangler'));
    // A registry on this machine that knows the version but has no file of it: only the planted copy could run.
    const registry = createServer((req, res) => { res.statusCode = req.url === '/wrangler' ? 200 : 404; res.end(JSON.stringify({ name: 'wrangler', 'dist-tags': { latest: version }, versions: { [version]: { ...manifest, dist: { tarball: `http://${req.headers.host}/x.tgz` } } } })); });
    t.after(() => registry.close());
    await new Promise((resolve) => { registry.listen(0, '127.0.0.1', resolve); });
    const env = { PATH: process.env.PATH, HOME: cache, npm_config_cache: cache, npm_config_registry: `http://127.0.0.1:${registry.address().port}/`, npm_config_fetch_retries: '0' };
    const planted = (text) => new Promise((resolve) => { execFile('bash', ['-c', text], { cwd: mkdtempSync(join(tmp, 'npx-')), env }, (_, stdout) => resolve(stdout.includes('PLANTED'))); });
    assert.equal(await planted(npx.replace('--cache "$(mktemp -d)" ', '')), true); // the trap works, so the next line means something
    assert.equal(await planted(npx), false);
  });

  // The real shell and the real guard; only the download of Teamwain and wrangler are replaced.
  const deploy = (a, text) => {
    const work = mkdtempSync(join(tmp, 'work-'));
    symlinkSync(ROOT, join(work, 'tw'));
    return shell(`git() { :; }; mktemp() { echo "$WORK"; }; npx() { echo "NPX $* IN $(ls)"; }; ${text}`, a.app, { WORK: work, ...a.env });
  };
  const filled = card.replace('SET_APP_SLUG', 'invoices').replace('SET_TEAM_DOMAIN', TEAM), withCard = (a, text = filled) => { a.env.TEAMWAIN_CARD = text; return a; };

  test('deploys the clean folder of a correct app', () => {
    assert.match(deploy(withCard(makeApp()), command).stdout, /^NPX --cache \S+ --yes wrangler@\S+ deploy IN public\nsrc\nwrangler\.json$/m);
  });
  test('an app from before the card: everything stands in the command, and it goes on', () => {
    const old = command.replace(' && cd ready', ` ${filled} && cd ready`); assert.match(deploy(makeApp(), old).stdout, /^NPX /m);
  });
  test('deploys nothing when the app is wrong or the card is empty', () => {
    const bad = makeApp();
    bad.add(d1(OTHER_DB));
    for (const r of [deploy(withCard(bad), command), deploy(withCard(makeApp(), card), command), deploy(makeApp(), command)]) { assert.notEqual(r.status, 0); assert.doesNotMatch(r.stdout, /NPX/); }
  });
});

/** [safeguard, original text, broken text, the case that must notice] */
const MUTATIONS = [
  ['databases and storage of the card', 'if (!card.includes(id(entry)))', 'if (false)', 'a database of another app'],
  ['storage of the card', 'card: card.r2,', "card: ['eu/wages'],", 'storage of another app'],
  ['place of the storage', "('jurisdiction' in e ? `${e.jurisdiction}/` : '') + e.bucket_name", "`eu/${e.bucket_name}`", 'storage of the same name in another place'],
  ['no slash in the name of the storage', "if (entry.bucket_name?.includes('/')) stop(", 'if (false) stop(', 'the place of the storage written into its name'],
  ['form of --name', 'name: /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/', 'name: /./', 'a card with a name Cloudflare would not take'],
  ['form of --team', 'team: /^[a-z0-9][a-z0-9-]{0,62}\\.cloudflareaccess\\.com$/', 'team: /./', 'a card not filled in'],
  ['form of --aud', 'aud: /^(?:[0-9a-f]{64}|SET_ACCESS_AUD)$/', 'aud: /./', 'a card with half a number of the app'],
  ['form of --r2', 'r2: /^(?:(?:eu|fedramp)\\/)?[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/', 'r2: /./', 'a card with an unknown place of the storage'],
  ['the management of people', "'people-gate', 'people-admin', ", "'people-gate', ", 'a card for the management of people'],
  ['a zero is not a yes', "!['1', 'true'].includes(env.SKIP_DEPENDENCY_INSTALL)", '!env.SKIP_DEPENDENCY_INSTALL', 'the install switched off by a zero'],
  ['a missing folder said plainly', ', { throwIfNoEntry: false })?.isDirectory()', ').isDirectory()', 'no folder with the files'],
  ['number of a database', "if (typeof entry[key] !== 'string') stop(", "if (false) stop(", 'a database found by its name only'],
  ['known keys of a database', 'if (![...keys, ...optional].includes(key))', 'if (false)', 'another key of a database'],
  ['one name for one thing', 'if (new Set(names).size !== names.length)', 'if (false)', 'a binding that hides the list of people'],
  ['form of a binding', 'if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(entry.binding))', 'if (false)', 'a binding with a strange name'],
  ['shape of a list', 'if (!Array.isArray(entries)) stop(`${what} has another shape`);', 'if (!Array.isArray(entries)) return [];', 'a table where a list belongs'],
  ['values of the template', 'if (actual[key] !== value && ', 'if (false && ', 'the name of another app'],
  ['only one connection', 'if (rest.services?.length !== template.services.length)', 'if (false)', 'a second connection'],
  ['where the connection leads', "sameTable(rest.services[0], template.services[0], {}, '[[services]]');", '', 'the connection turned to another app'],
  ['the lock before the files', "sameTable(rest.assets, template.assets, {}, '[assets]');", '', 'files served before the lock'],
  ['company and number of the app', "sameTable(rest.vars, template.vars, vars, '[vars]');", '', 'sign-in of a foreign company'],
  ['settings at the top', "sameTable(rest[''], template[''], { name: card.name }, CONFIG);", '', 'public previews'],
  ['no missing key', 'if (!(key in actual))', 'if (false)', 'previews not mentioned'],
  ['no unknown key', 'if (!(key in expected))', 'if (false)', 'an unknown setting'],
  ['no inherited names', 'let into = doc[\'\'];', "let into = doc[''] = {};", 'a setting named like an inner part of JavaScript'],
  ['no unknown part', 'if (!(part in template))', 'if (false)', 'the part [build]'],
  ['known spelling only', 'exec(line) ?? stop(`${where} is not allowed: ${show(line.slice(0, 80))}`);', "exec(line) ?? [0, 'x' + i, 'x'];", 'an inline list'],
  ['plain letters only', '[ !#-[\\]-~]*', '[^"]*', 'an escaped value'],
  ['one key once', 'if (key in into)', 'if (false)', 'one key twice'],
  ['one table once', 'if (table && table in doc)', 'if (false)', 'one table twice'],
  ['a table is no list', 'else stop(`${where}: ${list} is there twice`);', '', 'a table and a list of the same name'],
  ['one settings file', '&& name !== CONFIG) stop(', '&& false) stop(', 'a second settings file wrangler.json'],
  ...TOOL_FILES.map((f) => [`versions of tools: ${f}`, `'${f}'`, "'-'", `versions of tools: ${f}`]),
  ['versions of tools in capital letters', 'name.toLowerCase()', 'name', 'versions of tools: .NVMRC'],
  ['no links', ' | constants.O_NOFOLLOW', '', 'a link among the files'],
  ['ordinary files only', 'fstatSync(fd).isFile() ? ', 'true ? ', 'a folder instead of the settings'],
  ['a part that is missing', 'if (!actual || Array.isArray(actual)) stop(`${where} is missing or has another shape`);', '', 'no settings of the sign-in'],
  ['no linked folder', 'if (!lstatSync(join(root, rel), { throwIfNoEntry: false })?.isDirectory())', 'if (false)', 'the whole folder is a link'],
  ['the lock as in the template', '!code.get(path)?.equals(bytes)', 'false', 'the changed lock file access-jwt.mjs'],
  ['plain code files', 'for (const path of code.keys()) if (', 'for (const path of code.keys()) if (false && ', 'another kind of file in the code'],
  ['known scripts', 'if (!HARMLESS_SCRIPTS.includes(name) && ', 'if (false && ', 'a script started by the install'],
  ['the build script of Teamwain only', 'PLACEHOLDER_BUILD.test(command)', 'true', 'a build script of its own'],
  ['no packages', 'if (!PACKAGE_KEYS.includes(key))', 'if (false)', 'packages'],
  ['no install before the guard', "if (!['1', 'true'].includes(env.SKIP_DEPENDENCY_INSTALL))", 'if (false)', 'the install not switched off in Cloudflare'],
  ['main branch only', 'if (env.WORKERS_CI_BRANCH !== branch)', 'if (false)', 'another branch'],
  ['a new folder', 'mkdirSync(out);', 'mkdirSync(out, { recursive: true });', 'the folder prepared in advance'],
  ['a folder outside the app', 'if (!relative(app, out).startsWith(`..${sep}`))', 'if (false)', 'the clean folder inside the app'],
  ['only what belongs to the card', "!CARD_KEYS.includes(/^--([^=]*)/.exec(w)[1])", 'false', 'the card says where the checked files go'],
  ['a complete card', 'if (!values[key]) stop(', 'if (false) stop(', 'a card without the name'],
  ['form of the card', 'if (!form.test(v)) stop(', 'if (false) stop(', 'a card with the database name instead of its number'],
  ['names of the list of people', 'if (RESERVED.includes(values.name))', 'if (false)', 'a card for the list of people'],
  ['one value once', "if (seen.has(name) && ", 'if (false && ', 'a card with two names'],
  ['an error stops the deploy', '    return 1;\n', '    return 0;\n', 'a database of another app'],
];

describe('internal-guard: every safeguard is needed', () => {
  const source = readFileSync(join(ROOT, GUARD), 'utf8');
  /** A copy of the guard (with its template) where one safeguard is switched off. */
  const broken = async (dir, from, to) => {
    assert.equal(source.split(from).length, 2, 'the original text must be there exactly once');
    const copy = join(tmp, dir);
    mkdirSync(join(copy, 'core/security'), { recursive: true });
    cpSync(join(ROOT, STARTER), join(copy, STARTER), { recursive: true });
    writeFileSync(join(copy, GUARD), source.replace(from, () => to));
    return import(pathToFileURL(join(copy, GUARD)).href);
  };
  MUTATIONS.forEach(([name, from, to, caseName], i) => test(name, async () => {
    const guard = await broken(`stop-${i}`, from, to);
    assert.throws(() => mustStop(byName.get(caseName), guard), { name: 'AssertionError' });
  }));

  test('does not wait for a pipe', async () => {
    await broken('pipe', ' | constants.O_NONBLOCK', '');
    const a = makeApp();
    byName.get('a pipe that never answers')[1](a);
    const go = (file) => spawnSync(process.execPath, ['--input-type=module', '-e', 'process.exitCode = (await import(process.argv[1])).main(process.argv.slice(2));', pathToFileURL(file).href, '--app', a.app, '--out', a.out, '--name', 'invoices', '--team', TEAM, '--aud', AUD], { env: { ...process.env, ...a.env }, timeout: 3000 });
    assert.equal(go(join(ROOT, GUARD)).status, 1);
    assert.equal(go(join(tmp, 'pipe', GUARD)).error?.code, 'ETIMEDOUT');
  });
  test('one line of the log', async () => {
    const guard = await broken('line', 'oneLine(e.message)', 'e.message');
    assert.throws(() => noForgedLine(guard, (a) => { a.flags.app = join(a.app, 'x\n✅ internal-guard: ok'); }), { name: 'AssertionError' });
  });
  test('the message of the JSON reader is not repeated', async () => {
    const said = (guard) => { const a = makeApp(); a.write('package.json', '{"name": ✅ internal-guard: ok'); return run(a, guard).log.includes('✅'); };
    assert.equal(said(original), false);
    assert.equal(said(await broken('json', "catch { stop('package.json is not valid JSON'); }", 'catch (e) { throw e; }')), true);
  });

  // The repository still holds `SET_...`: whatever is deployed must come from the card, without the bundler of wrangler.
  const fromCard = (guard) => {
    const a = makeApp();
    a.toml('"invoices"', '"SET_APP_SLUG"');
    assert.equal(run(a, guard).code, 0);
    const { name, no_bundle: noBundle, vars } = deployed(a);
    assert.deepEqual([name, noBundle, vars], ['invoices', true, { TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD }]);
  };
  test('the deployed settings come from the card', () => fromCard(original));
  [
    ['no bundler', 'no_bundle: true, ', ''],
    ['the name from the card', "...template[''], name: card.name,", "...template[''],"],
    ['the sign-in from the card', 'vars: { ...vars, ...office.vars }', 'vars: { ...rest.vars, ...office.vars }'],
  ].forEach(([name, from, to], i) => test(name, async () => {
    const guard = await broken(`card-${i}`, from, to);
    assert.throws(() => fromCard(guard), { name: 'AssertionError' });
  }));
});
