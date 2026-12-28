// T88q (#1189): does the add-on guard know where a command stands? Random texts of `cd`, brackets, pipes and loops run in a real bash, and the hook must refuse exactly those
// that would download into a folder of an AI tool. `curl` is a function there that only prints the folder, so nothing leaves the computer.
// Run it before and after a change of what the guard reads: `node core/init/__tests__/addon-guard-vs-shell.mjs [count] [seed]`. A few texts run with the tests too (addon-guard-rest.test.mjs).
// Known difference, about one text in ten thousand: two parts in the background that begin with the same command (`{ { cd a; } & ls; } & ls`) are refused for nothing.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../../../templates/hooks/addon-guard.mjs', import.meta.url));
const FOLDERS = ['.claude/skills/ok', '.claude/hooks', 'docs/a'];
const LOADED = /\/\.claude(?:$|\/(?:skills|hooks)(?:\/|$))/;
const PROBE = 'curl -LO https://x.test/a';

/** Repeatable random numbers (mulberry32). */
const random = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
/** One text; every folder it names exists, seen from the root of the project. */
export function randomText(seed) {
  const next = random(seed), pick = (list) => list[Math.floor(next() * list.length)];
  const move = () => pick([
    () => `cd "$R/${pick(FOLDERS)}"`, () => 'cd "$R"', () => 'cd ..', () => 'cd -', () => `pushd "$R/${pick(FOLDERS)}"`, () => 'popd', () => `cd "$(dirname "$R/${pick(FOLDERS)}/a.mjs")"`, () => 'cd "$(pwd)"', () => `D="$R/${pick(FOLDERS)}"; cd "$D"`, () => 'ls', () => 'ls | cat', () => 'cat < /dev/null',
  ])();
  const text = (depth) => Array.from({ length: 1 + Math.floor(next() * 3) }, () => {
    const inside = () => text(depth - 1);
    return depth && next() < 0.45 ? pick([() => `( ${inside()})`, () => `{ ${inside()}; }`, () => `ls | ( ${inside()})`, () => `ls | { ${inside()}; }`, () => `if true; then ${inside()}; fi`, () => `for i in 1; do ${inside()}; done`, () => `( ${inside()}) | cat`, () => `( ${inside()} & ls)`, () => `{ ${inside()}; } & ls`])() : next() < 0.35 ? PROBE : move();
  }).join('; ');
  return `${text(2)}; ${PROBE}`;
}

const run = (program, args, { input = '', ...options }) => new Promise((resolve) => {
  const child = spawn(program, args, { ...options, stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; }); child.stdin.on('error', () => {}); child.stdin.end(input);
  child.on('close', (status) => resolve({ status, err }));
});

/** @returns {Promise<{ text: string, shell: boolean, hook: boolean }[]>} the texts the two do not agree on (`true` = a download into a folder of an AI tool) */
export async function compare(seeds) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'guard-vs-shell-'))), wrong = [], queue = [...seeds];
  for (const f of FOLDERS) mkdirSync(join(root, f), { recursive: true });
  const env = { PATH: process.env.PATH, HOME: root, CLAUDE_PROJECT_DIR: root, CLAUDE_CODE_REMOTE: 'true', R: root };
  const worker = async () => {
    for (let seed = queue.pop(); seed !== undefined; seed = queue.pop()) {
      const text = `R="${root}"; ${randomText(seed)}`;
      const real = await run('bash', ['-c', `curl() { echo "at:$PWD" >&2; }\n${text}`], { cwd: root, env });
      const { status } = await run(process.execPath, [HOOK], { cwd: root, env, input: JSON.stringify({ cwd: root, tool_input: { command: text } }) });
      const shell = real.err.split('\n').some((l) => l.startsWith('at:') && LOADED.test(l));
      if (shell !== (status === 2)) wrong.push({ text: text.replaceAll(root, '/project'), shell, hook: status === 2 });
    }
  };
  try { await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, worker)); } finally { rmSync(root, { recursive: true, force: true }); }
  return wrong;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const count = Number(process.argv[2] ?? 400), first = Number(process.argv[3] ?? 1);
  const wrong = await compare(Array.from({ length: count }, (_, n) => first + n));
  for (const { text, shell } of wrong) console.log(`${shell ? 'passes, but downloads into a folder of an AI tool' : 'refused for nothing'}: ${text}`);
  console.log(`${count} texts, ${wrong.length} differ`);
  process.exitCode = wrong.length ? 1 : 0;
}
