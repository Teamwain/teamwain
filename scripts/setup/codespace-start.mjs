#!/usr/bin/env node
// scripts/setup/codespace-start.mjs — started by .devcontainer (postAttachCommand): asks for the target repo, clones it next to this checkout
// and runs the wizard `teamwain setup --dir <clone>` there. Writes only into the clone; never pushes, never reads or prints secrets (issue #183).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_RE = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** "owner/name" or a github.com URL -> { repo, name } or null. */
export function parseTarget(input) {
  const s = String(input ?? '').trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
  const m = REPO_RE.exec(s);
  return m && !/^\.+$/.test(m[1]) && !/^\.+$/.test(m[2]) ? { repo: s, name: m[2] } : null; // no ".." segments: the name becomes a folder
}

// The Codespace token (GITHUB_TOKEN) is limited to the teamwain repo, so gh must use the person's own login instead.
const cleanEnv = () => { const e = { ...process.env }; delete e.GITHUB_TOKEN; delete e.GH_TOKEN; return e; };
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts }).status === 0;

async function main() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const target = parseTarget(await rl.question('Do kterého repozitáře se Teamwain instaluje (owner/name)? '));
  rl.close();
  if (!target) { console.log('Očekávám tvar owner/name. Spusť znovu: node scripts/setup/codespace-start.mjs'); return 2; }
  const env = cleanEnv();
  if (!run('gh', ['auth', 'status'], { env, stdio: 'ignore' }) && !run('gh', ['auth', 'login', '--web', '--git-protocol', 'https'], { env })) { console.log('Přihlášení k GitHubu se nepodařilo.'); return 2; }
  const dir = resolve(ROOT, '..', resolve(ROOT, '..', target.name) === ROOT ? `${target.name}-cil` : target.name); // never the teamwain checkout itself
  if (existsSync(dir)) console.log(`Složka ${dir} už existuje, použiju ji (nic se nepřepisuje).`);
  else if (!run('gh', ['repo', 'clone', target.repo, dir], { env })) { console.log(`Klonování ${target.repo} selhalo (existuje a máš k němu přístup?).`); return 2; }
  const ok = run('node', ['bin/teamwain.mjs', 'setup', '--dir', dir], { env });
  console.log(`\nSoubory jsou ve složce ${basename(dir)} (vedle tohoto checkoutu). Průvodce je pošle jako draft PR; když jsi ten krok přeskočil, commitni je na novou větev a otevři PR (do výchozí větve nepushuj).`);
  return ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main());
