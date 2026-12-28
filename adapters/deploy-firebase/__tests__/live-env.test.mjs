// Ported from <upstream> scripts/deploy/__tests__/live-env.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// ENV-1 (MK1-D, #574): the live env check before the first deploy with a dotenv file. node --test, no network (getJson is injected).
// The defaults are PROJECT DATA in the port: the fixtures below are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareLiveEnv, approvedDrops, readLiveEnv, assertLiveEnvSafe, formatProblems, mustExistFromPlan, normalizeDefaults } from '../lib/live-env.mjs';

const TARGET = { project: 'proj-test', region: 'test-zone1' };
const DEFAULTS = new Map([['AGENT_DEBUG', ['false']], ['REPORT_EMAIL_TO', ['reports@acme.test']], ['ADMIN_URL', ['https://admin.acme.test']],
  ['ORCHESTRATOR_ADMIN_EMAILS', ['ops@acme.test']], ['PLAY_STORE_PACKAGE_NAME', []], ['TIKTOK_ACCESS_TOKEN', []]]);
const APPROVED = new Map([['ORCHESTRATOR_ADMIN_EMAILS', 'approved by the owner: the recipient comes from the code default, the live value is dropped']]);
const RESERVED = ['APP_CONFIG_SOURCE'];
const fn = (name, env) => ({ name: `projects/proj-test/locations/test-zone1/functions/${name}`, serviceConfig: { environmentVariables: env } });
const TAJNE = 'tajna-hodnota-nesmi-do-vystupu';

test('shoda: živé env = výchozí hodnoty v kódu (nebo nenastaveno, rezervované, proměnné které kód nečte) → žádný rozdíl', () => {
  const live = new Map([
    ['a', { REPORT_EMAIL_TO: ' reports@acme.test ', AGENT_DEBUG: 'false' }],
    ['b', {}],
    ['c', { APP_CONFIG_SOURCE: 'repo', FUNCTION_TARGET: 'c', JINA_PROMENNA_KTEROU_KOD_NECTE: TAJNE }],
  ]);
  assert.deepEqual(compareLiveEnv(live, DEFAULTS, APPROVED, RESERVED), []);
});

test('rozdíl: jiná hodnota než výchozí → funkce + jméno proměnné, seřazené; hodnota nikde', () => {
  const live = new Map([
    ['zeta', { AGENT_DEBUG: 'true' }],
    ['alfa', { ADMIN_URL: `https://a.b.cz/${TAJNE}`, REPORT_EMAIL_TO: 'jiny@firma.cz' }],
  ]);
  const p = compareLiveEnv(live, DEFAULTS, APPROVED, RESERVED);
  assert.deepEqual(p, [
    { fn: 'alfa', key: 'ADMIN_URL' }, { fn: 'alfa', key: 'REPORT_EMAIL_TO' }, { fn: 'zeta', key: 'AGENT_DEBUG' },
  ]);
  const text = formatProblems(p);
  assert.match(text, /alfa: ADMIN_URL/);
  assert.doesNotMatch(text, new RegExp(`${TAJNE}|jiny@firma|a@b\\.cz`));
});

test('schválené zahození (#668): libovolná živá ORCHESTRATOR_ADMIN_EMAILS u libovolné funkce není problém, jen informace; ostatní proměnné dál ano', () => {
  const live = new Map([
    ['frozenFn', { ORCHESTRATOR_ADMIN_EMAILS: `a@b.cz,${TAJNE}` }],
    ['normalFn', { ORCHESTRATOR_ADMIN_EMAILS: 'x@y.cz', REPORT_EMAIL_TO: 'jiny@firma.cz' }],
    ['cista', {}],
  ]);
  assert.deepEqual(compareLiveEnv(live, DEFAULTS, APPROVED, RESERVED), [{ fn: 'normalFn', key: 'REPORT_EMAIL_TO' }]);
  const d = approvedDrops(live, APPROVED);
  assert.deepEqual(d.map((x) => [x.key, x.count]), [['ORCHESTRATOR_ADMIN_EMAILS', 2]]);
  assert.doesNotMatch(JSON.stringify(d), new RegExp(`${TAJNE}|a@b\\.cz|x@y\\.cz`));
  assert.deepEqual(approvedDrops(new Map([['cista', {}]]), APPROVED), []);
  // zmírnění je jen pro jednu schválenou proměnnou; bez mapy (fail closed) by byla hlášena
  assert.deepEqual([...APPROVED.keys()], ['ORCHESTRATOR_ADMIN_EMAILS']);
  assert.deepEqual(compareLiveEnv(live, DEFAULTS, new Map()).map((x) => x.key).sort(), ['ORCHESTRATOR_ADMIN_EMAILS', 'ORCHESTRATOR_ADMIN_EMAILS', 'REPORT_EMAIL_TO']);
});

test('assertLiveEnvSafe: schválené zahození projde a vrátí informaci bez hodnoty', async () => {
  const getJson = async () => ({ functions: [fn('a', { ORCHESTRATOR_ADMIN_EMAILS: TAJNE }), fn('b', { ORCHESTRATOR_ADMIN_EMAILS: TAJNE })] });
  const r = await assertLiveEnvSafe(['a', 'b'], { ...TARGET, getJson, defaults: DEFAULTS, approved: APPROVED });
  assert.equal(r.checked, 2);
  assert.deepEqual(r.approved.map((x) => [x.key, x.count]), [['ORCHESTRATOR_ADMIN_EMAILS', 2]]);
  assert.doesNotMatch(JSON.stringify(r), new RegExp(TAJNE));
});

// ─── Strážný test: kdo čte ORCHESTRATOR_ADMIN_EMAILS (záludnost 24: sebetest na syntetickém vstupu) ───

/** Čtení proměnné v kódu (mimo řádkové a blokové komentáře): `[{ line, ok }]`, ok = v téže větě je fallback emailConfig.defaultRecipient. */
function scanAdminEmailsReaders(src) {
  const lines = src.split('\n');
  const out = [];
  lines.forEach((l, i) => {
    if (!/\bORCHESTRATOR_ADMIN_EMAILS\b/.test(l) || /^\s*(\/\/|\*|\/\*)/.test(l)) return;
    const stmt = lines.slice(i, i + 3).join(' ');
    out.push({ line: i + 1, ok: /\|\||\?\?/.test(stmt) && /emailConfig\.defaultRecipient/.test(stmt) });
  });
  return out;
}

test('proměnné bez výchozí hodnoty (PLAY_STORE_*, TIKTOK_ACCESS_TOKEN): jakákoli živá hodnota je rozdíl', () => {
  const p = compareLiveEnv(new Map([['f', { PLAY_STORE_PACKAGE_NAME: 'x', TIKTOK_ACCESS_TOKEN: '' }]]), DEFAULTS);
  assert.deepEqual(p.map((x) => x.key), ['PLAY_STORE_PACKAGE_NAME', 'TIKTOK_ACCESS_TOKEN']);
});

test('readLiveEnv (REST): stránkuje, vrací jen vybrané funkce; funkce, která živě není (nová), chybí v mapě', async () => {
  const urls = [];
  const getJson = async (url) => {
    urls.push(url);
    return url.includes('pageToken=T2')
      ? { functions: [fn('b', { AGENT_DEBUG: 'false' }), fn('nevybrana', { X: '1' })] }
      : { functions: [fn('a', { REPORT_EMAIL_TO: 'x' })], nextPageToken: 'T2' };
  };
  const m = await readLiveEnv(['a', 'b', 'nova'], { ...TARGET, getJson });
  assert.equal(urls.length, 2);
  assert.deepEqual([...m.keys()].sort(), ['a', 'b']);
  assert.deepEqual(m.get('b'), { AGENT_DEBUG: 'false' });
});

test('readLiveEnv: nedostupné lokality = chyba (neúplný seznam by vypadal jako „bez env“)', async () => {
  await assert.rejects(readLiveEnv(['a'], { ...TARGET, getJson: async () => ({ functions: [], unreachable: ['us-central1'] }) }), /unreachable locations/);
});

test('assertLiveEnvSafe: shoda projde; rozdíl hodí chybu bez hodnoty; chyba čtení = fail closed; prázdný seznam = nic', async () => {
  const ok = async () => ({ functions: [fn('a', { AGENT_DEBUG: 'false', STARY_KLIC: 'x' })] });
  assert.deepEqual(await assertLiveEnvSafe(['a'], { ...TARGET, getJson: ok, defaults: DEFAULTS }), { checked: 1, withEnv: 1, approved: [] });
  const bad = async () => ({ functions: [fn('a', { AGENT_DEBUG: 'true' })] });
  await assert.rejects(assertLiveEnvSafe(['a'], { ...TARGET, getJson: bad, defaults: DEFAULTS }), (e) => /a: AGENT_DEBUG/.test(e.message) && !/\btrue\b/.test(e.message));
  await assert.rejects(assertLiveEnvSafe(['a'], { ...TARGET, defaults: DEFAULTS, getJson: async () => { throw new Error('403'); } }), /could not be read.*does not start/);
  assert.deepEqual(await assertLiveEnvSafe([], { defaults: DEFAULTS }), { checked: 0, withEnv: 0, approved: [] });
});

test('KONTROLY-DROBNE-1 bod 6: mustExist — chybí-li živě ZMĚNĚNÁ/PŘESUN funkce → STOP; NOVÁ chybět smí', async () => {
  const plan = { rows: [{ name: 'a', status: 'CHANGED' }, { name: 'b', status: 'MOVED' }, { name: 'c', status: 'NEW' }, { name: 'd', status: 'SAME' }] };
  assert.deepEqual(mustExistFromPlan(plan), ['a', 'b']);
  assert.deepEqual(mustExistFromPlan(plan, ['b', 'c']), ['b']);
  const getJson = async () => ({ functions: [fn('a', {})] }); // b živě chybí, c je nová
  await assert.rejects(assertLiveEnvSafe(['a', 'b', 'c'], { ...TARGET, defaults: DEFAULTS, getJson, mustExist: mustExistFromPlan(plan) }), /1 functions .* were not found live \(b\).*does not start/);
  assert.deepEqual(await assertLiveEnvSafe(['a', 'c'], { ...TARGET, defaults: DEFAULTS, getJson, mustExist: mustExistFromPlan(plan, ['a', 'c']) }), { checked: 1, withEnv: 0, approved: [] });
});


test('bez dat projektu (defaults) je chyba, ne prázdný úspěch; neplatná data se odmítnou', async () => {
  assert.throws(() => compareLiveEnv(new Map([['a', { X: '1' }]])), /defaults must be a Map or an object/);
  assert.throws(() => normalizeDefaults({ A: 'x' }), /array of strings/);
  assert.deepEqual([...normalizeDefaults({ A: ['x'] })], [['A', ['x']]]);
  await assert.rejects(assertLiveEnvSafe(['a'], { ...TARGET, getJson: async () => ({ functions: [] }) }), /defaults must be/);
});

test('readLiveEnv: bez klienta nebo bez projektu / regionu je chyba (fail closed)', async () => {
  await assert.rejects(readLiveEnv(['a'], TARGET), /getJson was not injected/);
  await assert.rejects(readLiveEnv(['a'], { getJson: async () => ({}) }), /project id is missing/);
  await assert.rejects(readLiveEnv(['a'], { project: 'proj-test', getJson: async () => ({}) }), /region is missing/);
});
