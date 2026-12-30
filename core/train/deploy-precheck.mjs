// Ported from <upstream> scripts/release/lib/deploy-precheck.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
// scripts/release/lib/deploy-precheck.mjs — SMYČKA-2 (#927, řez 2): předpoklady ručních nasazení (deploy-new-fn, deploy-admin-pm-fn,
// deploy-appcopy) se ověří v jobu `guard`, tedy PŘED ověřením a spotřebou schválení z kanálu oznámení. Selhání předpokladu = schválení zůstane
// platné (nic se nespotřebovalo) a oznámení řekne proč. Čisté funkce + tenká vrstva nad ghClient; testy: __tests__/deploy-precheck.test.mjs.
//
// POUCENI(#927): 4. 11. se 2× spotřebovalo `/schvaluji deploy-new-fn …` a běh nic nenasadil — kontrola otevřeného PR s otisky byla až
// v jobu deploy. Předpoklady patří před `approval.mjs consume`; chyba čtení = předpoklad nesplněn (fail closed), schválení se nespotřebuje.

const FN_RE = /^[A-Za-z0-9_]+$/;

/** Otevřená PR s otisky (`deploy-records/*`) z výpisu `GET /pulls?state=open` → `#N` seznam (vzestupně). */
export function openRecordsPrs(pulls, prefix) {
  // Port fix (review PR #74): '' = the deploy adapter writes no records (nothing to wait for); anything else that is not a string (an adapter
  // error, undefined) must not read as "no records PR" — throw, the callers turn it into a reason / no dispatch (fail closed).
  if (prefix instanceof Error) throw prefix;
  if (typeof prefix !== 'string') throw new Error('records branch prefix of the deploy adapter is not a string');
  if (!prefix) return [];
  return (Array.isArray(pulls) ? pulls : [])
    .filter((p) => typeof p?.head?.ref === 'string' && p.head.ref.startsWith(prefix) && Number.isInteger(p.number))
    .map((p) => p.number)
    .sort((a, b) => a - b);
}

/** Je funkce v evidenci (inventura `deploy` adaptéru = pole jednotek `{ name }`)? Neplatné jméno nebo evidence = ne (fail closed). */
export function inRegistry(units, name) {
  if (typeof name !== 'string' || !FN_RE.test(name)) return false;
  return Array.isArray(units) && units.some((f) => f?.name === name);
}

/** Jednořádkový důvod bez znaků, které by rozbily `GITHUB_OUTPUT` nebo Markdown v oznámení. */
export const cleanReason = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/[^\p{L}\p{N}_,.:;/#()→ -]/gu, '').slice(0, 300).trim();

/**
 * Vyhodnotí předpoklady. `listOpenPulls` = async () => pole PR (všechny stránky); `registry` = pole jednotek z `adapter.inventory` nebo Error při čtení; `prefix` = větve s otisky (`adapter.recordsBranchPrefix`, '' = žádné);
 * `fn` = jméno funkce nebo seznam `a,b` (jen deploy-new-fn; jinak undefined → kontrola evidence se nedělá).
 * @returns {{ ok: boolean, reasons: string[] }}
 */
export async function evaluatePrecheck({ listOpenPulls, registry, fn, prefix }) {
  const reasons = [];
  try {
    const open = openRecordsPrs(await listOpenPulls(), prefix);
    if (open.length) reasons.push(`čeká neslité PR s otisky z minulého nasazení (${open.map((n) => `#${n}`).join(' ')}) → slijte ho nebo zavřete, pak spusťte znovu`);
  } catch (err) {
    reasons.push(`nelze ověřit otevřená PR s otisky (${cleanReason(err?.status ? `HTTP ${err.status}` : err?.message).slice(0, 80)}) → spusťte znovu`);
  }
  if (fn !== undefined) {
    if (registry instanceof Error) reasons.push(`nelze přečíst evidenci funkcí (${cleanReason(registry.message).slice(0, 80)})`);
    // #1084: deploy-new-fn.yml nese i seznam `a,b,c` (jedno schválení na seznam) → každé jméno musí být v evidenci.
    else for (const f of String(fn).split(',')) if (!inRegistry(registry, f)) reasons.push(`funkce ${cleanReason(f).slice(0, 60) || '?'} není v evidenci funkcí na výchozí větvi → nejdřív slučte PR, které ji přidává`);
  }
  return { ok: reasons.length === 0, reasons };
}

/**
 * Zpráva do oznámení (TG-1): verdikt 🟡 na prvním řádku, jedna akce na řádek, odkaz na běh naposled. `reason` = výstup guardu
 * (důvody oddělené `; `). Čistá funkce.
 */
export function precheckMessage({ label, reason, runUrl }) {
  const name = cleanReason(label).slice(0, 40) || 'nasazení';
  const parts = cleanReason(reason).split(';').map((s) => s.trim()).filter(Boolean);
  const lines = [`🟡 ${name} se nespustilo — předpoklad nesplněn, schválení se NEspotřebovalo a platí dál`];
  for (const p of parts.length ? parts : ['důvod neznámý → podívejte se do běhu']) lines.push(`🟡 ${p}`);
  const url = String(runUrl ?? '').replace(/[^A-Za-z0-9_.:/#-]/g, '').slice(0, 200);
  if (url) lines.push(url);
  return lines.join('\n');
}
