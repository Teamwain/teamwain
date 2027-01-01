// core/blocks/origin.mjs — T99d (#1040): where a push from this folder really goes. The settings can name a private project while the folder is a copy that is sent somewhere else.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';

const ADDRESS = /^(?:([a-z+]+):\/\/)?(?:[^@/\s]*@)?(\[[^\]]+\]|[^:/\s]+)(?::\d+(?=\/)|:)?\/*(?:\S*\/)?([\w.-]+\/[\w.-]+?)(?:\.git)?\/*$/i;
const GITHUB = /^(?:(?:www|ssh)\.)?github\.com$/i;
/** GitHub, a proxy on this computer, or for ssh a name without a dot (an alias in its settings). */
const isGithub = (host, way) => GITHUB.test(host) || (/^https?$/i.test(way ?? '') ? /^(?:127\.0\.0\.1|\[::1\]|localhost)$/i : /^[^.[]+$/).test(host);

/** Does the address belong to `owner/name`? A path on the disk does not. */
export function pointsTo(address, repo) {
  if (/^(?:[./~\\]|[a-z]:[\\/]|file:)/i.test(address)) return false;
  const [, way, host, name] = ADDRESS.exec(address) ?? [];
  return name !== undefined && isGithub(host, way) && name.toLowerCase() === repo.toLowerCase();
}

/**
 * Is it certain that no push from this folder goes to another project? Every remote counts, not only `origin`: `remote.pushDefault` and the settings of any branch can choose another one, or an address.
 * A folder without git or without a remote is sent nowhere yet; when git cannot answer, it is not certain.
 */
export function onlySentTo(root, repo) {
  const git = (...args) => spawnSync('git', args, { cwd: root, env: { ...cleanGitEnv(), LC_ALL: 'C' }, encoding: 'utf8' });
  const lines = (r) => r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const all = git('remote');
  if (all.status !== 0) return all.status === 128 && /not a git repository/i.test(all.stderr) && !existsSync(join(root, '.git')); // a damaged repository says the same
  const names = lines(all);
  const chosen = git('config', '--get-regexp', '^(remote\\.pushdefault|branch\\..*\\.(push)?remote)$');
  if (chosen.status > 1 || chosen.status === null) return false;
  const direct = lines(chosen).map((l) => l.slice(l.indexOf(' ') + 1).trim()).filter((v) => v !== '.' && !names.includes(v));
  return direct.every((address) => pointsTo(address, repo)) && names.every((name) => {
    const r = git('remote', 'get-url', '--push', '--all', name);
    return r.status === 0 && lines(r).every((address) => pointsTo(address, repo));
  });
}
