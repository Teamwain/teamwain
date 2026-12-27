// The core of the office (T103a, #1203): it has no address on the internet. It does what nobody has to start (watching, copies of data) and it is the only thing an app of the company may ask for something of the others.
import { WorkerEntrypoint } from 'cloudflare:workers';
import { isAud } from '../access-jwt.mjs';
import { oneApp, setting } from './data.mjs';
import { restore, undo } from './parts/backups.mjs';
import { PARTS } from './parts/index.mjs';

const context = async (env) => ({ db: env.DB, env, me: null, lang: await setting(env.DB, 'lang', 'cs'), look: {}, parts: PARTS, fetch: (...a) => fetch(...a), wait: (ms) => new Promise((r) => { setTimeout(r, ms); }), now: Date.now() });

/** One job never stops the others; what failed runs again at its next time. `spent` = questions all of them have asked so far: Cloudflare counts them together. */
export async function runJobs(env, scheduledAt, parts = PARTS) {
  const base = await context(env), spent = { n: 0 }, ctx = { ...base, now: scheduledAt, spent, fetch: (...a) => { spent.n += 1; return base.fetch(...a); } }, minute = Math.floor(scheduledAt / 60_000);
  for (const job of parts.flatMap((p) => p.jobs)) {
    if (minute % job.every !== 0) continue;
    try { await job.run(ctx); } catch (e) { console.log(JSON.stringify({ event: 'job-failed', job: job.id, error: String(e?.name) })); }
  }
}

/** What an app may ask for. Who asks is NOT said by the app: `aud` stands in the connection (`props`), which only the deploy writes (internal-guard.mjs), so no code of an app can pretend to be another one. */
export class ForApps extends WorkerEntrypoint {
  async call(name, ...args) {
    const aud = this.ctx.props?.aud, found = PARTS.find((p) => Object.hasOwn(p.api, name));
    const app = isAud(aud) ? await oneApp(this.env.DB, aud) : null;
    if (!app || app.state !== 'running' || !found) return { error: 'refused' };
    try { return await found.api[name](await context(this.env), app, ...args); } catch (e) {
      console.log(JSON.stringify({ event: 'app-call-failed', name, error: String(e?.name) }));
      return { error: 'failed' };
    }
  }
}

/** Only for the administration (the connection `CORE` of people-admin): things that need a key which only the core has. The right of the person is asked again here. */
export class ForAdmin extends WorkerEntrypoint {
  async restore(what) { return restore(await context(this.env), what); }
  async undo(what) { return undo(await context(this.env), what); }
}

export default {
  async scheduled(event, env) { await runJobs(env, event.scheduledTime); },
  async fetch() { return new Response(null, { status: 404 }); },
};
