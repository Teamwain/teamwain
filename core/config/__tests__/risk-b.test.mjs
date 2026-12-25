// T2v1 (new): riskB of files.releaseTrain — veto mode only with an explicit mode and a valid Ed25519 SPKI key, everything else is tap (fail closed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { normalizeRiskB, loadRiskB } from '#core/config/risk-b.mjs';
import { publicKeyOf } from '#core/approval/recenzent-sign.mjs';
import { FIXTURE_PROJECT, copyProject } from '#core/fixtures/project.mjs';

const PUB = publicKeyOf(generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }));
const rt = (riskB) => ({ riskB });

test('normalizeRiskB: veto jen s mode "veto" a platným klíčem; chybějící / neplatné = tap', () => {
  assert.equal(normalizeRiskB(rt({ mode: 'veto', recenzent: { publicKey: PUB } })).mode, 'veto');
  for (const bad of [undefined, null, '', 'x', `${PUB}A`, PUB.slice(1), 'MCowBQYDK2VwAyEA=', 5]) assert.equal(normalizeRiskB(rt({ mode: 'veto', recenzent: { publicKey: bad } })).mode, 'tap', String(bad));
  for (const m of [undefined, 'tap', 'VETO', true]) assert.equal(normalizeRiskB(rt({ mode: m, recenzent: { publicKey: PUB } })).mode, 'tap', String(m));
  for (const x of [undefined, null, {}, rt(null), rt([]), rt('veto')]) assert.equal(normalizeRiskB(x).mode, 'tap');
  assert.equal(normalizeRiskB(rt({ mode: 'veto' })).mode, 'tap', 'bez recenzent.publicKey');
  const keep = normalizeRiskB(rt({ requireTap: true, vetoMin: 15, mode: 'tap' }));
  assert.deepEqual([keep.requireTap, keep.vetoMin], [true, 15], 'ostatní klíče zůstanou');
});

test('loadRiskB: čte files.releaseTrain projektu; fixture = tap; po zapnutí veta s platným klíčem = veto; rozbitý soubor = tap', () => {
  assert.equal(loadRiskB(FIXTURE_PROJECT).mode, 'tap');
  const dir = copyProject();
  try {
    const file = join(dir, 'deploy', 'release-train.json');
    const cur = JSON.parse(JSON.stringify(normalizeRiskB(loadRiskB(dir))));
    writeFileSync(file, JSON.stringify({ riskB: { ...cur, mode: 'veto', recenzent: { ...cur.recenzent, publicKey: PUB } } }));
    assert.equal(loadRiskB(dir).mode, 'veto');
    writeFileSync(file, JSON.stringify({ riskB: { ...cur, mode: 'veto', recenzent: { ...cur.recenzent, publicKey: 'x' } } }));
    assert.equal(loadRiskB(dir).mode, 'tap', 'neplatný klíč');
    writeFileSync(file, '{ not json');
    assert.deepEqual(loadRiskB(dir), { mode: 'tap', requireTap: true }, 'rozbitý soubor = klepnutí vynucené (fail closed)');
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const empty = mkdtempSync(join(tmpdir(), 'rb-'));
  try { assert.deepEqual(loadRiskB(empty), { mode: 'tap', requireTap: true }, 'bez configu = klepnutí vynucené (fail closed)'); } finally { rmSync(empty, { recursive: true, force: true }); }
});
