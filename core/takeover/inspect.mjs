// core/takeover/inspect.mjs — T94b (#903): a read-only look at an app that already exists, the first step of taking it over (#901).
// PURE: the input is a list of paths and functions that read, the output is plain data. No network, nothing of the project is run, nothing is written.
// The content of the project is a stranger's data: the output holds paths, sizes, line numbers and words from fixed tables, never text of a file and never the value of a secret.
import { CONFIG_FILE } from '#core/config/index.mjs';
import { UNSURE_PROFILE } from '#core/profiles/catalog.mjs';
import { MAX_FILE_BYTES, scanText } from '#core/security/secrets.mjs';
import { isOwned } from '#core/template/adopt.mjs';
import { firebaseClientKeys } from './client-keys.mjs';
import { takeoverMobile } from './mobile/index.mjs';
import { findParts } from './parts.mjs';
import { findAiFiles, findData, findDeployments } from './signals.mjs';
import { UNKNOWN, findWorkflows } from './workflows.mjs';

/** Version of the shape below: the wizard reads it. */
export const REPORT_VERSION = 1;

/** Does one unbroken word start like a token (`eyJ`) hundreds of times? No real file does, and the scan would go through the rest of the word from every start: minutes for one file. */
const MAX_TOKEN_STARTS = 200;
const stallsScan = (text) => text.split('eyJ').length > MAX_TOKEN_STARTS && text.split(/[^\w-]/).some((word) => word.split('eyJ').length > MAX_TOKEN_STARTS);

/** Places of secrets. A file that is too big, cannot be read or would stall the scan is named in `unscanned`, not skipped silently. */
function findSecrets({ files, read, size }) {
  const findings = [];
  const unscanned = [];
  for (const file of files) {
    const text = (size(file) ?? 0) > MAX_FILE_BYTES ? undefined : read(file);
    if (text === undefined || stallsScan(text)) { unscanned.push(file); continue; }
    const found = scanText(text);
    const isClient = found.length ? firebaseClientKeys(file, text) : null;
    for (const f of found) findings.push({ file, line: f.line, type: f.type, ...(isClient(f) ? { firebaseClient: true } : {}) }); // on purpose without `prefix` and `fp`: the first characters are a piece of the value
  }
  return { findings, unscanned };
}

const listed = (code, items, extra = {}) => (items.length ? [{ code, ...extra, items }] : []);

/** What we do not know: the person is asked, nothing is guessed. */
function questionsOf({ empty, found, parts, deployments, workflows, stores, files }) {
  if (empty) return [];
  const paths = (list) => list.map((x) => x.path);
  return [
    ...(parts.length ? [] : [{ code: 'noParts', items: [] }]),
    ...listed('brokenManifest', found.broken),
    ...listed('unknownStack', paths(parts.filter((p) => ['unknown', 'gradle'].includes(p.stack)))),
    ...(parts.length && parts.every((p) => p.profile === UNSURE_PROFILE) ? [{ code: 'noProfile', items: [] }] : []),
    ...listed('severalLocks', found.severalLocks),
    ...(deployments.length ? [] : [{ code: 'noDeployment', items: paths(workflows.filter((w) => w.purposes.includes('deploy'))) }]),
    ...listed('workflowPurpose', paths(workflows.filter((w) => w.purposes.includes(UNKNOWN)))),
    ...listed('workflowTrigger', paths(workflows.filter((w) => w.triggers.includes(UNKNOWN)))),
    ...listed('firebaseData', stores.firebaseUnclear),
    ...listed('otherDatabase', stores.otherDatabases),
    ...listed('submodules', files.filter((f) => f === '.gitmodules')),
  ];
}

/** What slows the takeover down. `stop` = it must be solved first, `attention` = the takeover has to count with it. */
function blockersOf({ complete, files, parts, workflows, secrets, aiFiles }) {
  const stop = { level: 'stop' };
  const attention = { level: 'attention' };
  const places = (list) => list.map((s) => `${s.file}:${s.line}`);
  return [
    ...(complete ? [] : [{ code: 'incomplete', ...stop, items: [] }]),
    ...listed('installed', files.filter((f) => f === CONFIG_FILE), stop),
    ...listed('secrets', places(secrets.findings.filter((s) => !s.firebaseClient)), stop),
    ...listed('firebaseKey', places(secrets.findings.filter((s) => s.firebaseClient)), attention),
    ...listed('unscanned', secrets.unscanned, attention),
    ...listed('ownDeploy', workflows.filter((w) => w.purposes.includes('deploy')).map((w) => w.path), attention),
    ...listed('ownAi', workflows.filter((w) => w.purposes.includes('ai')).map((w) => w.path), attention),
    ...listed('aiFiles', aiFiles.map((f) => f.path), attention),
    ...listed('packageManager', [...new Set(parts.map((p) => p.packageManager).filter((m) => ['pnpm', 'yarn', 'bun'].includes(m)))], attention),
    ...listed('noTests', parts.filter((p) => !p.tests).map((p) => p.path), attention),
  ];
}

/**
 * @param {{ files: string[], links?: string[], skipped?: string[], complete: boolean, read: (path: string) => string | undefined, size: (path: string) => number | undefined, now?: Date }} o
 *   `files` relative POSIX paths, `links` skipped symbolic links, `skipped` folders of tools nobody looked into, `complete` = is the list whole; `read` / `size` return undefined for what cannot or must not be read; without `now` no deadline of a store is compared
 *   `mobile` is in the result only when the project has a recipe that builds a mobile app (`takeoverMobile`)
 */
export function inspectProject({ files, links = [], skipped = [], complete, read, size, now }) {
  const empty = complete && !files.some((f) => !isOwned(f));
  const found = findParts({ files, read });
  const { parts } = found;
  const { workflows, pagesFiles } = findWorkflows({ files, read });
  const deployments = findDeployments({ files, pagesFiles });
  const stores = findData({ files, read, packages: found.packages });
  const aiFiles = findAiFiles({ files, links, size });
  const secrets = findSecrets({ files, read, size });
  const mobile = takeoverMobile({ files, read, size, now });
  return {
    version: REPORT_VERSION,
    complete: complete === true, // a caller that does not say so gets "not whole"
    fileCount: files.length,
    skippedFolders: skipped,
    kind: empty ? 'empty' : parts.length > 1 ? 'monorepo' : parts.length ? 'single' : 'unknown',
    parts,
    ignoredManifests: found.ignoredManifests,
    deployments,
    data: stores.data,
    workflows,
    aiFiles,
    secrets,
    questions: questionsOf({ empty, found, parts, deployments, workflows, stores, files }),
    blockers: blockersOf({ complete, files, parts, workflows, secrets, aiFiles }),
    ...(mobile.found ? { mobile } : {}),
  };
}
