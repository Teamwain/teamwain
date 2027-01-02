#!/usr/bin/env node
// Ported from <upstream> scripts/ops/recenzent-sign-daemon.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - VETO-PODPIS-IZOLACE (#1271, variant A): the signing of the B reviewer in a separate process (its own user).
// Runs from the PINNED copy `<sign prefix>/current` (changed only by the manual `install.sh --sign`, never by update.sh) through systemd socket activation (fd 3). The daemon holds the key, ISSUES the codes itself, READS GitHub with its own
// read-only token, requires the verdict of the app, SENDS the veto message itself and returns only the ready statuses (the signature) to the Dispatcher for writing through statusWriter. From the Dispatcher it takes only `pr` and `sha`.
// Protocol: one JSON line <= 4 KiB -> one JSON line of the answer. Operations: ping | issue {pr, sha} | tick {live} | unsent {pr, sha}.
// 🔴 No token, key or code in a log, the state or an error answer; errors only from the fixed set DAEMON_ERRORS.
// Port change (T2l5): no server path in the code - the secret directory is `SIGN_ETC` (environment, set by the unit; no default), the state file is `$STATE_DIRECTORY/state.json` (systemd), the veto log `TEAMWAIN_VETO_LOG`, the socket is the
// systemd fd; the project data (repo, default branch, train config, risk rules, runtime accounts, PR repair label, actors, `sign.notifyEnv`, `recenzentB.codeTtlMin`) come from the PINNED project root (`TEAMWAIN_PROJECT_ROOT`); the chat
// service is the notify adapter (the credentials are the files `notify-token` / `notify-chat` handed to it under the names of `sign.notifyEnv`). `--closure` prints the real import graph (daemon-closure.mjs).
//
//   node core/dispatch/recenzent-sign-daemon.mjs --closure   the files of the pinned copy (install.sh --sign)
import { accessSync, constants as fsConst, readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { redactSecrets } from '#core/redact/index.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { loadProjectConfig, loadProjectFile, projectRoot } from '#core/config/index.mjs';
import { normalizeRiskB } from '#core/config/risk-b.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { RECENZENT_CONTEXT, REJECT_CONTEXT } from '#core/approval/recenzent-sign.mjs';
import { workflowVetoEligible } from '#core/approval/wf-veto.mjs';
import { codeAllowed, issueCode } from '#core/approval/recenzent-code.mjs';
import { readOnlyGh, readSigningKey, signPhase, statusWriter } from '#core/approval/recenzent-signer.mjs';
import { assertNotifyAdapter } from '#core/adapters/contract.mjs';
import { ADAPTERS_DIR } from '#core/adapters/load.mjs';
import { loadCodeState, saveCodeState, sendVia } from './dispatch-sign.mjs';
import { readVetoLog, vetoedPrs } from './dispatch-veto-log.mjs';
import { notifyChannel } from './notify-channel.mjs';
import { daemonClosure } from './daemon-closure.mjs';

export const VERDICT_APP = 'claude';
export const MAX_REQUEST_BYTES = 4096;
export const REQUEST_TIMEOUT_MS = 10_000;
/** Time limit for processing after a request is received (tick: signPhase with GitHub retries and the message). The client waits for a tick longer (TICK_TIMEOUT_MS). */
export const PROCESS_TIMEOUT_MS = 100_000;
export const MAX_SIGNS_PER_HOUR = 20;
export const MAX_CODES_PER_DAY = 60;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const SHA_RE = /^[0-9a-f]{40}$/;
const ENV_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

/** A fixed set of errors of the answer - nothing else (no text from GitHub, no exception) goes out. */
export const DAEMON_ERRORS = Object.freeze({
  pozadavek: 'neplatný požadavek', velikost: 'požadavek větší než limit', operace: 'neznámá operace', klic: 'klíč démona chybí',
  stav: 'stav démona nejde přečíst', 'limit-kodu': 'denní limit kódů démona', 'limit-pr': 'codeAllowed zamítlo kód', ceka: 'pro hlavu čeká vydaný kód',
  veto: 'PR má veto', 'b-reject': 'hlava nese b-reject', hlava: 'hlava PR nesedí', 'pr-stav': 'PR není otevřený / do výchozí větve',
  'cteni-github': 'GitHub nejde přečíst', zapis: 'stav nejde uložit', chyba: 'neočekávaná chyba',
});
const err = (id) => ({ ok: false, error: Object.hasOwn(DAEMON_ERRORS, id) ? id : 'chyba' });

/**
 * Is the folder of the veto log passable and readable? existsSync returns false even on EACCES of the folder -> readVetoLog would return "no veto" (fail open).
 * POUCENI(#1297): an inaccessible folder (even ENOENT) = `veto` for all PRs (fail closed). Test: recenzent-sign-daemon.test.mjs "veto log nepřístupný".
 */
export function vetoDirReadable(file, access = accessSync) {
  try { access(dirname(file), fsConst.R_OK | fsConst.X_OK); return true; } catch { return false; }
}

/** Records for the Dispatcher (a mirror of the state for codeBook / applyVeto) - without the fingerprint of the code. */
const publicRecords = (state) => state.records.map((r) => ({ pr: r?.pr, sha: r?.sha, state: r?.state, issuedAt: r?.issuedAt, expiresAt: r?.expiresAt }));

/** Checks the shape of a request: only a known operation and only its keys. -> request | null. */
export function parseRequest(line) {
  let q;
  try { q = JSON.parse(line); } catch { return null; }
  if (!q || typeof q !== 'object' || Array.isArray(q)) return null;
  const keys = Object.keys(q).sort().join(',');
  if (q.op === 'ping' && keys === 'op') return q;
  if (q.op === 'tick' && keys === 'live,op' && typeof q.live === 'boolean') return q;
  if ((q.op === 'issue' || q.op === 'unsent') && keys === 'op,pr,sha' && Number.isSafeInteger(q.pr) && q.pr > 0 && typeof q.sha === 'string' && SHA_RE.test(q.sha)) return q;
  return typeof q.op === 'string' && !['ping', 'tick', 'issue', 'unsent'].includes(q.op) ? { op: '?' } : null;
}

/**
 * The request handler (without a socket - the tests call it directly). Dependencies: `gh` (read-only client), `send(text)` (the notify channel of the daemon), `keyInfo`, the project data
 * (`cfg` = train config, `runtimeSa`, `riskCfg`, `ttlMin`, `actors`, `defaultBranch`, `needsHumanLabel`, `timeZone`), the state and veto files. Requests go one after another (one lock).
 */
export function createHandler({ gh, send, keyInfo, cfg, runtimeSa, riskCfg, ttlMin, stateFile, vetoLog, defaultBranch, needsHumanLabel, actors = [], timeZone, now = () => new Date(), rand,
  load = loadCodeState, save = saveCodeState, readVeto = readVetoLog, vetoDirOk = vetoDirReadable, app = VERDICT_APP }) {
  const ro = readOnlyGh(gh);
  let chain = Promise.resolve();

  async function issue({ pr, sha }) {
    const t = now();
    const loaded = load(stateFile);
    if (!loaded.ok) return err('stav');
    const state = loaded.state;
    if (state.records.filter((r) => t.getTime() - Date.parse(r?.issuedAt) < DAY_MS).length >= MAX_CODES_PER_DAY) return err('limit-kodu');
    if (!codeAllowed(state, { pr, now: t, cfg }).ok) return err('limit-pr');
    if (state.records.some((r) => r?.pr === pr && r?.sha === sha && ['issued', 'consumed-unsent'].includes(r?.state))) return err('ceka');
    if (!vetoDirOk(vetoLog) || vetoedPrs(readVeto(vetoLog)).has(pr)) return err('veto');
    // Facts only from the API with its own token: head = sha, open into the default branch from the repo, no b-reject on the head.
    let pull;
    let statuses;
    try {
      pull = await ro.call('GET', `/pulls/${pr}`);
      statuses = await ro.paginate(`/commits/${sha}/statuses`, { strict: true });
    } catch { return err('cteni-github'); }
    if (pull?.state !== 'open' || pull?.base?.ref !== defaultBranch || pull?.base?.repo?.full_name !== ro.repo || pull?.head?.repo?.full_name !== ro.repo) return err('pr-stav');
    if (pull?.head?.sha !== sha) return err('hlava');
    if (!Array.isArray(statuses)) return err('cteni-github');
    if (statuses.some((s) => s?.context === REJECT_CONTEXT)) return err('b-reject');
    const { code, record } = issueCode({ pr, sha, now: t, ttlMin, ...(rand ? { rand } : {}) });
    state.records.push(record);
    try { save(stateFile, state); } catch { return err('zapis'); }
    return { ok: true, code, record: publicRecords({ records: [record] })[0] };
  }

  function unsent({ pr, sha }) {
    const loaded = load(stateFile);
    if (!loaded.ok) return err('stav');
    const r = loaded.state.records.findLast((x) => x?.pr === pr && x?.sha === sha && x?.state === 'issued');
    if (!r) return { ok: true, changed: false };
    r.state = 'unsent';
    try { save(stateFile, loaded.state); } catch { return err('zapis'); }
    return { ok: true, changed: true };
  }

  /**
   * POUCENI(#1297): the answer with a signature may get lost (a timeout, a crash of the Dispatcher before the write) and signPhase does not take `signed` again -> the status would be missing.
   * So the daemon keeps the ready status of a `signed` record and returns it with every live tick until it sees it on the head from the API or the record expires. Another status of the B reviewer
   * on the head (e.g. failure) = do not overwrite; unreadable statuses = next time. Test: recenzent-sign-daemon.test.mjs "opakované doručení".
   */
  async function redeliver(state, t) {
    const out = [];
    let changed = false;
    for (const r of state.records) {
      if (r?.state !== 'signed' || !r.status || r.delivery || !(t.getTime() < Date.parse(r.expiresAt))) continue;
      let st;
      try { st = await ro.paginate(`/commits/${r.sha}/statuses`, { strict: true }); } catch { continue; }
      if (!Array.isArray(st)) continue;
      const own = st.filter((x) => x?.context === RECENZENT_CONTEXT);
      if (own.length === 0) { out.push({ ...r.status }); continue; }
      r.delivery = own.some((x) => x?.state === 'success' && x?.description === r.status.description) ? 'ok' : 'jiny';
      changed = true;
    }
    return { out, changed };
  }

  async function tick({ live }) {
    const t = now();
    const loaded = load(stateFile);
    if (!loaded.ok) return err('stav');
    const again = live ? await redeliver(loaded.state, t) : { out: [], changed: false };
    if (again.changed) { try { save(stateFile, loaded.state); } catch { /* the next tick again */ } }
    const signedLastHour = loaded.state.records.filter((r) => typeof r?.signedAt === 'string' && t.getTime() - Date.parse(r.signedAt) < HOUR_MS).length;
    let room = MAX_SIGNS_PER_HOUR - signedLastHour;
    if (room <= 0) return { ok: true, statuses: again.out, lines: [`limit ${MAX_SIGNS_PER_HOUR} podpisů / h — nic se nepodepisuje`], records: publicRecords(loaded.state) };
    const statuses = [];
    // The daemon does not write to GitHub: statusWriter over a collector checks the shape (2 contexts) and the signature goes back to the Dispatcher. Over the limit = an exception -> signPhase `zapis`.
    const writer = statusWriter({
      call: async (_m, path, body) => {
        if (body.state === 'success' && (room -= 1) < 0) throw new Error('limit podpisů');
        statuses.push({ sha: path.slice('/statuses/'.length), ...body });
        return body;
      },
    });
    const r = await signPhase({
      gh: ro, writer, state: loaded.state, cfg, runtimeSa, riskCfg, keyInfo, now: t, send, live, app, actors, timeZone, defaultBranch, needsHumanLabel,
      // #1373: the workflow PR rule from the pinned copy; effective only with riskB.workflowVeto === true (signEligible).
      workflowEligible: workflowVetoEligible,
      saveState: (s) => save(stateFile, s),
    });
    // The daemon stores the ready signature with the record (the description is public) - the repeated delivery above.
    let stored = false;
    for (const s of statuses) {
      const rec = s.state === 'success' && r.state.records.find((x) => x?.state === 'signed' && x?.sha === s.sha && !x.status);
      if (rec) { rec.status = { ...s }; stored = true; }
    }
    if (live && stored) { try { save(stateFile, r.state); } catch { /* no repeat; the status goes to the Dispatcher anyway */ } }
    return { ok: true, statuses: [...again.out, ...statuses], lines: r.lines, records: publicRecords(r.state) };
  }

  async function run(q) {
    if (!q) return err('pozadavek');
    if (q.op === '?') return err('operace');
    if (q.op === 'ping') return keyInfo?.publicKey ? { ok: true, pubKey: keyInfo.publicKey } : err('klic');
    if (!keyInfo?.pem) return err('klic');
    if (q.op === 'issue') return issue(q);
    if (q.op === 'unsent') return unsent(q);
    return tick(q);
  }

  return (q) => {
    const p = chain.then(() => run(q)).catch(() => err('chyba'));
    chain = p.then(() => undefined, () => undefined);
    return p;
  };
}

/** Socket server: one line <= MAX_REQUEST_BYTES, a timeout, one answer, close. `listen` = { fd } (systemd) or { path } (tests). */
export function serve(handle, listen, { requestMs = REQUEST_TIMEOUT_MS, processMs = PROCESS_TIMEOUT_MS } = {}) {
  const server = createServer((sock) => {
    let buf = Buffer.alloc(0);
    let done = false;
    let started = false; // one request per connection - more data after the line is ignored
    const reply = (obj) => { if (done) return; done = true; sock.end(`${JSON.stringify(obj)}\n`); };
    sock.setTimeout(requestMs, () => { done = true; sock.destroy(); });
    sock.on('error', () => { done = true; });
    sock.on('data', (chunk) => {
      if (done || started) return;
      buf = Buffer.concat([buf, chunk]);
      const nl = buf.indexOf(0x0a);
      if ((nl < 0 ? buf.length : nl) > MAX_REQUEST_BYTES) { reply(err('velikost')); sock.destroy(); return; }
      if (nl < 0) return;
      const line = buf.subarray(0, nl).toString('utf8');
      // #1297: REQUEST_TIMEOUT_MS is an idle timeout of READING the request only; the processing has its own longer limit.
      sock.setTimeout(processMs);
      started = true;
      handle(parseRequest(line)).then(reply, () => reply(err('chyba')));
    });
  });
  server.listen(listen);
  return server;
}

/** A secret file of the daemon's directory (SIGN_ETC); empty = an exception (the name only, never the content). */
export function readSecretFile(dir, name, fs = { readFileSync }) {
  const v = fs.readFileSync(join(dir, name), 'utf8').trim();
  if (!v) throw new Error(`${join(dir, name)} je prázdný`);
  return v;
}

/** The notify channel of the daemon: the adapter named in `adapters.notify` loaded by name, the credentials from the files under the environment names of `sign.notifyEnv`. No names = no channel (nothing is sent). */
export async function daemonNotify(config, dispatch, dir, { readSecret = readSecretFile, adaptersDir = ADAPTERS_DIR } = {}) {
  const names = dispatch?.sign?.notifyEnv;
  const name = config.adapters?.notify;
  if (!names || typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(name)) return notifyChannel(null);
  if (names.token && !ENV_NAME.test(names.token)) return notifyChannel(null);
  if (names.chat && !ENV_NAME.test(names.chat)) return notifyChannel(null);
  const env = { ...process.env, ...(names.token ? { [names.token]: readSecret(dir, 'notify-token') } : {}), ...(names.chat ? { [names.chat]: readSecret(dir, 'notify-chat') } : {}) };
  const mod = await import(pathToFileURL(join(adaptersDir, `notify-${name}`, 'index.mjs')).href);
  const adapter = assertNotifyAdapter(typeof mod.create === 'function' ? mod.create(config) : mod.default, name);
  return notifyChannel(adapter, { config, env });
}

/** The production run under systemd (socket activation). A load error = the daemon answers only with the error `klic` (fail closed), signs nothing. */
export async function main(argv = process.argv.slice(2), { log = (s) => process.stdout.write(`${s}\n`), env = process.env } = {}) {
  if (argv[0] === '--closure') { for (const f of daemonClosure(fileURLToPath(import.meta.url))) log(f); return 0; }
  if (env.LISTEN_FDS !== '1' || env.LISTEN_PID !== String(process.pid)) { log('recenzent-sign: čekám socket ze systemd (LISTEN_FDS=1)'); return 1; }
  const dir = env.SIGN_ETC;
  const stateDir = env.STATE_DIRECTORY;
  const vetoLog = env.TEAMWAIN_VETO_LOG;
  if (![dir, stateDir, vetoLog].every((v) => typeof v === 'string' && v.startsWith('/') && !v.includes('..'))) { log('recenzent-sign: ❌ chybí SIGN_ETC / STATE_DIRECTORY / TEAMWAIN_VETO_LOG (absolutní cesty z jednotky)'); return 1; }
  const root = projectRoot(env);
  const config = loadProjectConfig(root);
  const dispatch = config.files.dispatch ? loadProjectFile('dispatch', root) : {};
  const releaseTrain = loadProjectFile('releaseTrain', root);
  const repair = loadProjectFile('prRepair', root);
  const repo = config.project.repo;
  let keyInfo = null;
  let gh = { repo, call: async () => { throw new Error('bez tokenu'); }, raw: async () => { throw new Error('bez tokenu'); }, paginate: async () => { throw new Error('bez tokenu'); } };
  let notify = notifyChannel(null);
  try {
    keyInfo = readSigningKey(join(dir, 'recenzent-b-signing.pem'), { mode: 0o400 });
    gh = ghClient({ token: readSecretFile(dir, 'github-read-token'), repo });
    notify = await daemonNotify(config, dispatch, dir);
  } catch (e) {
    keyInfo = null;
    log(`recenzent-sign: ❌ start bez podpisu (${redactSecrets(String(e?.message ?? e), { marker: '[redacted]' }).slice(0, 120)})`);
  }
  const timeZone = config.project.timezone;
  const handle = createHandler({
    gh, keyInfo, cfg: { ...releaseTrain, trust: releaseTrain.trust ?? { actors: config.trust?.actors ?? [] }, riskB: normalizeRiskB(releaseTrain) }, runtimeSa: config.files.runtimeSa ? loadProjectFile('runtimeSa', root) : null,
    riskCfg: loadRisk(root), ttlMin: dispatch.recenzentB?.codeTtlMin, stateFile: join(stateDir, 'state.json'), vetoLog, defaultBranch: config.project.defaultBranch, needsHumanLabel: repair?.labels?.needsHuman,
    actors: config.trust?.actors ?? [], timeZone, send: async (text) => (notify.ok ? sendVia(notify, new Date(), timeZone)(text) : false),
  });
  const logged = async (q) => {
    const r = await handle(q);
    log(`recenzent-sign: ${q?.op ?? 'neplatný'}${q?.pr ? ` #${q.pr}` : ''} → ${r.ok ? 'ok' : r.error}${r.statuses?.length ? ` (${r.statuses.length} statusů)` : ''}`);
    return r;
  };
  serve(logged, { fd: 3 });
  log(`recenzent-sign: ✅ poslouchám (klíč ${keyInfo ? 'ano' : 'ne'}, aplikace verdiktu ${VERDICT_APP})`);
  return 0;
}

// POUCENI(#1331): systemd starts it through the symlink `current`, Node resolves the main module -> without realpath the daemon silently exits 0 (15. 11.).
const isMain = () => {
  try { return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
};
if (isMain()) {
  const rc = await main();
  if (rc !== 0) process.exitCode = rc;
}
