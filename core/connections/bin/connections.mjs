#!/usr/bin/env node
// core/connections/bin/connections.mjs — T100g (#1121): the commands of the role Zadavatel for an idea with more files. No network, no write; the input are files with answers of the GitHub REST API.
//   node core/connections/bin/connections.mjs state  --issue <idea.json> --comments <comments.json>                       -> JSON { state, settled, files, links, questions, change, context, criteria }
//   node core/connections/bin/connections.mjs render --issue <idea.json> --comments <comments.json> --draft <draft.json>  -> the text of the comment
//   node core/connections/bin/connections.mjs closed --issue <idea.json>                                                -> the text for a task whose idea is closed or was moved to another repository (written once, see NOTE_MARKS)
// T102 (#1197): `planFirst` in the output = this project builds only from a confirmed plan, the draft then has "plan" (core/connections/plan.mjs).
// `draft` = { "links": [{ "from", "to", "why" }], "questions": [{ "text", "example" }] }. Exit 0 = the output holds, 1 = it does not (the reason on the output).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { renderQuestion } from '../format.mjs';
import { noteText } from '../closed.mjs';
import { planFirst } from '../hold.mjs';
import { isFirstWinFromBot } from '#core/dispatch/dispatch-zadavatel.mjs';
import { connectionState, taskText } from '../state.mjs';
import { answerLink } from '../wizard-app.mjs';

const FLAGS = ['--issue', '--comments', '--draft'];

export function main(argv, { write = (s) => console.log(s), config } = {}) {
  try {
    const [command, ...rest] = argv, files = {};
    for (let i = 0; i < rest.length; i += 2) {
      if (!FLAGS.includes(rest[i]) || !rest[i + 1]) throw new Error(`unknown or empty: ${rest[i]}`);
      files[rest[i]] = JSON.parse(readFileSync(rest[i + 1], 'utf8'));
    }
    const idea = files['--issue'], comments = files['--comments'];
    if (!['state', 'render', 'closed'].includes(command) || !Number.isInteger(idea?.number) || (command !== 'closed' && !Array.isArray(comments))) throw new Error('use: state|render --issue <file> --comments <file> [--draft <file>], or closed --issue <file>');
    const project = config ?? loadProjectConfig(projectRoot()), lang = pickLanguage({ config: project });
    if (command === 'closed') { write(noteText(idea.moved === true ? 'moved' : 'closed', idea.number, { heading: loadWorkQueue().nightShift.noteHeading, lang, plan: planFirst(project) && !isFirstWinFromBot(idea) })); return 0; }
    const planned = planFirst(project) && !isFirstWinFromBot(idea), now = connectionState(idea, comments, project.trust?.actors ?? [], { plan: planned });
    if (command === 'state') { write(JSON.stringify({ planFirst: planned, ...now, ...taskText(now, lang) }, null, 2)); return 0; }
    if (!['ask', 'changed'].includes(now.state)) throw new Error(`nothing to ask: the state is "${now.state}"`);
    if (planned && !files['--draft']?.plan) throw new Error('this project builds from a plan: the draft needs "plan"');
    write(renderQuestion(files['--draft'], { files: now.files, lang, link: answerLink(idea, project) }));
    return 0;
  } catch (err) { write(`CHYBA: ${err.message}`); return 1; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
