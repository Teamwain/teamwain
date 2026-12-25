// Ported from <upstream> scripts/release/lib/captain-event.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/release/lib/captain-event.mjs — SAMOCHOD-10 (#1161): kapitán na podnět. ČISTÁ funkce (bez sítě a disku).
//
// Serverový časovač (`dispatch.mjs captain-event`, :00 / :10 / :20 / :40 / :50 Praha) se ptá: „má kapitán co sloučit HNED, ne až v :30?“
// Odpověď `captainEventDue` → { due, reason }. due=true jen když platí VŠE (jinak false; chyba / chybějící data = false, fail closed —
// hodinový slot zůstává záloha):
//   1. `windows.captainEvent` je zapnutý a platný (window.mjs captainEventConfig) a pražský čas je v jeho hodinách from–to,
//   2. žádný běh kapitána (release-captain.yml) nečeká ani neběží a neběží blokátor (HOURLY_BLOCKERS z dispatch.mjs: okno nasazení, sloučení
//      workflow; nasazení funkcí / hostingu od #1774 ne) — skupina `release-train` drží jeden čekající běh a nový čekající by zrušil starší (poučení 14),
//   3. do nejbližšího slotu kapitána (hodinové sloty, 11:30 / 19:30, 06:30) zbývá > 10 min, okno nasazení (07:00 / 12:00 / 20:00) není
//      za ≤ 10 min ani před < 5 min (výpis běhů GitHubu se zpožďuje — podnět nesmí předběhnout čekající okno), a od posledního běhu kapitána
//      uplynulo ≥ minGapMin (strop 1 podnět za minGapMin),
//   4. existuje otevřené PR se štítkem ready-to-ship, bez ship-blocked / needs-rebase / needs-human, jehož připravenost je novější než
//      ZAČÁTEK posledního dokončeného ostrého běhu kapitána. Připravenost = čas štítku ready-to-ship, se successem release-train/b-approval
//      na hlavě pozdější z obou časů. Dry-run, cancelled a skipped běhy kapitána nic neslučují, proto se do „posledního dokončeného“ nepočítají.
// Text PR se sem nedostává: vstup jsou jen čísla, štítky a časy (dispatch.mjs je vybere z API).

import { captainEventConfig, findBusyRun, hourlySlots, inEventHours, pragueNow } from './window.mjs';

export const SLOT_MARGIN_MIN = 10;   // podnět ne, když do slotu kapitána zbývá ≤ 10 min (slot to vezme sám)
export const DEPLOY_BEFORE_MIN = 10; // ani ≤ 10 min před oknem nasazení
export const DEPLOY_AFTER_MIN = 5;   // ani < 5 min po jeho cíli (čekající okno ještě nemusí být ve výpisu běhů)
export const NOT_DONE = ['cancelled', 'skipped']; // conclusion běhů, které se nepočítají jako dokončené (podmínka 4)
export const EXTRA_BLOCKED = ['needs-rebase', 'needs-human'];
export const B_CONTEXT = 'release-train/b-approval'; // stejný kontext jako lib/b-approval.mjs (na server se nekopíruje)

const toMinutes = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };
const no = (reason) => ({ due: false, reason });
const time = (iso) => (typeof iso === 'string' ? Date.parse(iso) : NaN);

/** Cíle kapitána v minutách od půlnoci: hodinové sloty + noon / evening + ranní. */
export function captainTargets(config) {
  const all = [...hourlySlots(config), ...(config.windows?.captain ?? []), ...(config.morning?.captain ? [config.morning.captain] : [])];
  return [...new Set(all.map(toMinutes).filter(Number.isFinite))];
}

/** Cíle oken nasazení v minutách (12:00, 20:00, ranní 07:00). */
export function deployTargets(config) {
  const all = [...(config.windows?.deploy ?? []), ...(config.morning?.deploy ? [config.morning.deploy] : [])];
  return [...new Set(all.map(toMinutes).filter(Number.isFinite))];
}

/** Minuty do nejbližšího cíle (0 = právě teď; přes půlnoc dál); null bez cílů. */
export function minutesToNext(minutes, targets) {
  if (!targets.length) return null;
  return Math.min(...targets.map((t) => (((t - minutes) % 1440) + 1440) % 1440));
}

/** Připravenost PR (ms) = pozdější z času štítku ready-to-ship a successu b-approval na hlavě; NaN, když ani jedno není. */
export function readiness(pr) {
  const t = [time(pr?.readyAt), time(pr?.bApprovalAt)].filter(Number.isFinite);
  return t.length ? Math.max(...t) : NaN;
}

/**
 * Podmínky 1–3 (bez PR): dispatch.mjs je zkontroluje dřív, než začne číst PR (šetří volání API).
 * `runs` = { captain: workflow_runs release-captain.yml, blockers: workflow_runs blokátorů }.
 * @returns { ok, reason, lastStart } — lastStart = začátek posledního dokončeného ostrého běhu kapitána (ms)
 */
export function captainEventGate({ runs, now, config } = {}) {
  const ev = captainEventConfig(config);
  if (!ev) return { ok: false, reason: 'captainEvent vypnutý nebo neplatný' };
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return { ok: false, reason: 'neplatný čas (fail closed)' };
  if (!Array.isArray(runs?.captain) || !Array.isArray(runs?.blockers)) return { ok: false, reason: 'chybí výpis běhů (fail closed)' };
  const p = pragueNow(now, config.timezone);
  if (!inEventHours(p, ev)) return { ok: false, reason: `${p.hhmm} Praha je mimo hodiny podnětu` };
  const active = findBusyRun(runs.captain);
  if (active) return { ok: false, reason: `kapitán ${active.status === 'in_progress' ? 'běží' : 'čeká'} (běh ${Number(active.id) || '?'})` };
  const blocker = findBusyRun(runs.blockers);
  if (blocker) return { ok: false, reason: `běží nebo čeká blokátor (běh ${Number(blocker.id) || '?'})` };
  const toSlot = minutesToNext(p.minutes, captainTargets(config));
  if (toSlot === null || toSlot <= SLOT_MARGIN_MIN) return { ok: false, reason: `do slotu kapitána zbývá ${toSlot ?? '?'} min — vezme to slot` };
  const deploys = deployTargets(config);
  const toDeploy = minutesToNext(p.minutes, deploys);
  const sinceDeploy = deploys.length ? Math.min(...deploys.map((t) => (((p.minutes - t) % 1440) + 1440) % 1440)) : null;
  if ((toDeploy !== null && toDeploy <= DEPLOY_BEFORE_MIN) || (sinceDeploy !== null && sinceDeploy < DEPLOY_AFTER_MIN)) return { ok: false, reason: 'těsně před oknem nasazení nebo v jeho začátku' };
  const created = runs.captain.map((r) => time(r?.created_at)).filter(Number.isFinite);
  if (!created.length) return { ok: false, reason: 've výpisu není žádný běh kapitána (fail closed)' };
  // POUCENI(#1161): na celé minuty — běh slotu vzniká pár sekund po :30, podnět :50 by jinak měl 19,9 min < 20 a nikdy by neprošel.
  const gapMin = Math.round((now.getTime() - Math.max(...created)) / 60000);
  if (gapMin < ev.minGapMin) return { ok: false, reason: `od posledního běhu kapitána ${gapMin} min < ${ev.minGapMin} min` };
  // POUCENI(#1449): cancelled / skipped běh nic nesloučil — nepočítá se jako „dokončený“, jinak PR připravené před zrušeným během čeká na slot.
  const done = runs.captain.filter((r) => r?.status === 'completed' && !NOT_DONE.includes(r?.conclusion) && !/\bdry-run\b/.test(String(r.display_title ?? '')));
  const starts = done.map((r) => time(r.run_started_at ?? r.created_at)).filter(Number.isFinite);
  if (!starts.length) return { ok: false, reason: 've výpisu není dokončený ostrý běh kapitána (fail closed)' };
  return { ok: true, reason: 'podmínky běhů splněné', lastStart: Math.max(...starts) };
}

/** Čeká PR na sloučení (ready-to-ship, bez blokujících štítků)? Jen podle štítků, bez času. */
export function eligiblePr(pr, config) {
  const labels = Array.isArray(pr?.labels) ? pr.labels.map((l) => (typeof l === 'string' ? l : l?.name)) : [];
  const ready = config.labels?.ready;
  const blocked = [config.labels?.blocked, ...EXTRA_BLOCKED].filter(Boolean);
  return Boolean(ready) && labels.includes(ready) && !labels.some((l) => blocked.includes(l));
}

/**
 * Má se kapitán spustit hned? `prs` = [{ number, labels, readyAt, bApprovalAt }] (jen kandidáti; jiné se odfiltrují).
 * @returns { due: boolean, reason: string, prs?: number[] }
 */
export function captainEventDue({ prs, runs, now, config } = {}) {
  try {
    const gate = captainEventGate({ runs, now, config });
    if (!gate.ok) return no(gate.reason);
    if (!Array.isArray(prs)) return no('chybí výpis PR (fail closed)');
    const fresh = prs.filter((pr) => eligiblePr(pr, config) && readiness(pr) > gate.lastStart).map((pr) => Number(pr.number)).filter(Number.isInteger);
    if (!fresh.length) return no('nic nového ke sloučení od posledního běhu kapitána');
    return { due: true, reason: `připraveno po posledním běhu kapitána: ${fresh.map((n) => `#${n}`).join(', ')}`, prs: fresh };
  } catch (err) {
    return no(`chyba vyhodnocení (fail closed): ${String(err?.message ?? err).slice(0, 120)}`);
  }
}
