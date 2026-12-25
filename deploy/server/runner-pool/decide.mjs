// core/runners/decide.mjs — port of the upstream runner pool (see docs/rozhodnuti/T4a-server-runnery.md): pure spawn decision for the floating runner pool.
// No I/O: pool.mjs feeds the queue (GitHub API), the pool's own running runners and the host load (/proc), and gets back
// which queued jobs get a fresh one-shot runner now. Everything not spawned stays queued on GitHub (nothing is dropped).
//
//   queue   [{ id, repo, workflow, labels: [...], createdAt }]      queued jobs (already filtered to the pool's repos)
//   running [{ slot, cls, jobId }]                                 runners started by the pool and not yet cleaned up
//   load    { loadavg1, psiCpuSomeAvg10, memAvailableBytes }       host load right now
//   config  pool.config.json (classes, thresholds, totalMax, heavyWorkflows, priority, deniedLabels, ctlLabel, deployLabel)

const GiB = 1024 ** 3;

// POUCENI: the control and the deploy runner hold write tokens / cloud identity — the pool must never register a runner for them, whatever `deniedLabels` says
//   (hard floor: both labels are REQUIRED config values, checkConfig throws without them = fail closed). Test: runner-pool.test.mjs "denied labels".
export const hardDeniedLabels = (config) => [config?.ctlLabel, config?.deployLabel].filter((l) => typeof l === 'string' && l !== '');

const num = (v, name) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`decideSpawn: ${name} must be a finite number`);
  return v;
};

/** Validates the parts of the config decideSpawn relies on; throws on anything missing (fail closed = no spawn). */
export function checkConfig(config) {
  const c = config || {};
  for (const cls of ['heavy', 'light']) {
    num(c.classes?.[cls]?.max, `classes.${cls}.max`);
    num(c.classes?.[cls]?.memAvailableMinGiB, `classes.${cls}.memAvailableMinGiB`);
  }
  num(c.thresholds?.loadavg1Max, 'thresholds.loadavg1Max');
  num(c.thresholds?.psiCpuSomeAvg10Max, 'thresholds.psiCpuSomeAvg10Max');
  num(c.totalMax, 'totalMax');
  if (!Array.isArray(c.heavyWorkflows)) throw new Error('decideSpawn: heavyWorkflows must be an array');
  for (const k of ['ctlLabel', 'deployLabel']) if (typeof c[k] !== 'string' || c[k] === '') throw new Error(`decideSpawn: ${k} must be a non-empty label (the pool never serves it)`);
  return c;
}

/** heavy = PR tests / full gates (workflow name in heavyWorkflows) or a priority job. */
export function classify(job, config) {
  if (isPriority(job, config)) return 'heavy';
  return config.heavyWorkflows.includes(job.workflow) ? 'heavy' : 'light';
}

/** Priority job (e.g. the captain gate): config.priority = [{ repo, label }]. */
export function isPriority(job, config) {
  return (config.priority || []).some((p) => p.repo === job.repo && (job.labels || []).includes(p.label));
}

// POUCENI: GitHub matches self-hosted runner labels case-insensitively — `Deploy-X` is `deploy-x`. Compare lowercased,
//   and register only baseLabels + repos[].labels (jit.sh gets job.labels): any other label = no runner. Test: „denied labels … case“.
const lc = (l) => String(l).toLowerCase();
/** Labels every pool runner has (config.baseLabels: self-hosted, OS, architecture); a job asking for a label outside base + the repo's pool labels gets no runner. */
export const baseRunnerLabels = (config) => (Array.isArray(config.baseLabels) && config.baseLabels.length ? config.baseLabels : ['self-hosted', 'Linux']);

export function deniedLabel(job, config) {
  const denied = new Set([...hardDeniedLabels(config), ...(config.deniedLabels || [])].map(lc));
  return (job.labels || []).find((l) => denied.has(lc(l))) || null;
}

/** First job label the pool must not register (not base, not one of the job repo's pool labels); null = all allowed. */
export function foreignLabel(job, config) {
  const repoCfg = (config.repos || []).find((r) => r.repo === job.repo);
  const allowed = new Set([...baseRunnerLabels(config), ...(repoCfg?.labels || [])].map(lc));
  return (job.labels || []).find((l) => !allowed.has(lc(l))) || null;
}

const byPriorityThenAge = (config) => (a, b) => {
  const pa = isPriority(a, config) ? 0 : 1;
  const pb = isPriority(b, config) ? 0 : 1;
  if (pa !== pb) return pa - pb;
  const ca = classify(a, config) === 'heavy' ? 0 : 1;
  const cb = classify(b, config) === 'heavy' ? 0 : 1;
  if (ca !== cb) return ca - cb;
  return String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.id).localeCompare(String(b.id));
};

/**
 * @returns {{ spawn: Array<{ job, cls }>, skipped: Array<{ job, cls, reason }> }}
 * Reasons: denied-label · foreign-label · already-has-runner · load · psi · memory · class-cap · total-cap
 */
export function decideSpawn(queue, running, load, config) {
  const c = checkConfig(config);
  const spawn = [];
  const skipped = [];
  const run = Array.isArray(running) ? running : [];
  const covered = new Set(run.map((r) => String(r.jobId)));
  const perClass = { heavy: 0, light: 0 };
  for (const r of run) perClass[r.cls === 'heavy' ? 'heavy' : 'light'] += 1;
  let total = run.length;

  const loadavg = num(load?.loadavg1, 'load.loadavg1');
  const psi = num(load?.psiCpuSomeAvg10, 'load.psiCpuSomeAvg10');
  let mem = num(load?.memAvailableBytes, 'load.memAvailableBytes');
  // Host-wide gates first: above them nothing starts (other services share the box).
  const hostBlock = loadavg >= c.thresholds.loadavg1Max ? 'load' : psi >= c.thresholds.psiCpuSomeAvg10Max ? 'psi' : null;

  const ordered = [...(Array.isArray(queue) ? queue : [])].sort(byPriorityThenAge(c));
  for (const job of ordered) {
    const cls = classify(job, c);
    if (deniedLabel(job, c)) { skipped.push({ job, cls, reason: 'denied-label' }); continue; }
    if (foreignLabel(job, c)) { skipped.push({ job, cls, reason: 'foreign-label' }); continue; }
    if (covered.has(String(job.id))) { skipped.push({ job, cls, reason: 'already-has-runner' }); continue; }
    if (hostBlock) { skipped.push({ job, cls, reason: hostBlock }); continue; }
    if (total >= c.totalMax) { skipped.push({ job, cls, reason: 'total-cap' }); continue; }
    if (perClass[cls] >= c.classes[cls].max) { skipped.push({ job, cls, reason: 'class-cap' }); continue; }
    const need = c.classes[cls].memAvailableMinGiB * GiB;
    if (mem <= need) { skipped.push({ job, cls, reason: 'memory' }); continue; }
    spawn.push({ job, cls });
    covered.add(String(job.id));
    perClass[cls] += 1;
    total += 1;
    // The new runner will eat into free memory before /proc shows it: reserve the class minimum for the rest of this tick.
    mem -= need;
  }
  return { spawn, skipped };
}
