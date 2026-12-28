#!/usr/bin/env node
// core/runners/pool.mjs — port of the upstream runner pool (see docs/rozhodnuti/T4a-server-runnery.md): the floating runner pool manager (<unitPrefix>-runner-pool.service, root).
// Every pollSec: queued jobs of the pool repos (GitHub API, ETag, hourly call cap, backoff on 403/429) → decideSpawn (decide.mjs)
// → per spawn `jit.sh prepare` (root) + `systemd-run --slice=<slice>` as a one-shot user <jobUser>-<slot> → `jit.sh cleanup` when done.
// mode "shadow" (default) only logs what it would start; "live" really starts runners (upstream mode name: ostre). Fixed runners stay untouched.
// Names (unit prefix, job user, slice, hidden paths) are config values; nothing here knows a project.
//
//   node pool.mjs [--config <file>] [--once]
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkConfig, decideSpawn, deniedLabel } from './decide.mjs';
import { log, makeGitHub, parseLoadavg, parseMemAvailable, parsePsiSomeAvg10, readLoad, readToken } from './pool-github.mjs';
import { readFileSync } from 'node:fs';

export { log, makeGitHub, parseLoadavg, parseMemAvailable, parsePsiSomeAvg10, readLoad, readToken };
const exec = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const GiB = 1024 ** 3;
export const MODES = Object.freeze(['shadow', 'live']);
const NAME_RE = /^[a-z][a-z0-9-]{0,30}$/;

export function loadConfig(file) {
  const cfg = checkConfig(JSON.parse(readFileSync(file, 'utf8')));
  if (!MODES.includes(cfg.mode)) throw new Error(`mode must be ${MODES.join('|')}, got ${cfg.mode}`);
  for (const k of ['unitPrefix', 'jobUser']) if (!NAME_RE.test(String(cfg[k]))) throw new Error(`${k} must match ${NAME_RE}`);
  if (typeof cfg.slice !== 'string' || !/^[A-Za-z0-9_.@-]+\.slice$/.test(cfg.slice)) throw new Error('slice must be a systemd slice name');
  if (!Array.isArray(cfg.hiddenPaths) || cfg.hiddenPaths.some((h) => typeof h !== 'string' || !h.startsWith('/') || h.includes('..'))) throw new Error('hiddenPaths must be a list of absolute paths');
  if (!Array.isArray(cfg.repos) || cfg.repos.length === 0) throw new Error('repos must be a non-empty array');
  return cfg;
}

/** Queued self-hosted jobs of one repo whose labels include one of the repo's pool labels. */
export async function collectQueue(gh, repoCfg, cfg) {
  const runs = await gh.get(`/repos/${repoCfg.repo}/actions/runs?status=queued&per_page=50`);
  const out = [];
  for (const run of runs.workflow_runs || []) {
    const jobs = await gh.get(`/repos/${repoCfg.repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
    for (const j of jobs.jobs || []) {
      const labels = j.labels || [];
      if (j.status !== 'queued' || !labels.includes('self-hosted')) continue;
      if (!labels.some((l) => repoCfg.labels.includes(l))) continue;
      const job = { id: j.id, repo: repoCfg.repo, workflow: run.name, labels, createdAt: j.created_at };
      if (deniedLabel(job, cfg)) continue;
      out.push(job);
    }
  }
  return out;
}

let seq = 0;
export const newSlot = (t = Date.now()) => `${t.toString(36)}${(seq++ % 1296).toString(36).padStart(2, '0')}`.slice(-20);

/** systemd-run arguments for one job (pure; tested): sandbox + slice + OOM score, job user, own dir only. */
export function unitArgs(slot, cfg, paths) {
  const job = join(paths.state, 'jobs', slot);
  const p = (kv) => ['-p', kv];
  // The configured paths (config directories of the other server services) plus the fixed ones every job must lose.
  const hidden = [...cfg.hiddenPaths, join(paths.state, 'ids'), '/run/dbus/system_bus_socket', '/var/spool/cron', '/var/spool/at'];
  return [
    `--unit=${cfg.unitPrefix}-pool-${slot}`, `--slice=${cfg.slice}`, '--collect', '--quiet', '--no-block',
    ...p(`User=${cfg.jobUser}-${slot}`), ...p(`Group=${cfg.jobUser}`),
    ...p('NoNewPrivileges=yes'), ...p('OOMScoreAdjust=500'), ...p('KillMode=control-group'),
    ...p(`RuntimeMaxSec=${cfg.runtimeMaxSec}`), ...p('UMask=0077'),
    ...p('PrivateTmp=yes'), ...p('PrivateDevices=yes'), ...p('PrivateIPC=yes'),
    ...p('ProtectSystem=strict'), ...p('ProtectHome=tmpfs'), ...p(`ReadWritePaths=${job}`),
    ...(cfg.readOnlyBinds || []).map((b) => p(`BindReadOnlyPaths=-${b}`)).flat(),
    ...hidden.map((h) => p(`InaccessiblePaths=-${h}`)).flat(),
    ...p('ProtectProc=invisible'), ...p('ProtectKernelTunables=yes'), ...p('ProtectKernelModules=yes'), ...p('ProtectKernelLogs=yes'),
    ...p('ProtectControlGroups=yes'), ...p('ProtectClock=yes'), ...p('RestrictSUIDSGID=yes'), ...p('LockPersonality=yes'),
    ...p('CapabilityBoundingSet='), ...p('AmbientCapabilities='),
    ...p(`Environment=TEAMWAIN_POOL_STATE=${paths.state}`),
    join(paths.prefix, 'jit.sh'), 'run', slot,
  ];
}

/** Runner started a job = Worker_*.log in its _diag (written by the runner itself, root reads it). */
export function jobStarted(state, slot) {
  const d = join(state, 'jobs', slot, 'runner', '_diag');
  try { return readdirSync(d).some((n) => n.startsWith('Worker_')); } catch { return false; }
}

export function makePool({ cfg, gh, paths, sh = (cmd, args) => exec(cmd, args, { timeout: 120_000 }), now = Date.now, readLoadImpl = readLoad }) {
  const running = new Map(); // slot → { slot, cls, jobId, repo, since }
  let prepFailures = 0;
  let pauseUntil = 0;
  let lastShadow = '';

  async function active(slot) {
    try { await sh('systemctl', ['is-active', '--quiet', `${cfg.unitPrefix}-pool-${slot}.service`]); return true; } catch { return false; }
  }
  async function cleanup(slot, why) {
    try { await sh(join(paths.prefix, 'jit.sh'), ['cleanup', slot]); } catch (e) { log('cleanup-failed', { slot, why, err: String(e.message).slice(0, 200) }); }
    running.delete(slot);
    log('cleanup', { slot, why });
  }

  /** After a crash/restart: job users without an active unit get cleaned; still running ones are adopted (counted as heavy). */
  async function reconcileOrphans() {
    let out = '';
    try { out = (await sh('getent', ['passwd'])).stdout || ''; } catch { return; }
    for (const line of out.split('\n')) {
      const m = new RegExp(`^${cfg.jobUser}-([a-z0-9]{4,20}):`).exec(line);
      if (!m || running.has(m[1])) continue;
      if (await active(m[1])) running.set(m[1], { slot: m[1], cls: 'heavy', jobId: `adopted-${m[1]}`, repo: null, since: now() });
      else await cleanup(m[1], 'orphan');
    }
  }

  async function reap() {
    for (const r of [...running.values()]) {
      if (!(await active(r.slot))) { await cleanup(r.slot, 'finished'); continue; }
      if (!jobStarted(paths.state, r.slot) && now() - r.since > cfg.idleTimeoutSec * 1000) {
        try { await sh('systemctl', ['stop', `${cfg.unitPrefix}-pool-${r.slot}.service`]); } catch { /* cleanup below */ }
        await cleanup(r.slot, 'idle-timeout');
      }
    }
  }

  async function spawn({ job, cls }) {
    const slot = newSlot(now());
    try {
      await sh(join(paths.prefix, 'jit.sh'), ['prepare', slot, job.repo, JSON.stringify(job.labels)]);
      await sh('systemd-run', unitArgs(slot, cfg, paths));
      running.set(slot, { slot, cls, jobId: job.id, repo: job.repo, since: now() });
      prepFailures = 0;
      log('spawn', { slot, cls, jobId: job.id, repo: job.repo, workflow: job.workflow });
    } catch (e) {
      prepFailures += 1;
      log('spawn-failed', { slot, jobId: job.id, err: String(e.message).slice(0, 200), prepFailures });
      await cleanup(slot, 'spawn-failed');
      if (prepFailures >= 3) { pauseUntil = now() + 300_000; prepFailures = 0; log('alert', { msg: '3 failed spawns in a row — pause 5 min' }); }
    }
  }

  async function tick() {
    if (cfg.mode === 'live') await reap();
    const queue = [];
    for (const repoCfg of cfg.repos) {
      try { queue.push(...(await collectQueue(gh, repoCfg, cfg))); } catch (e) { log('poll-error', { repo: repoCfg.repo, code: e.code || 'error', err: String(e.message).slice(0, 200) }); return null; }
    }
    const load = readLoadImpl();
    const decision = decideSpawn(queue, [...running.values()], load, cfg);
    if (cfg.mode === 'shadow') {
      const key = JSON.stringify(decision.spawn.map((s) => s.job.id)) + JSON.stringify(decision.skipped.map((s) => [s.job.id, s.reason]));
      if (key !== lastShadow) {
        lastShadow = key;
        log('shadow', {
          queued: queue.length, load: { ...load, memAvailableGiB: +(load.memAvailableBytes / GiB).toFixed(1) },
          wouldSpawn: decision.spawn.map((s) => ({ jobId: s.job.id, repo: s.job.repo, workflow: s.job.workflow, cls: s.cls })),
          skipped: decision.skipped.map((s) => ({ jobId: s.job.id, workflow: s.job.workflow, cls: s.cls, reason: s.reason })),
        });
      }
      return decision;
    }
    if (now() < pauseUntil) return decision;
    for (const s of decision.spawn) await spawn(s);
    return decision;
  }

  return { tick, reconcileOrphans, running, get pauseUntil() { return pauseUntil; } };
}

async function main(argv) {
  const ci = argv.indexOf('--config');
  const confDir = process.env.TEAMWAIN_POOL_CONFIG;
  const state = process.env.TEAMWAIN_POOL_STATE;
  if (!confDir || !state) throw new Error('TEAMWAIN_POOL_CONFIG and TEAMWAIN_POOL_STATE must be set (the unit sets them)');
  const etcCfg = join(confDir, 'pool.config.json');
  const file = ci >= 0 ? argv[ci + 1] : existsSync(etcCfg) ? etcCfg : join(HERE, 'pool.config.json');
  const cfg = loadConfig(file);
  const paths = { prefix: HERE, state };
  const token = readToken(join(confDir, 'factory-token'));
  const gh = makeGitHub({ token, maxCallsPerHour: cfg.maxCallsPerHour });
  const pool = makePool({ cfg, gh, paths });
  log('start', { mode: cfg.mode, config: file, repos: cfg.repos.map((r) => r.repo), pollSec: cfg.pollSec });
  if (cfg.mode === 'live') await pool.reconcileOrphans();
  for (;;) {
    try { await pool.tick(); } catch (e) { log('tick-error', { err: String(e.message).slice(0, 200) }); }
    if (argv.includes('--once')) return;
    await new Promise((r) => setTimeout(r, cfg.pollSec * 1000));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((e) => { log('fatal', { err: String(e.message).slice(0, 300) }); process.exit(1); });
}
