// Test helper (T2d1): a temp project with the `deploy-firebase` adapter, the security data file and three endpoint sources copied from the fixtures.
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FIX = join(import.meta.dirname, 'fixtures', 'endpoints');
export const GUARDS = { guards: ['gate', 'requireAuth', 'validateAuth', 'verifyServiceApiKey'], resultGuards: ['verifyServiceApiKey'], guardWrappers: ['moduleCallable'], endpointFactories: ['toolsHttp'], returnGuards: [], rethrowFunctions: ['rethrow'] };
export const PUBLIC_ENTRY = { name: 'fixturePublic', file: 'backend/src/api/public-registered.ts', reason: 'fixture: a public endpoint for the tests', protection: ['rateLimit'], reviewed: false, probe: 'get-safe' };
const fn = (name, trigger) => ({ name, module: 'core', codebase: 'default', class: 'normal', trigger });

/** @param over `{ data: <security data file or null>, config: <extra adapterOptions>, files: <sources to copy> }` */
export function makeFirebaseProject({ data, options = {}, sources = ['guarded.ts', 'guarded-request.ts', 'public-registered.ts'], configFiles = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-fbsec-'));
  mkdirSync(join(dir, 'deploy'), { recursive: true });
  mkdirSync(join(dir, 'backend', 'src', 'api'), { recursive: true });
  for (const f of sources) cpSync(join(FIX, f), join(dir, 'backend', 'src', 'api', f));
  const doc = data === undefined ? { schemaVersion: 1, ...GUARDS, endpoints: [PUBLIC_ENTRY], secretAllowlist: [], checks: [{ function: 'fixturePublic', url: 'https://site.example.test/p', expectStatus: 200 }] } : data;
  writeFileSync(join(dir, 'deploy', 'fn-registry.json'), JSON.stringify({ schemaVersion: 1, functions: [fn('fixtureGuarded', 'callable'), fn('fixtureGuardedRequest', 'http'), fn('fixturePublic', 'http')] }));
  const files = { functionsRegistry: 'deploy/fn-registry.json', ...(doc === null ? {} : { publicEndpoints: 'deploy/public-endpoints.json' }), ...configFiles };
  if (doc !== null) writeFileSync(join(dir, 'deploy', 'public-endpoints.json'), JSON.stringify(doc));
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({
    schemaVersion: 1, project: { repo: 'acme/demo' }, adapters: { deploy: 'firebase', approve: 'none', notify: 'console' }, files,
    adapterOptions: { 'deploy-firebase': { projectId: 'acme-demo', codebaseRoots: ['backend'], functionUrlTemplate: 'https://fn.example.test/{name}', allowedHosts: ['site.example.test'], ...options } },
  }));
  return dir;
}
