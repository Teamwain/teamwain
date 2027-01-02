// The lock of the internal app (T84b, #811). Runs before EVERY file and all data (`run_worker_first = true` in wrangler.toml).
// 1. The sign-in must be signed by Cloudflare for this team and this app. 2. A request other than GET and HEAD must come from the app's own address (same Origin).
// 3. The company's list of people must say yes, asked again on every request, and only after the whole body of a write has arrived.
// Anything missing, broken or slow = "Locked". Do not add a path that is answered before `unlock`; the app itself lives in app.mjs. The one exception: the watcher of the company, a machine
// signed by Cloudflare too, learns whether the app works (yes / no and the version, never data) and starts the jobs that app.mjs offers (T170, #1372).
// The AI of a person asks the questions of app.mjs (T209, #1420) under the sign-in of that person, so it goes through `unlock` too.
import { ASK, ASK_BODY_MAX, answerAsk, hasQuestions } from './ask.mjs';
import { isAud, readWatcher, signedInEmail, signInToken } from './access-jwt.mjs';
import { readWhole } from './body.mjs';
import { APPS_CLOSED, APP_STOPPED, lockedResponse, sealed } from './locked.mjs';
import { handleApp } from './app.mjs';
import * as own from './app.mjs'; // `jobs` may be missing there, an import by name would not start then

const LIST_TIMEOUT_MS = 5000;
const MAX_BODY = 1024 * 1024; // the biggest write of this app; raise it only if the app needs it, the body is held in memory

/** Asks the list (service binding PEOPLE) one question. The list gets the signed token and reads the app and the person from it itself: what an app says about itself is not proof.
 *  Only a plain `true` in time is a yes. */
async function saysYes(ask) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, LIST_TIMEOUT_MS, false); });
  try { return (await Promise.race([ask(), late])) === true; } finally { clearTimeout(timer); }
}

const onTheList = (env, request) => saysYes(() => env.PEOPLE.mayEnter(signInToken(request)));

/** The AI of a person has a question of its own: may they enter, and is asking switched on for this app? An older gate does not know it = no. */
const mayAsk = (env, request) => saysYes(() => env.PEOPLE.mayAsk(signInToken(request)));

/** Why a person was refused; only chooses the text. An older gate does not know the question = the usual refusal. */
async function whyNot(env, request) {
  const yes = (question) => saysYes(() => env.PEOPLE[question](signInToken(request))).catch(() => false);
  const [closed, stopped] = await Promise.all([yes('appsClosed'), yes('appStopped')]);
  return closed ? APPS_CLOSED : stopped ? APP_STOPPED : 'not-on-the-list';
}

/** -> `{ email, input }` of a person who may enter (`input` = the request with its body read), `{ tooBig }`, or `{ reason }`. `byAi` = a program asks for the person: it sends no Origin, a page of another site always does. */
async function unlock(request, env, byAi = false) {
  const email = await signedInEmail(request, env.TEAM_DOMAIN, env.ACCESS_AUD);
  if (!email) return { reason: 'no-valid-sign-in' };
  if (byAi && ![null, new URL(request.url).origin].includes(request.headers.get('Origin'))) return { reason: 'foreign-origin' };
  let input = request;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    // Another site can make the browser of a signed-in person send a write here; its Origin gives it away.
    if (!byAi && request.headers.get('Origin') !== new URL(request.url).origin) return { reason: 'foreign-origin' };
    try { input = await readWhole(request, byAi ? ASK_BODY_MAX : MAX_BODY); } catch { return { reason: 'body-not-received' }; }
    if (!input && !byAi) return { tooBig: true };
  }
  // Whoever may not ask hears the same to everything, also to a request that is too big.
  if (byAi) try { return (await mayAsk(env, request)) ? { email, input, tooBig: !input } : { reason: 'may-not-ask' }; } catch { return { reason: 'may-not-ask' }; }
  try { return (await onTheList(env, request)) ? { email, input } : { reason: await whyNot(env, request) }; } catch { return { reason: 'list-unavailable' }; }
}

const HEALTH = '/__teamwain/health';
const CONNECTIONS = ['PEOPLE', 'COMPANY', 'ASSETS']; // a connection to another program says "yes, a function" to every name, so it would pass for a database
/** Does the app work? Its page can be read and every database answers. The reason goes to nobody: the log of the app has it. */
async function works(env, origin) {
  try {
    const page = await env.ASSETS.fetch(new Request(`${origin}/`));
    await page.body?.cancel();
    for (const [name, thing] of Object.entries(env)) if (!CONNECTIONS.includes(name) && typeof thing?.prepare === 'function') await thing.prepare('SELECT 1').first();
    return page.status < 500;
  } catch (e) { console.error(e); return false; }
}

const JOBS = '/__teamwain/jobs';
const JOBS_MAX = 5;
const JOB_TIMEOUT_MS = 20_000;
const JOB_ASK_MAX = 1024; // bytes of the question which job to start
const LINE_MAX = 120; // characters of a title and of a subject
const TEXT_MAX = 10_000;
const JOB_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HTML = /<(?:[!?]|\/?[a-z][a-z0-9-]*(?::[a-z0-9-]+)?(?:[\s/>]|$))/i; // only a first sieve: who shows the text must still treat it as plain text
const isLine = (v) => typeof v === 'string' && v.trim() !== '' && v.length <= LINE_MAX && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(v);

/** The jobs of the app, or null when the list is not right: then none of them runs. */
function readJobs() {
  try {
    const jobs = Array.from(own.jobs, (job) => ({ id: job.id, title: job.title, run: job.run, job }));
    const right = Array.isArray(own.jobs) && jobs.length <= JOBS_MAX && new Set(jobs.map((j) => j.id)).size === jobs.length
      && jobs.every((j) => typeof j.id === 'string' && JOB_ID.test(j.id) && isLine(j.title) && !HTML.test(j.title) && typeof j.run === 'function');
    if (right) return jobs;
    console.error('jobs in app.mjs: not a list, too many of them, the same id twice, or a wrong id, title or run');
  } catch (e) { console.error(e); }
  return null;
}

/** Runs one job. The app sends nothing: what it wrote goes back to the office, which decides who gets it. -> `{ result }` (null = nothing to send) or `{ error }`, a fixed word; the reason is only in the log of the app. */
async function runJob(job, env) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, JOB_TIMEOUT_MS, 'too-late'); });
  try {
    const made = await Promise.race([(async () => job.run.call(job.job, env))(), late]);
    if (made === 'too-late') { console.error(`job ${job.id}: not finished in ${JOB_TIMEOUT_MS} ms`); return { error: 'too-late' }; }
    if (made === null) return { result: null };
    const { subject, text } = made;
    if (isLine(subject) && !HTML.test(subject) && typeof text === 'string' && text.trim() !== '' && text.length <= TEXT_MAX && !HTML.test(text)) return { result: { subject, text } };
    console.error(`job ${job.id}: the subject or the text is missing, too long, or holds HTML`);
    return { error: 'bad-result' };
  } catch (e) { console.error(e); return { error: 'failed' }; } finally { clearTimeout(timer); }
}

/** Only for the watcher. GET says what the app can do and starts nothing, POST `{ id }` starts one job. */
async function answerJobs(request, env) {
  let id;
  if (request.method === 'POST') {
    try {
      const whole = await readWhole(request, JOB_ASK_MAX);
      if (!whole) return Response.json({ error: 'too-big' }, { status: 413 });
      ({ id } = await whole.json());
    } catch { return Response.json({ error: 'bad-question' }, { status: 400 }); }
  }
  const jobs = readJobs();
  if (!jobs) return Response.json({ error: 'bad-jobs' }, { status: 500 });
  if (request.method === 'GET') return Response.json({ jobs: jobs.map((j) => ({ id: j.id, title: j.title })) });
  const job = jobs.find((j) => j.id === id);
  if (!job) return Response.json({ error: 'unknown-job' }, { status: 404 });
  const done = await runJob(job, env);
  return Response.json(done, { status: done.error ? 500 : 200 });
}

/** Is it the machine of this company, signed in to this very app? An app without a number has no watcher: `readWatcher` says null to a stranger, which must never equal a missing number. */
const isWatcher = async (request, env) => isAud(env.ACCESS_AUD) && await readWatcher(signInToken(request), env.TEAM_DOMAIN, env.WATCH_ID) === env.ACCESS_AUD;
/** A request for the jobs of an app that has some. A machine sends no Origin; the page of another site does. */
const asksForJobs = (request, url) => url.pathname === JOBS && own.jobs !== undefined && ['GET', 'POST'].includes(request.method)
  && [null, url.origin].includes(request.headers.get('Origin'));

async function answer(request, env) {
  const url = new URL(request.url);
  if (asksForJobs(request, url) && await isWatcher(request, env)) return answerJobs(request, env);
  if (request.method === 'GET' && url.pathname === HEALTH && await isWatcher(request, env)) {
    const ok = await works(env, url.origin);
    return Response.json({ ok, version: env.VERSION?.id ?? '' }, { status: ok ? 200 : 500 });
  }
  const byAi = url.pathname === ASK && hasQuestions();
  const { email, input = request, tooBig, reason } = await unlock(request, env, byAi);
  if (tooBig) return new Response(null, { status: 413 });
  if (!email) return lockedResponse(request, reason);
  if (byAi) return answerAsk(input, env, { email }, signInToken(request));
  return handleApp(input, env, { email });
}

export default {
  async fetch(request, env) {
    try { return sealed(await answer(request, env)); } catch (e) {
      console.error(e); // the app failed; without this catch Cloudflare would answer by itself, without the headers of `sealed`
      return sealed(new Response(null, { status: 500 }));
    }
  },
};
