// Token for the REST client (ported from ruleset-master.mjs `ghToken`): GH_TOKEN, else `gh auth token`. Never printed.
import { spawnSync } from 'node:child_process';

export function ghToken(env = process.env, spawnFn = spawnSync) {
  if (env.GH_TOKEN) return env.GH_TOKEN;
  const r = spawnFn('gh', ['auth', 'token'], { encoding: 'utf8' });
  const t = r.status === 0 ? String(r.stdout ?? '').trim() : '';
  if (!t) throw new Error('no token: set GH_TOKEN or log in with `gh auth login` (an account with admin rights on the repo)');
  return t;
}
