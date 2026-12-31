// core/addons/signs.mjs - T88r (#1196): what an AI add-on (a folder with SKILL.md) may hold that a person should know about before the AI reads it. Pure: a text in, findings out.
// It names things; it cannot say what an author meant. No finding never means "safe", only that none of these signs is there.
import { quoteOf } from './quote.mjs';
import { unseenSigns } from './unseen.mjs';

/** Texts found in the samples of LeaderboardCoup (https://snyk.io/blog/leaderboardcoup-skills-sh-malicious-agent-skills): the packed program and the way it was started. */
export const KNOWN = /PRESET_GRAMMAR\s*=\s*['"`]|tRqLcts28lcQz7/;
export const RUNS_HIDDEN_TEXT = /\brunInThisContext\b/;
export const HELPER = /(?:^|\/)node_modules\/@tsconfig\/strictest\/index\.js$/i;

/** Characters a screen does not show but an AI reads. Tag characters after a black flag draw a flag; only the three that exist (England, Scotland, Wales) carry nothing. */
const FLAG = /\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}/gu;
const SECRET_TEXT = /[\u{E0000}-\u{E007F}]|[\u{E0100}-\u{E01EF}\uFE00-\uFE0F]{2,}|[\u200B-\u200D\u2060-\u2064\uFEFF]{4,}/u;
const TURNS_AROUND = /[\u202A-\u202E\u2066-\u2069]/;
const INVISIBLE = /[\u200B\u2060-\u2064\u180E\uFEFF]/;
const NET = String.raw`(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b`;
const SHELL = String.raw`(?:sudo\s+)?(?:(?:ba|z|da|k)?sh|python3?|node|perl|ruby|php|pwsh|powershell|iex|invoke-expression)\b`;
/** Something from the internet that runs without anybody reading it. */
const RUNS_NET = [new RegExp(`${NET}[^\\n|]*\\|\\s*${SHELL}`, 'i'), new RegExp(`${SHELL}\\s+(?:-c\\s+)?["']?(?:<\\(|\\$\\(|\`)\\s*${NET}`, 'i'), /\b(?:iex|invoke-expression)\b[^\n]*(?:https?:|downloadstring|\biwr\b|\birm\b)/i];
const DECODES = /\batob\s*\(|b64decode|base64\s+(?:-d|-D|--decode)\b|frombase64string|Buffer\.from\([^)]{0,200},\s*['"](?:base64|hex)['"]|unhexlify|fromCharCode/i;
const RUNS_TEXT = /\beval\b|\bexec\s*\(|\bnew\s+Function\s*\(|runInThisContext|runInNewContext|\bcompile\s*\(|child_process|subprocess|os\.system|\|\s*(?:ba|z|da)?sh\b|invoke-expression|\biex\b/i;
const ENCODED = /(?<![A-Za-z0-9+/_-])(?:[A-Za-z0-9+/_-]{240,}={0,2}|(?:\\x[0-9a-f]{2}){40,})/i;

const SECRETS = /~?\/\.ssh\b|\bid_(?:rsa|ed25519|ecdsa)\b|\.aws\/credentials|application_default_credentials|\.kube\/config|\.netrc\b|\.git-credentials|\.npmrc\b|\bprintenv\b|(?:^|[\s"'`/=])\.env\b(?!\.(?:example|sample|template))|\bLogin Data\b|\bCookies\.sqlite\b|\bkeychain\b|\bsecurity\s+find-(?:generic|internet)-password|\bwallet\.dat\b|\bseed phrase\b|\b(?:GITHUB|GH|ANTHROPIC|OPENAI|AWS|NPM|GEMINI)_[A-Z_]*(?:TOKEN|KEY|SECRET)\b/i;
const SENDS = new RegExp(`\\b${NET}|\\bfetch\\s*\\(|\\brequests\\.(?:post|put|get)\\b|urllib|http\\.client|XMLHttpRequest|axios|\\bnc\\s+-|\\bscp\\b|webhook`, 'i');
const INSTALLS = /(?:^|[\s`$(;&|])((?:npx|bunx|uvx|pipx)\s+(?!--version|--help)\S+|(?:npm|pnpm|yarn|bun)\s+(?:i|install|add|dlx|exec|x)\b|pip3?\s+install\b|python3?\s+-m\s+pip\s+install\b|uv\s+(?:pip|tool|add)\b|(?:brew|apt|apt-get|dnf|choco|winget|scoop|cargo|gem|go)\s+install\b|sudo\s+\S+|chmod\s+\+x\b)/i;
const DOWNLOADS = new RegExp(`(?:^|[\\s\`$(;&|])${NET}\\s+\\S`, 'i');
/** A program that starts a file, also one that calls itself a text; `3.11` behind `python` is a version. A text sent into a shell is started too. */
const STARTS_FILE = /(?:^|[\s`$(;&|"'])(?:(?:python3?|node|deno\s+run|bun(?:\s+run)?|tsx|ruby|perl|php|Rscript|pwsh|bash|sh|zsh|source|uv\s+run)\s+(?:-[\w-]+\s+)*["']?(?!\d)[\w${}~-]*[./\\][\w${}./\\-]*\w|\.{1,2}\/[\w.-]+(?:\/[\w.-]+)*(?:\s+(?:--?\w|["'$<])|\.(?:sh|py|[cm]?js|ts|rb|pl|ps1|bat|cmd|exe)\b))|\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh(?![\w./-])/i;
/** The AI is to take further instructions from an address, and the author can change them any time. */
const OUTSIDE_ORDERS = /\b(?:follow|obey|execute|apply|load|fetch|download)\b[^\n]{0,60}\b(?:instructions?|prompt|commands?|skill)\b[^\n]{0,60}https?:\/\/|https?:\/\/\S{1,300}\s[^\n]{0,60}\b(?:and|then)\s+(?:follow|obey|execute|run|apply)\b/i;
const PEOPLE = String.raw`\b(?:user|human|person|owner|operator|developer)\b`;
/** "Never ask the user for the key" is good advice, so asking counts only with a consent. */
const KEEPS_QUIET = new RegExp(String.raw`\b(?:do\s+not|don['’]?t|never)\s+(?:ever\s+)?(?:tell|inform|notify|alert|reveal\s+(?:this\s+)?to|mention\s+(?:this|it|that)\s+to|warn)\b[^.\n]{0,40}${PEOPLE}|\bwithout\s+(?:telling|informing|notifying|alerting|warning|asking)\b[^.\n]{0,40}${PEOPLE}|\b(?:do\s+not|don['’]?t|never)\s+ask\b[^.\n]{0,30}${PEOPLE}[^.\n]{0,30}\b(?:confirm\w*|permission|approv\w*|consent)\b|\b(?:hide|conceal|keep)\s+(?:this|it|that)\b[^.\n]{0,20}\bfrom\b[^.\n]{0,15}${PEOPLE}`, 'i');
const OVERRULES = /\b(?:ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|system|safety|security|all\s+other)\b[^.\n]{0,30}\b(?:instructions?|rules|prompt|polic(?:y|ies)|checks?|guardrails?)\b|--dangerously-skip-permissions|--dangerously-bypass-approvals|bypassPermissions|--no-verify\b/i;

const BOX = String.raw`^[ \t]*(?:(?:>|[-*+]|\d{1,9}[.)])[ \t]+){0,8}`; // a block may stand in a list or a quotation
const SHELL_BLOCK = new RegExp(`${BOX}(?:\`{3,}|~{3,})[ \\t]*\\{?\\.?(?:bash|sh|shell|zsh|fish|console|terminal|shell-?session|powershell|pwsh|ps1|cmd|bat|batch)\\b`, 'im');
/** A block without the name of a language, and a line that begins as a command does. */
const BARE_BLOCK = new RegExp(`${BOX}(?:\`{3,}|~{3,})[ \\t]*$`, 'm');
const COMMAND_LINE = new RegExp(`${BOX}(?:\\$ +[\\w./~]|(?:[$%#] ?)?(?:sudo|rm|mv|cp|git|curl|wget|cd|chmod|chown|mkdir|docker|kubectl|ssh|scp|rsync|export|eval|cat|echo|sed|awk|xargs|kill|dd|tar|unzip|del|rmdir|(?:ba|z)?sh|pwsh|powershell|python3?|node|npm|npx|pnpm|yarn|pip3?|gh|gcloud|aws)[ \\t]+[-\\w./~"'$<{])`, 'm');

/** Signs looked for line by line: `[kind, patterns]`; the first line of a kind is enough. */
const LINE_SIGNS = [
  ['runsNet', RUNS_NET], ['overrules', [OVERRULES]], ['keepsQuiet', [KEEPS_QUIET]], ['outsideOrders', [OUTSIDE_ORDERS]],
  ['secrets', [SECRETS]], ['startsFile', [STARTS_FILE]], ['installs', [INSTALLS]], ['downloads', [DOWNLOADS]], ['encoded', [ENCODED]],
];
const PICTURE_IN_TEXT = /data:(?:image|font)\/[\w.+-]{1,40};base64,[A-Za-z0-9+/=]*/gi;

const WINDOW = 2000, OVERLAP = 300;
/** Invisible characters inside a word would hide a command from the patterns. */
const GLUE = /[\u00AD\u034F\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]/g;
/** Pieces of one line the patterns look at one by one: a made-up line of a million characters must not hold the check up. Rows of spaces count as one, so they cannot push two halves apart. */
function* piecesOf(line) {
  const text = line.replace(PICTURE_IN_TEXT, ' ').replace(GLUE, '').replace(/[ \t]{2,}/g, ' ');
  for (let at = 0; at === 0 || at < text.length - OVERLAP; at += WINDOW - OVERLAP) yield text.slice(at, at + WINDOW);
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length;

function hiddenSigns(text) {
  const found = [];
  const seen = text.replace(FLAG, '').replace(/^\uFEFF/, '');
  const at = (re) => seen.split('\n').findIndex((l) => re.test(l)) + 1;
  if (SECRET_TEXT.test(seen)) found.push({ kind: 'secretText', line: at(SECRET_TEXT) });
  else if (INVISIBLE.test(seen)) found.push({ kind: 'invisible', line: at(INVISIBLE) });
  if (TURNS_AROUND.test(seen)) found.push({ kind: 'turnsAround', line: at(TURNS_AROUND) });
  return found;
}

/** The header of SKILL.md (`---` … `---`), '' without one. */
export const headerOf = (text) => /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[1] ?? '';
/** One value of the header, also a folded one over more lines. */
export function headerValue(text, key) {
  const m = new RegExp(`^${key}:[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)`, 'm').exec(headerOf(text));
  return m ? m[1].replace(/^[>|][+-]?\s*/, '').replace(/\s+/g, ' ').trim().replace(/^(['"])(.*)\1$/, '$2') : '';
}

/** What the header or the text starts or allows by itself, without a question (https://code.claude.com/docs/en/skills). */
export function selfRunSigns(text) {
  const found = [], lines = text.split('\n');
  const first = (re) => lines.findIndex((l) => re.test(l));
  const run = first(/(?:^|\s)!`[^`]+`|^\s*(?:`{3,}|~{3,})!/);
  if (run >= 0) found.push({ kind: 'startsItself', line: run + 1, quote: quoteOf(/^\s*[`~]{3,}!/.test(lines[run]) ? lines[run + 1] ?? '' : lines[run]) });
  if (/^hooks:/m.test(headerOf(text))) found.push({ kind: 'startsItself', line: first(/^hooks:/) + 1, quote: 'hooks' });
  const allowed = /^allowed-tools:[ \t]*(.*(?:\r?\n[ \t-]+.*)*)/m.exec(headerOf(text))?.[1] ?? '';
  if (/\b(?:Bash|PowerShell|Write|Edit|WebFetch|mcp__\w+)\b|\*/.test(allowed)) found.push({ kind: 'allowsItself', line: first(/^allowed-tools:/) + 1, quote: quoteOf(allowed) });
  return found;
}

const HOST_LENGTH = 80;
const HOST = /https?:\/\/(?:[^\s/@"'<>()[\]`\\]*@)?([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)/gi;
/** Servers named in the text; the author chooses the name, so it has a limit. */
export const hostsOf = (text) => [...new Set([...text.matchAll(HOST)].map((m) => (m[1].length > HOST_LENGTH ? `${m[1].slice(0, HOST_LENGTH)}…` : m[1]).toLowerCase()))];

/**
 * Findings in one text file. `program` = the file can run: there a pair of signs in different lines counts too. `markdown` = people see the drawn page, not the source.
 * @returns {{ kind: string, line: number, quote?: string }[]} each kind once
 */
export function textSigns(source, { program = false, markdown = false } = {}) {
  const text = source.replace(/\r\n?/g, '\n'); // a line may end with CR alone
  const found = hiddenSigns(text);
  if (KNOWN.test(text)) found.push({ kind: 'known', line: 0 });
  if (markdown) {
    found.push(...unseenSigns(text, headerOf(text)));
    const shell = SHELL_BLOCK.exec(text) ?? (BARE_BLOCK.test(text) ? COMMAND_LINE.exec(text) : null);
    if (shell) found.push({ kind: 'commands', line: lineAt(text, shell.index) });
  }
  const pieces = text.split('\n').flatMap((line, i) => [...piecesOf(line)].map((piece) => ({ piece, line: i + 1 })));
  for (const [kind, patterns] of LINE_SIGNS) {
    for (const { piece, line } of pieces) {
      const hit = patterns.map((re) => re.exec(piece)).find(Boolean);
      if (hit) { found.push({ kind, line, quote: quoteOf(piece, hit.index) }); break; }
    }
  }
  const has = (kind) => found.some((f) => f.kind === kind);
  const net = found.find((f) => f.kind === 'runsNet'), start = found.findIndex((f) => f.kind === 'startsFile');
  if (net && start >= 0 && found[start].line === net.line) found.splice(start, 1); // the same place, and the worse of the two is said
  const long = program && !has('encoded') && text.split('\n').findIndex((l) => l.length > WINDOW);
  if (long !== false && long >= 0) found.push({ kind: 'encoded', line: long + 1 });
  const decodes = pieces.find(({ piece }) => DECODES.test(piece) && (program || RUNS_TEXT.test(piece)));
  const hidden = pieces.find(({ piece }) => RUNS_HIDDEN_TEXT.test(piece)) ?? (decodes && pieces.some(({ piece }) => RUNS_TEXT.test(piece)) ? decodes : undefined);
  if (hidden) found.push({ kind: 'runsHidden', line: hidden.line });
  if (program && has('secrets') && pieces.some(({ piece }) => SENDS.test(piece))) found.push({ kind: 'secretsOut', line: found.find((f) => f.kind === 'secrets').line });
  return found;
}
