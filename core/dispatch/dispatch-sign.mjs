// Ported from <upstream> scripts/ops/lib/dispatch-sign.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the signing step of the Dispatcher (state of the codes, readiness, code book, signing phase). The veto log and the bot part are in dispatch-veto-log.mjs (T2l4 split; the file would be over 350 lines otherwise).
// Port change (T2l4): the notify channel (notify-channel.mjs) replaces the chat client (`sendVia`, `tickSign({ notify })`); the time zone and the branch data are parameters; the socket / key paths come from the caller (no server path).
// dispatch-sign — VETO-B2-3 (#1008): IO podpisu Recenzenta B v Dispečeru (0 tokenů).
// Tick: stav kódů (paths.recenzentState), vydání kódu PŘED /fire, fáze podpisu (signPhase) — JEN z ticku (jednotka ticku, oneshot).
// Bot (dispatch-veto-log.mjs): `/veto_N` → applyVeto, nezapsané SHA do paths.vetoLog a opakování každý průchod do 24 h. Bot NIKDY nepodepisuje.
// 🔴 Kód jde jen do payloadu Routine `recenzent-b`; do stavu jen otisk (issueCode), nikdy do evidence, `stav`, journalu ani zprávy do kanálu notify.
// 🔴 Zápis na GitHub jen přes `statusWriter` (2 kontexty); čtení přes `readOnlyGh`. Chybí / nesedí klíč, nečitelný stav = žádný kód, žádný podpis.
// VETO-PODPIS-IZOLACE (#1271): existuje-li socket démona (recenzent-sign-client.mjs), kód vydává, verdikt ověřuje, zprávu veta posílá a podepisuje
// DÉMON (vlastní uživatel); Dispečer jen zapíše vrácené statusy a drží zrcadlo záznamů bez otisků. Socket bez odpovědi = nic nevydat, nic nepodepsat.

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { PUBLIC_KEY_RE } from '#core/approval/recenzent-sign.mjs';
import { workflowVetoEligible } from '#core/approval/wf-veto.mjs';
import { codeAllowed, issueCode, quiet } from '#core/approval/recenzent-code.mjs';
import { readOnlyGh, readSigningKey, signPhase, statusWriter } from '#core/approval/recenzent-signer.mjs';
import { DEFAULT_TIME_ZONE } from '#core/train/window.mjs';
import { daemonClient, daemonPresent, socketPath } from './recenzent-sign-client.mjs';

const DAY_MS = 86_400_000;
const SHA_RE = /^[0-9a-f]{40}$/;
const WAIT_RESULTS = new Set(['ceka-kontroly', 'beze-zmeny']); // #2166: výsledky ⏳ Recenzenta (dispatch-ledger outcomeFromSnapshot)
const RECORD_STATES = new Set(['issued', 'unsent', 'consumed', 'consumed-unsent', 'signed', 'failed']);

/** Klient démona (#1271), jen když socket existuje; jinak null = dosavadní cesta (klíč čte Dispečer). Testy vkládají vlastní. */
export const defaultDaemon = (socket = socketPath()) => (daemonPresent(socket) ? daemonClient(socket) : null);

/** Zrcadlo záznamů od démona: jen známá pole a tvary, bez otisku kódu. Cokoli jiného = výjimka (stav se nepřepíše). */
export function mirrorRecords(records) {
  if (!Array.isArray(records)) throw new Error('démon nevrátil záznamy');
  return records.map((r) => {
    if (!Number.isSafeInteger(r?.pr) || !SHA_RE.test(r?.sha ?? '') || !RECORD_STATES.has(r?.state) || Number.isNaN(Date.parse(r?.issuedAt)) || Number.isNaN(Date.parse(r?.expiresAt))) throw new Error('záznam démona nemá tvar');
    return { pr: r.pr, sha: r.sha, state: r.state, issuedAt: r.issuedAt, expiresAt: r.expiresAt, viaDaemon: true };
  });
}

/** Stav kódů: chybí = prázdný; nečitelný / jiný tvar = `ok: false` (fail closed — žádný kód ani podpis, stav se nepřepíše). */
export function loadCodeState(file, fs = { existsSync, readFileSync }) {
  if (!fs.existsSync(file)) return { ok: true, state: { records: [] } };
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!s || typeof s !== 'object' || !Array.isArray(s.records)) throw new Error('tvar');
    return { ok: true, state: s };
  } catch { return { ok: false, state: { records: [] } }; }
}

/** Atomický zápis stavu (tmp 600 + fsync + rename). Synchronní: po návratu je stav na disku. */
export function saveCodeState(file, state) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = openSync(tmp, 'w', 0o600);
  try { writeSync(fd, JSON.stringify(state)); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
}

/**
 * Připravenost podpisu: klíč čitelný (readSigningKey: 600, vlastník, Ed25519) a veřejný klíč v masteru prázdný nebo shodný.
 * @returns {{ ok, keyInfo?, publicKey?, master: 'prázdný'|'shoda'|'NESHODA', reason? }}
 */
export function signerReady(file, train, { readKey = readSigningKey, daemon = defaultDaemon() } = {}) {
  const pk = train?.riskB?.recenzent?.publicKey;
  if (daemon) {
    // #1271: připraveno = démon odpověděl a jeho veřejný klíč je PŘESNĚ ten v masteru (prázdný master = nepřipraveno, kapitán by podpis neověřil).
    let r;
    try { r = daemon.ping(); } catch { r = null; }
    if (r?.ok !== true || !PUBLIC_KEY_RE.test(r?.pubKey ?? '')) return { ok: false, daemon: true, master: typeof pk === 'string' && pk !== '' ? 'NESHODA' : 'prázdný', reason: 'démon podpisu neodpovídá' };
    const master = typeof pk !== 'string' || pk === '' ? 'prázdný' : pk === r.pubKey ? 'shoda' : 'NESHODA';
    return master === 'shoda' ? { ok: true, daemon: true, master, publicKey: r.pubKey } : { ok: false, daemon: true, master, publicKey: r.pubKey, reason: 'veřejný klíč démona nesedí s masterem' };
  }
  let keyInfo;
  try { keyInfo = readKey(file); } catch (err) {
    return { ok: false, master: typeof pk === 'string' && pk !== '' ? 'NESHODA' : 'prázdný', reason: `klíč: ${String(err?.message ?? err).slice(0, 120)}` };
  }
  if (!PUBLIC_KEY_RE.test(keyInfo?.publicKey ?? '')) return { ok: false, master: 'NESHODA', reason: 'klíč nemá tvar Ed25519' };
  const master = typeof pk !== 'string' || pk === '' ? 'prázdný' : pk === keyInfo.publicKey ? 'shoda' : 'NESHODA';
  return master === 'NESHODA' ? { ok: false, master, publicKey: keyInfo.publicKey, reason: 'veřejný klíč v masteru nesedí' } : { ok: true, master, keyInfo, publicKey: keyInfo.publicKey };
}

/** Řádek `selftest` — jen veřejný klíč (60 zn.), soukromý nikdy. */
export function selftestLine(file, train, opts) {
  const r = signerReady(file, train, opts);
  return `  podpis Recenzenta B${r.daemon ? ' přes démona' : ''}: klíč ${r.keyInfo || r.publicKey ? 'ano' : 'ne'}, veřejný ${r.publicKey ?? '—'}, v masteru ${r.master}${r.ok ? '' : ` (${r.reason})`}`;
}

/**
 * Kniha kódů pro tick. `allowed(N)`: podpis připraven, stav čitelný, PR bez veta (vetoLog nebo b-reject na hlavě) a codeAllowed (limity).
 * `issue(N, sha)` vrátí kód a ULOŽÍ záznam (jen otisk) — volat jen v live, těsně před /fire. `markUnsent` = výsledek ≠ 200 (kód spálený).
 */
export function codeBook({ file, loaded, ready, vetoed = new Set(), now, train, ttlMin, rejected = () => false, rand, save = saveCodeState, daemon = defaultDaemon() }) {
  const state = loaded.state;
  const allowed = (n) => ready === true && loaded.ok === true && Number.isInteger(ttlMin) && ttlMin > 0 && !vetoed.has(n) && !rejected(n)
    && codeAllowed(state, { pr: n, now, cfg: train }).ok === true;
  // #1068 (ŘEZ 2 bod 1): pro hlavu, kde čeká vydaný kód (issued / consumed-unsent), se druhý nevydá ani nový běh B nespustí.
  const pending = (n, sha) => state.records.some((r) => r?.pr === n && r?.sha === sha && ['issued', 'consumed-unsent'].includes(r?.state));
  const markUnsent = (n, sha) => {
    const r = state.records.findLast((x) => x.pr === n && x.sha === sha && x.state === 'issued');
    if (!r) return;
    r.state = 'unsent';
    save(file, state);
    if (daemon) { const u = daemon.unsent({ pr: n, sha }); if (u?.ok !== true) throw new Error('démon kód nezneplatnil'); }
  };
  return {
    allowed,
    pending,
    issue(n, sha) {
      if (!allowed(n)) throw new Error('kód nejde vydat');
      if (pending(n, sha)) throw new Error('pro hlavu čeká vydaný kód');
      if (daemon) {
        // #1271: kód vydá démon (vlastní stav, limity, hlava a b-reject z API); Dispečer uloží jen zrcadlo záznamu — bez otisku.
        const r = daemon.issue({ pr: n, sha });
        if (r?.ok !== true || typeof r.code !== 'string' || !/^[0-9a-f]{32}$/.test(r.code)) throw new Error(`démon kód nevydal (${r?.error ?? '?'})`);
        const [rec] = mirrorRecords([r.record]);
        if (rec.pr !== n || rec.sha !== sha) throw new Error('démon vrátil záznam jiného PR');
        state.records.push(rec);
        save(file, state);
        return r.code;
      }
      const { code, record } = issueCode({ pr: n, sha, now, ttlMin, ...(rand ? { rand } : {}) });
      state.records.push(record);
      // POUCENI(#1008): záznam kódu se ULOŽÍ před /fire — pád po spuštění nesmí nechat kód bez evidence (signPhase by verdikt nepřijal
      // a codeAllowed by kód nepočítal do limitu). Selhání zápisu = výjimka = Routine se spustí bez kódu nebo vůbec. Test: dispatch-sign.test.mjs.
      save(file, state);
      return code;
    },
    markUnsent,
    // POUCENI(#2166): Recenzent B skončil ⏳ (recenzent-wait) → kód hlavy jinak blokoval nový běh do TTL (#2139 stálo 3 h).
    // Uvolní se jako markUnsent jen kód vydaný pro poslední živý běh s kódem té hlavy (ne nový kód po cooldownu).
    releaseAfterWait(entries) {
      const last = new Map();
      for (const e of entries ?? []) if (e?.mode === 'live' && e.routine === 'recenzent-b' && e.sKodem === true) last.set(`${e.target}:${String(e.key).split(':')[2]}`, e);
      for (const [k, e] of last) {
        const sha = k.split(':')[1];
        if (!WAIT_RESULTS.has(e.vysledek) || !state.records.some((r) => r?.pr === e.target && r?.sha === sha && r?.state === 'issued' && Date.parse(r.issuedAt) <= Date.parse(e.vysledekTs ?? e.ts))) continue;
        markUnsent(e.target, sha);
      }
    },
    state,
  };
}

/** Odeslání zprávy kanálem notify (kanál z notify-channel.mjs); v tichých hodinách bez zvuku. true jen když kanál přijal. */
export const sendVia = (notify, now, timeZone = DEFAULT_TIME_ZONE) => async (text) => {
  const r = await notify.send(text, { silent: quiet(now, timeZone) });
  return r?.sent === true;
};

/**
 * Fáze podpisu v ticku (live) nebo jen řádky (`stav`, live: false). Chybí klíč / bot / čitelný stav → nic, jen řádek.
 * `client` = plný gh klient (čtecí token Dispečera); čte se přes readOnlyGh, zapisuje jen statusWriter. `notify` = kanál z notify-channel.mjs.
 * @returns {{ state, lines }}
 */
export async function tickSign({ client, train, runtimeSa, riskCfg, now, live, ready, loaded, notify, file, send, daemon = defaultDaemon(), actors = [], timeZone = DEFAULT_TIME_ZONE, defaultBranch, needsHumanLabel }) {
  if (ready?.daemon) return tickViaDaemon({ client, daemon, live, ready, loaded, file, now, send: send ?? (notify?.ok ? sendVia(notify, now, timeZone) : null) });
  if (!ready?.ok) return { state: loaded.state, lines: [`podpis Recenzenta B: ${ready?.reason ?? 'klíč chybí'} — nic se nepodepisuje`] };
  if (!loaded.ok) return { state: loaded.state, lines: ['podpis Recenzenta B: stav kódů nejde přečíst — nic se nepodepisuje'] };
  if (live && !notify?.ok) return { state: loaded.state, lines: [`podpis Recenzenta B: kanál notify nejde použít (${notify?.reason ?? '?'}) — nic se nepodepisuje`] };
  const r = await signPhase({
    gh: readOnlyGh(client), writer: statusWriter(client), state: loaded.state, cfg: train, runtimeSa, riskCfg, keyInfo: ready.keyInfo, now,
    send: send ?? (notify?.ok ? sendVia(notify, now, timeZone) : async () => false), live, saveState: (s) => saveCodeState(file, s), actors, timeZone, defaultBranch, needsHumanLabel,
    workflowEligible: workflowVetoEligible, // #1373: workflow PR jen s riskB.workflowVeto === true (signEligible)
  });
  return { state: r.state, lines: r.lines.map((l) => `podpis: ${l}`) };
}

/**
 * #1271: fáze podpisu přes démona. Démon podepíše a vrátí statusy; Dispečer je zapíše jen v live přes statusWriter (2 kontexty) a uloží zrcadlo.
 * Démon neodpovídá / chyba = nic se nezapíše (fail closed), jen řádek.
 */
async function tickViaDaemon({ client, daemon, live, ready, loaded, file, now = new Date(), send = null }) {
  if (!ready.ok || !daemon) return { state: loaded.state, lines: [`podpis přes démona: ${ready.reason ?? 'démon chybí'} — nic se nepodepisuje`] };
  let r;
  try { r = await daemon.tick({ live: live === true }); } catch { r = null; }
  if (r?.ok !== true || !Array.isArray(r.statuses) || !Array.isArray(r.lines)) return { state: loaded.state, lines: [`podpis přes démona: démon neodpověděl (${r?.error ?? 'spojení'}) — nic se nepodepisuje`] };
  const lines = r.lines.map((l) => `podpis přes démona: ${String(l).slice(0, 200)}`);
  if (!live) return { state: loaded.state, lines };
  let state = loaded.state;
  try { state = { ...loaded.state, records: mirrorRecords(r.records) }; saveCodeState(file, state); } catch { lines.push('podpis přes démona: zrcadlo záznamů nejde uložit'); }
  const writer = statusWriter(client);
  for (const s of r.statuses) {
    try {
      await writer.post(s?.sha, { state: s?.state, context: s?.context, description: s?.description, target_url: s?.target_url });
      lines.push(`podpis přes démona: status ${s.state} ${String(s.sha).slice(0, 7)} zapsán`);
    } catch (err) {
      lines.push(`podpis přes démona: status nejde zapsat (${err?.status ? `HTTP ${err.status}` : 'tvar'})`);
      await alertWriteFail({ s, err, state, file, now, send, lines });
    }
  }
  return { state, lines };
}

const ALERT_MS = 6 * 3_600_000;

/**
 * PODPIS-ALARM (#1448): nezapsaný status = jedna zpráva kanálu notify (jen číslo PR, 7 znaků SHA, HTTP kód — nikdy text z GitHubu).
 * Limit 1 zpráva / SHA+kód / 6 h; stav `state.alerts` v souboru kódů (přežije restart). Chyba odeslání ani uložení nesmí shodit tick.
 */
async function alertWriteFail({ s, err, state, file, now, send, lines }) {
  if (!send) { lines.push('podpis přes démona: alarm nejde poslat (kanál notify nejde použít)'); return; }
  const sha = SHA_RE.test(s?.sha ?? '') ? s.sha : null;
  if (!sha) return;
  const code = Number.isSafeInteger(err?.status) ? String(err.status) : '?';
  const key = `${sha}|${code}`;
  const alerts = Object.fromEntries(Object.entries(state.alerts ?? {}).filter(([, t]) => now - Date.parse(t) < 4 * ALERT_MS));
  if (alerts[key] && now - Date.parse(alerts[key]) < ALERT_MS) return;
  const rec = state.records.findLast((x) => x.sha === sha);
  const pr = rec?.pr ?? /\/pull\/(\d{1,9})$/.exec(String(s.target_url ?? ''))?.[1];
  try {
    await send(`⚠️ Podpis Recenzenta B: status pro ${pr ? `#${pr} ` : ''}(${sha.slice(0, 7)}) nejde zapsat (HTTP ${code}) — veto nesloučí. Zkontrolujte čtecí token Dispečera (Commit statuses: Read and write).`);
    alerts[key] = now.toISOString();
    state.alerts = alerts;
    saveCodeState(file, state);
  } catch { lines.push('podpis přes démona: alarm nejde poslat nebo uložit'); }
}

