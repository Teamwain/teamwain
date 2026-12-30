// Ported from <upstream> scripts/ops/lib/recenzent-sign-client.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md). Port change (T2l4): the socket path is an option / the environment (TEAMWAIN_SIGN_SOCKET), not a server path; `daemonClient(path)` binds the client to it.
// recenzent-sign-client — VETO-PODPIS-IZOLACE (#1271): klient Dispečera k démonu podpisu Recenzenta B (unix socket).
// Async `ping` / `tick` přes net.connect; synchronní `issueSync` / `unsentSync` / `pingSync` přes podproces (codeBook.issue, signerReady
// a selftestLine volá dispatcher.mjs synchronně a ten se nemění). Posílá jen `op`, `pr`, `sha`, `live` — fakta démon čte sám.
// Selhání spojení / timeout / nečitelná odpověď = výjimka (volající: fail closed — nic nevydat, nic nepodepsat).
//
//   node scripts/ops/lib/recenzent-sign-client.mjs ping | issue <pr> <sha> | unsent <pr> <sha>   (jen pro *Sync; vypíše jeden řádek JSON)

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';

export const DEFAULT_SOCKET = '/run/teamwain-recenzent-sign/sock';
/** Name of the environment variable that overrides the socket path (also handed to the synchronous helper process). */
export const SOCKET_ENV = 'TEAMWAIN_SIGN_SOCKET';
/** Socket path: the option of the caller (dispatch data `sign.socket`) → the environment → the default; the socket is a local file, never a network address. */
export const socketPath = (env = process.env) => env[SOCKET_ENV] || DEFAULT_SOCKET;
export const daemonPresent = (path = socketPath()) => existsSync(path);
const CLIENT_FILE = fileURLToPath(import.meta.url);
const SYNC_TIMEOUT_MS = 5000;
const MAX_RESPONSE = 1 << 20;
const SHA_RE = /^[0-9a-f]{40}$/;

/** Jeden požadavek → jedna odpověď (objekt). */
export function request(obj, { path = socketPath(), timeoutMs = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    let buf = '';
    let settled = false;
    const finish = (fn, v) => { if (settled) return; settled = true; sock.destroy(); fn(v); };
    const sock = connect(path);
    sock.setEncoding('utf8');
    sock.setTimeout(timeoutMs, () => finish(reject, new Error('démon neodpověděl včas')));
    sock.on('error', (e) => finish(reject, new Error(`démon nedostupný (${e?.code ?? 'chyba'})`)));
    sock.on('connect', () => sock.write(`${JSON.stringify(obj)}\n`));
    sock.on('data', (d) => {
      buf += d;
      if (buf.length > MAX_RESPONSE) { finish(reject, new Error('odpověď démona je příliš velká')); return; }
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      try { finish(resolve, JSON.parse(buf.slice(0, nl))); } catch { finish(reject, new Error('odpověď démona nejde přečíst')); }
    });
    sock.on('end', () => finish(reject, new Error('démon zavřel spojení bez odpovědi')));
  });
}

export const ping = (opts) => request({ op: 'ping' }, opts);
/** #1297: tick čeká déle než lhůta zpracování v démonu (PROCESS_TIMEOUT_MS 100 s); ztracenou odpověď démon doručí znovu příští tick. */
export const TICK_TIMEOUT_MS = 110_000;
export const tick = ({ live }, opts) => request({ op: 'tick', live: live === true }, { timeoutMs: TICK_TIMEOUT_MS, ...opts });

function checkPrSha(pr, sha) {
  if (!Number.isSafeInteger(pr) || pr <= 0 || typeof sha !== 'string' || !SHA_RE.test(sha)) throw new Error('neplatné pr / sha');
}

function runSync(args, path = socketPath()) {
  let out;
  // Nenulový exit (spojení selhalo) nese odpověď `{ ok: false, error: 'spojeni' }` na stdout; timeout / pád bez výstupu = výjimka.
  try { out = execFileSync(process.execPath, [CLIENT_FILE, ...args], { timeout: SYNC_TIMEOUT_MS, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, [SOCKET_ENV]: path } }); } catch (e) {
    if (e?.signal || typeof e?.stdout !== 'string') throw new Error('klient démona selhal');
    out = e.stdout;
  }
  const line = String(out).split('\n').find((l) => l.trim() !== '');
  if (!line) throw new Error('klient démona nevrátil nic');
  return JSON.parse(line);
}

/** Synchronně: vydání kódu démonem. → odpověď `{ ok, code?, record?, error? }`; spojení selhalo = výjimka. */
export function issueSync({ pr, sha }, path) { checkPrSha(pr, sha); return runSync(['issue', String(pr), sha], path); }
export function unsentSync({ pr, sha }, path) { checkPrSha(pr, sha); return runSync(['unsent', String(pr), sha], path); }
export const pingSync = (path) => runSync(['ping'], path);

/** Client bound to one socket path (the project's `sign.socket`); the shape the signing step (dispatch-sign.mjs) expects. */
export const daemonClient = (path = socketPath()) => ({ ping: () => pingSync(path), issue: (a) => issueSync(a, path), unsent: (a) => unsentSync(a, path), tick: (a, opts) => tick(a, { path, ...opts }) });

/** CLI pro *Sync: vypíše odpověď démona (jeden řádek JSON); chyba spojení = `{ ok: false, error: 'spojeni' }` a exit 1. */
export async function cli(argv) {
  const [op, prArg, sha] = argv;
  let q;
  if (op === 'ping' && argv.length === 1) q = { op };
  else if ((op === 'issue' || op === 'unsent') && argv.length === 3 && /^[1-9]\d{0,8}$/.test(prArg ?? '') && SHA_RE.test(sha ?? '')) q = { op, pr: Number(prArg), sha };
  else { process.stdout.write(`${JSON.stringify({ ok: false, error: 'pozadavek' })}\n`); return 1; }
  try {
    process.stdout.write(`${JSON.stringify(await request(q, { timeoutMs: SYNC_TIMEOUT_MS - 500 }))}\n`);
    return 0;
  } catch {
    process.stdout.write(`${JSON.stringify({ ok: false, error: 'spojeni' })}\n`);
    return 1;
  }
}

if (process.argv[1] && CLIENT_FILE === process.argv[1]) process.exitCode = await cli(process.argv.slice(2));
