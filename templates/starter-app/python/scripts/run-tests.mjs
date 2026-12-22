// The check of the Python project (`npm run check` / `check:full`, so every pull request runs it): `ruff check` and `pytest` with the tools of requirements.txt (exact versions, hashes required).
// The tools go into .venv/teamwain-checks-<hash of requirements.txt>: the second call of the same checkout installs nothing. Any failure (also a missing Python 3.12) exits non-zero: never green without tests.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PYTHON_MINOR = '3.12'; // the same as the job `python` of app-build.yml and requires-python of pyproject.toml

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  if (r.status !== 0) fail(`${[cmd, ...args].join(' ')} failed`, r.status);
};
function fail(message, status) {
  console.error(`tests FAILED: ${message}`);
  process.exit(status || 1);
}

const versionOf = (cmd) => spawnSync(cmd, ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], { encoding: 'utf8' }).stdout?.trim();
const python = [`python${PYTHON_MINOR}`, 'python3', 'python'].find((c) => versionOf(c) === PYTHON_MINOR);
if (!python) fail(`Python ${PYTHON_MINOR} is not installed here, so NOTHING was tested`);

const hash = createHash('sha256').update(readFileSync('requirements.txt')).digest('hex').slice(0, 12);
const venv = join('.venv', `teamwain-checks-${hash}`);
const bin = join(venv, process.platform === 'win32' ? 'Scripts' : 'bin');
const installed = join(venv, 'installed.ok');
const tool = join(bin, 'python');
if (!existsSync(installed)) {
  rmSync(venv, { recursive: true, force: true });
  run(python, ['-m', 'venv', venv]);
  run(tool, ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '--require-hashes', '--no-deps', '-r', 'requirements.txt']);
  writeFileSync(installed, '');
}
run(tool, ['-m', 'ruff', 'check', '.']);
run(tool, ['-m', 'pytest']);
