// core/init/person-text.mjs - T212 (#1423): what the roles say when a person starts them in ChatGPT (`ai.mode: person-start`). Codex cloud has no session hook of Claude and an anonymous read of a private
// project ends with 404, so (1) the procedure first prepares the tools by the same script the hook runs, (2) the roles read GitHub through `gh`, which Codex cloud connects to the projects picked for the
// environment (from its documentation, not tried live), and only then without a login. No token is asked for or written anywhere. Any other mode never gets here. Pure: text in, text out.
import { githubAddresses } from '#core/github/host.mjs';
import { t } from '#core/i18n/index.mjs';

/** The hook with the pinned tools, and the line where it goes on to the dependencies of the project (that part belongs to the setup of the environment, not to every start of the procedure). */
export const HOOK_FILE = '.claude/hooks/session-start.sh';
export const HOOK_TOOLS_END = 'echo "Installing dependencies';
/** What a person pastes as the setup script of the environment: the hook as it is; the variable only tells it that it runs in a cloud. */
export const PREPARE_COMMAND = `CLAUDE_CODE_REMOTE=true bash ${HOOK_FILE}`;
/** The role that starts the work: the message for ChatGPT leads to it. */
const START_ROLE = 'hodinova.md';

const { api, web } = githubAddresses();
const CURL_READ = new RegExp(`^( *)curl -fsS "${api.replaceAll('.', '\\.')}/([^"]+)" -o ("[^"]+")`, 'gm');
const NO_READ_REASON = /[„"“]REST[ -]API[^"“”]*["“”]/g;
const STEP_ONE = /^## (?:KROK|STEP|SCHRITT) 1 /m;

/** The commands of the preparation. The last line they print is `READY` or `MISSING project | tools | github`; run again, they do the same. The hook is taken from the default branch, never from the working copy. */
export const prepareScript = ({ repo, branch, teamwainDir }) => [
  '(',
  `git remote get-url origin > /dev/null 2>&1 || git remote add origin "${web}/${repo}"`,
  `git fetch -q origin "+refs/heads/${branch}:refs/remotes/origin/${branch}" || { echo "MISSING project"; exit 0; }`,
  'P=$(mktemp -d)',
  `git show "origin/${branch}:${HOOK_FILE}" > "$P/hook.sh" && sed '/^${HOOK_TOOLS_END}/,$d' "$P/hook.sh" > "$P/tools.sh" && CLAUDE_CODE_REMOTE=true CLAUDE_PROJECT_DIR="$PWD" bash "$P/tools.sh"`,
  `[ -f "${teamwainDir}/bin/teamwain.mjs" ] || { echo "MISSING tools"; exit 0; }`,
  `gh api "repos/${repo}/issues?per_page=1" > /dev/null 2>&1 || curl -fsS "${api}/repos/${repo}/issues?per_page=1" -o /dev/null || { echo "MISSING github"; exit 0; }`,
  'echo "READY"',
  ')',
].join('\n');

/**
 * A rendered role for `person-start`.
 * @param {string} text @param {{ name: string, repo: string, branch: string, teamwainDir: string, lang: string }} o `name` = the file name of the role
 */
export function textForPerson(text, { name, repo, branch, teamwainDir, lang }) {
  const T = (key) => t(`setup.startMode.role.${key}`, { repo }, lang);
  // `gh` writes the answer of a failed call too; `curl` then replaces the file, or fails and the step ends
  const out = text.replace(CURL_READ, (_, indent, path, file) => `${indent}gh api "${path}" > ${file} || curl -fsS "${api}/${path}" -o ${file}`).replace(NO_READ_REASON, () => `"${T('github')}"`);
  if (name !== START_ROLE) return out;
  const at = out.search(STEP_ONE);
  if (at < 0) throw new Error(`${name}: no step 1 to put the preparation before`);
  const part = [`## ${T('title')}`, '', T('intro'), '', '```bash', prepareScript({ repo, branch, teamwainDir }), '```', '', `- \`READY\`: ${T('ready')}`, ...['project', 'tools', 'github'].map((k) => `- \`MISSING ${k}\`: ${T('stop')} "${T(k)}"`), ''];
  return `${out.slice(0, at)}${part.join('\n')}\n${out.slice(at)}`;
}
