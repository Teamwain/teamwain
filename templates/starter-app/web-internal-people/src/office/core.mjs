// The core of the office (T103a, #1203): it has no address on the internet. It does what nobody has to start (watching, copies of data) and it is the only thing an app of the company may ask for something of the others.
import { WorkerEntrypoint } from 'cloudflare:workers';
import { isAud, readSignIn } from '../access-jwt.mjs';
import { mayEnter } from '../people.mjs';
import { oneApp, setting } from './data.mjs';
import { answerRequest } from './decide.mjs';
import { appJobs } from './parts/app-jobs.mjs';
import { restore, undo } from './parts/backups.mjs';
import { PARTS } from './parts/index.mjs';
import { hourAgo, STARVED } from './sources.mjs';

const context = async (env) => ({ db: env.DB, env, me: null, lang: await setting(env.DB, 'lang', 'cs'), look: {}, parts: PARTS, fetch: (...a) => fetch(...a), wait: (ms) => new Promise((r) => { setTimeout(r, ms); }), now: Date.now() });

/** Settings that more jobs of one round ask for. They come in one question. */
const KEPT = ['lang', 'paid', 'hours'], ONE = 'SELECT value FROM settings WHERE key = ?', TABLES = /^SELECT (?:1 AS yes|name) FROM sqlite_master /;
/** The database that counts its questions in `spent.db`, every one in a batch too: the free Cloudflare answers only 50 of them in one round and refuses the rest.
 *  What does not change while a round runs is asked once (T254, #1573): the settings in KEPT and which tables there are. A question that failed is asked again. */
function counted(db, spent) {
  const real = new WeakMap(), known = new Map(), asks = (st, how) => (...a) => { spent.db += 1; return st[how](...a); };
  const once = (what, ask) => { if (!known.has(what)) known.set(what, (async () => ask())().catch((e) => { known.delete(what); throw e; })); return known.get(what); };
  const kept = async (key) => { const { results } = await once('settings', () => asks(db.prepare(`SELECT key, value FROM settings WHERE key IN (${KEPT.map(() => '?').join()})`).bind(...KEPT), 'all')()); return results.find((r) => r.key === key) ?? null; };
  const wrap = (st, sql, v = null) => {
    const mine = { bind: (...values) => wrap(st.bind(...values), sql, values), run: asks(st, 'run'), first: asks(st, 'first'), all: asks(st, 'all') };
    if (sql === ONE && KEPT.includes(v?.[0])) mine.first = () => kept(v[0]);
    if (!v && TABLES.test(sql)) for (const how of ['first', 'all']) { const ask = mine[how]; mine[how] = () => once(`${how} ${sql}`, ask); }
    real.set(mine, st); return mine;
  };
  return { prepare: (sql) => wrap(db.prepare(sql), sql), batch: (list) => { spent.db += list.length; return db.batch(list.map((st) => real.get(st))); } };
}

/** One job never stops the others; what failed runs again at its next time. `spent` = questions all of them have asked so far: Cloudflare counts them together and lets one round ask 50 times, with a paid plan (said in Settings) many times more. The same goes for `spent.db`, the questions to the database. */
export async function runJobs(env, scheduledAt, parts = PARTS) {
  const spent = { n: 0, db: 0, most: 50 }, base = await context({ ...env, DB: counted(env.DB, spent) }), ctx = { ...base, now: scheduledAt, spent, fetch: (...a) => { spent.n += 1; return base.fetch(...a); } }, minute = Math.floor(scheduledAt / 60_000);
  spent.most = await setting(ctx.db, 'paid', false) === true ? 900 : 50;
  const jobs = parts.flatMap((p) => p.jobs).filter((job) => minute % job.every === 0);
  ctx.first = minute % 60 === 35 && Boolean(await ctx.db.prepare(`SELECT 1 AS yes FROM sources WHERE ${STARVED} LIMIT 1`).bind(hourAgo(scheduledAt)).first().catch(() => null));
  if (ctx.first) jobs.sort((a, b) => Number(b.id === 'sources') - Number(a.id === 'sources')); // once an hour the files go first when the watching of many apps leaves them nothing
  jobs.sort((a, b) => Number(a.id === 'stranger') - Number(b.id === 'stranger')); // the try without a sign-in takes only the questions the others left
  jobs.sort((a, b) => Number(a.id === 'app-jobs') - Number(b.id === 'app-jobs')); // what the apps do by themselves comes after everything of the office: it never takes a question from the watching or the copies of data (T171, #1373)
  for (const job of jobs) {
    try { await job.run(ctx); } catch (e) { console.log(JSON.stringify({ event: 'job-failed', job: job.id, error: String(e?.name) })); }
  }
}

/** The sign-in Cloudflare signed for one app of this company, or null. `office setup` fills the company in; without it nobody can answer from the desk and nobody gets their own rows. */
async function signInOf({ TEAM_DOMAIN }, token) {
  if (!TEAM_DOMAIN || TEAM_DOMAIN.startsWith('SET_')) console.log(JSON.stringify({ event: 'no-team-domain' }));
  return readSignIn(token, TEAM_DOMAIN);
}

/** Who stands in front of the app `aud` (T189, #1395): read from the sign-in Cloudflare signed for exactly this app, never from what the app says, and only while they may enter it. null = nobody known: another app, run out, changed, a machine, somebody removed. */
async function personIn(env, aud, token) {
  const signIn = await signInOf(env, token);
  return signIn && signIn.aud === aud && await mayEnter(env.DB, aud, signIn.email) ? signIn.email : null;
}

/** What an app may ask for. Who asks is NOT said by the app: `aud` stands in the connection (`props`), which only the deploy writes (internal-guard.mjs), so no code of an app can pretend to be another one. */
export class ForApps extends WorkerEntrypoint {
  async call(name, ...args) {
    const aud = this.ctx.props?.aud, found = PARTS.find((p) => Object.hasOwn(p.api, name));
    const app = isAud(aud) ? await oneApp(this.env.DB, aud) : null;
    if (!app || app.state !== 'running' || !found) return { error: 'refused' };
    try { return await found.api[name]({ ...await context(this.env), who: (token) => personIn(this.env, aud, token) }, app, ...args); } catch (e) {
      console.log(JSON.stringify({ event: 'app-call-failed', name, error: String(e?.name) }));
      return { error: 'failed' };
    }
  }
}

/** Only for the administration (the connection `CORE` of people-admin): things that need a key which only the core has. The right of the person is asked again here. */
export class ForAdmin extends WorkerEntrypoint {
  async restore(what) { return restore(await context(this.env), what); }
  async undo(what) { return undo(await context(this.env), what); }
  async appJobs(what) { return appJobs(await context(this.env), what); }
}

/** Only for the desk (the connection `CORE` of company-desk, T139 #1295): an owner answers a colleague who wants to enter their app. The desk itself cannot change an access and is not trusted with a name:
 *  who answers is read from the sign-in that Cloudflare signed for the desk, and whether they may is asked in the same transaction (decide.mjs). */
export class ForDesk extends WorkerEntrypoint {
  async answer(token, id, yes) {
    const { DB: db } = this.env, signIn = await signInOf(this.env, token);
    if (!signIn || signIn.aud !== await setting(db, 'desk_aud') || !await mayEnter(db, signIn.aud, signIn.email) || !Number.isSafeInteger(id) || typeof yes !== 'boolean') return false;
    return answerRequest(db, signIn.email, id, yes);
  }
}

export default {
  async scheduled(event, env) { await runJobs(env, event.scheduledTime); },
  async fetch() { return new Response(null, { status: 404 }); },
};
