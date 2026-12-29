// core/office/setup.mjs - T103j (#1203): the whole office of a company in its own Cloudflare account, in one go: list of people, administration, desk, watcher, copies of data. It may be run again (a new version of Teamwain, something missing): what is there stays.
// Order matters: a Worker gets its lock before its code, and the code itself stays locked until it knows the number of its lock.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bucket, COPY_DAYS, database, DATABASE, emptyWorker, ensurer, key, lock, machine, NAMES, newSecret, noAddressLock, policy, signIns, Stop, worker, WORKERS } from './parts.mjs';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url)), OFFICE = 'templates/starter-app/web-internal-people', GUIDE = 'templates/starter-app/web-internal/README.en.md';
export const EMAIL = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
/** The one place with the version of wrangler and the deploy command of an app: the guide of the app. */
const inGuide = (kind) => new RegExp(`\`\`\`${kind}\\n(.+)\\n\`\`\``).exec(readFileSync(join(ROOT, GUIDE), 'utf8'))[1];
export const deployLine = () => inGuide('sh');
/** What stands in the build variable beside it. */
export const cardText = () => inGuide('text');
/** What the four parts are built from; the office reads workbooks with the same code as the rest of Teamwain. */
export const COPIED = Object.freeze([OFFICE, 'brand', 'core', 'package.json']);
const NO_STORAGE = 10042; // "Please enable R2 through the Cloudflare Dashboard."
const wranglerVersion = () => /wrangler@(\d+\.\d+\.\d+)/.exec(deployLine())[1];

/** The settings files of the four parts with the values of the company. A `SET_...` that nobody filled in stops everything. */
export function configs(values, { mail = '', copies = true } = {}) {
  return Object.fromEntries(Object.keys(WORKERS).map((part) => {
    const text = readFileSync(join(ROOT, OFFICE, `wrangler.${part}.toml`), 'utf8').replace(/"(SET_[A-Z0-9_]+)"/g, (_, word) => {
      const v = values[word];
      if (typeof v !== 'string' || !/^[A-Za-z0-9._%+@:/-]*$/.test(v)) throw new Stop('notFilled', { word });
      return `"${v}"`;
    });
    const kept = copies ? text : text.replace(/\n\[\[r2_buckets\]\]\n(?:[^\n[]+\n)+/g, '\n');
    return [part, part === 'core' && mail ? `${kept}\n[[send_email]]\nname = "MAIL"\n` : kept];
  }));
}

/** Puts out the parts with wrangler from a clean copy; the key goes only into its environment. */
function deployer({ dir, cf, token, run }) {
  const env = { PATH: process.env.PATH, HOME: dir, CI: '1', CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: cf.account, WRANGLER_SEND_METRICS: 'false', ...Object.fromEntries(['HTTPS_PROXY', 'https_proxy', 'NODE_EXTRA_CA_CERTS', 'NO_PROXY'].filter((k) => process.env[k]).map((k) => [k, process.env[k]])) };
  const cwd = join(dir, OFFICE), wrangler = async (...args) => { const r = await run('npx', ['--yes', `wrangler@${wranglerVersion()}`, ...args], { cwd, env }); if (r.code !== 0) throw new Stop('wrangler', { step: args.slice(0, 3).join(' '), log: String(r.log ?? '').replaceAll(token, '…').split('\n').slice(-15).join('\n') }); };
  return {
    prepare: (texts) => { for (const [part, text] of Object.entries(texts)) writeFileSync(join(cwd, `wrangler.${part}.toml`), text); },
    tables: () => wrangler('d1', 'migrations', 'apply', 'people', '--remote', '-c', 'wrangler.gate.toml'),
    deploy: (part) => wrangler('deploy', '-c', `wrangler.${part}.toml`),
  };
}

const secretsOf = async (cf, name) => (await cf.call('GET', `/workers/scripts/${name}/secrets`)).map((s) => s.name);
const putSecret = (cf, name, secret, text) => cf.call('PUT', `/workers/scripts/${name}/secrets`, { name: secret, text, type: 'secret_text' });

/** The keys of the account the core gets: the name of its secret, the name at Cloudflare and the one thing it can do. */
const CORE_KEYS = [['CF_APPS', NAMES.apps, 'Workers Scripts Write'], ['CF_DATA', NAMES.data, 'D1 Write']]; // the first sees when an app changed and may put the previous version back
/** The plan names them too: they stay in the account. A core without code has no secrets yet. */
async function planKeys(cf, { core, renew, log }) {
  const has = core ? await secretsOf(cf, WORKERS.core).catch((e) => { if (e.status === 404) return []; throw e; }) : [];
  for (const [secret, name, right] of CORE_KEYS) if (renew || !has.includes(secret)) log('would', { what: `API token "${name}" (${right})` });
}

/** The keys of the core. Each one can do one thing only; what is already there is kept, `renew` makes all of them new. */
async function secrets(cf, { db, watch, renew, log, keysChanged }) {
  const [core, admin] = [await secretsOf(cf, WORKERS.core), await secretsOf(cf, WORKERS.admin)], missing = (n) => renew || !core.includes(n), put = (n) => (value) => putSecret(cf, WORKERS.core, n, value);
  // The secret belongs to one sign-in of the watcher. Which one it is, is written down only once the secret is stored: a run that made a new sign-in and stopped would otherwise end well and leave the watcher blind.
  const known = (await cf.sql(db, "SELECT value FROM settings WHERE key = 'watch_token'"))[0]?.value;
  if (watch.secret || missing('WATCH_SECRET') || known !== JSON.stringify(watch.token)) {
    await cf.sql(db, "DELETE FROM settings WHERE key = 'watch_token'"); // from here until the end the old secret is on its way out: a run that stops in between is finished by the next one
    await put('WATCH_SECRET')(watch.secret ?? await newSecret(cf, watch.token));
    await cf.sql(db, "INSERT INTO settings (key, value, at, actor) VALUES ('watch_token', ?1, ?2, 'setup') ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at", [JSON.stringify(watch.token), new Date().toISOString()]);
    log('secret', { what: 'WATCH_SECRET' });
  }
  for (const [secret, name, right] of CORE_KEYS) if (missing(secret)) { await key(cf, name, [right], put(secret)); log('secret', { what: secret }); }
  keysChanged();
  if (core.includes('OFFICE_SEAL') && admin.includes('OFFICE_SEAL')) return;
  const seal = randomBytes(32).toString('base64'); // locks the key of the AI in the database; a new one means that key has to be entered again
  for (const part of [WORKERS.core, WORKERS.admin]) await putSecret(cf, part, 'OFFICE_SEAL', seal);
  log('secret', { what: 'OFFICE_SEAL' });
}

/** Is the lock really there? Asked from outside, without any sign-in: the desk and the administration must send us to the sign-in, the gate must answer. */
export async function proof({ urls, team, fetchImpl, wait, tries = 12 }) {
  const closed = async (url) => { const r = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000) }); await r.body?.cancel(); return r.status >= 300 && r.status < 400 && URL.parse(r.headers.get('location') ?? '')?.host === team; };
  const open = async (url) => { const r = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000) }); return r.status === 200 && Array.isArray((await r.json().catch(() => null))?.keys); };
  const left = new Map([['desk', () => closed(urls.desk)], ['admin', () => closed(urls.admin)], ['gate', () => open(`${urls.gate}/keys`)]]);
  for (let i = 0; i < tries && left.size; i += 1) {
    if (i) await wait(10_000);
    for (const [name, look] of left) if (await look().catch(() => false)) left.delete(name);
  }
  return [...left.keys()];
}

/** Address of every part. A company without an address for its programs gets one from the name of its sign-in page. */
async function addresses(cf, team, { dry }) {
  let sub = (await cf.call('GET', '/workers/subdomain').catch((e) => { if (e.status === 404) return null; throw e; }))?.subdomain;
  if (!sub && !dry) sub = (await cf.call('PUT', '/workers/subdomain', { subdomain: team.split('.')[0] }).catch(() => { throw new Stop('noAddress'); })).subdomain;
  return { sub, urls: Object.fromEntries(Object.entries(WORKERS).map(([part, name]) => [part, `https://${name}.${sub ?? 'COMPANY'}.workers.dev`])) };
}

/** What the company has already: tables of its list of people, what was set last time. A database or a program of the same name that is not ours belongs to somebody in the company, it is never touched. */
async function whatIsThere(cf) {
  const [db, workers] = [(await cf.list(`/d1/database?name=${DATABASE}`)).find((d) => d.name === DATABASE)?.uuid, await cf.list('/workers/workers')];
  const tables = db ? (await cf.sql(db, "SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name).filter((n) => !/^(?:_cf_|sqlite_|d1_)/.test(n)) : [], list = tables.includes('grants') && tables.includes('apps'), office = list && tables.includes('settings');
  if (tables.length && !list) throw new Stop('taken', { what: `D1 ${DATABASE}` });
  for (const [part, name] of Object.entries(WORKERS)) {
    const w = workers.find((x) => x.name === name);
    if (w && !(['gate', 'admin'].includes(part) ? list : office) && !await emptyWorker(cf, w.id)) throw new Stop('taken', { what: `Worker ${name}` });
  }
  const said = office ? Object.fromEntries((await cf.sql(db, "SELECT key, value FROM settings WHERE key IN ('mail_from', 'github')")).map((r) => [r.key, JSON.parse(r.value)])) : {};
  return { mail: said.mail_from ?? '', github: said.github ?? '', workers };
}

/** New keys that did not come about are said: an ordinary run would end well and the old ones, perhaps of somebody who has left the company, would stay valid. */
export function setupOffice(cf, options, tools) {
  let changed = false; // from then on the old keys are gone and only the rest is missing
  return setUp(cf, options, { ...tools, keysChanged: () => { changed = true; } }).catch((e) => { if (options.renew && !options.dry) tools.log(changed ? 'renewDone' : 'renewAgain'); throw e; });
}
async function setUp(cf, { token, admin, lang, mail: newMail = '', server = false, renew = false, github: newGithub = '', dry = false }, { log, run, keysChanged, fetchImpl = fetch, wait = (ms) => new Promise((r) => { setTimeout(r, ms); }) }) {
  const team = (await cf.call('GET', '/access/organizations').catch((e) => { if (e.status === 404) return null; throw e; }))?.auth_domain;
  if (!team) throw new Stop('noZeroTrust');
  const ensure = ensurer({ dry, log }), { urls } = await addresses(cf, team, { dry });
  const before = await whatIsThere(cf);
  for (const part of ['desk', 'admin']) await noAddressLock(cf, before.workers.find((w) => w.name === WORKERS[part])?.id, URL.parse(urls[part]).host);
  const db = await database(cf, ensure);
  const mail = newMail || before.mail, github = newGithub || before.github; // said once, kept: a later run without them must not switch e-mails off
  // Storage has to be switched on by a person in Cloudflare (a payment card, also for the free part). Everything else works without it.
  const copies = await bucket(cf, ensure).then((ends) => ({ ends }), (e) => { if (e.code !== NO_STORAGE) throw e; log('noStorage'); return null; });
  const ids = {}; for (const [part, name] of Object.entries(WORKERS)) ids[part] = await worker(cf, ensure, name);
  const idps = await signIns(cf, ensure);
  const watch = await machine(cf, ensure, NAMES.watch), box = server ? await machine(cf, ensure, NAMES.server) : (await cf.list('/access/service_tokens')).filter((t) => t.name === NAMES.server).map((t) => ({ token: t.id, id: t.client_id, secret: null }))[0] ?? null;
  const rules = {
    people: await policy(cf, ensure, NAMES.people, { decision: 'allow', include: [{ external_evaluation: { evaluate_url: `${urls.gate}/evaluate`, keys_url: `${urls.gate}/keys` } }] }),
    members: await policy(cf, ensure, NAMES.members, { decision: 'allow', include: [{ cloudflare_account_member: { account_id: cf.account } }] }),
    watch: await policy(cf, ensure, NAMES.watch, { decision: 'non_identity', include: [{ service_token: { token_id: watch.token } }] }),
    ...(box ? { server: await policy(cf, ensure, NAMES.server, { decision: 'non_identity', include: [{ service_token: { token_id: box.token } }] }) } : {}),
  };
  const deskAud = await lock(cf, ensure, { name: NAMES.desk, worker: ids.desk, policies: [rules.people], idps: idps.people });
  const adminAud = await lock(cf, ensure, { name: NAMES.admin, worker: ids.admin, policies: [rules.members, ...(box ? [rules.server] : [])], later: box ? [rules.server] : [], idps: idps.members, session: '8h' });
  if ((await cf.list('/access/apps')).some((a) => (a.destinations ?? []).some((d) => d.type === 'all_workers'))) { // the company locks everything: the gate is the one public part, Cloudflare itself has to reach it
    const all = await policy(cf, ensure, NAMES.gate, { decision: 'bypass', include: [{ everyone: {} }] }); await lock(cf, ensure, { name: NAMES.gate, worker: ids.gate, policies: [all] });
  }
  if (dry) { await planKeys(cf, { core: ids.core, renew, log }); return { urls, dry: true }; }
  const values = { SET_TEAM_DOMAIN: team, SET_PEOPLE_DATABASE_ID: db, SET_DESK_AUD: deskAud, SET_ADMIN_AUD: adminAud, SET_FIRST_ADMIN_EMAIL: admin, SET_ACCOUNT_ID: cf.account, SET_WATCH_ID: watch.id, SET_SERVER_ID: box?.id ?? '', SET_MAIL_FROM: mail, SET_ADMIN_URL: urls.admin, SET_GATE_URL: urls.gate, SET_DESK_URL: urls.desk, SET_GITHUB_MEMBERS_URL: github && `https://github.com/orgs/${github}/people` };
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-office-'));
  try {
    for (const part of COPIED) cpSync(join(ROOT, part), join(dir, part), { recursive: true, filter: (from) => !from.includes('__tests__') });
    const put = deployer({ dir, cf, token, run });
    put.prepare(configs(values, { mail, copies: Boolean(copies) }));
    log('tables'); await put.tables();
    for (const part of ['gate', 'core', 'admin', 'desk']) { log('putOut', { what: WORKERS[part] }); await put.deploy(part); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  await secrets(cf, { db, watch, renew, log, keysChanged: server ? () => {} : keysChanged }); // the key of the server is changed as the last thing below: until then an old one is still valid
  await cf.sql(db, "INSERT INTO settings (key, value, at, actor) VALUES ('desk_aud', ?1, ?2, ?3), ('lang', ?4, ?2, ?3) ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE settings.key = 'desk_aud'", [JSON.stringify(deskAud), new Date().toISOString(), admin, JSON.stringify(lang)]);
  for (const [k, v] of Object.entries({ mail_from: mail, github, copies_days: copies && (copies.ends ? COPY_DAYS : 'unknown') })) if (v) await cf.sql(db, 'INSERT INTO settings (key, value, at, actor) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [k, JSON.stringify(v), new Date().toISOString(), admin]);
  const boxSecret = server ? box.secret ?? await newSecret(cf, box.token) : null;
  log('proving');
  return { urls, db, team, copies: Boolean(copies), server: boxSecret ? { url: urls.admin, id: box.id, secret: boxSecret } : null, open: await proof({ urls, team, fetchImpl, wait }) };
}
