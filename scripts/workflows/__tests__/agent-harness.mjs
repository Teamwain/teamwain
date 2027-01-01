// A machine for the bash of the agent job (T24q, T45j): used by agent-isolation.test.mjs and agent-google.test.mjs.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Runs one step of a workflow; what earlier steps wrote into GITHUB_ENV is there, like on a real runner. */
export const sh = (step, box, env = {}) => {
  const kept = Object.fromEntries((box.read?.(box.env.GITHUB_ENV) ?? '').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  const r = spawnSync('bash', ['-c', step.run], { cwd: box.ws, encoding: 'utf8', env: { ...box.env, ...kept, ...env } });
  return { status: r.status, out: r.stdout + r.stderr };
};

/** A runner in a temporary folder: home > work folder > workspace + temp, like on a real machine. `bin` = programs put first on PATH. `root` = where it lies. */
export function runner(t, { bin = {}, root = tmpdir() } = {}) {
  const base = realpathSync(mkdtempSync(join(root, '.agent-iso-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, 'home'); const ws = join(home, 'work', 'repo', 'repo'); const tmp = join(home, 'work', '_temp'); const agentHome = join(base, 'agent-home'); const binDir = join(base, 'bin');
  for (const d of [join(ws, 'in'), join(ws, 'work'), tmp, agentHome, binDir]) mkdirSync(d, { recursive: true });
  writeFileSync(join(ws, 'in', 'prompt.md'), 'do it');
  writeFileSync(join(ws, 'work', 'a.txt'), 'old\n');
  const git = (...a) => execFileSync('git', a, { cwd: join(ws, 'work'), stdio: 'pipe' });
  git('init', '-q'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'x');
  execFileSync('mv', [join(ws, 'work', '.git'), join(tmp, 'gitdir')]);
  for (const [n, body] of Object.entries(bin)) { writeFileSync(join(binDir, n), `#!/bin/bash\n${body}\n`); chmodSync(join(binDir, n), 0o755); }
  const file = (n) => join(tmp, n);
  for (const n of ['out', 'env']) writeFileSync(file(n), '');
  const env = { PATH: `${binDir}:${dirname(process.execPath)}:${process.env.PATH}`, HOME: home, RUNNER_TEMP: tmp, RUNNER_WORKSPACE: dirname(ws), GITHUB_WORKSPACE: ws, GITHUB_OUTPUT: file('out'), GITHUB_ENV: file('env'), AGENT_HOME_IN: agentHome };
  return { base, home, ws, tmp, agentHome, env, read: (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null) };
}
