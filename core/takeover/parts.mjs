// core/takeover/parts.mjs — T94b (#903): the parts of an existing project (the root and every folder with its own manifest). PURE: a list of paths and a reader.
// The stack of a part comes from `detectStack` (core/template/adopt.mjs) run over the files of that part only; this module decides what a part is, whether it belongs to a workspace,
// and which of the commands really exist (`detectStack` fills in defaults for the ones that do not).
import { OTHER_LOCKS, detectStack } from '#core/template/adopt.mjs';
import { workspaceMatcher, workspacePatterns } from './workspaces.mjs';

const MANIFESTS = Object.freeze(['package.json', 'pubspec.yaml', 'pyproject.toml', 'Package.swift']);
const GRADLE = /^(build|settings)\.gradle(\.kts)?$/;
/** Folders whose manifests are not a part of the app: build output, vendored code, test data. They are named in `ignoredManifests`, never dropped silently. */
const NOT_A_PART = new Set(['build', 'dist', 'out', 'coverage', 'vendor', 'Pods', 'Carthage', 'fixtures', '__fixtures__', 'testdata', '.next', '.dart_tool', '.gradle', '.build', '.venv', 'venv']);
/** Platform folders inside a cross-platform app (Flutter, Expo, React Native, Capacitor): they belong to that app. */
const PLATFORM_DIRS = Object.freeze(['android', 'ios', 'macos', 'linux', 'windows']);
const SHELL_DEPS = Object.freeze(['expo', 'react-native', '@capacitor/core']);
const LOCKS = Object.freeze({ 'package-lock.json': 'npm', 'npm-shrinkwrap.json': 'npm', ...OTHER_LOCKS });
const PYTHON_LOCKS = Object.freeze({ 'poetry.lock': 'poetry', 'uv.lock': 'uv', 'Pipfile.lock': 'pipenv' });
/** The test script `npm init` writes: it only fails, it is not a test. */
const NO_TEST = /no test specified/;
const TEST_FILE = /(?:^|\/)(?:__tests__|tests?|spec|androidTest)\/(?:.*\/)?[^/]+\.(?:[cm]?[jt]sx?|py|kt|java|swift|dart)$|\.(?:test|spec)\.[cm]?[jt]sx?$|_test\.(?:dart|py)$|(?:^|\/)test_[^/]*\.py$|Tests?\.(?:swift|kt|java)$/;

export const dirOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.');
export const baseOf = (path) => path.slice(path.lastIndexOf('/') + 1);
export const inIgnoredFolder = (path) => path.split('/').slice(0, -1).some((s) => NOT_A_PART.has(s));
const under = (dir, rel) => (dir === '.' ? rel : `${dir}/${rel}`);
const parentOf = (dir) => (dir === '.' ? null : dirOf(dir));
export const parseObject = (text) => { try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
const objectOf = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
export const depsOf = (pkg) => ({ ...objectOf(pkg?.dependencies), ...objectOf(pkg?.devDependencies) });

/** Nearest folder at or above `dir` that satisfies `test`, or null. */
function nearest(dir, test) {
  for (let d = dir; d !== null; d = parentOf(d)) if (test(d)) return d;
  return null;
}

/** Folder of the first `<name>.xcodeproj` on the way to the file, or null. */
function xcodeDirOf(path) {
  const folders = path.split('/').slice(0, -1);
  const at = folders.findIndex((s) => s.length > '.xcodeproj'.length && s.endsWith('.xcodeproj'));
  return at < 0 ? null : folders.slice(0, at).join('/') || '.';
}

/** `{ dir: Set(manifest names) }` of every folder with a manifest, and the manifests of ignored folders. */
function manifestDirs(files) {
  const dirs = new Map();
  const ignored = [];
  const add = (dir, name) => dirs.set(dir, (dirs.get(dir) ?? new Set()).add(name));
  for (const path of files) {
    const xcode = xcodeDirOf(path);
    const name = xcode !== null ? 'xcodeproj' : baseOf(path);
    if (xcode === null && !MANIFESTS.includes(name) && !GRADLE.test(name)) continue;
    if (inIgnoredFolder(xcode !== null ? `${xcode}/x` : path)) { if (xcode === null) ignored.push(path); continue; }
    add(xcode ?? dirOf(path), name);
  }
  return { dirs, ignored };
}

const managerField = (pkg) => /^(npm|pnpm|yarn|bun)@/.exec(typeof pkg?.packageManager === 'string' ? pkg.packageManager : '')?.[1];

/** Only the commands that exist, for the package manager of the part. A member of a workspace is installed at the workspace root, so it has no `install` of its own. */
function realCommands({ detected, pkg, manager, member, tests }) {
  if (!detected.commands) return {};
  const { install, build, check, checkFull } = detected.commands;
  if (!pkg) return { install, build, check, ...(tests ? { test: checkFull } : {}) };
  const other = manager && manager !== 'npm' ? manager : null;
  const say = (c) => (other ? c.replace(/^npm run /, `${other} run `) : c);
  const missing = new Set(detected.missing);
  return {
    ...(member ? {} : { install: other ? `${other} install` : install }),
    ...(missing.has('build') ? {} : { build: say(build) }),
    ...(missing.has('check') ? {} : { check: say(check) }),
    ...(checkFull !== check ? { checkFull: say(checkFull) } : {}),
    ...(missing.has('tests') ? {} : { test: say('npm run test') }),
  };
}

/**
 * @param {{ files: string[], read: (path: string) => string | undefined }} o
 * @returns {{ parts: object[], packages: Map<string, object>, ignoredManifests: string[], broken: string[], severalLocks: string[] }}
 *   `packages` = parsed package.json by folder (for the other detectors; never part of the output)
 */
export function findParts({ files, read }) {
  const present = new Set(files);
  const { dirs, ignored } = manifestDirs(files);
  const packages = new Map();
  const broken = [];
  const shells = new Set(); // folders of cross-platform apps
  const native = new Map(); // folder of the app -> its platform folders
  const kept = [];
  for (const dir of [...dirs.keys()].sort((a, b) => (a === '.' ? -1 : b === '.' ? 1 : a.split('/').length - b.split('/').length || (a < b ? -1 : 1)))) {
    const names = dirs.get(dir);
    const shell = nearest(parentOf(dir), (d) => shells.has(d) && PLATFORM_DIRS.some((p) => dir === under(d, p) || dir.startsWith(`${under(d, p)}/`)));
    if (shell !== null) {
      const platform = (shell === '.' ? dir : dir.slice(shell.length + 1)).split('/')[0];
      native.set(shell, (native.get(shell) ?? new Set()).add(platform));
      continue;
    }
    // a module of a Gradle build (`app/build.gradle` under the root build) is not a part of its own
    const gradleOnly = [...names].every((n) => /^build\.gradle/.test(n));
    if (gradleOnly && nearest(parentOf(dir), (d) => [...(dirs.get(d) ?? [])].some((n) => GRADLE.test(n))) !== null) continue;
    if (names.has('package.json')) {
      const path = under(dir, 'package.json');
      const pkg = parseObject(read(path) ?? '');
      if (!pkg) broken.push(path);
      else if (names.size === 1 && dir !== '.' && !['name', 'scripts', 'dependencies', 'devDependencies', 'workspaces'].some((k) => k in pkg)) { ignored.push(path); continue; } // `{"type":"module"}`
      packages.set(dir, pkg ?? {});
      if (SHELL_DEPS.some((d) => Object.hasOwn(depsOf(pkg), d))) shells.add(dir);
    }
    if (names.has('pubspec.yaml')) shells.add(dir);
    kept.push(dir);
  }

  const roots = kept.filter((d) => packages.has(d)).map((dir) => ({ dir, patterns: workspacePatterns(packages.get(dir), present.has(under(dir, 'pnpm-workspace.yaml')) ? read(under(dir, 'pnpm-workspace.yaml')) : '') }))
    .filter((r) => r.patterns.length).map((r) => ({ dir: r.dir, match: workspaceMatcher(r.patterns) }));
  const rootOf = (dir) => roots.find((r) => r.dir !== dir && (r.dir === '.' || dir.startsWith(`${r.dir}/`)) && r.match(r.dir === '.' ? dir : dir.slice(r.dir.length + 1)))?.dir ?? null;

  const partDirs = new Set(kept);
  const owned = new Map(kept.map((d) => [d, []]));
  for (const path of files) {
    const dir = nearest(dirOf(path), (d) => partDirs.has(d));
    if (dir !== null) owned.get(dir).push(dir === '.' ? path : path.slice(dir.length + 1));
  }

  const severalLocks = [];
  const locksIn = (dir, table) => [...new Set(Object.entries(table).filter(([f]) => present.has(under(dir, f))).map(([, pm]) => pm))];
  const parts = kept.map((dir) => {
    const own = owned.get(dir);
    const pkg = packages.get(dir);
    const realPkg = pkg && NO_TEST.test(String(objectOf(pkg.scripts).test ?? '')) ? { ...pkg, scripts: { ...pkg.scripts, test: undefined } } : pkg;
    const detected = detectStack({ files: own, read: (rel) => (rel === 'package.json' && realPkg ? JSON.stringify(realPkg) : read(under(dir, rel))) });
    const workspaceRoot = pkg ? rootOf(dir) : null;
    const usesNode = Boolean(pkg) && detected.signals.includes('package.json');
    let manager = null;
    if (usesNode) {
      const locks = locksIn(dir, LOCKS);
      if (locks.length > 1) severalLocks.push(dir);
      const above = workspaceRoot === null ? [] : locksIn(workspaceRoot, LOCKS);
      manager = managerField(pkg) ?? (locks.length === 1 ? locks[0] : undefined) ?? (workspaceRoot === null ? undefined : managerField(packages.get(workspaceRoot))) ?? (above.length === 1 ? above[0] : null);
    } else if (detected.stack === 'python') manager = locksIn(dir, PYTHON_LOCKS)[0] ?? null;
    const testFiles = own.some((f) => TEST_FILE.test(f) && !inIgnoredFolder(f));
    const tests = testFiles || (usesNode && !detected.missing.includes('tests'));
    return {
      path: dir,
      stack: detected.stack,
      profile: detected.profile,
      packageManager: manager,
      commands: realCommands({ detected, pkg: usesNode ? pkg : null, manager, member: workspaceRoot !== null, tests }),
      tests,
      workspaceRoot,
      native: [...(native.get(dir) ?? [])].sort(),
      signals: detected.signals,
    };
  });
  return { parts, packages, ignoredManifests: ignored.sort(), broken, severalLocks };
}
