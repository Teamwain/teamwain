// Ported from <upstream> scripts/release/lib/window.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// Pure functions (no network, no disk). Port generalisation: the time zone is a parameter (`config.timezone` of the release-train data = `project.timezone`); the default is the upstream one.
// Windows, tolerance, `captainHourly`, `captainEvent`, `quietHours`, `riskB.tapSlots` all come from the release-train data (`config`); nothing about a project is hard-coded here.

export const DEFAULT_TIME_ZONE = 'Europe/Prague';
const pad = (n) => String(n).padStart(2, '0');

/** Wall-clock time of `now` in `timeZone`: { date: 'YYYY-MM-DD', minutes: minutes since midnight, hhmm: 'HH:MM' }. (Upstream name `pragueNow` kept.) */
export function pragueNow(now, timeZone = DEFAULT_TIME_ZONE) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes, hhmm: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}` };
}

const toMinutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Hourly captain slots ('HH:MM') from `windows.captainHourly` { from, to, everyMin }; empty when the section is missing (VLAK-HODINY-1). */
export function hourlySlots(config) {
  const h = config.windows?.captainHourly;
  if (!h) return [];
  const from = toMinutes(h.from), to = toMinutes(h.to), step = Number(h.everyMin);
  if (!Number.isFinite(from) || !Number.isFinite(to) || !(step > 0)) return [];
  const out = [];
  for (let m = from; m <= to; m += step) out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  return out;
}


/**
 * SAMOCHOD-10 (#1161): kapitán na podnět — `windows.captainEvent` { enabled, from, to, minGapMin }. Platí jen celá a s `enabled === true`;
 * chybějící nebo neplatná sekce = vypnuto (null), chování časovače i guardu se pak nemění. Vrací minuty od půlnoci.
 */
export function captainEventConfig(config) {
  const e = config?.windows?.captainEvent;
  if (!e || e.enabled !== true || !HHMM_RE.test(e.from ?? '') || !HHMM_RE.test(e.to ?? '')) return null;
  const minGapMin = Number(e.minGapMin);
  if (!Number.isFinite(minGapMin) || minGapMin <= 0) return null;
  return { from: toMinutes(e.from), to: toMinutes(e.to), minGapMin };
}

/** Je pražská chvíle `prague` (pragueNow) v hodinách podnětu `ev` (captainEventConfig)? Hranice včetně; from > to = přes půlnoc. */
export function inEventHours(prague, ev) {
  if (!ev || !prague) return false;
  const m = prague.minutes;
  return ev.from <= ev.to ? m >= ev.from && m <= ev.to : m >= ev.from || m <= ev.to;
}

/**
 * OKNA-NASAZENI-DEN (#1325): jméno okna nasazení z jeho času — 12:00 = `noon`, 20:00 = `evening` (beze změny: cron záloha, dedupe, popisky),
 * ostatní `wHHMM` (08:00 → `w0800`). Každé okno má vlastní jméno, takže dedupe podle jména + data (findTimerRun / findActiveRun) je nesloučí.
 */
export function deployWindowName(target) {
  if (target === '12:00') return 'noon';
  if (target === '20:00') return 'evening';
  return `w${String(target).replace(':', '')}`;
}

/** Jméno okna druhu `kind` na pozici `i`: kapitán podle pořadí (noon / evening), nasazení podle času (deployWindowName). */
const windowName = (kind, target, i) => (kind === 'deploy' ? deployWindowName(target) : i === 0 ? 'noon' : 'evening');

const W_NAME_RE = /^w([01]\d|2[0-3])([0-5]\d)$/;

/** Čas okna `wHHMM` jako 'HH:MM' (popisky v kanálu oznámení); jiné jméno = null. */
export function wNameTime(name) {
  const m = W_NAME_RE.exec(String(name ?? ''));
  return m ? `${m[1]}:${m[2]}` : null;
}

/**
 * Je `name` platné jméno okna nasazení `wHHMM` podle configu (HH:MM je v `windows.deploy` a nejde o 12:00 / 20:00, které mají vlastní jméno)?
 * Fail closed: chybějící config nebo okna = false.
 */
export function isDeployWName(name, config) {
  const t = wNameTime(name);
  const deploy = config?.windows?.deploy;
  return t !== null && Array.isArray(deploy) && deploy.includes(t) && deployWindowName(t) === name;
}

/** Je pražská chvíle `prague` (pragueNow) v nočních hodinách `quietHours` { from, to } (from ≥ to = přes půlnoc, `to` už ne)? Neplatná sekce = false. */
export function inQuietHours(prague, config) {
  const q = config?.quietHours;
  if (!prague || !HHMM_RE.test(q?.from ?? '') || !HHMM_RE.test(q?.to ?? '')) return false;
  const from = toMinutes(q.from), to = toMinutes(q.to), m = prague.minutes;
  if (from === to) return false;
  return from < to ? m >= from && m < to : m >= from || m < to;
}

/**
 * Okna nasazení (`windows.deploy`), jejichž rozsah cíl − early … cíl + late zasáhne `quietHours` (noc). Prázdné = v noci se nenasazuje.
 * Kontrola nad configem (test), ranní okno `morning.deploy` sem nepatří (má vlastní vypínač RELEASE_MORNING_ENABLED).
 */
export function deployWindowsAtNight(config) {
  const { early = 0, late = 0 } = config?.toleranceMin ?? {};
  const bad = [];
  for (const target of config?.windows?.deploy ?? []) {
    for (let d = -early; d <= late; d += 1) {
      const m = ((toMinutes(target) + d) % 1440 + 1440) % 1440;
      if (inQuietHours({ minutes: m }, config)) { bad.push(target); break; }
    }
  }
  return bad;
}

/**
 * POUCENI(#1325): noc je pro okna nasazení zavřená — běh okna (ne ruční, ne ranní s vlastním vypínačem), který vznikl v `quietHours`,
 * se nepustí, i kdyby config omylem dostal noční okno. Vrací důvod (string), nebo null = smí. Test: __tests__/window.test.mjs, timer.test.mjs.
 */
export function deployClosedAtNight({ go, window }, createdAt, config) {
  if (!go || window === 'manual' || window === 'morning') return null;
  const p = pragueNow(createdAt, config.timezone);
  if (!inQuietHours(p, config)) return null;
  return `${p.date} ${p.hhmm} Praha je v nočních hodinách (quietHours ${config.quietHours.from}–${config.quietHours.to}), v noci se nenasazuje`;
}

/**
 * Pojmenovaná okna druhu `kind`: [{ name, target, late? }]. Kapitán: noon / evening = `windows.captain` (pořadí 0 / 1); nasazení: jméno z času
 * (deployWindowName — 12:00 noon, 20:00 evening, ostatní wHHMM, #1325),
 * ranní okno (`config.morning[kind]`, RELEASE-MORNING-1) přibude jen s `opts.morning`, hodinové sloty kapitána (`windows.captainHourly`,
 * VLAK-HODINY-1) jen s `opts.hourly` a jen pro `captain`. GitHub cron ranní okno ani hodinové sloty nemá (jen časovač serveru), proto je
 * matchSchedule a záloha podle hodin v guardu nehledají; hledá je matchTimer a idempotence časovače (runWindow).
 * Hodinový slot, který se kryje s noon / evening / morning (11:30, 19:30), zůstává pod jejich jménem a tolerancí — chování před oknem se nemění.
 * Hodinový slot má vlastní toleranci zpoždění `toleranceMin.hourlyLate` (výchozí 20 min), jinak by se překrýval s dalším slotem.
 * Zda se ranní okno smí spustit, rozhoduje guard (RELEASE_MORNING_ENABLED), ne tahle čistá funkce.
 */
export function namedTargets(config, kind, { morning = false, hourly = false } = {}) {
  const targets = config.windows[kind];
  if (!targets) throw new Error(`neznámý druh okna: ${kind}`);
  const named = targets.map((target, i) => ({ name: windowName(kind, target, i), target }));
  if (morning && config.morning?.[kind]) named.push({ name: 'morning', target: config.morning[kind] });
  if (hourly && kind === 'captain') {
    // POUCENI(#594): hodinový slot snese 20 min zpoždění (ne 60 jako noon / evening), jinak by se překrýval s dalším slotem; zmeškaný se přeskočí tiše. Test: __tests__/hourly.test.mjs.
    const late = config.toleranceMin.hourlyLate ?? 20;
    for (const target of hourlySlots(config)) if (!named.some((n) => n.target === target)) named.push({ name: 'hourly', target, late });
  }
  return named;
}

/**
 * Patří tahle chvíle do některého okna druhu `kind` ('captain' | 'deploy')?
 * `opts.morning` přidá ranní okno a `opts.hourly` hodinové sloty kapitána (viz namedTargets); bez nich se hledá jen noon / evening.
 * @returns { go, window: 'noon'|'evening'|'wHHMM'|'morning'|'hourly'|null, target, prague, reason }
 */
export function matchWindow(now, config, kind, opts = {}) {
  const targets = namedTargets(config, kind, opts);
  const { early, late } = config.toleranceMin;
  const p = pragueNow(now, config.timezone);
  for (const { name, target, late: slotLate } of targets) {
    const diff = p.minutes - toMinutes(target);
    if (diff >= -early && diff < (slotLate ?? Math.min(late, 60))) {
      return { go: true, window: name, target, prague: p, reason: `${p.date} ${p.hhmm} Praha je v okně ${target} (+${diff} min)` };
    }
  }
  return { go: false, window: null, target: null, prague: p, reason: `${p.date} ${p.hhmm} Praha je mimo okna ${targets.map((t) => t.target).join(', ')} — tento cron neplatí (druhý z páru UTC crons)` };
}

/**
 * Plánovaný okamžik cronu `M H * * *`, který naposledy nastal nejpozději v `ref` (běh nikdy nevznikne před svým cronem).
 * Vrací null pro výraz, který není jednoduché „minuta hodina * * *“ (ten release train nepoužívá).
 * T107B (#1238): `timeZone` = pásmo, ve kterém GitHub cron čte (`timezone` u `schedule`); samotný text cronu ho neříká, předává ho volající (`schedule-timezone`), bez něj platí UTC.
 */
export function scheduledAt(cron, ref, timeZone = 'UTC') {
  const m = /^\s*(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*\s*$/.exec(cron ?? '');
  if (!m) return null;
  const [y, mo, d] = pragueNow(ref, timeZone).date.split('-').map(Number);
  for (let back = 0; ; back += 1) {
    const at = instantOf(Date.UTC(y, mo - 1, d - back, Number(m[2]), Number(m[1])), timeZone);
    if (at <= ref) return at;
  }
}

/** Místní čas `wall` (zapsaný jako UTC ms) → okamžik. Čas, který je při změně času dvakrát = ten první; čas, který chybí = o hodinu později. */
function instantOf(wall, timeZone) {
  const offset = (t) => { const p = pragueNow(new Date(t), timeZone); return Date.parse(`${p.date}T${p.hhmm}:00Z`) - t; };
  const before = wall - offset(wall - 86400000);
  const after = wall - offset(wall + 86400000);
  const real = [before, after].filter((t) => t + offset(t) === wall);
  return new Date(real.length ? Math.min(...real) : before);
}

/** Zná tohle pásmo Node? Prázdné = nezadané (platí UTC). */
export function knownZone(timeZone) {
  try { new Intl.DateTimeFormat('en-GB', { timeZone }); return true; } catch { return false; }
}

/**
 * Platí cron `schedule` (výraz z github.event.schedule) pro okno druhu `kind`, a přišel včas?
 *   • `scheduleZone` = pásmo cronu (bez něj UTC = starý tvar s dvojicí letní / zimní čas; s ním má každé okno jeden cron),
 *   • platný cron páru = ten, jehož PLÁNOVANÝ čas je v Praze přesně cíl okna (± early); druhý z páru → go:false, late:false,
 *   • zpoždění = createdAt (vznik běhu u GitHubu) − plánovaný čas; ≤ late → go:true, > late → go:false, late:true (varovat).
 * createdAt se bere z API běhu, ne z hodin guardu: čekání ve frontě `release-train` za kapitánem není zpoždění cronu.
 * @returns { go, late, window, target, delayMin, prague, reason } nebo null, když výraz nejde přečíst (→ záloha matchWindow)
 */
export function matchSchedule({ schedule, createdAt, scheduleZone }, config, kind) {
  const targets = config.windows[kind];
  if (!targets) throw new Error(`neznámý druh okna: ${kind}`);
  const at = scheduledAt(schedule, createdAt, scheduleZone || 'UTC');
  if (!at) return null;
  const { early, late } = config.toleranceMin;
  const p = pragueNow(at, config.timezone);
  const delayMin = Math.max(0, Math.round((createdAt - at) / 60000));
  for (const [i, target] of targets.entries()) {
    const diff = p.minutes - toMinutes(target);
    if (Math.abs(diff) > early) continue;
    const window = windowName(kind, target, i);
    const base = `cron „${schedule}“ = ${p.date} ${p.hhmm} Praha (okno ${target}), zpoždění GitHubu ${delayMin} min`;
    if (delayMin <= late) return { go: true, late: false, window, target, delayMin, prague: p, reason: base };
    return { go: false, late: true, window, target, delayMin, prague: p, reason: `${base} — víc než ${late} min, běh se přeskočil` };
  }
  return { go: false, late: false, window: null, target: null, delayMin, prague: p, reason: `cron „${schedule}“ = ${p.date} ${p.hhmm} Praha, mimo okna ${targets.join(', ')} — ${scheduleZone ? 'časy ve workflow neodpovídají datům vlaku, pusťte `teamwain sync`' : 'druhý z páru UTC cronů (letní/zimní čas), neplatí'}` };
}

// ───────────────────────────── TRAIN-TIMER-1: serverový časovač (source=timer) ─────────────────────────────
// Časovač na serveru projektu volá workflow_dispatch se `source=timer` přesně v 11:30 / 12:00 / 19:30 / 20:00 Praha
// (a v 06:30 / 07:00 pro ranní okno, které guard pustí jen s RELEASE_MORNING_ENABLED=true).
// GitHub cron zůstává jako záloha a nesmí se spustit podruhé (dedupe podle display_title běhu: `source=<hodnota>`).
// Okno běhu z workflow_dispatch se nedá napsat do run-name (nezná hodiny), proto se odvozuje z `created_at` běhu.

export const SOURCES = ['manual', 'timer'];

/** Hodnota `source=…` z display_title běhu (run-name workflowu). `schedule` pro cron, null když chybí. */
export function runSource(displayTitle) {
  const m = /\bsource=([a-z]+)\b/.exec(displayTitle ?? '');
  return m ? m[1] : null;
}

/** Do kterého okna (a dne) patří běh vzniklý v `createdAt`? { date, window } nebo null, když mimo všechna okna. */
export function runWindow(createdAt, config, kind) {
  const m = matchWindow(createdAt, config, kind, { morning: true, hourly: true });
  return m.go ? { date: m.prague.date, window: m.window } : null;
}

/**
 * Smí běh se source=timer, vzniklý v `createdAt`, pokračovat? Časovač hlídá okno jako schedule: pražský čas běhu musí být
 * v okně (cíl − early … cíl + late z release-train.json). Mimo okno → go:false, late:true (guard pošle varování na oznámení).
 * @returns { go, late, window, target, prague, reason }
 */
export function matchTimer({ createdAt }, config, kind) {
  const m = matchWindow(createdAt, config, kind, { morning: true, hourly: true });
  if (m.go) return { go: true, late: false, window: m.window, target: m.target, prague: m.prague, reason: `časovač serveru: ${m.reason}` };
  // POUCENI(#1161): podnět (dispatch.mjs captain-event) přijde mimo toleranci slotu; okno `event` jen se zapnutým `captainEvent` a v jeho hodinách.
  // Bez sekce se nic nemění (zmeškaný slot dál tiše / pozdní 11:30 dál varuje). Test: __tests__/captain-event.test.mjs, hourly.test.mjs.
  const ev = kind === 'captain' ? captainEventConfig(config) : null;
  if (ev && inEventHours(m.prague, ev)) {
    return { go: true, late: false, window: 'event', target: m.prague.hhmm, prague: m.prague, reason: `kapitán na podnět (časovač serveru): ${m.prague.date} ${m.prague.hhmm} Praha, mimo toleranci slotu` };
  }
  // VLAK-HODINY-1: zmeškaný hodinový běh (zpoždění ≥ hourlyLate, nejvýš 60 min po slotu) se přeskočí TIŠE: další slot je za hodinu a hodinový
  // kapitán nemá cron zálohu, o které by se mělo varovat. Pozdní 11:30 / 19:30 (60–120 min po cíli, tedy po slotu 12:30 / 20:30) dál VARUJE.
  const slots = kind === 'captain' ? hourlySlots(config).map(toMinutes) : [];
  const now = m.prague.minutes;
  // POUCENI(#1151): s řadou přes celý den (VLAK-NOC-1) je předchozí slot v 00:00–00:29 poslední slot VČERA (23:30 → −30 min);
  // bez toho by zmeškaný 23:30 hlášený po půlnoci byl „mimo okno“ (late, 🟡 oznámení v noci). Test: __tests__/hourly.test.mjs.
  const prev = slots.filter((x) => x <= now).pop() ?? (slots.length ? slots.at(-1) - 1440 : undefined);
  const lateWindowRun = kind === 'captain' && config.windows.captain.map(toMinutes).some((t) => now - t >= 60 && now - t < 120);
  if (prev !== undefined && now - prev < 60 && !lateWindowRun) {
    return { go: false, late: false, window: 'hourly', target: null, prague: m.prague, reason: `hodinový slot kapitána: ${m.prague.date} ${m.prague.hhmm} Praha je víc než ${config.toleranceMin.hourlyLate ?? 20} min po slotu, běh se přeskočil (další slot je za hodinu)` };
  }
  return { go: false, late: true, window: null, target: null, prague: m.prague, reason: `časovač serveru spustil běh mimo okno: ${m.prague.date} ${m.prague.hhmm} Praha, okna ${namedTargets(config, kind, { morning: true, hourly: true }).map((t) => t.target).join(', ')} — běh se přeskočil` };
}

// ───────────────────────────── SHIP-B-SLOTY-1: kdy kapitán žádá o klepnutí u rizika B ─────────────────────────────


/**
 * Posílá tenhle běh kapitána žádost o klepnutí (job b_request)? `run` = výsledek guardu { go, window, target } + `dry`.
 *   • běh s cílem ze `riskB.tapSlots` (cron záloha i časovač serveru; 11:30 a 19:30 nesou jména noon / evening, ostatní hourly),
 *   • ruční ostrý běh (`window == manual`, ne dry-run), když `riskB.tapOnManual === true`,
 *   • hodinový slot mimo seznam, ranní okno mimo seznam a neplatný běh (go=false) = ne.
 *   • podnět (`window == event`, SAMOCHOD-10 #1161) = jako hodinový slot, do kterého padne jeho čas `target`; plán dá do žádosti jen PR bez živé žádosti.
 * Fail safe: `tapSlots` chybí, není neprázdné pole nebo v něm není jediné platné `HH:MM` → dřívější chování (jen noon a evening).
 */
export function tapRequested({ go, window, target, dry = false }, config) {
  if (!go) return false;
  if (window === 'manual') return !dry && config.riskB?.tapOnManual === true;
  const slots = Array.isArray(config.riskB?.tapSlots) ? config.riskB.tapSlots.filter((s) => typeof s === 'string' && HHMM_RE.test(s)) : [];
  if (!slots.length) return window === 'noon' || window === 'evening';
  // SAMOCHOD-10 (#1161): podnět = jako hodinový slot, do kterého padne (poslední slot ≤ čas podnětu; před prvním slotem poslední slot včera).
  if (window === 'event') {
    if (!HHMM_RE.test(target ?? '')) return false;
    const hs = hourlySlots(config);
    const slot = hs.filter((x) => toMinutes(x) <= toMinutes(target)).pop() ?? hs.at(-1);
    return typeof slot === 'string' && slots.includes(slot);
  }
  // Cron (matchSchedule) a záloha podle hodin cíl do výstupu guardu nedávají: noon / evening mají cíl v `windows.captain` (pořadí 0 / 1).
  const at = target ?? (window === 'noon' ? config.windows?.captain?.[0] : window === 'evening' ? config.windows?.captain?.[1] : undefined);
  return typeof at === 'string' && slots.includes(at);
}

const ACTIVE = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested']);

/** Běhy z `GET …/actions/workflows/<wf>/runs` (pole `workflow_runs`), které patří do daného dne a okna. */
function runsOfWindow(runs, { date, window }, config, kind) {
  return (runs ?? []).filter((r) => {
    const w = runWindow(new Date(r.created_at), config, kind);
    return w && w.date === date && w.window === window;
  });
}

/**
 * Existuje dnes pro stejné okno běh se source=timer? (cron záloha ho pak tiše přeskočí.)
 * VLAK-HODINY-1: počítá se i ZRUŠENÝ běh časovače. Skupina `release-train` drží jeden čekající běh, takže kapitána 11:30 / 19:30 čekajícího
 * za dlouhým hodinovým během zruší okno 12:00 / 20:00 dřív, než začne; pozdní cron záloha by ho pak pustila během nasazení.
 * @returns běh z API nebo null
 */
export function findTimerRun(runs, key, config, kind) {
  return runsOfWindow(runs, key, config, kind).find((r) => runSource(r.display_title) === 'timer') ?? null;
}

/** Běží nebo čeká už nějaký běh téhož workflowu pro stejné okno (jakéhokoli původu)? Idempotence serverového časovače. */
export function findActiveRun(runs, key, config, kind) {
  return runsOfWindow(runs, key, config, kind).find((r) => ACTIVE.has(r.status)) ?? null;
}

/**
 * VLAK-HODINY-1: běží nebo čeká nějaký běh (jakéhokoli okna a původu)? Hodinový kapitán se nesmí dispatchnout, dokud běží okno nasazení
 * (release-window.yml) ani nasazení (workflowy nasazení). Důvody viz docs/platform/release-train.md § 2.1a.
 */
export function findBusyRun(runs) {
  return (runs ?? []).find((r) => ACTIVE.has(r.status)) ?? null;
}
