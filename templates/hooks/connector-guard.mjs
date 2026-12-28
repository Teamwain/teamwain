// PreToolUse hook (T88c): in a cloud session it refuses every MCP tool except GitHub and the few the routines need, so a run never touches the mail, disk or other apps of the person.
// The copy that runs stands in `.claude/settings.json` (T126, #1277; `embed-guard.mjs --write` of Teamwain puts it there): Claude Code reads it when the session starts and the hook `ConfigChange` lets nobody replace it,
// so neither a branch with another version of this file nor a change of it in the middle of the run opens the lock. This file is the source, and what a project with settings of its own runs.
// On the person's own computer it does nothing: their MCP servers and the editor (`mcp__ide__*`) keep working. Exit 2 = refuse; anything unexpected in the cloud (no input, bad JSON, no name) also refuses.
import { readFileSync } from 'node:fs';

/** Exact server names: a longer name (`github_x`) is another server. The apps check in `.claude/routines/hodinova.md` names the same two. */
const GITHUB = /^mcp__github__[A-Za-z0-9_-]+$/;
/** Only what `hodinova.md` needs to switch its own model. Never create, delete or fire: a new task could have the apps this one must not have. */
const SCHEDULED_TASKS = /^mcp__claude-code-remote__(?:list|get|update)_(?:scheduled_)?(?:trigger|task|routine)s?$/;
/** `implementator.md` and `opravar.md` end their run with it. */
const UNSUBSCRIBE = 'mcp__claude-code-remote__unsubscribe_pr_activity';
/** Built-in tools that read the data of connected servers without the `mcp__` prefix. The matcher in `.claude/settings.json` names them too. */
const RESOURCE_TOOLS = ['ListMcpResourcesTool', 'ReadMcpResourceTool', 'ReadMcpResourceDirTool', 'McpEvents'];
/** `embed-guard.mjs` fills it in the copy inside the settings only. The hourly task goes on with apps connected only when it hears it: this file alone, started by older settings, could be replaced by a branch and is no proof. */
const WHERE = '';
/** The built-in tool for scheduled tasks (no `mcp__` prefix either) and the only actions it may do here: the same three as SCHEDULED_TASKS. */
const TRIGGER_TOOL = 'RemoteTrigger';
const TRIGGER_ACTIONS = ['list', 'get', 'update'];
/** A change of a task may carry only which task and which model: a new prompt or schedule could make another task of the person work with their apps. Every name in the call must be one of these. */
const CHANGE = ['action', 'trigger_id', 'task_id', 'routine_id', 'id', 'model'], INSIDE = ['body', 'job_config', 'ccr', 'session_context'];
const UPDATE_TOOL = 'mcp__claude-code-remote__update_';

const onlyModel = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.entries(value).every(([key, inner]) => (INSIDE.includes(key) ? onlyModel(inner) : CHANGE.includes(key) && typeof inner !== 'object'));

function refusal() {
  let name, input;
  try { ({ tool_name: name, tool_input: input } = JSON.parse(readFileSync(0, 'utf8'))); } catch { return 'the hook could not read its input'; }
  if (typeof name !== 'string' || name === '') return 'the call has no tool name';
  if (RESOURCE_TOOLS.includes(name)) return name + ' reads data of connected apps' + WHERE;
  if (name === TRIGGER_TOOL && !TRIGGER_ACTIONS.includes(input?.action)) return name + ' may only list, read or update scheduled tasks here';
  if ((name.startsWith(UPDATE_TOOL) || (name === TRIGGER_TOOL && input.action === 'update')) && !onlyModel(input)) return name + ' may change only the model of a scheduled task here';
  if (name === TRIGGER_TOOL) return null;
  if (!name.startsWith('mcp__') || GITHUB.test(name) || SCHEDULED_TASKS.test(name) || name === UNSUBSCRIBE) return null;
  return name + ' belongs to a connected app or is not needed here; a cloud session of this project may use only GitHub and list, read or update scheduled tasks';
}

if (process.env.CLAUDE_CODE_REMOTE === 'true') {
  const reason = refusal();
  if (reason) {
    process.exitCode = 2;
    process.stderr.write('Refused: ' + reason + '.\n');
  }
}
