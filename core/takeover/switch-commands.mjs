// core/takeover/switch-commands.mjs — T94l (#967): is a command certainly one that neither merges nor deploys? Scripts of package.json are followed to what they really run, with their `pre` and `post`. PURE, text only.
// The list names the harmless ones; everything else, also what cannot be found, is a question for a person.
const REST = '[^;&|<>`$()]*$';
const HARMLESS = [
  new RegExp(`^node --test\\b${REST}`), new RegExp(`^(?:npx )?(?:vitest|jest|eslint|tsc|prettier|playwright test|playwright install)\\b(?![:/@-])${REST}`),
  new RegExp(`^(?:pytest|python -m pytest|pip install|flutter (?:test|analyze|pub get))\\b(?![:/-])${REST}`),
  new RegExp(`^(?:npx )?(?:(?:vite|next|astro|nuxt|svelte-kit) build|vite|webpack|rollup|esbuild|rimraf|husky)(?: ${REST}|$)`),
  new RegExp(`^(?:mkdir|ls|cat|test|echo|true|exit|set)(?: ${REST}|$)`), /^echo (?:"[^"`$]*"|'[^']*')$/, /^corepack enable$/,
];
/** Options that change neither which package it is nor which script runs. */
const OPTION = /^(?:--(?:if-present|silent|quiet|verbose|frozen-lockfile|immutable|no-audit|no-fund|legacy-peer-deps|prefer-offline|ignore-scripts|production|ci|omit=\w+|audit-level=\w+)|-s)$/;
const INSTALLS = Object.freeze(['ci', 'install', 'i']);
/** What an installation starts by itself. */
const ON_INSTALL = Object.freeze(['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare']);
const DEPTH = 8;

const split = (text) => text.split(/&&|;|\n/).map((c) => c.trim()).filter((c) => c && !c.startsWith('#'));
/** Folder after `cd to`; null = out of the project or not a plain path. */
function moved(dir, to) {
  if (!/^[\w.][\w./-]*$/.test(to)) return null;
  const parts = dir.split('/').filter(Boolean);
  for (const p of to.split('/').filter((x) => x && x !== '.')) { if (p !== '..') parts.push(p); else if (!parts.pop()) return null; }
  return parts.join('/');
}
function scriptsIn(dir, read) {
  try { const { scripts = {} } = JSON.parse(read(dir ? `${dir}/package.json` : 'package.json')); return Object.values(scripts).every((s) => typeof s === 'string') ? scripts : null; } catch { return null; }
}

/** `npm run x`, `yarn x`, `npm ci`… */
function packageCommand(words, ctx) {
  const [tool, ...all] = words;
  const at = all.indexOf('--');
  const extra = at < 0 ? [] : all.slice(at + 1);
  const own = at < 0 ? all : all.slice(0, at);
  const names = own.filter((w) => !w.startsWith('-'));
  if (own.some((w) => w.startsWith('-') && !OPTION.test(w))) return false;
  const [verb, second] = names;
  const scripts = scriptsIn(ctx.dir, ctx.read);
  if (!scripts) return false;
  const runs = (list) => list.filter((n) => Object.hasOwn(scripts, n)).every((n) => harmlessCommands(scripts[n], { ...ctx, depth: ctx.depth + 1 }));
  if (INSTALLS.includes(verb) || (!verb && tool !== 'npm')) return names.length < 2 && !extra.length && (own.includes('--ignore-scripts') || runs(ON_INSTALL));
  if (verb === 'audit') return names.length === 1;
  if (verb === 'test' && tool === 'bun') return true;
  const byName = verb === 'run' || verb === 'run-script';
  const script = byName ? second : verb;
  if (!byName && !(verb === 'test' || ['yarn', 'pnpm'].includes(tool))) return false;
  if (names.length !== (byName ? 2 : 1) || !Object.hasOwn(scripts, script)) return false;
  return runs([`pre${script}`, `post${script}`]) && harmlessCommands([scripts[script], ...extra].join(' '), { ...ctx, depth: ctx.depth + 1 });
}

/** @param {string} text commands of one step or one script @param {{ dir?: string, read: (path: string) => string | undefined, depth?: number }} o `dir` = the folder it runs in */
export function harmlessCommands(text, { dir = '', read, depth = 0 }) {
  if (depth > DEPTH) return false; // scripts that call each other in a circle
  let here = dir;
  return split(text.replace(/\\\n\s*/g, ' ')).every((command) => {
    const words = command.replace(/^(?:cross-env )?(?:(?:NODE_ENV|CI|TZ)=[\w./-]+ )*/, '').split(/\s+/);
    if (words[0] === 'cd') { here = words.length === 2 ? moved(here, words[1]) : null; return here !== null; }
    if (['npm', 'pnpm', 'yarn', 'bun'].includes(words[0])) return words.every((w) => /^[\w@./:=-]+$/.test(w)) && packageCommand(words, { dir: here, read, depth });
    return HARMLESS.some((re) => re.test(words.join(' ')));
  });
}
