// T48e (#780): the project language lands in the manifest and in <html lang>; the "add to home screen" hint is wired in and translated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { planStarter } from '../starter-native.mjs';
import { STARTER_WEB_DIR, planStarterWrites, starterWebFiles } from '../starter-web.mjs';

const childEnv = () => { const { NODE_TEST_CONTEXT, ...rest } = process.env; return { ...rest, NODE_NO_WARNINGS: '1' }; };
const langs = (files) => [JSON.parse(files.get('public/manifest.webmanifest').data).lang, files.get('index.html').data.match(/<html lang="([^"]*)">/)[1]];

test('manifest and index.html carry the project language; unknown or missing = en', () => {
  for (const profile of ['web-pwa', 'web-auth']) {
    for (const lang of ['cs', 'en', 'de']) assert.deepEqual(langs(starterWebFiles({ profile, lang })), [lang, lang]);
  }
  for (const lang of [undefined, 'fr', '"><x']) assert.deepEqual(langs(starterWebFiles({ lang })), ['en', 'en']);
});

test('the bootstrap entry hands the language on to the web starter', () => {
  const { files } = planStarter({ root: join(STARTER_WEB_DIR, 'no-such-project'), profile: 'web-pwa', lang: 'de', lockfile: () => '{}' });
  assert.deepEqual(langs(files), ['de', 'de']);
});

test('the starter tests of the hint are green, the app renders it and the texts exist in en, cs and de', () => {
  const run = (args) => execFileSync(process.execPath, ['--experimental-strip-types', ...args], { cwd: STARTER_WEB_DIR, encoding: 'utf8', env: childEnv() });
  assert.match(run(['--test', 'src/core/install.test.ts']), /# fail 0/);
  assert.match(readFileSync(join(STARTER_WEB_DIR, 'src/main.tsx'), 'utf8'), /<InstallHint \/>/);
  const script = "import('./src/ui/install-texts.ts').then((m) => console.log(JSON.stringify(Object.values(m.INSTALL_TEXTS).map((v) => Object.values(v).length === 5 && Object.values(v).every(Boolean)))))";
  assert.deepEqual(JSON.parse(run(['-e', script])), [true, true, true]);
});

// Only the types InstallHint.tsx uses: preact itself is not installed in this repository.
const PREACT_STUB = `declare module 'preact/hooks' {
  export function useState<T>(v: T | (() => T)): [T, (v: T | ((old: T) => T)) => void];
  export function useEffect(f: () => void | (() => void), deps?: unknown[]): void;
}
declare module 'preact/jsx-runtime' {
  export namespace JSX { type Element = unknown; interface IntrinsicElements { [tag: string]: any } }
  export const Fragment: unknown;
  export function jsx(type: unknown, props: unknown, key?: unknown): JSX.Element;
  export function jsxs(type: unknown, props: unknown, key?: unknown): JSX.Element;
}
`;

test('a repeated install in an older project adds files that type-check next to its old ones', () => {
  const root = mkdtempSync(join(tmpdir(), 'teamwain-install-hint-'));
  try {
    const added = ['src/core/install.ts', 'src/core/install.test.ts', 'src/ui/InstallHint.tsx', 'src/ui/install-texts.ts'];
    // The older project: every starter file except the new ones, with a texts.ts and main.tsx that know nothing about the hint.
    const old = new Map([...starterWebFiles({})].filter(([rel]) => !added.includes(rel)));
    old.set('src/ui/texts.ts', { data: "export const TEXTS = { en: {} };\n" });
    old.set('src/main.tsx', { data: 'export {};\n' });
    for (const [rel, f] of old) { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), f.data); }
    writeFileSync(join(root, 'package-lock.json'), '{}');
    const { files } = planStarterWrites({ root, lockfile: () => '{}' });
    assert.deepEqual([...files.keys()].sort(), [...added].sort());
    for (const [rel, f] of files) writeFileSync(join(root, rel), f.data);
    writeFileSync(join(root, 'stubs.d.ts'), PREACT_STUB);
    const config = JSON.parse(readFileSync(join(root, 'tsconfig.json'), 'utf8'));
    // install.test.ts needs @types/node (not installed here); it is run by the test above.
    writeFileSync(join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { ...config.compilerOptions, types: [] }, files: ['stubs.d.ts', 'src/ui/InstallHint.tsx'] }));
    const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
    const r = spawnSync(process.execPath, [tsc, '-p', root], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
