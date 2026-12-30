// Ported from <upstream> scripts/ops/lib/adaptive-cap.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l1b) are listed in docs/rozhodnuti/T2l1b-model-tokeny.md
// adaptive-cap.mjs — floating concurrency cap. PURE functions, no API, no writes.
// The cap is computed continuously from measurements (tokens until the reset, captain throughput, PR backlog); the only fixed limit is `adaptive.hardMax`.
// Missing measurement = fixed cap (fail safe, never hardMax). `enabled: false` / no `adaptive` block = the fixed caps.
// Port change: the `/tempo` control source is called "notify" (the core does not know the channel).

import { unitsOf } from './token-watch.mjs';
import { isStarted } from './started.mjs';

const HOUR = 3_600_000;
// POUCENI(#1490): strop podle propustnosti kapitána nesmí zastavit Teamwain, když zásobník tvoří PR čekající na člověka a tokeny jsou pod plánem (incident 20. 11.: 1/1 při 37 % / 76 %).
/** Spodní mez pod plánem — výchozí hodnoty; přepsatelné přes `cfg.adaptive.underPlanGapPct` / `forecastMarginPct` / `underPlanMinImpl`. */
export const UNDER_PLAN_GAP_PCT = 20; // spotřeba musí být aspoň o tolik bodů pod plánem
export const FORECAST_MARGIN_PCT = 15; // předpověď k resetu musí být aspoň o tolik bodů pod (100 − rezerva)
export const UNDER_PLAN_MIN_IMPL = 3; // spodní mez souběhu Implementátorů za těchto podmínek
const num = (x, d) => (Number.isFinite(x) ? x : d);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Průměrná cena jedné Implementátor session v jednotkách (živé záznamy 7 dní); bez evidence počáteční odhad z unitsPerRun. */
export function unitsPerSession(entries, now, tw) {
  const since = now.getTime() - 7 * 24 * HOUR;
  const done = (entries ?? []).filter((e) => e.mode === 'live' && e.druh === 'implementator' && isStarted(e) && Date.parse(e.ts) > since);
  if (done.length > 0) return done.reduce((s, e) => s + unitsOf(e, tw), 0) / done.length;
  return num(tw.unitsPerRun?.['implementator:sonnet'], null);
}

/** PR sloučená za posledních `hours` h / hours (PR za hodinu). Chybí `merged_at` u všech vzorků a nic nesloučeno = null (nejde změřit). */
export function throughputOf(recentPrs, now, hours = 6) {
  const list = recentPrs ?? [];
  if (list.length === 0 || !list.some((p) => 'merged_at' in p)) return null;
  const from = now.getTime() - hours * HOUR;
  return list.filter((p) => p.merged_at && Date.parse(p.merged_at) > from).length / hours;
}

/**
 * DISPECER-TEMPO-1 (#1780): stupeň tempa Teamwain. `ctl` = control.tempo `{ level, until }` z `/tempo` (platí jen do `until`), jinak `adaptive.defaultTempo`.
 * Neznámý stupeň / prošlé `until` = výchozí (fail safe = konfigurace); bez `adaptive.tempo` = null (dnešní chování bez stupňů).
 */
export function tempoOf(a, ctl, now = new Date()) {
  const presets = a?.tempo && typeof a.tempo === 'object' ? a.tempo : null;
  if (!presets) return null;
  const known = (l) => typeof l === 'string' && !l.startsWith('$') && Object.hasOwn(presets, l) && presets[l] && typeof presets[l] === 'object';
  const until = Date.parse(ctl?.until ?? '');
  if (known(ctl?.level) && Number.isFinite(until) && until > now.getTime()) return { level: ctl.level, source: 'notify', until: ctl.until, ...presets[ctl.level] };
  return known(a.defaultTempo) ? { level: a.defaultTempo, source: 'konfigurace', ...presets[a.defaultTempo] } : null;
}

/**
 * { impl, helpers, reason }. `fixed` = dnešní pevné stropy { impl, helpers }, `manual` = ruční mez z `/strop N` (číslo | null),
 * `watch` = výsledek Hlídače (assess), `backlog` = počet PR v zásobníku, `throughput` = PR/h | null,
 * `tempo` = control.tempo z `/tempo` (#1780): preset přepíše spodní mez pod plánem; pojistka, Hlídač (🔴/⛔), `/strop` a pauza mají přednost.
 */
export function adaptiveCaps({ watch, backlog = 0, throughput = null, cfg = {}, fixed, manual = null, now = new Date(), unitsPerSession: units = null, tempo: tempoCtl = null }) {
  const a = cfg.adaptive;
  if (!a || a.enabled !== true) return { ...fixed, reason: null };
  const hardMax = num(a.hardMax, 999);
  const sessionHours = num(a.sessionHours, 1) > 0 ? a.sessionHours : 1;
  const trainSlack = num(a.trainSlack, 1.5);
  const helperRatio = num(a.helperRatio, 1);
  // POUCENI(#1355): 16. 11. 90 % = plán → strop `tokeny 0`, Teamwain stála 10 h; strop počítá s efektivní rezervou Hlídače (3 % v závěru týdne).
  const reserve = num(watch?.reservePct, num(cfg.tokenWatch?.reservePct, 10));
  const cap = (x) => clamp(Math.floor(x), 0, hardMax);
  const t = tempoOf(a, tempoCtl, now);
  const finish = (r) => ({ ...r, impl: manual !== null ? Math.min(r.impl, manual) : r.impl });
  if (watch?.stage === '⛔') return { impl: 0, helpers: 0, reason: 'stupeň ⛔ — nic' };
  const why = [];
  // Tokeny: kolik souběžných sessions rovnoměrně vyčerpá zbývající kapacitu do resetu. Chybí měření = pevný strop.
  let byTokens = fixed.impl;
  let tokensOk = false;
  const unitPct = num(watch?.pctPerUnit, 0) * num(units, 0);
  const resetMs = watch?.reset instanceof Date ? watch.reset.getTime() + 7 * 24 * HOUR : NaN;
  if (watch?.measured && unitPct > 0 && Number.isFinite(resetMs)) {
    const room = Math.max(0, 100 - reserve - num(watch.used, 100));
    const hours = Math.max(1, (resetMs - now.getTime()) / HOUR);
    const raw = room / unitPct / Math.max(1, hours / sessionHours);
    byTokens = room >= unitPct ? Math.max(1, Math.floor(raw)) : 0; // zbývá aspoň na jednu session = aspoň 1 (jinak by dlouhý horizont zastavil vše)
    tokensOk = true;
    why.push(`tokeny ${byTokens}`);
  } else why.push(`tokeny pevně ${fixed.impl}`);
  // Propustnost konce řetězu: kolik rozpracovaných PR kapitán do konce session stihne. Chybí měření = pevný strop.
  let byTrain = fixed.impl;
  const trainOk = throughput !== null && Number.isFinite(throughput);
  if (trainOk) { byTrain = Math.max(1, Math.ceil(throughput * sessionHours * trainSlack) - backlog); why.push(`kapitán ${byTrain} (${throughput.toFixed(2)} PR/h, zásobník ${backlog})`); } else why.push(`kapitán pevně ${fixed.impl}`);
  let impl = cap(Math.min(byTokens, byTrain));
  if (watch?.stage === '🔴') { impl = Math.min(impl, 1); why.push('🔴 ≤ 1'); }
  // Spodní mez pod plánem: 🟢, měřeno, spotřeba hluboko pod plánem a předpověď s odstupem od rezervy → aspoň UNDER_PLAN_MIN_IMPL (nikdy nad fixed.impl ani hardMax).
  // Tempo (#1780): preset přepíše tři parametry; `underPlan: false` mez vypne, `unlimited: true` („naplno“, #1780) = pod plánem bez stropu (hardMax; ne fixed.impl, propustnost ani tokeny).
  const p = t ?? {};
  const gap = num(p.underPlanGapPct, num(a.underPlanGapPct, UNDER_PLAN_GAP_PCT));
  const margin = num(p.forecastMarginPct, num(a.forecastMarginPct, FORECAST_MARGIN_PCT));
  const unlimited = p.unlimited === true;
  const floor = unlimited ? hardMax : num(p.underPlanMinImpl, num(a.underPlanMinImpl, UNDER_PLAN_MIN_IMPL));
  const underPlan = p.underPlan !== false && watch?.stage === '🟢' && watch.measured === true && Number.isFinite(watch.used) && Number.isFinite(watch.plan) && Number.isFinite(watch.forecast)
    && watch.used <= watch.plan - gap && watch.forecast <= 100 - reserve - margin;
  if (underPlan) {
    const lifted = cap(unlimited ? hardMax : Math.min(Math.max(impl, floor), fixed.impl));
    if (lifted > impl) { impl = lifted; why.push(`pod plánem ${unlimited ? 'bez stropu' : `≥ ${floor}`} (spotřeba ${Math.round(watch.used)} % / plán ${Math.round(watch.plan)} %)`); }
  }
  if (Number.isFinite(p.maxImpl) && impl > p.maxImpl) impl = Math.max(0, Math.floor(p.maxImpl));
  let helpers = tokensOk || trainOk ? cap(Math.ceil(impl * helperRatio) + backlog) : fixed.helpers;
  // „naplno“: pomocníci bez stropu (hardMax), ve 🔴 ne — tam řídí Hlídač. `helpersAtMax` = aspoň tick.maxParallelHelpers.
  if (unlimited && watch?.measured === true && watch?.stage !== '🔴') helpers = cap(hardMax);
  else if (p.helpersAtMax === true && watch?.stage !== '🔴' && Number.isInteger(fixed.helpers)) helpers = Math.max(helpers, fixed.helpers);
  if (t) why.push(`tempo ${t.level}`);
  return finish({ impl, helpers, reason: why.join(', ') });
}
