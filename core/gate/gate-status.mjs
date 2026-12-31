// Ported from <upstream> scripts/release/lib/gate-status.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/release/lib/gate-status.mjs — BĚH Y: razítko brány jako commit status na hlavě PR (podklad pro ruleset masteru).
//
// Ruleset na master (scripts/github/ruleset-master.mjs) vyžaduje dvě kontroly:
//   • GATE_CONTEXT        `brana/check-full` — zelená brána check:full nad stromem, který se sloučí (kapitán, merge-pr.sh,
//                         docs-regenerate, AUTO-1 otisky). Zapisuje se VŽDY mimo job, ve kterém běžel kód z PR.
//   • DOCS_VERIFY_CONTEXT jméno checku jobu v docs-verify.yml (ověřeno z běhu na PR #478, 13. 10. 2026). Běží na každém PR
//                         (DOCS-GATE-1, bez `paths:`), ALE commit pushnutý GITHUB_TOKENem (update-branch kapitána, bot PR
//                         docs-regenerate, PR s otisky z jobu records) žádný workflow nespustí — hlava pak Docs Verify nemá.
//                         Tam ho zapíše stejná cesta jako razítko: brána check:full pouští tutéž sadu docs kontrol (ci-parity.js
//                         hlídá, že se seznam s docs-verify.yml nerozešel). Existující check run se NIKDY nepřepisuje.
//
// Čisté funkce + `stampGate` s vloženým klientem (ghClient z gh.mjs nebo adaptér `gh api`; v testech falešný). Nikdy nevyhazuje.

export const GATE_CONTEXT = 'brana/check-full';
export const DOCS_VERIFY_CONTEXT = 'Docs Verify (anchors, links, generated blocks, frontmatter/ledger/caps)';
// DISPECER-PR-TESTY-1: jméno jobu `pr-tests` v .github/workflows/pr-tests.yml (běží na každém PR bez `paths:`).
export const PR_TESTS_CONTEXT = 'PR testy';

/** Odkud razítko přišlo (jde do popisu statusu, ať je v GitHubu vidět, kdo ho zapsal). */
export const STAMP_SOURCES = Object.freeze({
  captain: 'kapitán',
  regen: 'docs-regenerate',
  records: 'AUTO-1 otisky',
  manual: 'merge-pr.sh',
  batch: 'dávka',
});

const SHA_RE = /^[0-9a-f]{40}$/;
const sleepDefault = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (e) => String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 200);

/**
 * Status `brana/check-full` pro výsledek brány. `null` = nic nezapisovat (brána neproběhla: skipped / cancelled / prázdné).
 * @param result  výsledek jobu brány (`needs.gate.result`) nebo 'success' | 'failure' z lokálního běhu
 * @param kind    'code' (plné check:full) | 'docs' (--docs-only) | 'records' (jen otisky, pojistka AUTO-1)
 * @param tree    strom, nad kterým brána běžela (volitelné, jen do popisu)
 */
export function gateStatusPayload({ result, kind = 'code', source = 'captain', tree = '', sha = '', targetUrl = '' }) {
  if (result !== 'success' && result !== 'failure') return null;
  const k = ['code', 'docs', 'records'].includes(kind) ? kind : 'code';
  const what = { code: 'check:full', docs: 'check:full --docs-only', records: 'jen otisky (pojistka AUTO-1)' }[k];
  const who = STAMP_SOURCES[source] ?? String(source).slice(0, 20);
  // AD: razítko dávkové brány nese strom, který brána viděla („dávka <strom>“) — hlava PR je k němu dotvořená (lib/batch-finish.mjs).
  const batch = source === 'batch' && tree ? `${who} ${tree.slice(0, 8)}` : who;
  const at = [source !== 'batch' && tree && `strom ${tree.slice(0, 8)}`, sha && `hlava ${sha.slice(0, 8)}`].filter(Boolean).join(', ');
  const description = `${result === 'success' ? '✅' : '❌'} ${what} · ${batch}${at ? ` · ${at}` : ''}`.slice(0, 140);
  return { state: result, context: GATE_CONTEXT, description, ...(targetUrl ? { target_url: targetUrl } : {}) };
}

/** Status Docs Verify zapsaný za zelenou bránou (jen když hlava žádný check run Docs Verify nemá). */
export function docsVerifyStatusPayload({ source = 'captain', kind = 'code', targetUrl = '' }) {
  const who = STAMP_SOURCES[source] ?? String(source).slice(0, 20);
  const how = kind === 'records' ? 'PR mění jen otisky, na které nemíří žádná kotva' : 'tytéž docs kontroly v check:full (ci-parity)';
  return { state: 'success', context: DOCS_VERIFY_CONTEXT, description: `✅ ${how} · ${who}`.slice(0, 140), ...(targetUrl ? { target_url: targetUrl } : {}) };
}

/** HTTP status chyby klienta: `err.status` (ghClient) nebo „HTTP 502“ v textu (adaptér `gh api`). */
const errStatus = (err) => Number(err?.status) || Number(/HTTP (\d{3})/.exec(String(err?.message ?? ''))?.[1]) || 0;
export const CHECK_RUNS_BACKOFF_MS = [2000, 4000, 8000];

/**
 * GET s opakováním jen při 5xx (3×, 2/4/8 s); 4xx a ostatní chyby hned dál (beze změny).
 * POUCENI(#1083): 5xx u check-runs nechal hlavu bez Docs Verify → ruleset 405 → ship-blocked. Přechodná chyba GitHubu
 * nesmí PR zablokovat; 4xx (práva, neexistující commit) dál končí jako dřív. Hlídá __tests__/dluh-1a-kapitan.test.mjs.
 */
export async function getRetry5xx(gh, path, { sleep = sleepDefault, backoffMs = CHECK_RUNS_BACKOFF_MS } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try { return await gh.call('GET', path); } catch (err) {
      const s = errStatus(err);
      if (s < 500 || s > 599 || attempt >= backoffMs.length) throw err;
      await sleep(backoffMs[attempt]);
    }
  }
}

/** Check runy Docs Verify na commitu: { count, completed, success }. */
export async function docsVerifyRuns(gh, sha, { sleep = sleepDefault } = {}) {
  const data = await getRetry5xx(gh, `/commits/${sha}/check-runs?check_name=${encodeURIComponent(DOCS_VERIFY_CONTEXT)}&filter=latest`, { sleep });
  const runs = Array.isArray(data?.check_runs) ? data.check_runs.filter((r) => r?.name === DOCS_VERIFY_CONTEXT) : [];
  return {
    count: runs.length,
    completed: runs.length > 0 && runs.every((r) => r.status === 'completed'),
    success: runs.length > 0 && runs.every((r) => r.status === 'completed' && ['success', 'neutral', 'skipped'].includes(r.conclusion)),
  };
}

/**
 * Check runy `PR testy` na commitu: { count, completed, success } (stejný tvar jako docsVerifyRuns).
 * POUCENI(#629): the newest run `skipped` (draft skipped by the caller) is NOT success — fail closed, a neglected head must not look green.
 * POUCENI(#1916): hlava bez jediného běhu není success (fail closed) — job běží na každém PR, žádný běh = ještě nezačal / nespustil se.
 */
export async function prTestsRuns(gh, sha, { sleep = sleepDefault } = {}) {
  const data = await getRetry5xx(gh, `/commits/${sha}/check-runs?check_name=${encodeURIComponent(PR_TESTS_CONTEXT)}&filter=latest`, { sleep });
  const all = Array.isArray(data?.check_runs) ? data.check_runs.filter((r) => r?.name === PR_TESTS_CONTEXT) : [];
  // Concurrency (cancel-in-progress) can leave a cancelled run next to a newer run on the same head: ignore cancelled runs
  // when any other run exists; all-cancelled stays fail closed (success false).
  const others = all.filter((r) => !(r.status === 'completed' && r.conclusion === 'cancelled'));
  const runs = others.length > 0 ? others : all;
  return {
    count: runs.length,
    completed: runs.length > 0 && runs.every((r) => r.status === 'completed'),
    success: runs.length > 0 && runs.every((r) => r.status === 'completed' && ['success', 'neutral'].includes(r.conclusion)),
  };
}

/**
 * Zapíše razítko brány (a podle `docsVerify` i Docs Verify) na `sha`.
 * @param docsVerify 'if-absent' = zapsat Docs Verify, když hlava nemá jeho check run (kapitán, bot PR, otisky z jobu records);
 *                   'wait'      = ruční cesta: počkat `graceMs`, jestli se check run objeví (push z účtu vlastníka ho spustí),
 *                                 pak na jeho konec (`maxWaitMs`); neobjeví-li se, zapsat jako u 'if-absent';
 *                   'skip'      = Docs Verify nechat na běhu v PR (record.mjs --pr: push z účtu vlastníka ho spustí sám);
 *                   jakýkoli řetězec v `docsVerifyBlocked` = Docs Verify NEzapisovat (důvod jde do výsledku).
 * @returns {{ ok: boolean, wrote: string[], notes: string[] }} ok=false jen když zápis selhal; nikdy nevyhazuje
 */
export async function stampGate(gh, {
  sha, result, kind = 'code', source = 'captain', tree = '', targetUrl = '',
  docsVerify = 'if-absent', docsVerifyBlocked = '', graceMs = 60_000, maxWaitMs = 20 * 60_000, pollMs = 15_000, sleep = sleepDefault,
}) {
  const wrote = [];
  const notes = [];
  if (!SHA_RE.test(sha ?? '')) return { ok: false, wrote, notes: ['sha chybí nebo nemá 40 znaků — razítko nezapsáno'] };
  const gate = gateStatusPayload({ result, kind, source, tree, sha, targetUrl });
  if (!gate) return { ok: true, wrote, notes: [`brána neproběhla („${result || 'neznámé'}“) — razítko se nezapisuje`] };
  try {
    await gh.call('POST', `/statuses/${sha}`, gate);
    wrote.push(`${GATE_CONTEXT}=${gate.state}`);
  } catch (err) {
    return { ok: false, wrote, notes: [`zápis ${GATE_CONTEXT} selhal: ${short(err)}`] };
  }
  if (result !== 'success') return { ok: true, wrote, notes };
  if (docsVerifyBlocked) { notes.push(`Docs Verify nezapsán: ${docsVerifyBlocked}`); return { ok: true, wrote, notes }; }
  if (docsVerify === 'skip') { notes.push('Docs Verify nechán na běhu v PR'); return { ok: true, wrote, notes }; }
  try {
    let runs = await docsVerifyRuns(gh, sha, { sleep });
    if (docsVerify === 'wait') {
      for (let waited = 0; runs.count === 0 && waited < graceMs; waited += pollMs) { await sleep(pollMs); runs = await docsVerifyRuns(gh, sha, { sleep }); }
      for (let waited = 0; runs.count > 0 && !runs.completed && waited < maxWaitMs; waited += pollMs) { await sleep(pollMs); runs = await docsVerifyRuns(gh, sha, { sleep }); }
    }
    if (runs.count > 0) {
      notes.push(`Docs Verify už na hlavě běží (${runs.completed ? (runs.success ? 'zelený' : 'ČERVENÝ') : 'nedoběhl'}) — nepřepisuje se`);
      return { ok: true, wrote, notes };
    }
    const dv = docsVerifyStatusPayload({ source, kind, targetUrl });
    await gh.call('POST', `/statuses/${sha}`, dv);
    wrote.push(`Docs Verify=${dv.state}`);
  } catch (err) {
    return { ok: false, wrote, notes: [...notes, `Docs Verify: ${short(err)}`] };
  }
  return { ok: true, wrote, notes };
}

/**
 * Co udělá `finish` s výsledkem brány: success → sloučit; failure → ship-blocked; cokoli jiného (cancelled, skipped, prázdné) → nic.
 * POUCENI(#1083): zrušený běh (timeout, cancel, souběh) nechával `ship-blocked` + sundaný `ready-to-ship` + draft, i když chyba PR nebyla.
 * Neproběhlá brána štítky nemění (ready-to-ship zůstane, další běh to zkusí znovu); nikdy se tím nesloučí. Výjimka (recenze #1086, bod 3):
 * DRUHÉ `cancelled` na téže hlavě (`priorCancels` ≥ 1) = ship-blocked — visící check:full by jinak vytěžoval runner brány v každém běhu.
 */
export function gateVerdict(result, { priorCancels = 0, infra = false, priorInfra = 0, infraStep = '' } = {}) {
  if (result === 'success') return { action: 'merge' };
  // DLUH-131 (#1219): pád brány na infrastruktuře (runner, stažení akce) = 1× znovu, blok až podruhé na téže hlavě. Nikdy merge; `infra` jen přesně `true`.
  if (result === 'failure' && infra === true) {
    if (priorInfra >= 1) return { action: 'block', reason: 'brána 2× padla na infrastruktuře na stejné hlavě (runner / stažení akce) — zkuste bránu znovu pustit ručně, nebo pushněte novou hlavu', infra: true };
    return { action: 'skip', infra: true, reason: `🔧 Brána padla na infrastruktuře${infraStep ? ` (krok ${infraStep})` : ''} — štítky beze změny, kapitán to zkusí znovu` };
  }
  if (result === 'failure') return { action: 'block', reason: 'plná brána (check:full) skončila „failure“' };
  if (result === 'cancelled' && priorCancels >= 1) return { action: 'block', reason: 'brána 2× zrušena (timeout?) na stejné hlavě — check:full nejspíš visí, opravte ji, nebo ji pusťte ručně' };
  return { action: 'skip', reason: `brána neproběhla („${result || 'neznámé'}“) — štítky beze změny, PR půjde znovu v dalším běhu` };
}

/** Značka komentáře kapitána o zrušené bráně (jedna na hlavu); podle ní `finish` pozná druhé zrušení na téže hlavě. */
export const GATE_CANCEL_MARK = '<!-- captain:gate-cancelled sha=';
const GATE_BOT = 'github-actions[bot]';

/** Kolikrát už kapitán (komentář od github-actions[bot] se značkou) zaznamenal zrušenou bránu na hlavě `sha`. */
export const countGateCancels = (comments, sha) => (comments ?? []).filter((c) => c?.user?.login === GATE_BOT && String(c.body ?? '').startsWith(`${GATE_CANCEL_MARK}${sha} -->`)).length;

/** Text komentáře o prvním zrušení brány na hlavě (značka nese SHA). */
export function gateCancelNote(sha, runUrl = '') {
  return `${GATE_CANCEL_MARK}${sha} -->\n⏸️ Brána \`check:full\` na hlavě \`${sha.slice(0, 8)}\` byla zrušena (timeout nebo zrušený běh). Štítky zůstávají, kapitán to zkusí znovu v dalším běhu; druhé zrušení na téže hlavě = \`ship-blocked\`.\n\n${runUrl ? `Běh: ${runUrl}\n\n` : ''}---\n_Generated by [Claude Code](https://claude.ai/code)_`;
}

/** DLUH-131 (#1219): značka komentáře kapitána o pádu brány na infrastruktuře (jedna na hlavu; u dávky otisk hlav). Zvlášť od zrušení. */
export const GATE_INFRA_MARK = '<!-- captain:gate-infra sha=';

/** Kolikrát už kapitán (komentář od github-actions[bot] se značkou) zaznamenal infra pád brány na hlavě `sha`. Jiná hlava / jiný autor se nepočítá. */
export const countGateInfra = (comments, sha) => (comments ?? []).filter((c) => c?.user?.login === GATE_BOT && String(c.body ?? '').startsWith(`${GATE_INFRA_MARK}${sha} -->`)).length;

/** Text komentáře o prvním infra pádu brány (značka nese SHA). Neříká „opraví Opravář“ — PR nemá `ship-blocked`, Opravář se nespouští. */
export function gateInfraNote(sha, runUrl = '', step = '') {
  const what = step ? ` (krok ${step})` : '';
  return `${GATE_INFRA_MARK}${sha} -->\n🔧 Brána padla na infrastruktuře${what} — štítky beze změny, kapitán to zkusí znovu. Hlava \`${sha.slice(0, 8)}\`: druhý infra pád na téže hlavě = \`ship-blocked\`.\n\n${runUrl ? `Běh: ${runUrl}\n\n` : ''}---\n_Generated by [Claude Code](https://claude.ai/code)_`;
}
