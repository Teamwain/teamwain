// Ported from <upstream> scripts/release/lib/batch-finish.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — part: mergeWaiting (split for the 350-line limit; `syncHead` + `refPath` moved to captain-sync-mark.mjs as upstream #2113).
// Port generalisation: none in the logic; the caller passes mergeFn (= mergePr with the project's defaultBranch / names / allowlist / vetoCheck) and the master reader.
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * POUCENI(#1316): push větve PR tokenem s právem workflows (PAT) spouští workflowy (`GITHUB_TOKEN` ne) → na nové hlavě běží povinná kontrola (Docs Verify)
 * a okamžitý squash dostane HTTP 405 „Required status check … is in progress“. Čeká se a opakuje jen nad stejným masterem a stejnou hlavou (nikdy merge jiné SHA).
 * POUCENI(#1342): 15. 11. „is queued“ (kontrola čeká na runner po přepnutí draft → ready) dřív dával okamžitý STOP a hodinu zpoždění; čeká se jako u „in progress“.
 * @returns mergePr výsledek, nebo { ok: false, stop: { kind, reason } } když se mezitím pohnul master / hlava PR
 */
export async function mergeWaiting(gh, { n, sha, expected, mergeFn, masterHead, sleepFn, checksWaitMs, checksPollMs, recheck = null }) {
  let r = await mergeFn();
  let waited = 0;
  while (!r.ok && /HTTP 405:[\s\S]*(is in progress|is queued|Expected)/i.test(r.reason ?? '')) {
    if (!/is in progress|is queued/i.test(r.reason)) {
      // Kontrola ještě neběží („Expected“): červená už hotová kontrola = STOP bez čekání do limitu.
      let runs = [];
      try { runs = (await gh.call('GET', `/commits/${sha}/check-runs`))?.check_runs ?? []; } catch { /* bez čtení čekáme dál */ }
      const bad = runs.find((c) => ['failure', 'timed_out', 'cancelled'].includes(c.conclusion));
      if (bad) return { ok: false, reason: `povinná kontrola „${bad.name}“ je červená (${bad.conclusion}): ${r.reason}` };
    }
    if (waited >= checksWaitMs) return { ok: false, reason: `povinné kontroly nedoběhly do ${Math.round(checksWaitMs / 1000)} s: ${r.reason}` };
    await sleepFn(checksPollMs);
    waited += checksPollMs;
    console.log(`⏳ #${n}: čekám na povinné kontroly nové hlavy ${sha.slice(0, 8)} (${Math.round(waited / 1000)} s)`);
    const cur = await masterHead();
    if (cur.sha !== expected) return { ok: false, stop: { kind: 'master', reason: `master se pohnul při čekání na kontroly (čekáno ${expected.slice(0, 8)}, je ${cur.sha.slice(0, 8)})` } };
    const stop = recheck ? await recheck() : null;
    if (stop) return { ok: false, stop };
    r = await mergeFn();
  }
  return r;
}
