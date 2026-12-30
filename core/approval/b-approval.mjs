// Ported from <upstream> scripts/release/lib/b-approval.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/release/lib/b-approval.mjs — SHIP-B-1: jedno klepnutí na seznam PR s rizikem B (změny řídicího systému). Docs: docs/platform/release-train.md § 2.4d.
// Jádro drží jen bezpečnostní část: HMAC značky v commit statusech a jejich ověření. Doručení žádosti a příjem klepnutí (tlačítka, formát odpovědi)
// je věc kanálu — adapter `approve` (`deliver`, `parseResponse`). Rozhodnutí: docs/rozhodnuti/T2c2a-schvalovani.md.
//
// Tok:
//   1. Kapitán (b_request): PR s rizikem B, se štítkem od aktéra z trust.actors a s platnou vazbou SHA (reviewPr) dostane na hlavu status
//      `release-train/b-approval` = pending s otiskem HMAC(klíč, "b:<akce>:<běh>:<PR>:<sha>:<nonce>:<t>"), kde `t` je čas vydání; Schválit a Zamítnout
//      mají každé vlastní nonce i otisk (`n=` / `x=`). JEDNA žádost na seznam PR jde do kanálu (`approve.deliver`), tokeny tlačítek generuje jádro.
//   2. Schvalovatel klepne → kanál odpověď rozparsuje (`approve.parseResponse`) a spustí ověření/zápis (`applyTap`): ověří ZNOVU stav každého PR a zapíše
//      Schválit → success s otiskem `ok=`, Zamítnout → failure + ship-blocked + needs-human + komentář. PR, jehož hlava se mezitím změnila, vypadne.
//   3. Kapitán (i hodinový) pustí PR s rizikem B jen se success statusem s platným `ok=` na přesné hlavě (`checkApproved`, job verify).
//
// Proč dva otisky: `n=` (pending) odvodí nonce z tlačítka, `ok=` (success) nonce nepotřebuje — kapitán ho neznal a znát nemá. Oba
// počítá jen kdo má klíč RELEASE_APPROVAL_HMAC_KEY; status jako github-actions[bot] umí založit i workflow v PR, ale bez klíče nepodvrhne ani pending,
// ani success.
//
// Jednorázovost (SHIP-B-2): žádost je vyřízená, když má hlava v kontextu JAKÝKOLI terminální status (success / failure / error) vzniklý od
// času vydání `t`. Statusy commitu se nedají smazat (běh workflow ano), takže znovu zapsaný starý pending popis (`r= t= n= x=`) po zamítnutí nic
// neoživí: terminální status je pod ním. Nová žádost kapitána má nové `t` novější než každý dřívější terminální status → platí.
//
// Čisté funkce + funkce nad vloženým klientem GitHubu (testy: __tests__/b-approval.test.mjs). Zrcadlo ověření je v releaseApproval.ts.

import { randomBytes } from 'node:crypto';
import { isTrustedActor, reviewMark, reviewDescription, REVIEW_CONTEXT } from './review-record.mjs';
import { derivationStep, MAX_DERIVATION_STEPS, assertBaseRef } from '#core/merge/head-derivation.mjs';
import { safeDeliver } from './deliver.mjs';
import { editedVerdict, hasRole, isEdited, tapSelfProblem } from './team.mjs';
import { hasKey, hmac, safeEqual, latestOf, bOkMark, approvedDescription, approvedHint, tapRunUrl } from './b-approval-ok.mjs';
import { markPattern, accepts, includesWord } from '#core/protocol/tokens.mjs';
import { translator, isLanguage, pickLanguage, LEGACY_LANGUAGE } from '#core/i18n/index.mjs';

const trOf = (lang) => translator(isLanguage(lang) ? lang : LEGACY_LANGUAGE);

// VETO-B2-1: the `ok=` approval lives in b-approval-ok.mjs (one source); callers keep importing it from here under the same names.
export { latestOf, bOkMark, approvedDescription, checkApproved, bApprovalOk, bApprovalChainOk, chainVetoReason, vetoReason, approvedHint, B_OK_TTL_MS, B_REJECT_CONTEXT } from './b-approval-ok.mjs';

export const B_CONTEXT = 'release-train/b-approval';
export const B_CREATOR = 'github-actions[bot]';
export const B_TTL_MS = 24 * 3600 * 1000;
export const B_TAP_WORKFLOW = 'release-b-tap.yml';
export const B_KEY_NAME = 'RELEASE_APPROVAL_HMAC_KEY';
// Most PRs one request (one delivery with one pair of button tokens) carries; the channel may accept fewer (it answers `sent: false`).
export const B_MAX_PRS = 6;

const NONCE_RE = /^[A-Za-z0-9_-]{22}$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const RUN_RE = /^[1-9]\d{0,14}$/;
export const PENDING_RE = /\br=([1-9]\d{0,14}) t=(\d{10}) n=([0-9a-f]{32}) x=([0-9a-f]{32})\b/;
const ACTIONS = ['approve', 'reject'];

export const newNonce = (rand = randomBytes) => rand(16).toString('base64url');
/**
 * Otisk žádosti (pending): HMAC přes běh kapitána, PR, sha, nonce a ČAS VYDÁNÍ `t` (epoch sekundy). Platnost 24 h se počítá z `t`, ne z `created_at`:
 * workflow v PR umí s github.token znovu zapsat starý popis (`r=… t=… n=…`) a posunout tím `created_at`, ale jiné `t` bez klíče nepodvrhne (POUCENI(#616)).
 */
export const bMark = (key, { action, run, t, n, sha, nonce }) => {
  if (!ACTIONS.includes(action)) throw new Error(`neznámá akce otisku: ${action}`);
  return hmac(key, `b:${action}:${run}:${n}:${sha}:${nonce}:${t}`);
};

/**
 * Popisy statusů (GitHub: nejvýš 140 znaků). Čas vydání `t` je v popisu i v otisku, `created_at` statusu se k platnosti nepoužívá.
 * `n=` je otisk pro Schválit, `x=` pro Zamítnout; každé tlačítko má vlastní nonce a otisk je vázaný i na akci (SHIP-B-2).
 */
export const pendingDescription = ({ run, t, mark, rejectMark }) => `Čeká na klepnutí (24 h) · r=${run} t=${t} n=${mark} x=${rejectMark}`;
export const REJECTED_DESCRIPTION = 'Zamítnuto klepnutím';
export const UNSENT_DESCRIPTION = 'Žádost se nepodařilo doručit — schválení se nevyžádalo';

// ── data pro žádost (vykreslení je věcí kanálu) ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Verdikt Recenzenta k PŘESNÉ hlavě: poslední komentář `## RECENZE …` od aktéra z trust.actors se značkou `<!-- recenzent:<sha> -->`.
 * T267 (#1604): upravený komentář neznamená „bez nálezů“ (přeskočí se; není-li jiný, zpráva řekne proč), upravená výtka platí dál.
 * Do zprávy jde jen jedna z pevných vět (nikdy text komentáře ani titulku — to píše autor PR).
 */
export function reviewVerdict(comments, sha, trust, lang) {
  const tr = trOf(lang);
  let edited = false;
  for (const c of [...(comments ?? [])].reverse()) {
    const body = String(c?.body ?? '');
    if (!isTrustedActor(c?.user?.login, trust) || !new RegExp(`^(?:${markPattern('heading.review')})\\b`).test(body) || !body.includes(`<!-- recenzent:${sha} -->`)) continue;
    const head = body.split('\n', 1)[0];
    // The heading is read in every language (cs + en words of the registry); the verdict is written in `lang`.
    if (includesWord(head, accepts('word.needsChat'))) return tr('approval.verdict.needsChat');
    if (includesWord(head, accepts('word.riskB'))) return tr('approval.verdict.riskB');
    if (includesWord(head, accepts('word.fix')) || /oprav/i.test(head)) return tr('approval.verdict.fix');
    if (includesWord(head, accepts('word.approved')) || /schválen/i.test(head)) {
      if (!isEdited(c)) return tr('approval.verdict.clean');
      edited = true;
      continue;
    }
    return tr('approval.verdict.unclear');
  }
  return edited ? editedVerdict(lang) : tr('approval.verdict.none');
}

// Co klasifikátor rizika (z masteru) řekl o jednom důvodu — bez jména souboru: cesty dělá autor PR, vzor (glob) je z deploy/risk.json.
const reasonKind = (r, tr) => {
  const g = /patří mezi citlivé cesty \(([^()]{1,80})\)$/.exec(String(r)); // the reasons of the risk classifier are `cs` data (T7l)
  if (g && /^[\w.*/@-]+$/.test(g[1])) return tr('approval.what.sensitivePath', { glob: g[1] });
  if (/endpoint/.test(String(r))) return tr('approval.what.endpoint');
  if (/mění funkci účtu/.test(String(r))) return tr('approval.what.wideFunction');
  return tr('approval.what.sensitive');
};

/** Co PR mění, jednou větou: z důvodů klasifikátoru rizika (z masteru), ne z titulku, popisu ani jmen souborů PR. */
export function whatChanges(reasons, lang) {
  const tr = trOf(lang);
  const list = [...new Set((reasons ?? []).map((r) => reasonKind(r, tr)))];
  if (!list.length) return tr('approval.what.system');
  return tr('approval.what.changes', { first: list[0], more: list.length > 1 ? tr('approval.what.more', { n: list.length - 1 }) : '' });
}

// ── stav na hlavě PR ───────────────────────────────────────────────────────────────────────────────────────────────

const TERMINAL = new Set(['success', 'failure', 'error']);

/**
 * Má kontext terminální status vzniklý od času vydání `issuedAt` (ms)? `statuses` musí být CELÝ výpis (všechny stránky). Status bez čitelného
 * času se bere jako vyřízený (fail-closed).
 */
// POUCENI(#641): kontrola „už použito“ jen v seznamu běhů nestačí (běh jde smazat a pending popis znovu zapsat); pravdu drží terminální status
// na hlavě. Test: __tests__/b-approval-flow.test.mjs.
export const settledSince = (statuses, issuedAt) => (statuses ?? []).some((s) => {
  if (s?.context !== B_CONTEXT || !TERMINAL.has(s?.state)) return false;
  const created = Date.parse(s?.created_at ?? '');
  return !Number.isFinite(created) || created >= issuedAt;
});

/**
 * Žádost čeká na klepnutí? Nejnovější status kontextu na AKTUÁLNÍ hlavě je pending od github-actions[bot], mladší 24 h (od `t`), nese otisk
 * tohoto nonce (a běhu a času z popisu) a od `t` nevznikl žádný terminální status. `statuses` = všechny stránky GET /commits/{sha}/statuses
 * (nejnovější první). Zrcadlo checkBPending v releaseApproval.ts.
 * @returns { ok: true, run, issuedAt } | { ok: false, reason }
 */
export function checkPending(statuses, { key, n, sha, nonce, action }, { now = Date.now() } = {}) {
  const latest = latestOf(statuses);
  if (!latest) return { ok: false, reason: 'žádná žádost pro aktuální hlavu (změnila se?)' };
  if (latest.state !== 'pending') return { ok: false, reason: `už vyřízeno (${latest.state})` };
  if (latest.creator?.login !== B_CREATOR) return { ok: false, reason: 'status nezaložil kapitán' };
  const d = PENDING_RE.exec(String(latest.description ?? ''));
  if (!ACTIONS.includes(action)) return { ok: false, reason: 'neznámá akce tlačítka' };
  const want = action === 'reject' ? d?.[4] : d?.[3];
  if (!d || !NONCE_RE.test(String(nonce ?? '')) || !safeEqual(want, bMark(key, { action, run: d[1], t: d[2], n, sha, nonce }))) return { ok: false, reason: 'tlačítko neodpovídá poslední žádosti (starší zpráva?)' };
  const issued = Number(d[2]) * 1000;
  if (now - issued > B_TTL_MS) return { ok: false, reason: 'platnost (24 h) vypršela' };
  if (issued - now > 5 * 60 * 1000) return { ok: false, reason: 'žádost je z budoucnosti' };
  if (settledSince(statuses, issued)) return { ok: false, reason: 'už vyřízeno (klepnutí na tuto žádost už proběhlo)' };
  return { ok: true, run: d[1], issuedAt: issued };
}

/**
 * Hlavy, na kterých může klepnutí platit: aktuální hlava a její předci přes čisté merge masteru (`derivationStep`, nejvýš 5 kroků, stejně jako
 * odvozená hlava u review-sha). Po `update-branch` kapitána je hlava nový merge commit; kdyby se sloučení nepovedlo, schvalovatel neklepe podruhé.
 */
export function approvedChain(git, head, { base, maxSteps = MAX_DERIVATION_STEPS, allowlist, stavPaths }) {
  assertBaseRef(base);
  const chain = [head];
  let cur = head;
  for (let i = 0; i < maxSteps; i += 1) {
    const r = derivationStep(git, cur, { base, ...(allowlist !== undefined ? { allowlist } : {}), ...(stavPaths !== undefined ? { stavPaths } : {}) });
    if (!r.ok) break;
    cur = r.parent;
    chain.push(cur);
  }
  return chain;
}

/** Totéž pro plán (bez gitu a bez klíče): první rodič dvourodičového commitu přes API. Jen nápověda — platnost otisku ověří až `verify`. */
export async function approvedHintChain(gh, head, opts = {}) {
  return (await approvedHintStep(gh, head, opts)) >= 0;
}

/**
 * B-TAP-FIX-2: jako `approvedHintChain`, ale vrací, o kolik merge kroků od hlavy odklepnutí leží (0 = status přímo na hlavě, ≥ 1 = jen odvozené
 * přes merge masteru, -1 = nikde). Odvozené odklepnutí plán pustí do slotu, ale `verify` ho může zamítnout (konfliktní merge) → takové PR dostane i žádost.
 */
export async function approvedHintStep(gh, head, { maxSteps = MAX_DERIVATION_STEPS, now = Date.now() } = {}) {
  let cur = head;
  for (let i = 0; i <= maxSteps; i += 1) {
    if (approvedHint(await gh.call('GET', `/commits/${cur}/statuses?per_page=100`), { now })) return i;
    const commit = await gh.call('GET', `/commits/${cur}`);
    const parents = (commit?.parents ?? []).map((x) => x.sha);
    if (parents.length !== 2 || !SHA_RE.test(parents[0] ?? '')) return -1;
    cur = parents[0];
  }
  return -1;
}

// ── žádost (kapitán, release-captain.yml › b_request) ────────────────────────────────────────────────────────────────

/**
 * Zapíše pending status na hlavu každého PR a pošle JEDNU žádost. `items` = [{ n, sha, title, what, verdict }] (už ověřené reviewPr).
 * PR, jehož hlava se mezitím změnila, se do seznamu nedostane. Nepodaří-li se zpráva, statusy se uzavřou (`error`).
 * @returns { status: 'sent'|'empty'|'unsent'|'nokey', prs, changed, reason? }  (`deliver` = approve.deliver; nedoručená žádost = nic není schválené)
 */
export async function requestApprovals(gh, items, { key, deliver, runId, runUrl = '', repo = gh.repo, more = 0, rand = randomBytes, now = Date.now() }) {
  if (!hasKey(key)) return { status: 'nokey', prs: [], changed: [], reason: `v environmentu captain-workflows chybí secret ${B_KEY_NAME}` };
  if (!RUN_RE.test(String(runId ?? ''))) return { status: 'empty', prs: [], changed: [], reason: 'chybí číslo běhu' };
  const live = [];
  const changed = [];
  for (const it of items) {
    const pull = await gh.call('GET', `/pulls/${it.n}`);
    if (pull.state === 'open' && pull.head.sha === it.sha && SHA_RE.test(it.sha)) live.push(it); else changed.push(it.n);
  }
  if (!live.length) return { status: 'empty', prs: [], changed, reason: 'žádné PR k žádosti' };
  const nonces = { approve: newNonce(rand), reject: newNonce(rand) };
  if (nonces.approve === nonces.reject) return { status: 'empty', prs: [], changed, reason: 'náhodný zdroj vrátil dvakrát stejný nonce' };
  const t = Math.floor(now / 1000);
  const markOf = (action, it) => bMark(key, { action, run: runId, t, n: it.n, sha: it.sha, nonce: nonces[action] });
  for (const it of live) {
    await gh.call('POST', `/statuses/${it.sha}`, { state: 'pending', context: B_CONTEXT, description: pendingDescription({ run: runId, t, mark: markOf('approve', it), rejectMark: markOf('reject', it) }), ...(runUrl ? { target_url: runUrl } : {}) });
  }
  const prs = live.map((it) => it.n);
  const sent = await safeDeliver(deliver, { kind: 'b', repo, runUrl, items: live.map(({ n, sha, what, verdict }) => ({ n, sha, what, verdict })), tokens: nonces, more });
  if (!sent.sent) {
    for (const it of live) await gh.call('POST', `/statuses/${it.sha}`, { state: 'error', context: B_CONTEXT, description: UNSENT_DESCRIPTION });
    return { status: 'unsent', prs, changed, reason: `žádost nešlo doručit (${sent?.error ?? '?'})` };
  }
  return { status: 'sent', prs, changed };
}

// ── klepnutí (release-b-tap.yml) ─────────────────────────────────────────────────────────────────────────────────────

const TAP_PRS_RE = /^[1-9]\d{0,6}(?:,[1-9]\d{0,6}){0,5}$/;
const TAP_RUN_URL_RE = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/([1-9]\d{0,14})$/;

/** Vstupy workflow_dispatch jsou cizí text → striktní tvary. @returns { action, prs, run, nonce } | null */
export function parseTapInputs({ action, prs, run, nonce }) {
  if (!['approve', 'reject'].includes(action) || !TAP_PRS_RE.test(String(prs ?? '')) || !RUN_RE.test(String(run ?? '')) || !NONCE_RE.test(String(nonce ?? ''))) return null;
  const list = String(prs).split(',').map(Number);
  return new Set(list).size === list.length ? { action, prs: list, run: String(run), nonce } : null;
}

/** Zamítnutí: `ship-blocked` + `needs-human`, sundání ready-to-ship, komentář. Tělo nese podpis Claude Code. */
export async function rejectPr(gh, cfg, n, { sha, runUrl = '' }) {
  await gh.call('POST', `/issues/${n}/labels`, { labels: [cfg.labels.blocked, 'needs-human'] });
  await gh.raw('DELETE', `/issues/${n}/labels/${encodeURIComponent(cfg.labels.ready)}`);
  const tr = trOf(pickLanguage({ config: cfg }));
  await gh.call('POST', `/issues/${n}/comments`, { body: `${tr('approval.reject.comment', { sha12: sha.slice(0, 12), blocked: cfg.labels.blocked, ready: cfg.labels.ready })}\n\n${runUrl ? `${tr('approval.runLine', { url: runUrl })}\n\n` : ''}---\n_Generated by [Claude Code](https://claude.ai/code)_` });
}

/**
 * TAP-STITEK-1 (#1553): after a success on `sha`, write the review-sha record as the tapping actor (same shape as review-record.yml; an event written
 * with github.token starts no workflow) and set the ready label. The head changed meanwhile → the label comes off again (false). Throws bubble up (applyTap catches).
 */
export async function tapLabel(gh, cfg, { n, sha, key, actor }) {
  await gh.call('POST', `/statuses/${sha}`, { state: 'success', context: REVIEW_CONTEXT, description: reviewDescription({ login: actor, mark: reviewMark(key, { n, sha, login: actor }) }) });
  await gh.call('POST', `/issues/${n}/labels`, { labels: [cfg.labels.ready] });
  const pull = await gh.call('GET', `/pulls/${n}`);
  if (pull?.state === 'open' && pull?.head?.sha === sha) return true;
  await gh.raw('DELETE', `/issues/${n}/labels/${encodeURIComponent(cfg.labels.ready)}`);
  return false;
}

/** TAP-STITEK-1: the tapping actor = GITHUB_ACTOR and GITHUB_TRIGGERING_ACTOR (if set) from trust.actors, else null → the tap writes no label. T8g: and in `roles.approvers` (missing role = all actors). */
export function tapActor(env, trust) {
  const a = String(env?.GITHUB_ACTOR ?? ''), t = env?.GITHUB_TRIGGERING_ACTOR;
  return isTrustedActor(a, trust) && hasRole(a, 'approvers', trust) && (t === undefined || t === '' || t === a) ? a : null;
}

/**
 * Klepnutí: každé PR se ověří ZNOVU (workflow jde spustit i ručně) a teprve pak se zapíše výsledek. PR s jinou hlavou, uzavřenou nebo
 * cizí žádostí vypadne s důvodem; druhé klepnutí najde status uzavřený a nezapíše nic.
 * `usedBefore(run)` → true, když už dřív běžel release-b-tap.yml pro tuhle žádost (název běhu `r=<běh>`) — druhá pojistka; první je
 * terminální status na hlavě (`settledSince`), který nejde smazat.
 * TAP-STITEK-1: `labelOk(n, sha)` → true jen pro PR s lidskou branou, chat-ok a Recenzentem B na `sha` (volající); štítek jen s `actor` z trust.actors.
 * Default `labelOk` = false: no label unless the caller wires the human-gate decision (the core has no such rules).
 * @returns { done: number[], labeled: number[], dropped: [{ n, reason }] }
 */
export async function applyTap(gh, cfg, { action, prs, run, nonce, key, now = Date.now(), runUrl = '', usedBefore = async () => false, actor = null, labelOk = async () => false }) {
  const done = [], labeled = [], dropped = [];
  // Druhá pojistka „už použito“ podle čísla běhu kapitána: seznam běhů jde smazat nebo zahltit, proto hlavní kontrola je ve statusech (checkPending).
  if (await usedBefore(run)) return { done, labeled, dropped: prs.map((n) => ({ n, reason: 'už vyřízeno (klepnutí na tuto žádost už běželo)' })) };
  // VETO-B2-1: the approval is bound to this tap run (`r=` in the mark, target_url) — without a readable run link no success is written.
  const tapRun = TAP_RUN_URL_RE.exec(String(runUrl ?? ''));
  if (action === 'approve' && (!tapRun || tapRun[1] !== gh.repo)) return { done, labeled, dropped: prs.map((n) => ({ n, reason: 'chybí odkaz na běh klepnutí — schválení se nezapíše' })) };
  for (const n of prs) {
    const pull = await gh.call('GET', `/pulls/${n}`);
    if (pull.state !== 'open') { dropped.push({ n, reason: 'PR už není otevřené' }); continue; }
    const sha = pull.head.sha;
    // Plná poslední stránka = výpis může být oříznutý → fail closed (nejde poznat, zda pod pendingem není terminální status).
    let statuses;
    try { statuses = await gh.paginate(`/commits/${sha}/statuses`, { strict: true }); } catch (err) { dropped.push({ n, reason: `statusy nejdou načíst celé (${String(err.message).slice(0, 60)})` }); continue; }
    const chk = checkPending(statuses, { key, n, sha, nonce, action }, { now });
    if (!chk.ok) { dropped.push({ n, reason: chk.reason }); continue; }
    if (chk.run !== run) { dropped.push({ n, reason: 'žádost je z jiného běhu kapitána' }); continue; }
    if (action === 'approve') {
      // T8g: risk B in a team — the author of the task does not approve alone (team.mjs › tapSelfProblem); one actor = no extra read.
      const self = await tapSelfProblem(gh, { n, pull, actor, trust: cfg.trust, lang: pickLanguage({ config: cfg }) });
      if (self) { dropped.push({ n, reason: `klepnutí se nepočítá: ${self}` }); continue; }
      const at = Math.floor(now / 1000);
      const mark = bOkMark(key, { n, sha, run: tapRun[2], at });
      await gh.call('POST', `/statuses/${sha}`, { state: 'success', context: B_CONTEXT, description: approvedDescription({ mark, run: tapRun[2], at }), target_url: tapRunUrl(gh.repo, tapRun[2]) });
      try {
        if (isTrustedActor(actor, cfg.trust) && await labelOk(n, sha)) (await tapLabel(gh, cfg, { n, sha, key, actor })) ? labeled.push(n) : dropped.push({ n, reason: 'štítek ne: hlava se změnila' });
      } catch (err) { dropped.push({ n, reason: `štítek ne (${String(err.message).slice(0, 40)})` }); }
    } else {
      await gh.call('POST', `/statuses/${sha}`, { state: 'failure', context: B_CONTEXT, description: REJECTED_DESCRIPTION, ...(runUrl ? { target_url: runUrl } : {}) });
      await rejectPr(gh, cfg, n, { sha, runUrl });
    }
    done.push(n);
  }
  return { done, labeled, dropped };
}
