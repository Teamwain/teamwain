#!/usr/bin/env node
// core/connections/bin/wait.mjs — T154: the hourly task waits here for the person instead of ending, so their "yes" is worked on within a minute and not in the next hour. Reads only.
//   node core/connections/bin/wait.mjs --repo <owner/name> --minutes <M[,M0]> [--started <ISO time>] [--idea <N>]… [--change <PR>]… [--task <N>]…   (everything the run waits for, at least one)
// -> one word: `go` = the person did their part of at least one, walk the queue again · `again` = nothing yet, run the same command once more · `end` = the next run takes over; a line with CHYBA (exit 1, 2) = go on without waiting. One call lasts under five minutes and costs no AI.
import { fileURLToPath } from 'node:url';
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { changeLook, ideaLook, taskLook, waitFor } from '../wait.mjs';
import { personMerges } from '#core/approval/change-next.mjs';
import { repairRules } from './change-next.mjs';
import { fetchIdea } from './fetch-ideas.mjs';

/** They are read one after another, and a look has to fit well into the call: what is beyond this waits for the next run. */
const MOST = 10;
const LOOKS = {
  '--idea': (got, { actors }) => ideaLook(got, actors),
  '--change': (got, { actors, rules }) => changeLook(got, actors, rules),
  '--task': (got, { states }) => taskLook(got, states),
};

/** Unreadable = every returned change counts as one that will be repaired, as before. `words`: what a person writes is answered only where `returns` answers (not known whether a train merges = only with the approval in the wizard). */
const rulesOf = (config) => { const words = personMerges(config); try { return { ...repairRules(projectRoot()), words }; } catch { return { words }; } };

export async function main(argv, { write = (s) => console.log(s), fetch = fetchIdea, config, states, rules, ...clock } = {}) {
  const a = {}, waits = [];
  for (let i = 0; i < argv.length; i += 2) if (argv[i] in LOOKS) waits.push([argv[i], Number(argv[i + 1])]); else a[argv[i]] = argv[i + 1];
  const minutes = String(a['--minutes'] ?? '').split(',').filter(Boolean).map(Number);
  if (!/^[\w.-]+\/[\w.-]+$/.test(a['--repo'] ?? '') || !waits.length || waits.some(([, n]) => !Number.isSafeInteger(n) || n <= 0) || Object.keys(a).some((k) => !['--repo', '--minutes', '--started'].includes(k))) {
    write('CHYBA: --repo <owner/name> --minutes <M[,M0]> [--started <ISO time>] [--idea <N>]… [--change <PR>]… [--task <N>]…');
    return 2;
  }
  try {
    const project = config ?? loadProjectConfig(projectRoot()), known = { actors: project.trust?.actors ?? [], states: waits.some(([kind]) => kind === '--task') ? states ?? loadWorkQueue().labels.state : null, rules: rules ?? rulesOf(project) };
    const look = () => Promise.all(waits.slice(0, MOST).map(async ([kind, n]) => { const got = await fetch(a['--repo'], n); return got ? LOOKS[kind](got, known) : null; }));
    write(await waitFor({ look, minutes, started: a['--started'] ?? null, ...clock }));
    return 0;
  } catch (err) { write(`CHYBA: ${String(err?.message ?? err).split('\n')[0]}`); return 1; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await main(process.argv.slice(2));
