// PreToolUse hook (T88c): in a cloud session it refuses every MCP tool except GitHub and the few the routines need, so a run never touches the mail, disk or other apps of the person.
// On the person's own computer it does nothing: their MCP servers and the editor (`mcp__ide__*`) keep working. Exit 2 = refuse; anything unexpected in the cloud (no input, bad JSON, no name) also refuses.
import { readFileSync } from 'node:fs';

/** Exact server names: a longer name (`github_x`) is another server. The apps check in `.claude/routines/hodinova.md` names the same two. */
const GITHUB = /^mcp__github__[A-Za-z0-9_-]+$/;
/** Only what `hodinova.md` needs to switch its own model. Never create, delete or fire: a new task could have the apps this one must not have. */
const SCHEDULED_TASKS = /^mcp__claude-code-remote__(?:list|get|update)_(?:scheduled_)?(?:trigger|task|routine)s?$/;
/** `implementator.md` and `opravar.md` end their run with it. */
const UNSUBSCRIBE = 'mcp__claude-code-remote__unsubscribe_pr_activity';
/** Built-in tools that read the data of connected servers without the `mcp__` prefix. The matcher in `.claude/settings.json` names them too. */
const RESOURCE_TOOLS = ['ListMcpResourcesTool', 'ReadMcpResourceTool', 'McpEvents'];
/** The built-in tool for scheduled tasks (no `mcp__` prefix either) and the only actions it may do here: the same three as SCHEDULED_TASKS. */
const TRIGGER_TOOL = 'RemoteTrigger';
const TRIGGER_ACTIONS = ['list', 'get', 'update'];

function refusal() {
  let name, input;
  try { ({ tool_name: name, tool_input: input } = JSON.parse(readFileSync(0, 'utf8'))); } catch { return 'the hook could not read its input'; }
  if (typeof name !== 'string' || name === '') return 'the call has no tool name';
  if (RESOURCE_TOOLS.includes(name)) return `${name} reads data of connected apps`;
  if (name === TRIGGER_TOOL) return TRIGGER_ACTIONS.includes(input?.action) ? null : `${name} may only list, read or update scheduled tasks here`;
  if (!name.startsWith('mcp__') || GITHUB.test(name) || SCHEDULED_TASKS.test(name) || name === UNSUBSCRIBE) return null;
  return `${name} belongs to a connected app or is not needed here; a cloud session of this project may use only GitHub and list, read or update scheduled tasks`;
}

if (process.env.CLAUDE_CODE_REMOTE === 'true') {
  const reason = refusal();
  if (reason) {
    process.exitCode = 2;
    process.stderr.write(`Refused: ${reason}.\n`);
  }
}
