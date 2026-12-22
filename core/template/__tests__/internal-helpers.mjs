// Shared by the tests of the internal app lock (T84b, #811): a made-up Cloudflare team, D1 on node:sqlite and a loader of the template Workers. OFFLINE, invented data only.
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const STARTERS = fileURLToPath(new URL('../../../templates/starter-app', import.meta.url));
export const TEAM = 'acme-test.cloudflareaccess.com';
export const OTHER_TEAM = 'evil-test.cloudflareaccess.com';
export const APP = 'a'.repeat(64);
export const APP2 = 'b'.repeat(64);
export const ADMIN_APP = 'c'.repeat(64);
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

/** D1 on node:sqlite with the real migration; `batch` is one transaction as in D1. `down = true` makes every query fail; `reads` counts questions about people. */
export function createDb(starters) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(join(starters, 'web-internal-people', 'migrations', '0001_people.sql'), 'utf8'));
  const db = { sqlite, down: false, reads: 0, queries: 0 };
  const go = (sql, fn) => { if (db.down) throw new Error('D1_ERROR: down'); db.queries += 1; if (/people|grants/.test(sql)) db.reads += 1; return fn(sqlite.prepare(sql)); };
  const statement = (sql, values = []) => ({
    bind: (...v) => statement(sql, v),
    exec: () => go(sql, (s) => s.run(...values)),
    run: async () => go(sql, (s) => s.run(...values)),
    first: async () => go(sql, (s) => s.get(...values)) ?? null,
    all: async () => ({ results: go(sql, (s) => s.all(...values)) }),
  });
  db.prepare = (sql) => statement(sql);
  db.batch = async (list) => { sqlite.exec('BEGIN'); try { const out = list.map((s) => s.exec()); sqlite.exec('COMMIT'); return out; } catch (e) { sqlite.exec('ROLLBACK'); throw e; } };
  db.rows = (sql, ...v) => sqlite.prepare(sql).all(...v).map((r) => ({ ...r }));
  return db;
}

/** A request body that arrives only after `release()`. */
export function slowBody(text) {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  const stream = new ReadableStream({ async pull(c) { await wait; c.enqueue(encode(text)); c.close(); } });
  return { stream, release };
}

let copy = 0;
/** Fresh modules of the three Workers from `starters` (a mutated copy or the template itself), wired together as in the wrangler files. */
export async function createWorld(starters = STARTERS) {
  const load = async (rel) => import(`${pathToFileURL(join(starters, rel)).href}?copy=${copy += 1}`);
  // Only the entry modules are fresh. The key cache lives in a shared one, so every world starts a day later than the one before: the old keys have expired.
  const [app, gate, admin, list] = [await load('web-internal/src/index.mjs'), await load('web-internal-people/src/gate.mjs'), await load('web-internal-people/src/admin.mjs'), await load('web-internal-people/src/people.mjs')];
  const db = createDb(starters);
  const w = { db, list, certs: { [TEAM]: [SIGNERS.ours.jwk], [OTHER_TEAM]: [SIGNERS.theirs.jwk] }, certsDown: false, fetched: [], logs: [], served: 0, clock: (copy += 1) * 86_400_000 + 1_800_000_000_000 };
  const people = new gate.PeopleList({}, { DB: db });
  w.appEnv = { TEAM_DOMAIN: TEAM, ACCESS_AUD: APP, PEOPLE: people, ASSETS: { fetch: async () => { w.served += 1; return new Response('COMPANY DATA', { headers: { 'Cache-Control': 'public, max-age=9999' } }); } } };
  w.gateEnv = { TEAM_DOMAIN: TEAM, DB: db };
  w.adminEnv = { TEAM_DOMAIN: TEAM, ADMIN_AUD: ADMIN_APP, FIRST_ADMIN_EMAIL: OWNER, DB: db };
  const during = async (fn) => {
    const saved = { fetch: globalThis.fetch, now: Date.now, log: console.log, timer: globalThis.setTimeout };
    globalThis.fetch = async (url) => { w.fetched.push(String(url)); const keys = w.certs[new URL(url).host]; if (w.certsDown || !keys) return new Response('no', { status: 503 }); return Response.json({ keys }); };
    Date.now = () => w.clock;
    console.log = (line) => w.logs.push(line);
    if (w.hurry) globalThis.setTimeout = (fn, ms, ...args) => saved.timer(fn, 0, ...args);
    try { return await fn(); } finally { globalThis.fetch = saved.fetch; Date.now = saved.now; console.log = saved.log; globalThis.setTimeout = saved.timer; }
  };
  w.sec = () => Math.floor(w.clock / 1000);
  w.appClaims = (extra) => ({ iss: `https://${TEAM}`, aud: [APP], type: 'app', email: JANA, iat: w.sec(), nbf: w.sec(), exp: w.sec() + 3600, sub: 'u1', identity_nonce: 'x', ...extra });
  w.question = (extra) => ({ aud: APP, identity: { email: JANA }, request_url: 'https://x.example/', nonce: 'n-1', iat: w.sec(), exp: w.sec() + 60, ...extra });
  w.openApp = (token, path = '/', headers = {}, init = {}) => during(() => app.default.fetch(new Request(`https://app.example${path}`, { ...init, ...(init.body && { duplex: 'half' }), headers: { ...(token && { 'Cf-Access-Jwt-Assertion': token }), ...headers } }), w.appEnv));
  w.gate = (path, body) => during(() => gate.default.fetch(new Request(`https://gate.example${path}`, body === undefined ? {} : { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }), w.gateEnv));
  w.ask = async (claims, signer = SIGNERS.ours, header) => w.gate('/evaluate', { token: await signer.sign(claims, header) });
  w.admin = async (fields, { email = OWNER, claims = {}, origin = 'https://admin.example', token, headers = {}, path = '/', body } = {}) => {
    const jwt = token === undefined ? await SIGNERS.ours.sign(w.appClaims({ aud: [ADMIN_APP], email, ...claims })) : token;
    const init = { headers: { ...(jwt && { 'Cf-Access-Jwt-Assertion': jwt }), ...(origin && { Origin: origin }), ...headers } };
    if (fields) Object.assign(init, { method: 'POST', body: new URLSearchParams(fields) });
    if (body) { Object.assign(init, { method: 'POST', body, duplex: 'half' }); init.headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    return during(() => admin.default.fetch(new Request(`https://admin.example${path}`, init), w.adminEnv));
  };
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
