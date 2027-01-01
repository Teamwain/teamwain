#!/usr/bin/env node
// Ported from <upstream> scripts/ops/factory-state.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md). Port change (T4e, issue #154): the CLI wrapper over the already ported core/dispatch/factory-state.mjs;
// the repository, the owner (`trust.actors`), the time zone, the default branch and the model list come from the project data (teamwain.config.json, the Dispatcher data) instead of the constants of one product. Everything else 1:1.
// core/dispatch/bin/factory-state.mjs — DLUH-1B-STAV-START (#1092, bod 39): stav Teamwain jedním příkazem místo 6–10 dotazů na GitHub.
//   node core/dispatch/bin/factory-state.mjs [--json] [--pr N …]
// Token z GH_TOKEN nebo `gh auth token`; JEN GET (klient obalený readOnlyGh). Logika: core/dispatch/factory-state.mjs. Bez textů komentářů ve výstupu.
// Exit: 0 = stav vypsán, 1 = špatný argument / čtení GitHubu selhalo.
import { pathToFileURL } from 'node:url';
import { redactSecrets } from '#core/redact/index.mjs';
import { readOnlyGh } from '#core/approval/recenzent-signer.mjs';
import { loadProjectConfig } from '#core/config/index.mjs';
import { loadDispatchConfig } from '#core/config/dispatch.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { ghToken } from '#core/github/token.mjs';
import { severalAis } from '../accounts.mjs';
import { buildState, loadFactorySnapshot, renderText } from '../factory-state.mjs';

/** `--json`, `--pr 1 2 3` (i opakovaně); neplatné číslo = chyba. */
export function parseArgs(argv) {
  const out = { json: false, only: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--json') out.json = true;
    else if (argv[i] === '--pr') {
      while (/^\d+$/.test(argv[i + 1] ?? '')) { out.only.push(Number(argv[i + 1])); i += 1; }
      if (!out.only.length) throw new Error('--pr čeká číslo PR');
    } else throw new Error(`neznámý argument: ${argv[i]}`);
  }
  return out;
}

const redact = (err) => redactSecrets(String(err?.message ?? err), { marker: '[redacted]' }).slice(0, 200);

export async function main(argv, { write = (s) => console.log(s), gh = null, env = process.env } = {}) {
  let a;
  try { a = parseArgs(argv); } catch (err) { write(`CHYBA: ${err.message}\npoužití: factory-state.mjs [--json] [--pr N …]`); return 1; }
  try {
    const config = loadProjectConfig();
    const dispatch = loadDispatchConfig();
    const opts = { actors: config.trust.actors, sessionBots: config.trust.sessionBots ?? [], timeZone: config.project.timezone, models: dispatch.models };
    const client = readOnlyGh(gh ?? ghClient({ token: ghToken(env), repo: config.project.repo }));
    const state = buildState(await loadFactorySnapshot(client, { only: a.only, actors: opts.actors, defaultBranch: config.project.defaultBranch, several: severalAis(dispatch) }), opts);
    write(a.json ? JSON.stringify(state, null, 2) : renderText(state, { timeZone: opts.timeZone }));
    return 0;
  } catch (err) {
    write(`❌ čtení GitHubu selhalo: ${redact(err)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
