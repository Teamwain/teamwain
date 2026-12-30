// Shared by the tests of the internal app lock (T84b, #811): a made-up Cloudflare team, D1 on node:sqlite and a loader of the template Workers. OFFLINE, invented data only.
import { registerHooks } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { setTimeout as realTimeout } from 'node:timers';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const STARTERS = fileURLToPath(new URL('../../../templates/starter-app', import.meta.url));
export const TEAM = 'acme-test.cloudflareaccess.com';
export const OTHER_TEAM = 'evil-test.cloudflareaccess.com';
export const APP = 'a'.repeat(64);
export const APP2 = 'b'.repeat(64);
export const ADMIN_APP = 'c'.repeat(64);
export const DESK_APP = 'd'.repeat(64);
export const OWNER = 'owner@acme.example';
export const JANA = 'jana@ucetni.example';
const ALG = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const encode = (v) => new TextEncoder().encode(v);

const STUB = 'data:text/javascript,export class WorkerEntrypoint { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
registerHooks({ resolve: (name, ctx, next) => (name === 'cloudflare:workers' ? { url: STUB, shortCircuit: true } : next(name, ctx)) });

/** One key pair with the JWT signer of a made-up team. */
export async function makeSigner(kid) {
  const pair = await crypto.subtle.generateKey({ ...ALG, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
  const { n, e } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const sign = async (claims, header = {}) => {
    const text = [{ alg: 'RS256', kid, ...header }, claims].map((p) => Buffer.from(JSON.stringify(p)).toString('base64url')).join('.');
    return `${text}.${Buffer.from(await crypto.subtle.sign(ALG.name, pair.privateKey, encode(text))).toString('base64url')}`;
  };
  return { kid, jwk: { kid, kty: 'RSA', alg: 'RS256', use: 'sig', n, e }, sign };
}
const [ours, theirs, rotated] = await Promise.all(['ours', 'theirs', 'rotated'].map(makeSigner));
export const SIGNERS = { ours, theirs, rotated };

export async function readAnswer(token, jwk) {
  const [h, p, s] = token.split('.');
  const key = await crypto.subtle.importKey('jwk', jwk, ALG, false, ['verify']);
  const valid = await crypto.subtle.verify(ALG.name, key, Buffer.from(s, 'base64url'), encode(`${h}.${p}`));
  return { valid, header: JSON.parse(Buffer.from(h, 'base64url')), claims: JSON.parse(Buffer.from(p, 'base64url')) };
}

/** D1 on node:sqlite with the real migrations, one transaction each (`until` = an older database without this one and the later ones); `batch` is one transaction as in D1. `down = true` makes every query fail; `reads` counts questions about people. */
export function createDb(starters, { until = '~' } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  const folder = join(starters, 'web-internal-people', 'migrations');
  sqlite.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE)'); // what `wrangler d1 migrations apply` keeps
  const migrate = (name) => { sqlite.exec('BEGIN'); try { sqlite.exec(readFileSync(join(folder, name), 'utf8')); sqlite.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(name); sqlite.exec('COMMIT'); } catch (e) { sqlite.exec('ROLLBACK'); throw e; } };
  for (const name of readdirSync(folder).sort()) if (name < until) migrate(name);
  const db = { sqlite, migrate, down: false, reads: 0, queries: 0 };
  const go = (sql, fn) => { if (db.down) throw new Error('D1_ERROR: down'); db.queries += 1; if (/people|grants/.test(sql)) db.reads += 1; return fn(sqlite.prepare(sql)); };
  const statement = (sql, values = []) => ({
    bind: (...v) => statement(sql, v),
    exec: () => go(sql, (s) => (/^\s*(?:SELECT|WITH)/i.test(sql) ? { results: s.all(...values).map((r) => ({ ...r })) } : s.run(...values))),
    run: async () => go(sql, (s) => s.run(...values)),
    first: async () => go(sql, (s) => s.get(...values)) ?? null,
    all: async () => ({ results: go(sql, (s) => s.all(...values)) }),
  });
  db.prepare = (sql) => statement(sql);
  db.batch = async (list) => { sqlite.exec('BEGIN'); try { const out = list.map((s) => s.exec()); sqlite.exec('COMMIT'); return out; } catch (e) { sqlite.exec('ROLLBACK'); throw e; } };
  db.rows = (sql, ...v) => sqlite.prepare(sql).all(...v).map((r) => ({ ...r }));
  return db;
}

/** A request body that arrives only after `release()`. `reading` is fulfilled when somebody really asks for it: without `highWaterMark: 0` the stream would ask by itself as soon as it is made. */
export function slowBody(text) {
  const { promise: wait, resolve: release } = Promise.withResolvers();
  const { promise: reading, resolve: asked } = Promise.withResolvers();
  const stream = new ReadableStream({ async pull(c) { asked(); await wait; c.enqueue(encode(text)); c.close(); } }, { highWaterMark: 0 });
  return { stream, reading, release };
}

/** A connection to another program as Cloudflare really gives it: it says "a function" to every name and fails only when it is called (found on the real runtime, #1203). */
export const connection = (target) => new Proxy(target, { get: (t, name) => { const v = t[name]; return typeof v === 'function' ? v.bind(t) : v ?? (typeof name === 'string' && name !== 'then' ? () => { throw new TypeError(`The RPC receiver does not implement the method "${name}".`); } : undefined); } });

let copy = 0;
/** Fresh modules of the three Workers from `starters` (a mutated copy or the template itself), wired together as in the wrangler files. */
export async function createWorld(starters = STARTERS) {
  const load = async (rel) => import(`${pathToFileURL(join(starters, rel)).href}?copy=${copy += 1}`);
  // Only the entry modules are fresh. The key cache lives in a shared one, so every world starts a day later than the one before: the old keys have expired.
  const [app, gate, admin, list, desk, core] = [await load('web-internal/src/index.mjs'), await load('web-internal-people/src/gate.mjs'), await load('web-internal-people/src/admin.mjs'), await load('web-internal-people/src/people.mjs'), await load('web-internal-people/src/office/desk.mjs'), await load('web-internal-people/src/office/core.mjs')];
  const db = createDb(starters);
  const w = { db, list, starters, ctx: { waitUntil: (work) => { w.behind.push(work); work.catch(() => {}); } }, behind: [], certs: { [TEAM]: [SIGNERS.ours.jwk], [OTHER_TEAM]: [SIGNERS.theirs.jwk] }, certsDown: false, fetched: [], logs: [], served: 0, clock: (copy += 1) * 86_400_000 + 1_800_000_000_000 };
  w.gateEnv = { TEAM_DOMAIN: TEAM, DB: db };
  w.people = new gate.PeopleList(w.ctx, w.gateEnv);
  w.appEnv = { TEAM_DOMAIN: TEAM, ACCESS_AUD: APP, PEOPLE: connection(w.people), ASSETS: connection({ fetch: async () => { w.served += 1; return new Response('COMPANY DATA', { headers: { 'Cache-Control': 'public, max-age=9999' } }); } }) };
  const brand = { fetch: async (r) => new Response(`BRAND ${new URL(r.url).pathname}`) };
  w.adminEnv = { TEAM_DOMAIN: TEAM, ADMIN_AUD: ADMIN_APP, FIRST_ADMIN_EMAIL: OWNER, DB: db, ASSETS: connection(brand) };
  w.deskEnv = { TEAM_DOMAIN: TEAM, DESK_AUD: DESK_APP, DB: db, PEOPLE: connection(w.people), ASSETS: connection(brand), ADMIN_URL: 'https://admin.example/' };
  w.coreEnv = { DB: db, TEAM_DOMAIN: TEAM };
  w.deskEnv.CORE = connection({ answer: (...a) => new core.ForDesk(w.ctx, w.coreEnv).answer(...a) });
  w.net = {}; // host -> answer of a made-up service, used by the parts of the office
  const during = async (fn) => {
    const saved = { fetch: globalThis.fetch, date: globalThis.Date, log: console.log, error: console.error, timer: globalThis.setTimeout };
    globalThis.fetch = async (url, init) => { w.fetched.push(String(url)); const made = w.net[new URL(url?.url ?? url).host]; if (made) return made(url, init); const keys = w.certs[new URL(url).host]; if (w.certsDown || !keys) return new Response('no', { status: 503 }); return Response.json({ keys }); };
    globalThis.Date = class extends saved.date { constructor(...at) { super(...(at.length ? at : [w.clock])); } static now() { return w.clock; } };
    console.log = (line) => w.logs.push(line);
    console.error = (e) => w.logs.push(String(e));
    // Set every time: a request that never ends (a mutation without the time limit) never puts the timer back, and the worlds after it must not hurry too.
    globalThis.setTimeout = w.hurry ? (fn, ms, ...args) => realTimeout(fn, 0, ...args) : realTimeout;
    try { return await fn(); } finally { globalThis.fetch = saved.fetch; globalThis.Date = saved.date; console.log = saved.log; console.error = saved.error; globalThis.setTimeout = saved.timer; }
  };
  w.sec = () => Math.floor(w.clock / 1000);
  w.appClaims = (extra) => ({ iss: `https://${TEAM}`, aud: [APP], type: 'app', email: JANA, iat: w.sec(), nbf: w.sec(), exp: w.sec() + 3600, sub: 'u1', identity_nonce: 'x', ...extra });
  w.question = (extra) => ({ aud: APP, identity: { email: JANA }, request_url: 'https://x.example/', nonce: 'n-1', iat: w.sec(), exp: w.sec() + 60, ...extra });
  w.openApp = (token, path = '/', headers = {}, init = {}) => during(() => app.default.fetch(new Request(`https://app.example${path}`, { ...init, ...(init.body && { duplex: 'half' }), headers: { ...(token && { 'Cf-Access-Jwt-Assertion': token }), ...headers } }), w.appEnv));
  w.gate = (path, body) => during(() => gate.default.fetch(new Request(`https://gate.example${path}`, body === undefined ? {} : { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }), w.gateEnv, w.ctx));
  w.ask = async (claims, signer = SIGNERS.ours, header) => w.gate('/evaluate', { token: await signer.sign(claims, header) });
  /** Adding somebody with another domain is confirmed here; a test of the warning itself sends `foreign: ''`. */
  w.admin = async (fields, { email = OWNER, claims = {}, origin = 'https://admin.example', token, headers = {}, path = '/people', body } = {}) => {
    const jwt = token === undefined ? await SIGNERS.ours.sign(w.appClaims({ aud: [ADMIN_APP], email, ...claims })) : token;
    const init = { headers: { ...(jwt && { 'Cf-Access-Jwt-Assertion': jwt }), ...(origin && { Origin: origin }), ...headers } };
    if (fields) Object.assign(init, { method: 'POST', body: fields instanceof FormData ? fields : new URLSearchParams(Array.isArray(fields) ? fields : { ...(fields.action === 'add' && { foreign: 'yes' }), ...fields }) });
    if (body) { Object.assign(init, { method: 'POST', body, duplex: 'half' }); init.headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    return during(() => admin.default.fetch(new Request(`https://admin.example${path}`, init), w.adminEnv));
  };
  /** The desk of a colleague (T103a, #1203). */
  w.desk = async (path = '/', fields, { email = JANA, claims = {}, origin = 'https://desk.example', token, lang = 'en' } = {}) => {
    const jwt = token === undefined ? await SIGNERS.ours.sign(w.appClaims({ aud: [DESK_APP], email, ...claims })) : token;
    const headers = { 'Accept-Language': lang, ...(jwt && { 'Cf-Access-Jwt-Assertion': jwt }), ...(fields && origin && { Origin: origin }) };
    return during(() => desk.default.fetch(new Request(`https://desk.example${path}`, fields ? { method: 'POST', headers, body: new URLSearchParams(fields) } : { headers }), w.deskEnv));
  };
  /** What an app asks the office for; `aud` = the number in its connection, which the app cannot change. */
  w.call = (aud, name, ...args) => during(() => new core.ForApps({ ...w.ctx, props: aud === undefined ? undefined : { aud } }, w.coreEnv).call(name, ...args));
  w.jobs = (at = w.clock) => during(() => core.default.scheduled({ scheduledTime: at }, w.coreEnv));
  w.during = during;
  w.core = core;
  /** The daily run that Cloudflare starts (`crons`). */
  w.cron = () => during(() => admin.default.scheduled({}, w.adminEnv));
  /** What the code of an app can do with its connection to the list: call it with anything. */
  w.askList = (...args) => during(() => w.people.mayEnter(...args));
  /** The same for the question "are the apps closed for this person?". */
  w.askClosed = (...args) => during(() => w.people.appsClosed(...args));
  /** Owner is the administrator, Jana may enter APP only. */
  w.seed = async () => {
    await w.admin();
    await w.admin({ action: 'add-app', aud: APP, name: 'Faktury' });
    await w.admin({ action: 'add-app', aud: APP2, name: 'Sklad' });
    await w.admin({ action: 'add', email: JANA, role: 'user' });
    await w.admin({ action: 'allow', email: JANA, aud: APP });
    return w;
  };
  return w;
}
