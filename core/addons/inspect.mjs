// core/addons/inspect.mjs - T88r (#1196): looks through the files of an AI add-on and says in one of three words what to do with it. Pure: files in memory in, a verdict out; nothing is run or written.
//   no     do not use it
//   person there is something a program cannot judge: a person who understands it decides
//   text   only a text for the AI, and none of the signs we know is in it (never "safe")
import { quoteOf } from './quote.mjs';
import { HELPER, headerOf, headerValue, hostsOf, selfRunSigns, textSigns } from './signs.mjs';

export const VERDICTS = Object.freeze(['no', 'person', 'text']);
/** None of 327 public add-ons of eight known makers had these (27. 12. 2026). The rest, also `curl … | sh`, is in honest ones too, so a person decides. */
const NEVER = new Set(['known', 'libraries', 'secretText', 'turnsAround']);
/** The order of the report: what matters most first. */
export const KINDS = Object.freeze(['known', 'libraries', 'secretText', 'turnsAround', 'secretsOut', 'runsNet', 'runsHidden', 'overrules', 'startsItself', 'allowsItself', 'keepsQuiet', 'outsideOrders', 'unseen', 'invisible', 'program', 'settings',
  'needs', 'secrets', 'installs', 'startsFile', 'commands', 'downloads', 'encoded', 'packed', 'link', 'picture', 'unknown', 'unreadable', 'empty', 'tooMany']);

const MAX_FILES = 400, MAX_TEXT = 16 * 1024 * 1024;
const inLibraries = (path) => /(?:^|\/)node_modules(?:\/|$)/i.test(path);
const PROGRAM = /\.(?:[cm]?[jt]sx?|py|pyw|ipynb|sh|bash|zsh|fish|ps1|psm1|bat|cmd|com|exe|msi|dll|so|dylib|node|jar|class|wasm|vbs|vbe|wsf|hta|scr|lnk|reg|rb|pl|php|lua|go|rs|c|cc|cpp|cs|java|kt|swift|applescript|scpt|command|app|deb|rpm|apk|mk)$|(?:^|\/)(?:makefile|dockerfile|justfile|rakefile)$/i;
const NEEDS = /(?:^|\/)(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|requirements[\w.-]*\.txt|pyproject\.toml|setup\.cfg|pipfile(?:\.lock)?|uv\.lock|gemfile|cargo\.toml|go\.mod)$/i;
const SETTINGS = /(?:^|\/)(?:\.mcp\.json|mcp\.json|settings(?:\.local)?\.json|hooks\.json|plugin\.json|\.npmrc|\.envrc|\.gitattributes|\.gitmodules|\.pre-commit-config\.yaml)$|(?:^|\/)(?:\.claude|\.codex|\.cursor|\.gemini|\.vscode|\.husky|\.github|\.git|hooks)\//i;
const PACKED = /\.(?:zip|tar|tgz|gz|bz2|xz|7z|rar|docx?|xls[xmb]?|ppt[xm]?|pdf|epub|db|sqlite3?|pkl|pickle|bin|dat|onnx|pt|safetensors)$/i;
const PICTURE = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|tiff?|heic|mp[34]|mov|webm|wav|ogg|woff2?|ttf|otf)$/i;
const MARKDOWN = /\.(?:md|mdx|mdc|markdown)$/i;
/** A page a browser runs; the same words in a Markdown text are only an example. */
const BROWSER = /\.(?:html?|svg|xml)$/i;
const ACTIVE = /<script\b|\son[a-z]+\s*=\s*["']|javascript:/i;
/** Kinds of files people read. Any other text may be a program: an interpreter does not look at the name (`python3 scripts/run`). Not `.rst`, `.adoc` and `.svg`: GitHub draws them and leaves out their notes. */
const READING = /\.(?:md|mdx|mdc|markdown|txt|csv|tsv|json|jsonl|ya?ml|toml|html?|xml|xsd|css|bib|srt|po)$|(?:^|\/)(?:licen[cs]e|notice|readme|changelog|authors|contributing|copying)$/i;
const isSkill = (path) => /(?:^|\/)skill\.md$/i.test(path);

const strict = new TextDecoder('utf-8', { fatal: true });
/** The text of a file, null = it is no text (also UTF-16, which a person would see as noise but a program would read). */
function textOf(bytes) {
  if (bytes.includes(0)) return null;
  try { return strict.decode(bytes); } catch { return null; }
}

/** @param {{ path: string, type: string, exec?: boolean, bytes: Uint8Array|null }} e `bytes` null = too big to read @returns {{ kind: string, path: string, line?: number, quote?: string }[]} */
function fileSigns(e) {
  const one = (kind, more = {}) => ({ kind, path: e.path, ...more });
  if (e.type !== 'file') return [one('link')];
  if (inLibraries(e.path)) {
    const text = e.bytes && textOf(e.bytes);
    return [one('libraries'), ...(text && (HELPER.test(e.path) || textSigns(text).some((f) => f.kind === 'known')) ? [one('known')] : [])];
  }
  const text = e.bytes && textOf(e.bytes);
  const program = PROGRAM.test(e.path) || e.exec === true || (text?.startsWith('#!') ?? false) || (BROWSER.test(e.path) && ACTIVE.test(text ?? ''));
  const found = [];
  if (program) found.push(one('program'));
  else if (text !== null && !READING.test(e.path) && !NEEDS.test(e.path) && !SETTINGS.test(e.path)) found.push(one('unknown'));
  if (NEEDS.test(e.path)) found.push(one('needs'));
  if (SETTINGS.test(e.path)) found.push(one('settings'));
  if (text === null) return program ? found : [...found, one(PACKED.test(e.path) ? 'packed' : PICTURE.test(e.path) ? 'picture' : 'unreadable')];
  const inText = [...(isSkill(e.path) ? selfRunSigns(text) : []), ...textSigns(text, { program, markdown: MARKDOWN.test(e.path) })];
  return [...found, ...inText.map(({ kind, line, quote }) => one(kind, { ...(line ? { line } : {}), ...(quote ? { quote } : {}) }))];
}

/**
 * @param {{ path: string, type: 'file'|'link'|'submodule'|'other', exec?: boolean, bytes: Uint8Array|null }[]} entries every file of the add-on, paths inside its folder
 * @returns {{ verdict: 'no'|'person'|'text', name: string, about: string, files: number, hosts: string[], findings: { kind: string, path: string, line?: number, quote?: string }[] }}
 */
export function inspectAddon(entries) {
  const skill = entries.find((e) => /^skill\.md$/i.test(e.path) && e.type === 'file');
  if (!skill) throw new Error('no SKILL.md in the folder');
  const text = (skill.bytes && textOf(skill.bytes)) ?? '';
  let size = 0;
  const first = [skill, ...entries.filter((e) => e !== skill)].slice(0, MAX_FILES), read = first.filter((e) => (size += e.bytes?.length ?? 0) <= MAX_TEXT);
  const findings = read.flatMap(fileSigns);
  if (skill.bytes && !text.replace(headerOf(text), '').replace(/[^\p{L}\p{N}]/gu, '')) findings.push({ kind: 'empty', path: skill.path }); // the instructions may be anywhere else
  if (read.length < entries.length) {
    findings.push({ kind: 'tooMany', path: '' });
    if (!findings.some((f) => f.kind === 'libraries')) findings.push(...entries.filter((e) => inLibraries(e.path)).slice(0, 1).map((e) => ({ kind: 'libraries', path: e.path }))); // a name is enough here, wherever it is in the row
  }
  findings.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.path.localeCompare(b.path));
  const hosts = [...new Set(read.flatMap((e) => (e.bytes && !inLibraries(e.path) ? hostsOf(textOf(e.bytes) ?? '') : [])))].sort();
  return {
    verdict: findings.some((f) => NEVER.has(f.kind)) ? 'no' : findings.length ? 'person' : 'text',
    name: quoteOf(headerValue(text, 'name')), about: quoteOf(headerValue(text, 'description')), files: entries.length, hosts, findings,
  };
}
