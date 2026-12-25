#!/usr/bin/env node
// Ported from <upstream> scripts/ops/prompt-queue.mjs @ f10df66ff0732660f2eca10cd23e7910af356701 (UPSTREAM.md)
//
// core/queue/bin/prompt-queue.mjs — P2 FRONTA-RIZIKO: fronta práce v GitHub issues a riziko PR. JEN ČTENÍ (kromě `labels --apply`).
//
//   node core/queue/bin/prompt-queue.mjs check <N> [--repo]  platné a spustitelné → exit 0; neplatné → 1; platné, ale nespustitelné → 2 (důvody na výstup)
//   node core/queue/bin/prompt-queue.mjs check <N> --issue-json <soubor>   issue se čte ze souboru, bez GitHub API a bez GH_TOKEN (Revizor zadání v Routine)
//                                                          --repo navíc kontroluje zadání proti masteru (touches, závislosti, model×cesty, commit, bezpečnostní kritérium)
//   node core/queue/bin/prompt-queue.mjs check 0 --issue-json <soubor>   návrh, který ještě nemá číslo (Zadavatel před založením); bez --issue-json chyba
//   node core/queue/bin/prompt-queue.mjs list [--json]        otevřená issue se štítkem `prompt`: číslo, label, stav, priorita, spustitelné + důvody, seřazené podle priorityOrder
//   node core/queue/bin/prompt-queue.mjs reviews [--json]     otevřená PR s `Refs #N`, jejichž hlava nemá komentář „## Review <SHA hlavy>“; stav kontrol na hlavě
//   node core/queue/bin/prompt-queue.mjs risk <PR>            riziko A/B + důvody podle SKUTEČNÉHO seznamu souborů PR (deploy/risk.json)
//   node core/queue/bin/prompt-queue.mjs stats [--since YYYY-MM-DD]   z uzavřených issue a jejich PR: sloučeno napoprvé / s Opravářem / needs-human
//   node core/queue/bin/prompt-queue.mjs labels [--apply]     vypíše chybějící štítky; teprve s --apply je založí
//   node core/queue/bin/prompt-queue.mjs claim --night [--apply]   NOC-1: vybere první spustitelné noční issue (jen OWNER, revize zadání na dnešní text, riziko A, sonnet, pripraveno, touches mimo rizikové cesty, strop 3 za noc, bez kolize touches) a vypíše jeho číslo;
//                                                          s --apply mu dá štítek prompt:bezi. Bez kandidáta nebo mimo noční okno exit 2.
//   node core/queue/bin/prompt-queue.mjs claim --day <sonnet|opus> [N] [--issues-json <soubor>] [--apply]   IMPL-DEN-1: první spustitelné issue dne pro model Routine (s N jen kontrola N); jinak exit 2 + důvody
//                                                          --issues-json <soubor>: bez GitHub API ({ issues: [{ …, comments: [{ id, body, author_association, created_at }] }], dependencies: { "<N>": { state, state_reason, labels } } }), --apply pak nejde
//   node core/queue/bin/prompt-queue.mjs release <N> [--no-pr] [--apply]   NOC-1: sundá prompt:bezi a prompt:pripraveno; s PR dá prompt:review, s --no-pr prompt:navrh (zadání znovu k Revizoru)
//
// Přepínače `check` / `list`: `--night` (posuzuj podle pravidel noční směny), `--now <ISO>` (jiný čas než teď).
// Konfigurace: soubory projektu z teamwain.config.json `files.*` (work-queue, risk, release-train, pr-repair), root = TEAMWAIN_PROJECT_ROOT — nic natvrdo v kódu.
// Přístup: GitHub REST přes ghClient (core/github/gh.mjs), token z GH_TOKEN, repo z GITHUB_REPOSITORY (jinak config.project.repo); token se nikdy nevypisuje.
// V cloud session: `NODE_USE_ENV_PROXY=1 TEAMWAIN_PROJECT_ROOT=<projekt> node core/queue/bin/prompt-queue.mjs …`.
// Výstupní kódy: 0 v pořádku, 1 neplatné / chyba, 2 platné, ale nespustitelné (jen `check`).
// Zatím se nic nevynucuje: bránu (P5), Routines (P7) a noční směnu (P12) zapojí pozdější balíky (docs/platform/zapojeni/Z-P2-FRONTA-RIZIKO.md).

import { fileURLToPath } from 'node:url';
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { loadRepoInputs } from './repo-inputs.mjs';
import { cmdClaim, cmdRelease, EXIT_INVALID, EXIT_NOT_RUNNABLE, EXIT_OK } from '../night-queue.mjs';
import { loadWorkQueue } from '../prompt-issue.mjs';
import { COMMANDS_BASE } from '../queue-commands.mjs';

export { EXIT_INVALID, EXIT_NOT_RUNNABLE, EXIT_OK };
export { hasReviewFor, loadContents, readerOf, requiredLabels } from '../queue-commands.mjs';
export { loadRepoInputs };

const COMMANDS = { ...COMMANDS_BASE, claim: cmdClaim, release: cmdRelease };

/** `--key value` / `--flag`; poziční argumenty zvlášť. Neznámý přepínač = chyba (překlep nesmí projít jako „bez filtru“). */
export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const flags = { json: false, apply: false, night: false, day: false, repo: false, noPr: false };
  const positional = [];
  let since = null;
  let now = null;
  let issueJson = null;
  let issuesJson = null;
  let repoRoot = null;
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === '--json' || a === '--apply' || a === '--night' || a === '--day' || a === '--repo') flags[a.slice(2)] = true;
    else if (a === '--no-pr') flags.noPr = true;
    else if (a === '--since' || a === '--now' || a === '--issue-json' || a === '--issues-json' || a === '--repo-root') {
      const v = rest[(i += 1)];
      if (!v || v.startsWith('--')) throw new Error(`${a} chce hodnotu`);
      if (a === '--since') since = v; else if (a === '--now') now = v; else if (a === '--issues-json') issuesJson = v; else if (a === '--repo-root') repoRoot = v; else issueJson = v;
    } else if (a.startsWith('--')) throw new Error(`neznámý parametr: ${a}`);
    else positional.push(a);
  }
  if (since !== null && !/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error('--since chce datum YYYY-MM-DD');
  if (now !== null && Number.isNaN(new Date(now).getTime())) throw new Error('--now chce ISO čas');
  return { cmd, positional, since, issueJson, issuesJson, repoRoot, now: now ? new Date(now) : null, ...flags };
}

/** Klient pro `--issue-json`: GitHub API se nesmí volat (a GH_TOKEN se nevyžaduje). */
const offlineClient = {
  call: async () => { throw new Error('--issue-json: volání GitHub API není povolené'); },
  paginate: async () => { throw new Error('--issue-json: volání GitHub API není povolené'); },
};

/** Vstup pro testy: `client` a `write` jdou vložit. Vrací výstupní kód. */
export async function main(argv, { client, write = (s) => console.log(s), root = projectRoot(), repoInputs, loadInputs = loadRepoInputs } = {}) {
  let args;
  try {
    args = parseArgs(argv);
    if (!COMMANDS[args.cmd]) throw new Error(`použití: prompt-queue.mjs ${Object.keys(COMMANDS).join('|')} …`);
    const cfg = loadWorkQueue(root);
    // trust.actors: only these issue authors may be taken by `claim --day` (empty = nobody); unreadable config fails closed inside dayClaimProblems.
    const project = loadProjectConfig(root);
    const actors = project.trust?.actors ?? [];
    const lang = pickLanguage({ config: project }); // T7q: the texts for people follow project.language (no key = cs, today's output)
    const offline = args.issueJson !== null || args.issuesJson !== null;
    return await COMMANDS[args.cmd]({ client: client ?? (offline ? offlineClient : ghClient({ repo: process.env.GITHUB_REPOSITORY || loadProjectConfig(root).project.repo })), cfg, args, write, repoInputs, root, actors, loadInputs, lang });
  } catch (err) {
    // Token se do zprávy nedostane: ghClient píše jen metodu, cestu a tělo odpovědi.
    write(`CHYBA: ${err.message}`);
    return EXIT_INVALID;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = await main(process.argv.slice(2));
}
