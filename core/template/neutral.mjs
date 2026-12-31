// core/template/neutral.mjs — which rendered workflows are the same for every repository (T10b, #252).
// Proof by rendering, not by trust: the beginner profile is rendered with two different repositories / owners / teamwain paths and in both languages;
// a workflow that differs anywhere would make `teamwain sync --check` report a drift after the bootstrap, so it is reported by name (the build stops).
import { LANGUAGES } from '#core/i18n/index.mjs';
import { PROBES } from './profile.mjs';
import { AI_MODE_CHAT_TASK } from '#core/dispatch/ai-mode.mjs';
import { OVERVIEW_APPROVAL_WORKFLOWS } from '#core/approval/overview-app.mjs';
import { CHAT_TASK_WORKFLOWS, DISPATCH_ACTIONS_WORKFLOWS, stripStallCron, stripTickCron } from '#core/init/workflows.mjs';
import { isWorkflow, renderProfile } from './render.mjs';

// T156: `approve.yml` too: its jobs start only for a comment with the hidden mark of an approval, so nothing is paid for any other one, and without `trust.approvalAppId` it merges nothing
const CHAT_TASK_PATHS = [...CHAT_TASK_WORKFLOWS, ...OVERVIEW_APPROVAL_WORKFLOWS].map((f) => `.github/workflows/${f}`);

/**
 * @param {{ language: string, ref: string }} o
 * @returns {{ workflows: Map<string, { text: string, mode: number }>, varying: { path: string, why: string }[] }}
 *   `workflows` = the ones identical in every probe; `varying` = workflows that are not (a non-empty list = the template cannot be built).
 */
export function neutralWorkflows({ language, ref }) {
  const base = renderProfile({ ...PROBES[0], language, ref });
  const others = [
    { why: 'another repository, owner and teamwain path', files: renderProfile({ ...PROBES[1], language, ref }) },
    ...LANGUAGES.filter((l) => l !== language).map((l) => ({ why: `language ${l}`, files: renderProfile({ ...PROBES[0], language: l, ref }) })),
  ];
  const workflows = new Map();
  const varying = [];
  for (const [path, file] of base) {
    if (!isWorkflow(path)) continue;
    const diff = others.find((o) => o.files.get(path)?.text !== file.text);
    if (diff) varying.push({ path, why: diff.why }); else workflows.set(path, file);
  }
  // T50g: a `--ci` installation cannot write workflows, so the template carries the chat-task ones (`ack.yml`) too; their gate job makes them a no-op in any other mode. Same proof by rendering.
  const chat = (o) => renderProfile({ ...o, language: o.language ?? language, ref, aiMode: AI_MODE_CHAT_TASK });
  const chatBase = chat(PROBES[0]);
  const chatOthers = [chat(PROBES[1]), ...LANGUAGES.filter((l) => l !== language).map((l) => chat({ ...PROBES[0], language: l }))];
  for (const path of CHAT_TASK_PATHS) {
    const file = chatBase.get(path);
    if (!file) continue;
    if (chatOthers.some((files) => files.get(path)?.text !== file.text)) varying.push({ path, why: 'another repository, owner, teamwain path or language' }); else workflows.set(path, file);
  }
  // T50g (review): the template tick carries NO `schedule` (a private repo would pay ~2 900 min/month for runs that end on the gate). `teamwain sync` of a `routines-api` project puts the cron back
  // (plan.mjs renders the template WITH the TICK-CRON block unless `ai.mode` is `chat-task`); a `--ci` installation cannot write workflows, so this is decided by the template, not at install time.
  for (const f of DISPATCH_ACTIONS_WORKFLOWS) {
    const path = `.github/workflows/${f}`;
    const file = workflows.get(path);
    if (file) workflows.set(path, { ...file, text: stripTickCron(file.text, path) });
  }
  // T53 (review): the same for the watcher: the template carries NO schedule (a private repo pays for every run); `teamwain sync` renders it from `ai.window` + `project.timezone` (every 2 h inside the window).
  const stall = '.github/workflows/ai-stall.yml';
  if (workflows.has(stall)) workflows.set(stall, { ...workflows.get(stall), text: stripStallCron(workflows.get(stall).text, stall) });
  return { workflows, varying };
}
