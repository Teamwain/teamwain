// core/takeover/signals.mjs — T94b (#903): where an existing project is deployed, where its data live, and which files steer an AI in it. PURE.
// Every answer names the file it comes from. Of the files that steer an AI only the path and the size are returned, they are never read.
import { baseOf, depsOf, dirOf, inIgnoredFolder } from './parts.mjs';

/** `kind`: what is being shipped. The order is the order of the output. */
const DEPLOYMENTS = Object.freeze([
  { target: 'firebase', kind: 'web', file: /(?:^|\/)(?:firebase\.json|\.firebaserc)$/ },
  { target: 'vercel', kind: 'web', file: /(?:^|\/)vercel\.json$/ },
  { target: 'netlify', kind: 'web', file: /(?:^|\/)netlify\.toml$/ },
  { target: 'cloudflare', kind: 'web', file: /(?:^|\/)wrangler\.(?:toml|jsonc?)$/ },
  { target: 'github-pages', kind: 'web', file: /^(?:docs\/)?CNAME$/ },
  { target: 'docker', kind: 'container', file: /(?:^|\/)(?:Dockerfile(?:\.[\w-]+)?|(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml)$/ },
  { target: 'codemagic', kind: 'mobile', file: /(?:^|\/)codemagic\.ya?ml$/ },
  { target: 'eas', kind: 'mobile', file: /(?:^|\/)eas\.json$/ },
  { target: 'fastlane', kind: 'mobile', file: /(?:^|\/)fastlane\/(?:Fastfile|Appfile)$/ },
]);

/** @returns {{ target: string, kind: string, files: string[] }[]} */
export function findDeployments({ files, pagesFiles = [] }) {
  const usable = files.filter((f) => !inIgnoredFolder(f));
  return DEPLOYMENTS.map(({ target, kind, file }) => ({ target, kind, files: [...usable.filter((f) => file.test(f)), ...(target === 'github-pages' ? pagesFiles : [])] })).filter((d) => d.files.length);
}

/** The start of a line is `^[ \t]*`: `^\s*` would run over the following lines too, and a file of empty lines would take minutes.
 * `deps` = names in package.json; `text` = a name in pubspec.yaml / pyproject.toml; `file` = a file that is enough on its own. */
const STORES = Object.freeze([
  { store: 'firestore', deps: /^@google-cloud\/firestore$/, text: /^[ \t]*cloud_firestore\s*:|google-cloud-firestore/m, file: /(?:^|\/)firestore\.(?:rules|indexes\.json)$/ },
  { store: 'supabase', deps: /^@supabase\//, text: /^[ \t]*supabase(?:_flutter)?\s*:|["']supabase\b/m, file: /(?:^|\/)supabase\/config\.toml$/ },
  { store: 'prisma', deps: /^(?:@prisma\/client|prisma)$/, text: null, file: /(?:^|\/)schema\.prisma$/ },
  { store: 'sql-migrations', deps: null, text: null, file: /(?:^|\/)migrations\/(?:.*\/)?[^/]+\.sql$/ },
]);
/** Libraries of databases we do not handle: the person is asked, nothing is guessed. Fixed names, so no text of the project gets out. */
const OTHER_DATABASES = Object.freeze(['pg', 'postgres', 'mysql', 'mysql2', 'mongodb', 'mongoose', 'better-sqlite3', 'sqlite3', 'redis', 'ioredis', 'drizzle-orm', 'typeorm', 'sequelize', 'knex']);
const FIREBASE_DEPS = Object.freeze(['firebase', 'firebase-admin']);

const inFolder = (dir, name) => (dir === '.' ? name : `${dir}/${name}`);

/**
 * @param {{ files: string[], read: Function, packages: Map<string, object> }} o `packages` from `findParts`
 * @returns {{ data: { store: string, files: string[] }[], otherDatabases: string[], firebaseUnclear: string[] }} for SQL migrations `files` are the folders, not every file
 */
export function findData({ files, read, packages }) {
  const usable = files.filter((f) => !inIgnoredFolder(f));
  const manifests = usable.filter((f) => ['pubspec.yaml', 'pyproject.toml'].includes(baseOf(f))).map((path) => [path, read(path) ?? '']);
  const deps = [...packages].map(([dir, pkg]) => [inFolder(dir, 'package.json'), Object.keys(depsOf(pkg))]);
  const data = STORES.map((s) => {
    const byFile = usable.filter((f) => s.file.test(f));
    const found = [
      ...deps.filter(([, names]) => s.deps && names.some((n) => s.deps.test(n))).map(([path]) => path),
      ...manifests.filter(([, text]) => s.text?.test(text)).map(([path]) => path),
      ...(s.store === 'sql-migrations' ? byFile.map(dirOf) : byFile),
      ...(s.store === 'firestore' ? usable.filter((f) => baseOf(f) === 'firebase.json' && /"firestore"\s*:/.test(read(f) ?? '')) : []),
    ];
    return { store: s.store, files: [...new Set(found)].sort() };
  }).filter((d) => d.files.length);
  const names = new Set(deps.flatMap(([, n]) => n));
  const firebaseUnclear = data.some((d) => d.store === 'firestore') ? [] : deps.filter(([, n]) => FIREBASE_DEPS.some((d) => n.includes(d))).map(([path]) => path);
  return { data, otherDatabases: OTHER_DATABASES.filter((d) => names.has(d)), firebaseUnclear };
}

const AI_FILE = /(?:^|\/)(?:CLAUDE(?:\.local)?\.md|AGENTS\.md|GEMINI\.md|\.mcp\.json|\.cursorrules|\.claude\/.+|\.cursor\/.+|\.github\/copilot-instructions\.md)$/i;
const AI_LINK = /(?:^|\/)\.(?:claude|cursor)$/i;

/** Files (and skipped links, `link: true`) that steer an AI. @returns {{ path: string, bytes: number | null, link: boolean }[]} */
export function findAiFiles({ files, links, size }) {
  return [
    ...files.filter((f) => AI_FILE.test(f)).map((path) => ({ path, bytes: size(path) ?? null, link: false })),
    ...links.filter((f) => AI_FILE.test(f) || AI_LINK.test(f)).map((path) => ({ path, bytes: null, link: true })),
  ];
}
