// Ported from <upstream> scripts/ops/lib/recenzent-signer.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/ops/lib/recenzent-signer.mjs — VETO-B2-2 (#1007): fáze podpisu Recenzenta B na serveru (uživatel Dispečera, 0 tokenů). IO jen přes vložené
// závislosti (gh klient, zapisovač statusů, odeslání zprávy (notify adapter), uložení stavu). Volá ho JEN tick Dispečera (VETO-B2-3, dispatch-sign.mjs › tickSign), nikdy bot.
// 🔴 FAIL CLOSED: podpis vznikne jen po spotřebě kódu, platném verdiktu, vetoEligibility('final') a ODESLANÉ zprávě vlastníkovi.
// Každé selhání po spotřebě = `failure` v RECENZENT_CONTEXT s důvodem z pevného výčtu FAIL → kapitán pošle klepnutí. Soukromý klíč ani kód
// nejdou do řádků, výjimek ani stavu (stav nese jen otisk kódu).

import { closeSync, constants as fsConst, fstatSync, lstatSync, openSync, readFileSync, statSync } from 'node:fs';
import { RECENZENT_CONTEXT, REJECT_CONTEXT, PUBLIC_KEY_RE, epochOf, publicKeyOf, signVerdict, signedDescription } from '#core/approval/recenzent-sign.mjs';
import { vetoEligibility, vetoMode } from '#core/approval/veto-paths.mjs';
import { classifyRisk } from '#core/risk/risk.mjs';
import { loadContents, readerOf } from '#core/queue/gh-contents.mjs';
import { FAIL, failDescription, matchVerdict, nbFor, vetoMessage } from '#core/approval/recenzent-code.mjs';

// Port generalisation (T2v3, nothing project-specific in core): the trusted verdict authors are `trust.actors` (`actors`, empty = nobody), the base branch
// is `defaultBranch` (was hard-wired `master`; missing / invalid = every PR is `pr-stav`), the blocking label of the repair mechanism is `needsHumanLabel`
// (was read from deploy/pr-repair.json; missing = nothing is signed), the signing key path is only ever a parameter (never in the repo).
const BRANCH_RE = /^(?!-)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._\/-]+(?<![./])$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const CODE_FILE = /\.(?:ts|js|mjs|cjs|tsx|jsx|astro)$/;
const WRITE_STATES = ['success', 'failure', 'pending'];
const short = (sha) => String(sha).slice(0, 7);
const labelsOf = (p) => (p?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));

/** Klient jen pro čtení: `call` / `raw` jen GET, jinak výjimka. GraphQL (POST) se nevystavuje. */
export function readOnlyGh(gh) {
  const onlyGet = (fn) => (method, path, body) => {
    if (method !== 'GET') throw new Error(`readOnlyGh: ${String(method)} zakázán`);
    return fn(method, path, body);
  };
  return { repo: gh.repo, call: onlyGet(gh.call), raw: onlyGet(gh.raw), paginate: (path, opts) => gh.paginate(path, opts) };
}

/** Jediná zapisovací cesta: `POST /statuses/<40 hex>` jen s RECENZENT_CONTEXT / REJECT_CONTEXT, stav success|failure|pending, popis ≤ 140. */
export function statusWriter(gh) {
  return {
    async post(sha, { state, context, description, target_url: targetUrl } = {}) {
      if (typeof sha !== 'string' || !SHA_RE.test(sha)) throw new Error('statusWriter: neplatná SHA');
      if (context !== RECENZENT_CONTEXT && context !== REJECT_CONTEXT) throw new Error('statusWriter: zakázaný kontext');
      if (!WRITE_STATES.includes(state)) throw new Error('statusWriter: zakázaný stav');
      if (typeof description !== 'string' || description.length === 0 || description.length > 140) throw new Error('statusWriter: popis chybí nebo má víc než 140 znaků');
      if (targetUrl !== undefined && (typeof targetUrl !== 'string' || !targetUrl.startsWith('https://github.com/'))) throw new Error('statusWriter: neplatný target_url');
      return gh.call('POST', `/statuses/${sha}`, { state, context, description, ...(targetUrl ? { target_url: targetUrl } : {}) });
    },
  };
}

/**
 * Podpisový klíč: vlastník = uid procesu, režim přesně `mode` (600, démon #1271 400), ne symlink (port), Ed25519; cesta jen z parametru / configu serveru, nikdy v repu; jinak výjimka BEZ obsahu souboru.
 * Bez `uid` a bez `proc.getuid` (jiná platforma) = výjimka — kontrola vlastníka se nikdy tiše nepřeskočí (#1008, recenze #1014).
 */
export function readSigningKey(file, { uid, proc = process, fs = { readFileSync, statSync, lstatSync, openSync, fstatSync, closeSync }, mode = 0o600 } = {}) {
  const owner = uid ?? (typeof proc?.getuid === 'function' ? proc.getuid() : undefined);
  if (!Number.isInteger(owner)) throw new Error('vlastníka podpisového klíče nejde ověřit (chybí uid procesu)');
  // Port: a symlink is refused (statSync would follow it and check the target's mode / owner while the link could be swapped); `lstatSync` is required.
  if (typeof fs.lstatSync !== 'function' || fs.lstatSync(file).isSymbolicLink()) throw new Error('podpisový klíč je symlink (nebo ho nejde ověřit)');
  if (mode !== 0o600 && mode !== 0o400) throw new Error('nepovolený očekávaný režim klíče');
  // Port fix (review PR #68): check and read through ONE descriptor opened with O_NOFOLLOW (no TOCTOU between stat and read).
  // An injected `fs` without openSync/fstatSync (tests) keeps the path-based check.
  const viaFd = typeof fs.openSync === 'function' && typeof fs.fstatSync === 'function';
  const fd = viaFd ? fs.openSync(file, fsConst.O_RDONLY | (fsConst.O_NOFOLLOW ?? 0)) : null;
  let pem;
  try {
    const st = viaFd ? fs.fstatSync(fd) : fs.statSync(file);
    if (!st.isFile?.() && viaFd) throw new Error('podpisový klíč není běžný soubor');
    if ((st.mode & 0o777) !== mode) throw new Error(`podpisový klíč má režim ${(st.mode & 0o777).toString(8)}, očekáván ${mode.toString(8)}`);
    if (st.uid !== owner) throw new Error('podpisový klíč nepatří uživateli procesu');
    pem = String(fs.readFileSync(viaFd ? fd : file, 'utf8'));
  } finally { if (viaFd) (fs.closeSync ?? closeSync)(fd); }
  let publicKey;
  try { publicKey = publicKeyOf(pem); } catch { throw new Error('podpisový klíč nejde načíst (očekáván PEM Ed25519)'); }
  return { pem, publicKey };
}

/** Kontroly PR před i po spotřebě: otevřený, z repa, základ výchozí větev, hlava = SHA záznamu, bez blokačních štítků. → id důvodu | null. */
function prProblem(pull, record, cfg, repo, { defaultBranch, needsHumanLabel }) {
  if (typeof defaultBranch !== 'string' || !BRANCH_RE.test(defaultBranch) || typeof needsHumanLabel !== 'string' || needsHumanLabel === '') return 'pr-stav';
  if (pull?.state !== 'open' || pull?.head?.repo?.full_name !== repo || pull?.base?.repo?.full_name !== repo || pull?.base?.ref !== defaultBranch) return 'pr-stav';
  if (pull?.head?.sha !== record.sha) return 'hlava';
  const labels = labelsOf(pull);
  if ([cfg.labels?.blocked, needsHumanLabel].some((l) => l && labels.includes(l))) return 'stitek';
  return null;
}

/** Soubory PR → vstup vetoEligibility('final'). Limity riskB.recenzent; hlava se ověří znovu po čtení. → { fail } | { input }. */
async function eligibilityInput(gh, pull, record, { cfg, riskCfg, branch }) {
  const rc = cfg.riskB.recenzent;
  let raw;
  try { raw = await gh.paginate(`/pulls/${record.pr}/files`, { strict: true }); } catch { return { fail: 'cteni-github' }; }
  const files = [];
  const listed = [];
  const fileStatus = {};
  const patches = {};
  let patchChars = 0;
  for (const f of raw) {
    listed.push({ filename: f?.filename, status: f?.status, previous_filename: f?.previous_filename });
    for (const name of [f?.filename, f?.previous_filename].filter(Boolean)) {
      files.push(name);
      fileStatus[name] = f.status;
      if (typeof f.patch === 'string') patches[name] = f.patch;
    }
    patchChars += typeof f?.patch === 'string' ? f.patch.length : 0;
  }
  if (files.length > rc.maxFiles || patchChars > rc.maxPatchChars) return { fail: 'velikost' };
  const code = [...new Set(files.filter((f) => CODE_FILE.test(f)))];
  const [h, b] = code.length ? [await loadContents(gh, code, record.sha), await loadContents(gh, code, pull.base?.sha)] : [new Map(), new Map()];
  let after;
  try { after = await gh.call('GET', `/pulls/${record.pr}`); } catch { return { fail: 'cteni-github' }; }
  const again = prProblem(after, record, cfg, gh.repo, branch);
  if (again) return { fail: again };
  const readFile = readerOf(h);
  const readBase = readerOf(b);
  const riskReasons = classifyRisk(files, riskCfg, { readFile, readBase }).reasons;
  return { input: { stage: 'final', files, fileStatus, patches, title: pull.title ?? '', riskReasons, readFile, readBase, riskConfig: riskCfg }, listed };
}

const WORKFLOWS_PREFIX = '.github/workflows/';

/**
 * VETO-JADRO-ZUZENI-R2 (#1373): smí se PR podepsat? PR bez `.github/workflows/**` = vetoEligibility('final') jako dřív.
 * POUCENI(#1373): workflow PR jen při `riskB.workflowVeto === true` (přesně boolean) A `workflowEligible` (= wf-veto.mjs › workflowVetoEligible
 *   z masteru, vložené volajícím) nad seznamem a patchi z API = { eligible: true }. Chybí funkce / přepínač / výjimka = nepodepíše (fail closed).
 *   Test: recenzent-signer-wf.test.mjs.
 */
export function signEligible(e, { cfg, runtimeSa, workflowEligible }) {
  const touchesWf = e.input.files.some((f) => String(f).startsWith(WORKFLOWS_PREFIX));
  if (!touchesWf) return vetoEligibility(e.input, cfg, runtimeSa).ok === true;
  if (cfg?.riskB?.workflowVeto !== true || typeof workflowEligible !== 'function') return false;
  try { return workflowEligible({ files: e.listed, patchByFile: e.input.patches, tapFiles: cfg.riskB.workflowTapFiles })?.eligible === true; } catch { return false; }
}

/**
 * Jedna fáze podpisu nad stavem `{ records: [...] }` (záznamy z issueCode). Vrací `{ state, lines }`; `live: false` = nic nezapíše
 * (stav, GitHub, notify) a vrátí vstupní stav beze změny, jen řádky.
 * `saveState(state)` (live povinné) uloží stav na disk — atomicky, synchronně nebo jako Promise; selhání = konec fáze bez podpisu.
 * `send(text)` → true jen když notify adapter zprávu přijal; cokoli jiného (i výjimka) = neodesláno.
 * `app` (démon #1271) = verdikt musí napsat tato GitHub aplikace (matchVerdict); bez něj beze změny.
 * `actors` = trust.actors (verdict author; empty = nobody → every verdict is `autor`), `defaultBranch` = project.defaultBranch, `needsHumanLabel` = label of the repair mechanism,
 * `timeZone` = project.timezone (default as upstream). `send` is the injected notify adapter (T2f).
 * `workflowEligible` (#1373) = pravidlo workflow PR z masteru (signEligible); bez něj se workflow PR nepodepíše (dnešní stav).
 */
export async function signPhase({ gh, writer, state, cfg, runtimeSa, riskCfg, keyInfo, now, send, live = false, saveState, actors = [], app, workflowEligible, defaultBranch, needsHumanLabel, timeZone }) {
  const lines = [];
  const branch = { defaultBranch, needsHumanLabel };
  const cfgKey = cfg?.riskB?.recenzent?.publicKey;
  // Port fix (review PR #68): missing branch config is a set-up error, not a PR state — stop before any code is consumed or status written.
  if (typeof defaultBranch !== 'string' || !BRANCH_RE.test(defaultBranch) || typeof needsHumanLabel !== 'string' || needsHumanLabel === '') {
    return { state, lines: ['🔴 chybí defaultBranch / needsHumanLabel v konfiguraci — nic se nepodepisuje'] };
  }
  if (!keyInfo || typeof keyInfo.pem !== 'string' || typeof keyInfo.publicKey !== 'string' || !PUBLIC_KEY_RE.test(keyInfo.publicKey)) {
    return { state, lines: ['🔴 podpisový klíč serveru chybí — nic se nepodepisuje'] };
  }
  if (typeof cfgKey === 'string' && cfgKey !== '' && cfgKey !== keyInfo.publicKey) {
    return { state, lines: ['🔴 veřejný klíč v masteru nesedí s klíčem serveru — nic se nepodepisuje'] };
  }
  const work = structuredClone(state ?? { records: [] });
  if (!Array.isArray(work.records)) work.records = [];
  const save = async () => { if (live) await saveState(work); };
  const repo = gh?.repo;
  if (typeof repo !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return { state, lines: ['🔴 klient GitHubu nemá repo — nic se nepodepisuje'] };
  const target = (n) => `https://github.com/${repo}/pull/${n}`;
  const fail = async (r, id) => {
    r.state = 'failed';
    r.reason = id;
    lines.push(`#${r.pr} ${short(r.sha)} ✗ ${id} (${FAIL[id] ?? FAIL.chyba})`);
    if (!live) return;
    await save();
    try { await writer.post(r.sha, { state: 'failure', context: RECENZENT_CONTEXT, description: failDescription(id), target_url: target(r.pr) }); } catch (err) {
      lines.push(`#${r.pr} ${short(r.sha)} ⚠️ failure nejde zapsat (HTTP ${err?.status ?? '?'})`);
    }
  };
  const ready = [];
  const nowMs = now.getTime();
  for (const r of work.records) {
    if (r?.state === 'consumed') { await fail(r, 'chyba'); continue; } // spotřebován v ticku, který spadl před výsledkem → klepnutí
    if (r?.state !== 'issued' && r?.state !== 'consumed-unsent') continue;
    try {
      const expired = nowMs >= Date.parse(r.expiresAt);
      if (r.state === 'issued' && expired) { await fail(r, 'vyprselo'); continue; }
      if (r.state === 'consumed-unsent' && expired) { await fail(r, 'neodeslano'); continue; }
      let pull;
      try { pull = await gh.call('GET', `/pulls/${r.pr}`); } catch (err) {
        if (r.state === 'issued') { lines.push(`#${r.pr} ${short(r.sha)} čtení PR selhalo (HTTP ${err?.status ?? '?'}) — příště`); continue; }
        await fail(r, 'cteni-github'); continue;
      }
      if (r.state === 'issued') {
        const pre = prProblem(pull, r, cfg, repo, branch);
        if (pre) { await fail(r, pre); continue; }
        let comments;
        try { comments = await gh.paginate(`/issues/${r.pr}/comments`, { strict: true }); } catch (err) {
          lines.push(`#${r.pr} ${short(r.sha)} čtení komentářů selhalo (HTTP ${err?.status ?? '?'}) — příště`); continue;
        }
        const m = matchVerdict(comments, r, { actors, now, ...(app !== undefined ? { app } : {}) });
        if (m.wait) { lines.push(`#${r.pr} ${short(r.sha)} čeká na verdikt`); continue; }
        // #1008 (recenze #1014): failure Recenzenta B na hlavě = checkSigned podpis nepřijme → selhání BEZ zprávy vlastníkovi („Sloučím“ by klamalo).
        let st;
        try { st = await gh.paginate(`/commits/${r.sha}/statuses`, { strict: true }); } catch (err) {
          lines.push(`#${r.pr} ${short(r.sha)} čtení statusů selhalo (HTTP ${err?.status ?? '?'}) — příště`); continue;
        }
        if (!Array.isArray(st)) { lines.push(`#${r.pr} ${short(r.sha)} statusy nemají tvar seznamu — příště`); continue; }
        if (st.some((x) => x?.context === RECENZENT_CONTEXT && x?.state === 'failure')) {
          r.state = 'consumed';
          r.consumedAt = now.toISOString();
          await save();
          await fail(r, 'failure-hlavy'); continue;
        }
        // POUCENI(#1007): kód se SPOTŘEBUJE a stav uloží dřív než cokoli dál — pád po čtení ho nenechá platit dvakrát. Verdikt musí být PRÁVĚ
        // JEDEN needitovaný komentář: session píše jako vlastník, mohla by cizí verdikt s kódem smazat a vložit vlastní, nebo ho editovat. Test: recenzent-signer.test.mjs.
        r.state = 'consumed';
        r.consumedAt = now.toISOString();
        await save();
        if (!m.ok) { await fail(r, m.reason); continue; }
      } else {
        const pre = prProblem(pull, r, cfg, repo, branch);
        if (pre) { await fail(r, pre); continue; }
      }
      const e = await eligibilityInput(gh, pull, r, { cfg, riskCfg, branch });
      if (e.fail) { await fail(r, e.fail); continue; }
      if (!signEligible(e, { cfg, runtimeSa, workflowEligible })) { await fail(r, 'veto-paths'); continue; }
      ready.push(r);
    } catch {
      if (r.state === 'issued') { lines.push(`#${r.pr} ${short(r.sha)} chyba před spotřebou — příště`); continue; }
      try { await fail(r, 'chyba'); } catch { lines.push(`#${r.pr} ${short(r.sha)} ✗ chyba`); }
    }
  }
  if (ready.length === 0) return { state: live ? work : state, lines };

  const tag = vetoMode(cfg) === 'veto' ? 'veto' : 'stin';
  const t = epochOf(now);
  let nb;
  let text;
  try {
    nb = nbFor(t, { vetoMin: cfg.riskB.vetoMin, vetoNight: cfg.riskB.vetoNight, timeZone });
    text = vetoMessage(ready.map((r) => ({ n: r.pr, sha: r.sha, nb })), { repo, cfg, now, shadow: tag === 'stin', timeZone });
  } catch {
    if (!live) return { state, lines: [...lines, 'zprávu veta nejde sestavit (konfigurace)'] };
    for (const r of ready) await fail(r, 'chyba');
    return { state: work, lines };
  }
  if (!live) {
    for (const r of ready) lines.push(`#${r.pr} ${short(r.sha)} (suchý běh) podepsal bych tag=${tag} nb=${nb}`);
    return { state, lines };
  }
  // POUCENI(#1007): zpráva vlastníkovi jde PŘED podpisem — podepsaný status je důkaz, že vlastník o sloučení ví a mohl dát /veto. Neodesláno = žádný
  // podpis, záznam `consumed-unsent`, další tick zkusí znovu do `expiresAt`, pak `failure`. Test: recenzent-signer.test.mjs.
  let sent = false;
  try { sent = (await send(text)) === true; } catch { sent = false; }
  if (!sent) {
    for (const r of ready) { r.state = 'consumed-unsent'; lines.push(`#${r.pr} ${short(r.sha)} zprávu nejde odeslat — příště znovu`); }
    await save();
    return { state: work, lines };
  }
  for (const r of ready) {
    try {
      const sig = signVerdict(keyInfo.pem, { tag, repo, n: r.pr, sha: r.sha, t, nb });
      r.state = 'signed';
      Object.assign(r, { tag, t, nb, signedAt: now.toISOString() });
      await save();
      await writer.post(r.sha, { state: 'success', context: RECENZENT_CONTEXT, description: signedDescription({ tag, t, nb, sig }), target_url: target(r.pr) });
      lines.push(`#${r.pr} ${short(r.sha)} ✅ podepsáno tag=${tag} nb=${nb}`);
    } catch {
      await fail(r, 'zapis');
    }
  }
  return { state: work, lines };
}
