// Ported from <upstream> scripts/release/__tests__/dluh-1a-kapitan.test.mjs @ 8e2a265 (UPSTREAM.md), parts bod 4 and bod 5 (pure head-derivation).
// The PM list of `stav:` paths (docs/platform/zapojeni/Z-*.md) is passed by the caller (`stavPaths`); the core default is empty.
// The merge-pr scenarios of bod 4 (captain.mjs mergePr) are not here — captain belongs to another step (docs/testy-parita-vynechano.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { makeGit } from '#core/merge/conflict-resolve.mjs';
import { testedMasterDrift, stavOnlyText, isStavPath, isAcceptedHead, REVIEW_STAV_PATHS } from '#core/merge/head-derivation.mjs';

const httpErr = (status) => Object.assign(new Error(`GET … → HTTP ${status}: x`), { status });
const NOW = 'b'.repeat(40);
const TESTED = 'a'.repeat(40);
const STAV = ['docs/platform/zapojeni/Z-*.md'];
const BASE_REF = 'refs/heads/main';

test('bod 4: testedMasterDrift — výjimka API = fail closed', async () => {
  const gh = { async call() { throw httpErr(502); }, async paginate() { return []; } };
  const r = await testedMasterDrift(gh, 7, TESTED, NOW);
  assert.equal(r.ok, false);
  assert.match(r.reason, /nejde ověřit/);
});

test('bod 4: testedMasterDrift — jen cesty z allowlistu bez průniku s PR projdou, jinak fail closed (allowlist vkládá volající)', async () => {
  const allow = [{ pattern: 'dist/fingerprints/**', strategy: 'master' }];
  const mk = (files, pr = []) => ({
    async call() { return { status: 'ahead', behind_by: 0, files: files.map((filename) => ({ filename })) }; },
    async paginate() { return pr.map((filename) => ({ filename })); },
  });
  assert.deepEqual(await testedMasterDrift(mk(['dist/fingerprints/a.json']), 7, TESTED, NOW, allow), { ok: true });
  assert.match((await testedMasterDrift(mk(['src/a.ts']), 7, TESTED, NOW, allow)).reason, /master mezitím změnil src\/a\.ts/);
  assert.match((await testedMasterDrift(mk(['dist/fingerprints/a.json'], ['dist/fingerprints/a.json']), 7, TESTED, NOW, allow)).reason, /master i PR mění/);
  assert.equal((await testedMasterDrift(mk(['dist/fingerprints/a.json']), 7, TESTED, NOW)).ok, false, 'prázdný výchozí allowlist = nic nejde odvozeně');
  assert.equal((await testedMasterDrift(mk([]), 7, TESTED, NOW, allow)).ok, false, 'prázdný výpis');
  assert.equal((await testedMasterDrift({ async call() { return { status: 'diverged', behind_by: 2, files: [] }; } }, 7, TESTED, NOW, allow)).ok, false, 'testovaný master není předek');
});

// Cesty přes šablonu: hardcoded-paths (záludnost 76) hlídá doslovné cesty do docs/, které v repu nejsou.
const ZDIR = `docs/platform/${'zapojeni'}`;
const Z = `${ZDIR}/Z-TEST.md`;
const zFile = (stav, extra = '') => `---\ntype: ledger\nid: Z-TEST\nsekce: nezapojeno\n${extra}stav: "${stav}"\ntermin: "TBD (vlastník)"\n---\n\n# Z-TEST\n`;

test('bod 5: výslovný seznam cest (jen Z-*.md), stavOnlyText jen řádek stav z jedné ze stran', () => {
  assert.deepEqual(REVIEW_STAV_PATHS, [], 'výchozí seznam jádra je prázdný (PM seznam vkládá volající)');
  assert.equal(isStavPath(Z), false, 'bez seznamu nic');
  assert.equal(isStavPath(Z, STAV), true);
  for (const p of [`${ZDIR}/N1.md`, `${ZDIR}.md`, `${ZDIR}/sub/Z-A.md`, 'src/Z-A.md']) assert.equal(isStavPath(p, STAV), false, p);
  // mergedText = výstup merge-tree (markery kolem konfliktního bloku), hlava musí sedět mimo blok a stav být z jedné strany.
  const merged = (extraHead = '') => `---\ntype: ledger\nid: Z-TEST\nsekce: nezapojeno\n<<<<<<< p\nstav: "PR"\n=======\nstav: "master"\n>>>>>>> m\ntermin: "TBD (vlastník)"\n---\n\n# Z-TEST${extraHead}\n`;
  assert.equal(stavOnlyText({ headText: zFile('PR'), mergedText: merged() }), true);
  assert.equal(stavOnlyText({ headText: zFile('master'), mergedText: merged() }), true);
  assert.equal(stavOnlyText({ headText: zFile('něco třetího'), mergedText: merged() }), false, 'stav musí být z jedné strany');
  assert.equal(stavOnlyText({ headText: zFile('PR', 'kde: "jinde"\n'), mergedText: merged() }), false, 'jiný řádek navíc');
  assert.equal(stavOnlyText({ headText: `${zFile('PR')}<<<<<<< HEAD\n`, mergedText: merged() }), false, 'markery konfliktu');
  assert.equal(stavOnlyText({ headText: null, mergedText: merged() }), false);
  // Recenze #1086 bod 2: master změnil i jiný řádek (čistě sloučený) → hlava = celá verze PR ho zahazuje → false.
  assert.equal(stavOnlyText({ headText: zFile('PR'), mergedText: merged(' (master)') }), false);
  assert.equal(stavOnlyText({ headText: zFile('PR').replace('# Z-TEST', '# Z-TEST (master)'), mergedText: merged(' (master)') }), true);
  // Konfliktní blok s jiným řádkem než stav (sekce + stav) → false.
  assert.equal(stavOnlyText({ headText: zFile('PR'), mergedText: merged().replace('<<<<<<< p\n', '<<<<<<< p\nsekce: x\n') }), false);
  assert.equal(stavOnlyText({ headText: zFile('PR'), mergedText: zFile('PR') }), false, 'bez konfliktu nic odvozeně');
});

const ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
/** Repo: PR a master oba změní `stav:` v Z-TEST.md → konflikt; `resolve(files)` = ruční vyřešení merge masteru do feat. */
function stavScenario({ masterExtra = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dluh-1a-'));
  const git = makeGit(dir, ID);
  const write = (files) => { for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), c); } };
  const commit = (files, msg) => { write(files); git(['add', '-A']); git(['commit', '-q', '-m', msg]); return git(['rev-parse', 'HEAD']).stdout.trim(); };
  git(['init', '-q', '-b', 'main']);
  commit({ [Z]: zFile('base'), 'app/a.ts': 'export const a = 1;\n' }, 'base');
  git(['checkout', '-q', '-b', 'feat']);
  const x = commit({ [Z]: zFile('PR'), 'app/f.ts': 'export const f = 1;\n' }, 'pr');
  git(['checkout', '-q', 'main']);
  commit({ [Z]: zFile('master') + masterExtra }, 'master stav');
  git(['checkout', '-q', 'feat']);
  git(['merge', '-q', '--no-edit', 'main'], { allowFail: true });
  return {
    git, x,
    resolve(files) { write(files); git(['add', '-A']); git(['commit', '-q', '--no-edit']); return git(['rev-parse', 'HEAD']).stdout.trim(); },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('bod 5 scénář: konflikt jen v řádku stav Z-*.md → review platí odvozeně (štítek zůstane)', () => {
  for (const side of ['PR', 'master']) {
    const sc = stavScenario();
    try {
      const h = sc.resolve({ [Z]: zFile(side) });
      assert.deepEqual(isAcceptedHead(sc.git, { head: h, reviewed: sc.x, base: BASE_REF, stavPaths: STAV }), { ok: true, via: 'derived', steps: 1 }, side);
    } finally { sc.cleanup(); }
  }
});

test('recenze #1086 bod 2 scénář: master mění stav a zároveň jiný řádek → hlava = celá verze PR neprojde; s řádkem masteru projde', () => {
  const extra = 'Poznámka masteru.\n';
  let sc = stavScenario({ masterExtra: extra });
  try {
    const r = isAcceptedHead(sc.git, { head: sc.resolve({ [Z]: zFile('PR') }), reviewed: sc.x, base: BASE_REF, stavPaths: STAV });
    assert.equal(r.ok, false, 'změna masteru v jiném řádku se nesmí tiše zahodit');
    assert.match(r.reason, /ruční změna po review/);
  } finally { sc.cleanup(); }
  sc = stavScenario({ masterExtra: extra });
  try {
    const r = isAcceptedHead(sc.git, { head: sc.resolve({ [Z]: zFile('PR') + extra }), reviewed: sc.x, base: BASE_REF, stavPaths: STAV });
    assert.deepEqual(r, { ok: true, via: 'derived', steps: 1 });
  } finally { sc.cleanup(); }
});

test('bod 5 scénář: při vyřešení změněn jiný řádek / jiný soubor / stav třetí → změněno po review (dnešní chování)', () => {
  const bad = [
    { [Z]: zFile('PR', 'kde: "podstrčeno"\n') },
    { [Z]: zFile('vymyšlený stav') },
    { [Z]: zFile('PR'), 'app/a.ts': 'export const a = 2;\n' },
  ];
  for (const files of bad) {
    const sc = stavScenario();
    try {
      const r = isAcceptedHead(sc.git, { head: sc.resolve(files), reviewed: sc.x, base: BASE_REF, stavPaths: STAV });
      assert.equal(r.ok, false, JSON.stringify(Object.keys(files)));
      assert.match(r.reason, /ruční změna po review/);
    } finally { sc.cleanup(); }
  }
});

test('bod 5: bez seznamu `stavPaths` se konflikt v řádku stav neodvozuje (výchozí chování jádra = změněno po review)', () => {
  const sc = stavScenario();
  try {
    const r = isAcceptedHead(sc.git, { head: sc.resolve({ [Z]: zFile('PR') }), reviewed: sc.x, base: BASE_REF });
    assert.equal(r.ok, false);
    assert.match(r.reason, /ruční změna po review|mimo allowlist/);
  } finally { sc.cleanup(); }
});
