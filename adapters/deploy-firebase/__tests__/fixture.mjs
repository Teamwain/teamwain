// Small sample project for the adapter tests: project id acme-demo, account prefix acme-fn-, three functions in one codebase.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const PROJECT_ID = 'acme-demo';
export const PREFIX = 'acme-fn-';
export const COMPUTE_SA = '123456789-compute@developer.gserviceaccount.com';
export const emailOf = (key) => `${key}@${PROJECT_ID}.iam.gserviceaccount.com`;

const fnRecord = (name, over = {}) => ({ name, module: 'core', codebase: 'default', targetCodebase: 'core', class: 'normal', trigger: 'callable', secrets: [], secretsReachable: [], ...over });

export const REGISTRY = {
  schemaVersion: 1,
  functions: [
    fnRecord('fnPublic', { trigger: 'http', secrets: ['MAIL_KEY'], secretsReachable: ['MAIL_KEY'] }),
    fnRecord('fnCallable'),
    fnRecord('fnFrozen', { class: 'frozen', classReason: 'legacy, not deployed' }),
  ],
};

export const RUNTIME_SA = {
  computeSa: COMPUTE_SA,
  accounts: {
    [`${PREFIX}web`]: { email: emailOf(`${PREFIX}web`), status: 'exists', deployerActAs: true, needs: [], codeConst: { file: 'backend/src/sa.ts', name: 'WEB_SA' } },
  },
  waves: {
    'web.1': { order: 1, state: 'done', kind: 'canary' },
    'web.2': { order: 2, state: 'done', kind: 'group' },
    frozen: { order: 9, state: 'planned', kind: 'frozen' },
  },
  functions: {
    fnPublic: { current: `${PREFIX}web`, target: `${PREFIX}web`, wave: 'web.1' },
    fnCallable: { current: `${PREFIX}web`, target: `${PREFIX}web`, wave: 'web.2' },
    fnFrozen: { current: 'compute', target: 'tbd', wave: 'frozen' },
  },
};

export const PUBLIC_ENDPOINTS = {
  schemaVersion: 1,
  checks: [
    { function: 'fnPublic', url: 'https://acme.example/api/public', expectStatus: 200, kind: 'JSON' },
    { function: 'fnCallable', expectStatus: 401, kind: 'callable' },
  ],
};

export const CONFIG = {
  schemaVersion: 1,
  project: { repo: 'acme/demo' },
  adapters: { deploy: 'firebase' },
  adapterOptions: { 'deploy-firebase': { projectId: PROJECT_ID, region: 'europe-west3', accountPrefix: PREFIX, codebaseRoots: ['backend'], extraCodebases: ['edge'], allowedHosts: ['acme.example'] } },
  files: { functionsRegistry: 'deploy/registry.json', runtimeSa: 'deploy/service-accounts.json', publicEndpoints: 'deploy/public-endpoints.json', buildMigrated: 'deploy/build-migrated.json' },
};

const SOURCES = {
  'backend/package.json': '{"name":"f"}',
  'backend/src/util.ts': 'export const u = 1;\n',
  'backend/src/sa.ts': `export const WEB_SA = '${emailOf(`${PREFIX}web`)}';\n`,
  'backend/src/secrets.ts': "export const MAIL_KEY = defineSecret('MAIL_KEY');\n",
  'backend/src/fnPublic.ts': "import { MAIL_KEY } from './secrets';\nimport { WEB_SA } from './sa';\nimport { u } from './util';\nexport const fnPublic = () => MAIL_KEY.value() + u + WEB_SA;\n",
  'backend/src/fnCallable.ts': "import { WEB_SA } from './sa';\nexport const fnCallable = () => WEB_SA;\n",
  'backend/src/fnFrozen.ts': 'export const fnFrozen = () => 2;\n',
  'backend/src/index.ts': "export { fnPublic } from './fnPublic';\nexport { fnCallable } from './fnCallable';\nexport { fnFrozen } from './fnFrozen';\n",
};

/** Write a sample project into a fresh tmp dir; `over` replaces or adds files (a string, or an object that is written as JSON). */
export function makeProject(over = {}) {
  const root = mkdtempSync(join(tmpdir(), 'teamwain-fb-'));
  const files = {
    ...SOURCES,
    'deploy/registry.json': REGISTRY,
    'deploy/service-accounts.json': RUNTIME_SA,
    'deploy/public-endpoints.json': PUBLIC_ENDPOINTS,
    'deploy/build-migrated.json': { functions: REGISTRY.functions.map((f) => f.name) },
    'teamwain.config.json': CONFIG,
    ...over,
  };
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), typeof data === 'string' ? data : `${JSON.stringify(data, null, 2)}\n`);
  }
  return root;
}
