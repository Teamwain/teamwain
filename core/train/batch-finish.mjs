// Ported from <upstream> scripts/release/lib/batch-finish.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — merge after the batch gate (finish_batch). Token with write access, NO PR code (GitHub API only).
// Generalised (docs/rozhodnuti/T2c2c-davky.md): `defaultBranch` instead of master, every merge goes through `mergePr` (head check, `vetoCheck` right before PUT, `sha`; NO direct PUT /merge here),
// `names` / `allowlist` of the project are passed on. The preflight, the drift and the tree invariants are 1:1.
import { blockPr, mergePr } from '#core/train/captain.mjs';
import { preflight, checkInvariant } from './batch-manifest.mjs';
import { masterDrift } from './batch-drift.mjs';
import { mergeWaiting, sleep } from './batch-merge-wait.mjs';
// #2113: syncHead (+ the captain marker status before the branch moves) lives in captain-sync-mark.mjs (350-line limit), as upstream.
import { syncHead, refPath } from './captain-sync-mark.mjs';
import { classifyRunGate } from '#core/train/gate-infra.mjs';
import { countGateInfra, gateInfraNote } from '#core/gate/gate-status.mjs';
import { createHash } from 'node:crypto';

export const MASTER_RED_LABEL = 'master-red';

/** Sha and tree of the default branch tip. */
export async function masterHead(gh, defaultBranch) {
  const ref = await gh.call('GET', `/git/ref/heads/${encodeURIComponent(defaultBranch)}`);
  const sha = ref.object.sha;
  const commit = await gh.call('GET', `/git/commits/${sha}`);
  return { sha, tree: commit.tree.sha };
}


/** PR pro preflight: sha hlavičky, nebo null, když už není otevřené / nemá štítek ready-to-ship. */
async function livePull(gh, cfg, n) {
  const pull = await gh.call('GET', `/pulls/${n}`);
  const ok = pull.state === 'open' && pull.labels.some((l) => l.name === cfg.labels.ready);
  return { pull, head: ok ? pull.head.sha : null };
}

/** Otisk hlav všech PR dávky (40 hex jako SHA): „stejné hlavy“ = stejná dávka. Jiná hlava kteréhokoli PR = nová dávka = znovu první pokus. */
export const batchHeadsKey = (manifest) => createHash('sha1').update(manifest.entries.map((e) => `${e.n}:${e.head}`).join('\n')).digest('hex');

/**
 * DLUH-131 (#1219): červená brána celé dávky (gate0) kvůli infrastruktuře (runner, stažení akce) není chyba žádného PR.
 * Poprvé na téže dávce → rozhodnutí `{ merge: 0, infra: true }` (žádný viník, žádné půlení, štítky beze změny) + značka v komentáři prvního PR;
 * podruhé (značka už je) nebo cokoli nejasného (chyba API, nečitelné komentáře, brána PR) → `null` = dnešní chování. Nikdy nevyhazuje.
 * @param ids { runId, attempt } běhu (GITHUB_RUN_ID / GITHUB_RUN_ATTEMPT)
 */
export async function gateInfraDecision({ gh, manifest, ids, runUrl = '' }) {
  try {
    const first = manifest.entries[0];
    if (!first) return null;
    const c = await classifyRunGate(gh, { ...ids, nameIncludes: 'Brána — celá dávka' });
    if (c.kind !== 'infra') return null;
    const key = batchHeadsKey(manifest);
    if (countGateInfra(await gh.paginate(`/issues/${first.n}/comments`, { strict: true }), key) >= 1) return null;
    await gh.call('POST', `/issues/${first.n}/comments`, { body: gateInfraNote(key, runUrl, c.step) });
    return { merge: 0, infra: true, infraStep: c.step };
  } catch { return null; }
}

/** Issue `master-red` (nic se nevrací automaticky — rozhodnutí je na člověku). */
export async function openMasterRedIssue(gh, { title, body }) {
  return gh.call('POST', '/issues', { title, body, labels: [MASTER_RED_LABEL] });
}

/**
 * @param decision { merge, culprit, kind, abort?, undecided?, probes?, runUrl? } — merge = délka otestovaného zeleného prefixu
 * @returns { results: [{ n, status: 'merged'|'blocked'|'skipped', reason, resolved? }], merged: number[], stop: null | { kind, reason, partial }, invariant: null | {…}, issue: null | { number } }
 *   stop.partial = true: po prvním sloučení se něco pokazilo, master stojí na mezistromu, který nikdo samostatně netestoval → alert + issue
 */
export async function finishBatch({ gh, cfg, manifest, decision, stampFn, defaultBranch, names, allowlist, runUrl = '', sleepFn = sleep, waitMs = 300_000, pollMs = 3000, checksWaitMs = 600_000, checksPollMs = 15_000, vetoCheck = null, ghWf = null, lang }) {
  if (typeof defaultBranch !== 'string' || !defaultBranch) throw new Error('finishBatch: defaultBranch is required (fail closed)');
  const headOf = () => masterHead(gh, defaultBranch);
  let entries = manifest.entries;
  const m = decision.merge ?? 0;
  const results = new Map(entries.map((e) => [e.n, { n: e.n, status: 'skipped', reason: 'čeká na příští běh', ...(e.resolved ? { resolved: e.resolved } : {}) }]));
  const set = (n, patch) => results.set(n, { ...results.get(n), ...patch });
  let drift = null;
  const out = (extra) => ({ results: [...results.values()], merged: [], stop: null, invariant: null, issue: null, drift, ...extra });

  // DLUH-131: infra pád brány dávky — nikdo není viník, štítky zůstávají, další běh dávku vezme znovu (poznámka jde do souhrnu přes `stop`).
  if (decision.infra) {
    const reason = `brána dávky padla na infrastruktuře${decision.infraStep ? ` (krok ${decision.infraStep})` : ''} — bez viníka a bez půlení`;
    for (const e of entries) set(e.n, { reason: '🔧 brána dávky padla na infrastruktuře — štítky beze změny, příští běh to zkusí znovu' });
    return out({ stop: { kind: 'infra', reason, partial: false } });
  }

  if (decision.abort) {
    for (const e of entries) set(e.n, { reason: `dávková brána nedoběhla (${decision.abort}) — nic se nesloučilo, PR čekají na příští běh` });
    return out({ stop: { kind: 'abort', reason: decision.abort, partial: false } });
  }

  // Za otestovaným prefixem: nic se s nimi v tomhle běhu nedělá (žádné další brány).
  const c = decision.culprit;
  entries.slice(m).forEach((e, i) => {
    const idx = m + i + 1;
    set(e.n, { reason: c && idx > c ? `za viníkem #${entries[c - 1].n} — čeká na příští běh (v tomhle běhu už další brána není)` : decision.undecided ? 'bez rozhodnutí (strop sond půlení) — čeká na příští běh' : 'čeká na příští běh' });
  });

  // Viník: ship-blocked + komentář (jen když se jeho hlava od brány nezměnila — nový push mohl chybu opravit).
  if (c) {
    const e = entries[c - 1];
    const { pull, head } = await livePull(gh, cfg, e.n);
    if (head === e.head) {
      const reason = `dávková brána (check:full nad ${c} PR v pořadí) zčervenala právě s tímhle PR${decision.probes ? ` (půlením, ${decision.probes} dalších bran)` : ''}`;
      await blockPr(gh, cfg, e.n, reason, runUrl, { sha: e.head, lang });
      set(e.n, { status: 'blocked', reason });
    } else {
      set(e.n, { reason: `podle brány viník, ale hlava PR se mezitím změnila${pull.state !== 'open' ? ' (PR už není otevřené)' : ''} — vezme ho příští běh` });
    }
  }
  if (m === 0) return out({});

  // Preflight: nic se nesloučí, dokud nesedí master a hlavičky celého prefixu.
  const master0 = await headOf();
  const heads = {};
  for (const e of entries.slice(0, m)) heads[e.n] = (await livePull(gh, cfg, e.n)).head;
  const dr = master0.sha !== manifest.base ? await masterDrift(gh, { manifest, m, master: master0, allowlist }) : null;
  const pf = preflight({ manifest, merge: m, masterSha: master0.sha, heads, drift: dr });
  if (!pf.ok) {
    for (const e of entries.slice(0, m)) set(e.n, { reason: pf.kind === 'head' && e.n === pf.n ? `vyřazeno z dávky: ${pf.reason}` : `dávka zastavena před slučováním (${pf.reason}) — čeká na příští běh` });
    return out({ stop: { kind: pf.kind, reason: pf.reason, partial: false } });
  }
  if (pf.drift) {
    // Stromy položek prefixu = otestovaný strom + drift; syncHead, kontrola squash stromu i invariant jedou proti nim.
    entries = entries.map((e, i) => (i < m ? { ...e, tree: dr.trees[e.n] } : e));
    drift = { ...pf.drift, note: `master se pohnul jen o otisky/docs (${pf.drift.files.length} souborů, ${pf.drift.from.slice(0, 8)} → ${pf.drift.to.slice(0, 8)}) — sloučeno bez nové brány` };
    console.log(`🎯 ${drift.note}`);
  }

  // VETO-B2-5 (#1010): důvod zastavení, nebo null. `block === true` navíc PR zablokuje (blockPr).
  const vetoStop = async (e) => {
    if (!vetoCheck) return null;
    let v;
    try { v = await vetoCheck({ n: e.n, sha: e.head, resolved: e.resolved ?? [] }); } catch (err) { v = { ok: false, quiet: true, reason: `kontrola veta selhala (${String(err?.message ?? err).slice(0, 120)})` }; }
    if (v?.ok) return null;
    const reason = `veto: ${v?.reason ?? 'kontrola veta bez odpovědi'}`;
    if (v?.block === true) { await blockPr(gh, cfg, e.n, reason, runUrl, { sha: e.head, lang }); set(e.n, { status: 'blocked' }); }
    return reason;
  };

  const merged = [];
  let expected = pf.drift ? master0.sha : manifest.base;
  // `from` = první položka, která se už nesloučí (u neshody stromu je to další za právě sloučenou); `i` = položka, u které se to stalo.
  const stopAt = async (i, kind, reason, from = i) => {
    for (const e of entries.slice(from, m)) set(e.n, { reason: from === i && e.n === entries[i].n ? reason : `dávka zastavena u #${entries[i].n} — čeká na příští běh` });
    const partial = merged.length > 0;
    let issue = null;
    if (partial) {
      issue = await openMasterRedIssue(gh, {
        title: `master stojí na neotestovaném mezistromu dávky ${manifest.run} — kapitán se zastavil`,
        body: [
          `Dávka kapitána (běh ${manifest.run}) se zastavila po sloučení ${merged.length} z ${m} PR: **${reason}**.`,
          '',
          `Sloučeno: ${merged.map((n) => `#${n}`).join(', ')}. Master (${expected.slice(0, 8)}) je tedy strom prefixu ${merged.length} dávky, který bránou samostatně neprošel (brána testovala prefix ${m}).`,
          `Nic se automaticky nevrací. Zbylá PR zůstávají se štítkem \`${cfg.labels.ready}\` a vezme je příští běh.`,
          `Větev dávky \`${manifest.branch}\` zůstala pro rozbor. Co dál: porovnejte strom masteru s \`${entries[merged.length - 1].tree}\`, případně spusťte check:full nad masterem.`,
          runUrl ? `\nBěh: ${runUrl}` : '',
          '\n---\n_Generated by [Claude Code](https://claude.ai/code)_',
        ].join('\n'),
      });
    }
    return out({ merged, stop: { kind, reason, partial }, issue: issue ? { number: issue.number } : null });
  };

  for (let i = 0; i < m; i += 1) {
    const e = entries[i];
    const cur = await headOf();
    if (cur.sha !== expected) return stopAt(i, 'master', `master se pohnul během slučování (čekáno ${expected.slice(0, 8)}, je ${cur.sha.slice(0, 8)})`);
    const { pull, head } = await livePull(gh, cfg, e.n);
    if (head !== e.head) return stopAt(i, 'head', `hlavička PR se změnila po bráně (${e.head.slice(0, 8)} → ${String(head ?? pull.head.sha).slice(0, 8)})`);
    const s = await syncHead(gh, { pull, entry: e, expected, sleepFn, waitMs, pollMs, ghWf, runUrl });
    if (!s.ok) return stopAt(i, 'sync', s.reason);
    const st = await stampFn({ sha: s.sha, tree: e.tree });
    if (!st.ok) return stopAt(i, 'stamp', `razítko brány se nezapsalo (${st.reason ?? 'bez důvodu'})`);
    // VETO-B2-5 (#1010): veto těsně před sloučením na ověřené hlavě `e.head` (i po syncHead — řetěz 1. rodičů ji projde); bez vetoCheck = beze změny.
    const vt = await vetoStop(e);
    if (vt) return stopAt(i, 'veto', vt);
    // POUCENI(#1316): při čekání na kontroly se před každým opakováním znovu ověří štítek / stav PR, hlava i veto (fail-closed).
    const recheck = async () => {
      const live = await livePull(gh, cfg, e.n).catch(() => null);
      if (!live || live.head !== s.sha) return { kind: 'head', reason: live?.head === null ? `PR při čekání na kontroly přišlo o štítek ${cfg.labels.ready} nebo už není otevřené` : `hlavička PR se změnila při čekání na kontroly (${s.sha.slice(0, 8)} → ${String(live?.pull?.head?.sha ?? '?').slice(0, 8)})` };
      const v = await vetoStop(e);
      return v ? { kind: 'veto', reason: v } : null;
    };
    // Port: every merge of the batch is `mergePr` (head vs `sha`, base = default branch, `vetoCheck` right before PUT, `sha` of the verified head). No other PUT /merge exists here.
    const mergeVeto = vetoCheck ? ({ n, sha }) => vetoCheck({ n, sha, resolved: e.resolved ?? [] }) : null;
    const mergeFn = () => mergePr(gh, e.n, s.sha, { names, allowlist, defaultBranch, vetoCheck: mergeVeto });
    const r = await mergeWaiting(gh, { n: e.n, sha: s.sha, expected, mergeFn, masterHead: headOf, sleepFn, checksWaitMs, checksPollMs, recheck });
    if (!r.ok && !r.stop && !r.quiet && /^veto:/.test(r.reason ?? '')) { await blockPr(gh, cfg, e.n, r.reason, runUrl, { sha: e.head, lang }); set(e.n, { status: 'blocked' }); }
    if (!r.ok) return stopAt(i, r.stop?.kind ?? (/^veto:/.test(r.reason ?? '') ? 'veto' : 'merge'), r.stop?.reason ?? r.reason);
    const mc = await gh.call('GET', `/git/commits/${r.commit}`);
    if (mc.tree.sha !== e.tree) {
      merged.push(e.n); expected = r.commit; set(e.n, { status: 'merged', reason: r.commit.slice(0, 8) });
      return stopAt(i, 'tree', `strom squash commitu #${e.n} (${mc.tree.sha.slice(0, 8)}) není strom z manifestu (${e.tree.slice(0, 8)})`, i + 1);
    }
    merged.push(e.n);
    expected = r.commit;
    set(e.n, { status: 'merged', reason: r.commit.slice(0, 8) });
  }

  // INVARIANT: master == otestovaný strom prefixu. Master, který se mezitím pohnul jinak (cizí sloučení), poruchou dávky není.
  const fin = await headOf();
  const expectedTree = entries[m - 1].tree;
  let invariant;
  if (fin.sha === expected) invariant = { ...checkInvariant({ masterTree: fin.tree, expectedTree }), ...(drift ? { drift: drift.note } : {}) };
  else invariant = { ok: true, moved: true, expected: expectedTree, actual: fin.tree, note: `master se po posledním sloučení pohnul (${expected.slice(0, 8)} → ${fin.sha.slice(0, 8)}) — strom naší poslední položky sedí, invariant se na vrcholu neověřuje`, ...(drift ? { drift: drift.note } : {}) };
  if (!invariant.ok) {
    const issue = await openMasterRedIssue(gh, {
      title: `master ≠ otestovaný strom dávky ${manifest.run} — kapitán se zastavil`,
      body: [
        `Po posledním sloučení dávky (běh ${manifest.run}, ${m} PR) **strom masteru není strom, který prošel bránou**.`,
        '',
        `Strom masteru: \`${invariant.actual}\``,
        `Strom otestované dávky: \`${invariant.expected}\``,
        `Sloučeno: ${merged.map((n) => `#${n}`).join(', ')}.`,
        `Nic se automaticky nevrací (rozhodněte sami: revert, nebo ověření check:full nad masterem). Větev dávky \`${manifest.branch}\` zůstala pro rozbor.`,
        runUrl ? `\nBěh: ${runUrl}` : '',
        '\n---\n_Generated by [Claude Code](https://claude.ai/code)_',
      ].join('\n'),
    });
    return out({ merged, invariant, issue: { number: issue.number }, stop: { kind: 'invariant', reason: invariant.reason, partial: true } });
  }
  return out({ merged, invariant });
}


/** Smaže dočasnou větev dávky (chyba nevadí; zůstane po ní jen stará větev, kterou příští prepare uklidí). */
export async function deleteBatchBranch(gh, manifest) {
  const r = await gh.raw('DELETE', `/git/refs/heads/${refPath(manifest.branch)}`);
  return r.status === 204 || r.status === 422 || r.status === 404;
}
