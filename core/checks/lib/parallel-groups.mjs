// Ported from <upstream> scripts/lib/parallelGroups.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// scripts/lib/parallelGroups.mjs — souběžný běh SKUPIN kontrol v `check:full --parallel` (P4 BRANA-RYCHLE).
//
// PROČ: brána kapitána trvala 770 s, z toho jest funkcí 383 s a test:rules 224 s, vše za sebou. Jest ale musí zůstat
// JEDEN proces s heapem 4 GB (workery jsou 5× pomalejší a paměťově horší, 9. 10. 2026 OOM), proto se paralelně pouští
// celé skupiny, ne jest workery. Výstup každé skupiny se bufferuje a vypíše celý po jejím doběhnutí, v pevném pořadí
// skupin (ne podle toho, která doběhla první), aby byl log čitelný a porovnatelný mezi běhy.
//
// Čistý modul: skupiny dostávají `sink` (log/error do bufferu) a vracejí počet selhání; žádná znalost konkrétních kontrol.

import { format } from 'node:util';

/** Sink, který výstup jen sbírá; `flush(out)` ho vypíše na `out.log` / `out.error` ve stejném pořadí, v jakém vznikl. */
export function bufferSink() {
  const entries = [];
  return {
    log: (...a) => { entries.push(['log', format(...a)]); },
    error: (...a) => { entries.push(['error', format(...a)]); },
    entries,
    flush(out = console) { for (const [stream, text] of entries) out[stream](text); },
  };
}

/**
 * Pustí skupiny souběžně a vypíše je v pořadí zadání. Skupina = { label, run(sink) → Promise<počet selhání> }.
 * Výjimka ze skupiny = 1 selhání s hlášením (kontrola nesmí potichu zmizet). Vrací celkový počet selhání.
 */
export async function runGroupsParallel(groups, { now = Date.now, out = console } = {}) {
  const started = groups.map((g) => {
    const sink = bufferSink();
    const t0 = now();
    const done = Promise.resolve()
      .then(() => g.run(sink))
      .then((failed) => ({ failed: Number(failed) || 0 }), (err) => { sink.error(`  ❌ skupina „${g.label}“ spadla: ${err?.message ?? err}`); return { failed: 1 }; })
      .then((r) => ({ ...r, ms: now() - t0 }));
    return { g, sink, done };
  });
  let failed = 0;
  for (const { g, sink, done } of started) {
    const r = await done;
    sink.flush(out);
    out.log(`  ⏱ skupina „${g.label}“: ${(r.ms / 1000).toFixed(1)} s${r.failed ? ` (selhání: ${r.failed})` : ''}`);
    failed += r.failed;
  }
  return failed;
}

/**
 * Splits fast checks for `--parallel` into `secGate` (security gate, serial, first), `prereq` (serial, after it) and `rest` (the "other" group).
 * Which checks belong where is project data (`secGate` / `prerequisite` flags in the checks file), not a name list in code.
 * Order inside each part is kept; nothing is lost or duplicated. POUCENI(#643): the serial "SEC-GATE first" order must survive parallel mode.
 * @param {Array<{name:string, secGate?:boolean, prerequisite?:boolean}>} fast
 */
export function splitChecks(fast) {
  return {
    secGate: fast.filter((c) => c.secGate),
    prereq: fast.filter((c) => !c.secGate && c.prerequisite),
    rest: fast.filter((c) => !c.secGate && !c.prerequisite),
  };
}
