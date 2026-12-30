// Ported from <upstream> scripts/security/endpoint-probe.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/endpoint-probe-run.mjs - sending of the anonymous requests: one request, the run with the limits (SEC-PROBE-2) and the retry of timeouts (SEC-PROBE-3).
import { CALLABLE_BODY, HTTP_BODY, DELAY_MS, TIMEOUT_MS, CONCURRENCY, PROBE_BUDGET_MS, HOST_TIMEOUT_STREAK, SERIES_RETRY_PAUSE_MS, RETRY_TIMEOUT_MS } from './endpoint-probe-limits.mjs';
import { classify } from './endpoint-probe-plan.mjs';

/** Jeden požadavek bez přihlášení. Tělo odpovědi se čte jen kvůli `error.status` callable a hned zahazuje. */
export async function probeOne(item, { fetchImpl = fetch, timeoutMs = TIMEOUT_MS } = {}) {
  const post = item.mode !== 'get';
  const body = item.mode === 'callable' ? CALLABLE_BODY : HTTP_BODY;
  const init = post ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body } : { method: 'GET' };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res = null;
  try {
    res = await fetchImpl(item.url, { ...init, redirect: 'manual', signal: ctl.signal });
    let code = null;
    if (post && res.status >= 400) {
      try { const j = JSON.parse(await res.text()); code = typeof j?.error?.status === 'string' ? j.error.status : null; } catch { /* tělo není JSON */ }
    }
    return { name: item.name, mode: item.mode, url: item.url, status: res.status, ...classify(item, { status: res.status, code }) };
  } catch (err) {
    const reason = err?.name === 'AbortError' ? `timeout ${timeoutMs / 1000} s` : String(err?.message ?? err).slice(0, 80);
    return { name: item.name, mode: item.mode, url: item.url, status: null, timedOut: err?.name === 'AbortError', ...classify(item, { error: reason }) };
  } finally {
    clearTimeout(timer);
    // POUCENI(#758): nepřečtené tělo úspěšné odpovědi (GET 2xx, červená 2xx) drží socket otevřený a node po souhrnu nevystoupí (běhy 39755455925, 40182045009
    // visely do konce `timeout-minutes`). Tělo zahodit vždy; na už přečtené tělo cancel() selže, to nevadí.
    try { await res?.body?.cancel?.(); } catch { /* tělo už přečtené / zamčené */ }
  }
}

const hostOf = (url) => { try { return new URL(url).host; } catch { return 'neznámý host'; } };
const notTested = (item, why) => ({ name: item.name, mode: item.mode, url: item.url, status: null, level: 'yellow', why: `nezkoušeno (${why})` });

/**
 * Nejvýš `concurrency` požadavků najednou, starty od sebe ≥ `delayMs`; výsledky v pořadí plánu (stejné jako sekvenčně). Položky `skip` síť nepoužijí.
 * Limity (SEC-PROBE-2): po `budgetMs` se nové požadavky nezačínají a zbytek je žlutá „nezkoušeno (celkový limit)“; `hostStreak` timeoutů po sobě
 * na jednom hostu ukončí zkoušení větou „síť z runneru na <host> neprochází“. SEC-PROBE-3: po plánu `retryTimedOut` (bez abort „network“).
 * @returns { results, abort: null | { kind: 'budget'|'network', message }, retry: { count, passed } }
 */
export async function runPlan(plan, { fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), delayMs = DELAY_MS, timeoutMs = TIMEOUT_MS,
  concurrency = CONCURRENCY, budgetMs = PROBE_BUDGET_MS, hostStreak = HOST_TIMEOUT_STREAK, retryPauseMs = SERIES_RETRY_PAUSE_MS, retryTimeoutMs = RETRY_TIMEOUT_MS,
  now = Date.now, onResult = () => {} } = {}) {
  const results = new Array(plan.length);
  const deadline = now() + budgetMs;
  const streaks = new Map();
  let abort = null;
  let budgetHit = false;
  let retried = false;
  let retrying = false; // dokud běží pauza + opakování, ostatní workery (souběh 3) sérii neukončují
  let next = 0;
  let sent = 0;
  let gate = Promise.resolve();
  const put = (i, r) => { results[i] = r; onResult(r); };
  const stopReason = () => (abort ? `síť na ${abort.host} neprochází` : now() >= deadline ? 'celkový limit' : null);
  const worker = async () => {
    while (next < plan.length) {
      const i = next++;
      const item = plan[i];
      if (item.mode === 'skip') { put(i, { name: item.name, mode: 'skip', level: 'skip', why: item.reason }); continue; }
      if (sent++ > 0) { gate = gate.then(() => sleep(delayMs)); await gate; }
      const why = stopReason();
      if (why) { if (!abort) budgetHit = true; put(i, notTested(item, why)); continue; }
      let r = await probeOne(item, { fetchImpl, timeoutMs });
      const host = hostOf(item.url);
      streaks.set(host, r.timedOut ? (streaks.get(host) ?? 0) + 1 : 0);
      // POUCENI(#978): první série timeoutů nekončí hned — pauza (všechny další starty čekají na `gate`) a jeden opakovaný pokus stejného endpointu.
      // Projde-li (i odmítnutím 401/403), série se nuluje a běh pokračuje; jinak „oslepla“ jako dřív. Opakování jen jednou za běh, nejvýš do rozpočtu.
      if (!abort && !retried && streaks.get(host) >= hostStreak) {
        retried = true;
        retrying = true;
        gate = gate.then(() => sleep(retryPauseMs));
        await gate;
        if (now() < deadline) {
          r = await probeOne(item, { fetchImpl, timeoutMs });
          streaks.set(host, r.timedOut ? streaks.get(host) : 0);
        } else {
          budgetHit = true; // rozpočet vypršel během pauzy, opakování se neprovedlo → druh „budget“, ne „network“
        }
        retrying = false;
      }
      if (!abort && !retrying && !budgetHit && streaks.get(host) >= hostStreak) abort = { kind: 'network', host, message: `síť z runneru na ${host} neprochází (${hostStreak} timeoutů po sobě, i po pauze ${Math.round(retryPauseMs / 1000)} s)` };
      put(i, r);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  // Síť z runneru neprochází → opakování by jen čekalo; běh je stejně „oslepl“.
  const retry = abort ? { count: 0, passed: 0 } : await retryTimedOut(plan, results, { fetchImpl, sleep, delayMs, retryTimeoutMs, deadline, now, onResult });
  if (!abort && budgetHit) abort = { kind: 'budget', message: `celkový limit zkoušky ${Math.round(budgetMs / 1000)} s vypršel — nezkoušeno ${results.filter((r) => r.level === 'yellow' && r.why.startsWith('nezkoušeno')).length} položek` };
  else if (abort) abort = { kind: abort.kind, message: abort.message };
  return { results, abort, retry };
}

/**
 * SEC-PROBE-3: položky s výsledkem timeout (jen ty) jednou znovu — sekvenčně, starty od sebe ≥ `delayMs`, limit `retryTimeoutMs`, stejné tělo bez přihlášení.
 * Začne se jen, když se celý pokus vejde do `deadline`; zbytek zůstane žlutý. Výsledek nahradí původní žlutou v `results` (na místě).
 */
export async function retryTimedOut(plan, results, { fetchImpl = fetch, sleep, delayMs = DELAY_MS, retryTimeoutMs = RETRY_TIMEOUT_MS, deadline, now = Date.now, onResult = () => {} }) {
  let count = 0;
  let passed = 0;
  for (let i = 0; i < plan.length; i++) {
    if (!results[i]?.timedOut) continue;
    if (now() + delayMs + retryTimeoutMs > deadline) continue;
    await sleep(delayMs);
    if (now() + retryTimeoutMs > deadline) continue;
    const r = await probeOne(plan[i], { fetchImpl, timeoutMs: retryTimeoutMs });
    count += 1;
    if (r.level === 'ok') passed += 1;
    results[i] = { ...r, retried: true, ...(r.timedOut ? { why: `timeout po opakování (${retryTimeoutMs / 1000} s)` } : {}) };
    onResult(results[i]);
  }
  return { count, passed };
}

