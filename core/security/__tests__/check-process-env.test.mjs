// Port of <upstream> scripts/lib/__tests__/check-process-env.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - ENV-1 (MK1-D, #574) (T4d).
// Synthetic project in a temp dir: positive (allowed) and negative (forbidden) cases. Differences: the lists are the project DATA (files.publicEndpoints > processEnv),
// not constants of the script; the last upstream test (the real PM repo) is replaced by data-validation tests; folder names are neutral.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkProcessEnv, findEnvReads, main, scrub } from '../check-process-env.mjs';
import { loadProcessEnvData } from '../process-env-data.mjs';

const BIN = fileURLToPath(new URL('../bin/check-process-env.mjs', import.meta.url));
const PLATFORM = ['FUNCTIONS_EMULATOR', 'GCLOUD_PROJECT', 'K_SERVICE', 'NODE_ENV'];
const DATA = {
  secretAllowlist: [],
  processEnv: {
    sourceDirs: ['app/src'], sourceDirGlobs: ['mods/*/src', 'pkgs/*/src'], skipDirs: ['__tests__', 'node_modules', 'frozen'], platformEnv: PLATFORM,
    exceptions: [{ name: 'AGENT_DEBUG', reason: 'debug output of the agents; off without the variable' }],
    dynamicFiles: [{ file: 'pkgs/core/src/router.ts', reason: 'router: the secret name comes from the configuration' }],
  },
};

let root;
const w = (rel, text) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
const setData = (processEnv = DATA.processEnv, extra = {}) => w('deploy/public-endpoints.json', JSON.stringify({ ...DATA, processEnv, ...extra }));
const errorsOf = () => checkProcessEnv({ root }).errors;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'procenv-'));
  w('teamwain.config.json', JSON.stringify({
    schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC' }, trust: { actors: ['a'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' },
    files: { publicEndpoints: 'deploy/public-endpoints.json', functionsRegistry: 'deploy/fn-registry.json' },
  }));
  setData();
  w('app/src/secrets.ts', "import { defineSecret } from 'x/params';\nexport const MY_SECRET = defineSecret('MY_SECRET');\n");
  w('deploy/fn-registry.json', JSON.stringify({ functions: [{ name: 'f', secrets: ['REG_SECRET'], secretsReachable: ['REACH_SECRET'] }] }));
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

// parity: povoleno: defineSecret, secret z evidence, secretsReachable, proměnné Firebase, výjimka s důvodem
test('allowed: defineSecret, a secret of the registry, secretsReachable, platform variables, an exception with a reason', () => {
  w('app/src/a.ts', [
    'const a = process.env.MY_SECRET;',
    "const b = process.env['REG_SECRET'];",
    'const c = process.env.REACH_SECRET;',
    ...PLATFORM.map((n) => `const f_${n} = process.env.${n};`),
    'const d = process.env.AGENT_DEBUG === "true";',
  ].join('\n'));
  const r = checkProcessEnv({ root });
  assert.deepEqual(r.errors, []);
  assert.deepEqual([...r.usedExceptions], ['AGENT_DEBUG']);
});

// parity: zakázáno: nové čtení mimo seznam (tečka i hranatá závorka) — hlásí soubor:řádek a jméno, ne hodnotu
test('forbidden: a new read outside the lists (dot and bracket) - reports file:line and the name, never the value', () => {
  w('app/src/a.ts', "const x = 1;\nconst a = process.env.NOVA_PROMENNA ?? 'tajna-hodnota';\nconst b = process.env['DALSI_NOVA'];\n");
  const e = errorsOf();
  assert.equal(e.length, 2);
  assert.match(e[0], /^app\/src\/a\.ts:2: process\.env\.NOVA_PROMENNA/);
  assert.match(e[1], /^app\/src\/a\.ts:3: process\.env\.DALSI_NOVA/);
  assert.doesNotMatch(e.join('\n'), /tajna-hodnota/);
});

// parity: zakázáno: destrukturování a celý objekt process.env (obejití přes jiný zápis)
test('forbidden: destructuring and the whole process.env object (a bypass through another notation)', () => {
  w('app/src/a.ts', 'const { MY_SECRET, NOVA_A, NOVA_B: alias = 1 } = process.env;\nconst copy = { ...process.env };\nexport const keys = Object.keys(process.env);\n');
  const e = errorsOf();
  assert.equal(e.filter((x) => /NOVA_A|NOVA_B/.test(x)).length, 2);
  assert.equal(e.filter((x) => /celý objekt/.test(x)).length, 2);
  assert.ok(!e.some((x) => /MY_SECRET/.test(x)));
});

// parity: zakázáno: čtení ve výrazu šablony ${process.env.X}
test('forbidden: a read in a template expression ${process.env.X}', () => {
  w('app/src/a.ts', 'const url = `https://${process.env.NOVA_HOST}/x/${MY.y}`;\n');
  assert.match(errorsOf().join('\n'), /process\.env\.NOVA_HOST/);
});

// parity: zakázáno: dynamické process.env[výraz] mimo DYNAMIC_FILES; povoleno v souboru z DYNAMIC_FILES
test('forbidden: dynamic process.env[expr] outside dynamicFiles; allowed in a file listed there', () => {
  w('app/src/a.ts', 'const v = process.env[name];\n');
  assert.match(errorsOf().join('\n'), /dynamické čtení.*dynamicFiles/);
  w('pkgs/core/src/router.ts', 'const v = process.env[name];\n');
  const e = errorsOf();
  assert.equal(e.length, 1);
  assert.ok(!e[0].startsWith('pkgs/core/src/router.ts'));
});

// parity: nepočítá se: komentáře, texty řetězců, chybová hláška „in process.env“
test('not counted: comments, string texts, the error message "in process.env"', () => {
  w('app/src/a.ts', [
    '// const a = process.env.NOVA_V_KOMENTARI;',
    '/* process.env.NOVA_V_BLOKU\n   process.env.DALSI */',
    "throw new Error('NOVA not available in process.env');",
    "const s = 'process.env.NOVA_V_RETEZCI';",
    'const t = `process.env.NOVA_V_SABLONE`;',
  ].join('\n'));
  assert.deepEqual(errorsOf(), []);
});

// parity: nekontrolují se: testy, __tests__, frozen/
test('not checked: tests, __tests__, the skipped folders (frozen/)', () => {
  const bad = 'const a = process.env.NOVA_PROMENNA;\n';
  w('app/src/a.test.ts', bad);
  w('app/src/__tests__/b.ts', bad);
  w('app/src/frozen/c.ts', bad);
  w('mods/mail/src/e.spec.ts', bad);
  w('mods/mail/src/ok.ts', 'export const ok = 1;\n');
  assert.deepEqual(errorsOf(), []);
});

test('skipDirs of the data decide: without `frozen` in the list the folder IS checked (the default is the stricter side)', () => {
  w('app/src/frozen/c.ts', 'const a = process.env.NOVA_PROMENNA;\n');
  setData({ ...DATA.processEnv, skipDirs: undefined });
  assert.equal(errorsOf().length, 1);
});

// parity: kontroluje se i lib/ a vendor/ uvnitř src (review Chatu: dřív se přeskakovaly kdekoli)
test('lib/ and vendor/ inside src ARE checked (review of Chat: they used to be skipped anywhere)', () => {
  const bad = 'const a = process.env.NOVA_PROMENNA;\n';
  w('app/src/x/lib/y.ts', bad);
  w('app/src/x/vendor/z.ts', bad);
  w('mods/mail/src/lib/q.ts', bad);
  const e = errorsOf();
  assert.equal(e.length, 3);
  assert.ok(e.some((x) => x.startsWith('app/src/x/lib/y.ts:1')));
});

// parity: zakázáno: process["env"], import { env } z node:process, require("process").env, const { env } = process
test('forbidden: process["env"], import { env } from node:process, require("process").env, const { env } = process', () => {
  const cases = {
    'a.ts': 'const a = process["env"].NOVA_A;\n',
    'b.ts': "import { env } from 'node:process';\nconst b = env.NOVA_B;\n",
    'c.ts': "import { env as e } from \"process\";\n",
    'd.ts': "const c = require('process').env.NOVA_D;\n",
    'e.ts': 'const { env } = process;\n',
    'f.ts': "import * as proc from 'node:process';\n",
    'g.ts': "const g = process['env']['NOVA_G'];\n",
  };
  for (const [f, text] of Object.entries(cases)) w(`app/src/${f}`, text);
  const e = errorsOf();
  for (const f of Object.keys(cases)) assert.ok(e.some((x) => x.startsWith(`app/src/${f}:`)), `${f} not caught:\n${e.join('\n')}`);
  assert.match(e.join('\n'), /process\.env\.NOVA_A/);
});

// parity: bypass v komentáři a v textu se nepočítá
test('a bypass in a comment and in a text is not counted', () => {
  w('app/src/a.ts', "// import { env } from 'node:process';\nconst s = \"import { env } from 'node:process'\";\n/* const { env } = process; */\n");
  assert.deepEqual(errorsOf(), []);
});

// parity: zakázáno: Firebase params defineString/defineBoolean (dotenv je nenastaví)
test('forbidden: platform params defineString / defineBoolean (dotenv does not set them)', () => {
  w('app/src/a.ts', "const p = defineString('NOVY_PARAM', { default: 'x' });\nconst q = defineBoolean(\"NOVY_FLAG\");\n");
  const e = errorsOf();
  assert.equal(e.length, 2);
  assert.match(e[0], /param platformy NOVY_PARAM/);
  assert.match(e[1], /param platformy NOVY_FLAG/);
});

test('all configured roots are checked: a fixed dir and both globs', () => {
  for (const f of ['app/src/a.ts', 'mods/mail/src/b.ts', 'pkgs/core/src/c.ts']) w(f, 'const a = process.env.NOVA_PROMENNA;\n');
  assert.equal(errorsOf().length, 3);
});

// parity: findEnvReads: řádky sedí i za víceřádkovým komentářem; scrub zachová délku
test('findEnvReads: lines match after a multi-line comment; scrub keeps the length', () => {
  const src = '/* a\n b */\nconst x = process.env.A;\n';
  assert.equal(scrub(src).length, src.length);
  assert.deepEqual(findEnvReads(src), [{ line: 3, name: 'A', kind: 'named' }]);
});

// parity: CLI: exit 1 s výpisem při novém čtení, exit 0 když je čisto; prázdné repo není „čisto“
test('CLI: exit 1 with a printout on a new read, exit 0 when clean; an empty project is NOT "clean"', () => {
  const run = () => spawnSync(process.execPath, [BIN, `--root=${root}`], { encoding: 'utf8' });
  w('app/src/a.ts', 'export const a = 1;\n');
  assert.equal(run().status, 0);
  w('app/src/a.ts', 'const a = process.env.NOVA_PROMENNA;\n');
  const bad = run();
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /a\.ts:1: process\.env\.NOVA_PROMENNA/);
  rmSync(join(root, 'app'), { recursive: true, force: true });
  const empty = run();
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /ANI JEDEN zdrojový soubor/);
});

test('tool errors (exit 2, never clean): no data, no processEnv, a bad shape, an exception without a reason, a symlinked data file, an unknown argument', () => {
  const run = (args = [`--root=${root}`]) => { const errs = []; return { code: main(args, { log: () => {}, err: (l) => errs.push(l) }), errs: errs.join('\n') }; };
  w('app/src/a.ts', 'export const a = 1;\n');
  assert.equal(run().code, 0);
  assert.equal(run(['--nonsense']).code, 2);
  setData(undefined, { processEnv: undefined });
  assert.match(run().errs, /"processEnv" object is missing/);
  for (const bad of [{ ...DATA.processEnv, exceptions: [{ name: 'X', reason: 'short' }] }, { ...DATA.processEnv, sourceDirs: ['../x'] }, { ...DATA.processEnv, sourceDirs: [], sourceDirGlobs: [] }, { ...DATA.processEnv, platformEnv: ['bad name'] }]) {
    setData(bad);
    assert.equal(run().code, 2, JSON.stringify(bad).slice(0, 80));
  }
  setData();
  rmSync(join(root, 'deploy/public-endpoints.json'));
  writeFileSync(join(root, 'real.json'), JSON.stringify(DATA));
  symlinkSync(join(root, 'real.json'), join(root, 'deploy/public-endpoints.json'));
  assert.equal(run().code, 2, 'a symlinked data file is refused (loadProjectFile)');
  assert.throws(() => loadProcessEnvData(root));
});

// KONTROLY-DROBNE-1 (#643) point 7: bypass through `process?.env`, a renamed process module and an alias of the global.
// parity: zakázáno: process?.env.X, import proc from "process", const p = require("process"), const p = process
test('forbidden: process?.env.X, import proc from "process", const p = require("process"), const p = process', () => {
  const cases = {
    optional: 'const a = process?.env.NOVA_A;\nconst b = process?.env?.NOVA_B;\n',
    importDefault: "import proc from 'node:process';\nconst a = proc.env.NOVA_C;\n",
    requireAlias: "const p = require(\"process\");\nconst a = p.env.NOVA_D;\n",
    optionalAlias: "import proc from 'process';\nconst a = proc?.env.NOVA_E;\n",
    globalAlias: 'const p = process;\nconst a = p.env.NOVA_F;\n',
  };
  const expected = { optional: ['NOVA_A', 'NOVA_B'], importDefault: ['NOVA_C'], requireAlias: ['NOVA_D'], optionalAlias: ['NOVA_E'], globalAlias: ['NOVA_F'] };
  for (const [k, src] of Object.entries(cases)) {
    assert.deepEqual(findEnvReads(src).filter((r) => r.kind === 'named').map((r) => r.name), expected[k], k);
    w('app/src/a.ts', src);
    assert.equal(errorsOf().length, expected[k].length, k);
  }
});

// parity: povoleno: alias v komentáři a v řetězci, cizí vlastnost `x.proc.env`, čtení povolené proměnné přes alias
test('allowed: an alias in a comment and in a string, a foreign property `x.proc.env`, a read of an allowed variable through an alias', () => {
  assert.deepEqual(findEnvReads("// import proc from 'process'; proc.env.NOVA\nconst s = \"p.env.NOVA\";\n"), []);
  assert.deepEqual(findEnvReads("import proc from 'process';\nconst a = other.proc.env.X;\nproc.exit(1);\n"), []);
  w('app/src/a.ts', "import proc from 'node:process';\nconst a = proc.env.MY_SECRET;\nconst b = process?.env.AGENT_DEBUG;\n");
  assert.deepEqual(errorsOf(), []);
});
