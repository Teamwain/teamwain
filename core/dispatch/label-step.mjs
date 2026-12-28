// Ported from <upstream> scripts/ops/lib/dispatch-label.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md), split in three files (350 lines per file); port changes (T2l2) are listed in docs/rozhodnuti/T2l2-vyber-prace.md
// Port change (T2l2): the owner (OWNER_LOGIN upstream) = `actors` (trust.actors; empty = nobody = no label is ever given); the project paths (human gates, model-only paths, rule files, the canary) are data (`dispatch.label`, `labelRulesOf`).
import { readOnlyGh } from '#core/approval/recenzent-signer.mjs';
import { docsVerifyRuns, prTestsRuns } from '#core/gate/gate-status.mjs';
import { evaluateScope, loadIssueTouches, parseRefs, scopeConfig } from '#core/train/touches-scope.mjs';
import { SHA40, labelsOf } from './work-shared.mjs';
import { DEFAULT_LABEL_RULES, canaryFacts, isCanary } from './label-rules.mjs';
import { teamView } from './team-verdicts.mjs';
import { REVIEW_SHA_WAIT_MIN, canaryLabelCommentBody, dropCommentBody, exactChatOks, labelCheck, labelComments, labelCommentBody, labelProblems, labelWriter, ownRows } from './dispatch-label.mjs';

/**
 * I/O ve snímku (loadSnapshot): fakta pro štítek. Chyba čtení = výsledek „ne“ (fail closed), snímek ostatních PR to neshodí.
 * Draft se štítkem ready a štítkem Dispečera pro H → `statuses` (kontrola review-sha). Draft bez blokujících štítků s Refs a značkou Chatu
 * pro přesnou H → `docsVerify` (check runy H) a `labelScope` (touches-scope nad soubory PR a issue z Refs).
 */
export async function loadLabelFacts(ghIn, pr, { train, repair, entries = [], actors, rules = DEFAULT_LABEL_RULES, queueCfg, root }) {
  const gh = readOnlyGh(ghIn);
  const l = labelsOf(pr);
  const h = pr?.head?.sha;
  // HLIDAC-TOKU-3A (#1559): kanárek = 2 GET navíc (autor, větev, diff); do snímku jen odvozená fakta, chyba = bez podpisu.
  if (isCanary(pr, rules)) {
    try { pr.canary = canaryFacts(await gh.call('GET', `/pulls/${pr.number}`), await gh.call('GET', `/pulls/${pr.number}/files?per_page=5`), rules); } catch { pr.canary = { error: true }; }
  }
  if (!SHA40.test(h ?? '')) return;
  if (l.includes(train.labels.ready)) {
    // Štítek náš podle komentáře NEBO řádku evidence (komentář mohl selhat) — bez statusů by kontrola platný štítek sundala.
    if (labelComments(pr, h, actors).length === 0 && !ownRows(entries, pr.number, h).some((e) => e.key === `stitek:${pr.number}:${h}`)) return;
    try { pr.statuses = ((await gh.call('GET', `/commits/${h}/status`))?.statuses ?? []).map((s) => s.context); } catch { pr.statuses = []; }
    return;
  }
  // POUCENI(#2185): kapitán převádí PR z draftu před sloučením; bez statusů by labelCheck platný štítek sundal (kanárek #2124, 4. 12.).
  if (!pr.draft) return;
  if ([train.labels.blocked, repair.labels.needsHuman, repair.labels.needsRebase].some((x) => l.includes(x))) return;
  if (parseRefs(pr.body).length === 0 || exactChatOks(pr, actors).length === 0) return;
  try { pr.docsVerify = await docsVerifyRuns(gh, h); } catch { pr.docsVerify = { success: false, error: true }; }
  try { pr.prTests = await prTestsRuns(gh, h); } catch { pr.prTests = { success: false, error: true }; }
  try {
    const issues = [];
    for (const n of parseRefs(pr.body)) issues.push(await loadIssueTouches(gh, n));
    pr.labelScope = evaluateScope({ files: pr.files ?? [], issues, alwaysAllowed: scopeConfig(train, queueCfg, root)?.alwaysAllowed ?? [] });
  } catch { pr.labelScope = { status: 'unknown', outside: [] }; }
}

/**
 * Štítkový krok ticku (mimo gateByStage, nespouští LLM; běží v každém stupni kromě ⛔). `write` = tick v live a štítkový režim live;
 * jinak jen řádky a stínový řádek evidence (jednou na klíč). Řádky evidence: druh `stitek`, klíč `stitek:<N>:<H>[:sundat]`.
 * @returns {Promise<{ lines: string[], rows: object[] }>}  `rows` už jsou v `entries` (a v live zapsané přes `persist`)
 */
export async function labelStep({ client, snap, entries, now, mode, stage, write, repair, labels, persist = () => {}, actors, rules = DEFAULT_LABEL_RULES }) {
  const lines = [];
  const rows = [];
  if (stage === '⛔') return { lines: ['štítek: stupeň ⛔ — nic'], rows };
  const gh = client ? readOnlyGh(client) : null;
  const w = write && client ? labelWriter(client, { ready: labels.ready }) : null;
  const row = (target, key, vysledek) => {
    if (vysledek === 'stin' && entries.some((e) => e.key === key && e.vysledek === 'stin')) return;
    const e = { ts: now.toISOString(), mode, stupen: stage, druh: 'stitek', target, key, vysledek };
    entries.push(e); rows.push(e);
    if (vysledek !== 'stin') persist(e);
  };
  for (const pr of snap.prs ?? []) {
    const h = pr.head?.sha;
    for (const nt of teamView(pr, actors).notes) lines.push(`pozn.: ${nt.text}`); // T8h: conflict / foreign verdict, only numbers and logins
    const chk = labelCheck(pr, { repair, labels, entries, now, actors });
    if (chk === 'sundat') {
      const key = `stitek:${pr.number}:${h}:sundat`;
      if (!w) { lines.push(`stín: štítek #${pr.number} ${h.slice(0, 8)} — review-sha do ${REVIEW_SHA_WAIT_MIN} min nepřišel, sundal bych`); row(pr.number, key, 'stin'); continue; }
      try { await w.remove(pr.number); } catch (err) { row(pr.number, key, 'chyba'); lines.push(`štítek #${pr.number}: sundání selhalo (HTTP ${err?.status ?? '?'})`); continue; }
      row(pr.number, key, 'uspech'); // sundání je v evidenci i bez komentáře → vrácení štítku nevisí na komentáři
      try { await w.comment(pr.number, dropCommentBody(h)); } catch (err) { lines.push(`štítek #${pr.number}: komentář o sundání nejde zapsat (HTTP ${err?.status ?? '?'}) — vrácení jede z evidence`); }
      lines.push(`štítek #${pr.number} ${h.slice(0, 8)}: review-sha nepřišel — sundán`);
      continue;
    }
    if (chk) { if (chk === 'hotovo') lines.push(`štítek #${pr.number} ${h.slice(0, 8)}: review-sha na hlavě — hotovo`); continue; }
    if (labelProblems(pr, { repair, labels, repo: snap.repo, entries, actors, rules }).length > 0) continue;
    const key = `stitek:${pr.number}:${h}`;
    if (!w) { lines.push(`stín: štítek ready-to-ship ← #${pr.number} (${isCanary(pr, rules) ? 'kanárek' : 'chat-ok'} ${h.slice(0, 8)})`); row(pr.number, key, 'stin'); continue; }
    // Vazba na SHA (recenzent.md NIKDY 3): hlava a štítky znovu těsně před zápisem; jiná hlava / nový blokující štítek = nic.
    let fresh;
    try { fresh = await gh.call('GET', `/pulls/${pr.number}`); } catch (err) { lines.push(`štítek #${pr.number}: PR nejde znovu načíst (HTTP ${err?.status ?? '?'}) — příště`); continue; }
    const fl = labelsOf(fresh);
    if (fresh?.head?.sha !== h || !fresh?.draft || fresh?.state !== 'open' || [labels.ready, labels.blocked, repair.labels.needsHuman, repair.labels.needsRebase].some((x) => fl.includes(x))) {
      row(pr.number, key, 'beze-zmeny'); lines.push(`štítek #${pr.number}: hlava nebo štítky se změnily — nic`); continue;
    }
    try { await w.add(pr.number); } catch (err) { row(pr.number, key, 'chyba'); lines.push(`štítek #${pr.number}: přidání selhalo (HTTP ${err?.status ?? '?'}) — chybí PATu právo na štítky?`); continue; }
    row(pr.number, key, 'uspech');
    try { await w.comment(pr.number, isCanary(pr, rules) ? canaryLabelCommentBody(h) : labelCommentBody(h)); } catch (err) { lines.push(`štítek #${pr.number}: komentář nejde zapsat (HTTP ${err?.status ?? '?'}) — kontrola review-sha jede z evidence`); }
    lines.push(`štítek ready-to-ship ← #${pr.number} (${isCanary(pr, rules) ? 'kanárek' : 'chat-ok'} ${h.slice(0, 8)}), čeká na review-sha`);
  }
  return { lines, rows };
}
