// Ported from <upstream> scripts/ops/__tests__/dispatch-sign.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the tests that drive the loop: the code of the B reviewer in the tick (T2l5).
// Port change: the Routine start is the sessions adapter stub through `fireVia` (the payload `#N kod:<code>` is checked at the adapter boundary), the phase order scanner reads dispatcher.mjs / dispatcher-bot-cmd.mjs,
// the sample project's data, the owner is the fixture actor. The other tests of this upstream file are in dispatch-sign.test.mjs (T2l4).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codeBook, loadCodeState } from '../dispatch-sign.mjs';
import { opusPaths } from '../dispatch-model.mjs';
import { runTick, stavText } from '../dispatcher-tick.mjs';
import { loadSnapshot } from '../dispatcher-snapshot.mjs';
import { fireVia } from '../dispatcher-io.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { trainConfig } from '#core/fixtures/train-config.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { ACTORS, OWNER, REPO, loadDispatch, releaseLabels, repair, wq } from './work-helpers.mjs';

const cfg = { ...loadDispatch(), revize: undefined, repo: REPO };
const paths = opusPaths(cfg, wq);
const base = trainConfig();
const TRAIN = { ...base, riskB: { ...base.riskB, mode: 'tap', recenzent: { maxFiles: 60, maxPatchChars: 400000, maxReviewsPerPr: 2, maxPerDay: 20, maxAgeDays: 7, signWaitMin: 60, publicKey: '' } } };
const VETO = { ...TRAIN, riskB: { ...TRAIN.riskB, mode: 'veto' } };
const NOW = new Date('2026-11-05T10:00:00Z');
const SHA = 'a'.repeat(40);
const CODE = '0123456789abcdef0123456789abcdef';
const rand = () => Buffer.from(CODE, 'hex');
const okSecret = () => ({ ok: true, tokenMtime: 1 });
const owner = (body, at = '2026-11-05T09:00:00Z') => ({ user: { login: OWNER }, body, created_at: at, updated_at: at });
const prB = (n, over = {}) => ({ number: n, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repoFull: REPO }, headDate: '2026-11-05T08:30:00Z', comments: [owner('## REPORT pro Chat')], files: ['src/x.ts'], risk: 'B', vetoPlanOk: true, statuses: [], ...over });
const snapOf = (prs) => ({ now: NOW, repo: REPO, issues: [], closedOrMerged: new Set(), prs, recentPrs: [], captain: { readyCount: 0, lastRunAt: NOW.toISOString() } });
const tmp = (p) => join(mkdtempSync(join(tmpdir(), 'dsign-')), p);
const book = (file, over = {}) => codeBook({ file, loaded: loadCodeState(file), ready: true, now: NOW, train: VETO, ttlMin: 180, rand, daemon: null, ...over });
const tick = (o) => runTick({ entries: [], cfg, wq, now: NOW, paths, releaseLabels, repair, actors: ACTORS, readSecret: okSecret, ...o });

describe('kód v ticku: stav PŘED /fire, payload, 500 → unsent, shadow bez kódu, kód nikde jinde', () => {
  test('live (veto): stav zapsán před /fire, payload `#N kod:…`, entry/lines/stav bez kódu', async () => {
    const file = tmp('recenzent-b.json');
    const payloads = [];
    const sessions = { fire: async (a) => {
      const saved = JSON.parse(readFileSync(file, 'utf8')).records;
      assert.equal(saved.length, 1, 'záznam kódu musí být na disku před /fire');
      assert.equal(saved[0].state, 'issued');
      payloads.push(a.payload);
      return { fired: true, http: 200 };
    } };
    const t = await tick({ snap: snapOf([prB(20)]), mode: 'live', train: VETO, codes: book(file), fire: (routine, _s, n, extra) => fireVia(sessions, routine, n, extra) });
    assert.deepEqual(payloads, [`#20 kod:${CODE}`]);
    assert.equal(t.entries.at(-1).routine, 'recenzent-b');
    const out = JSON.stringify(t.entries) + t.lines.join('\n') + stavText({ mode: 'live', entries: t.entries, candidates: t.candidates, notes: t.notes, now: NOW, cap: 3 }) + readFileSync(file, 'utf8');
    assert.equal(out.includes(CODE), false, 'kód nesmí být v evidenci, řádcích, stav ani ve stavu (jen otisk)');
  });
  test('/fire 500 → záznam unsent (kód spálený, počítá se do limitu)', async () => {
    const file = tmp('s.json');
    await tick({ snap: snapOf([prB(21)]), mode: 'live', train: VETO, codes: book(file), fire: async () => ({ http: 500, vysledek: 'nezname' }) });
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).records.map((r) => r.state), ['unsent']);
  });
  test('shadow → žádný kód (stav se nezaloží, /fire se nevolá)', async () => {
    const file = tmp('s.json');
    const t = await tick({ snap: snapOf([prB(22)]), mode: 'shadow', train: VETO, codes: book(file), fire: async () => assert.fail('fire ve stínu') });
    assert.equal(t.entries.at(-1).vysledek, 'stin');
    assert.equal(existsSync(file), false);
  });
  test('POUCENI(#1008): zápis stavu selže → bez chat-ok se nespouští; s chat-ok (tap) běží bez kódu', async () => {
    const file = tmp('s.json');
    const broken = book(file, { save: () => { throw new Error('EROFS'); } });
    const none = await tick({ snap: snapOf([prB(23)]), mode: 'live', train: VETO, codes: broken, fire: async () => assert.fail('bez kódu a chat-ok nic') });
    assert.ok(none.lines.some((l) => /kód Recenzenta B nejde vydat/.test(l)));
    const seen = [];
    const chat = owner(`## RECENZE — OK\n<!-- chat-ok:${SHA} -->`, '2026-11-05T09:30:00Z');
    await tick({ snap: snapOf([prB(24, { comments: [owner('## REPORT pro Chat'), chat] })]), mode: 'live', train: TRAIN, codes: broken, fire: async (r, s, n, o) => { seen.push([n, o]); return { http: 200, vysledek: 'ceka' }; } });
    assert.deepEqual(seen, [[24, {}]]);
  });
});

/** Guard scanner (the source as text): the phase order in main and no signing in the bot. Returns the violations. Port: the bot half is dispatcher-bot-cmd.mjs, the signing step stays in dispatcher.mjs. */
export function phaseProblems(src, botSrc, notifySrc) {
  const bad = [];
  const iMain = src.indexOf('export async function main(');
  const iStep = src.indexOf('export async function signStep(');
  if (iMain < 0 || iStep < 0 || botSrc === undefined) return ['chybí main / signStep / bot'];
  const main = src.slice(iMain, iStep);
  const [a, b, c] = ['loadSnapshot(', 'signStep(', 'runTick({'].map((x) => main.indexOf(x));
  if (!(a >= 0 && a < b && b < c)) bad.push('main: pořadí není snímek → signStep → runTick');
  for (const n of ['signStep', 'tickSign', 'signPhase', 'codeBook']) if (botSrc.includes(n)) bad.push(`bot volá ${n}`);
  if (/recenzent-signer|signPhase|dispatch-sign/.test(notifySrc)) bad.push('notify-channel.mjs sahá na podpis');
  return bad;
}

describe('fáze ticku a strážné testy', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  test('pořadí v main: snímek → signStep (podpis) → runTick; signPhase volá jen tick, nikdy bot (recenze #1014 bod 3)', () => assert.deepEqual(phaseProblems(read('dispatcher.mjs'), read('dispatcher-bot-cmd.mjs'), read('notify-channel.mjs')), []));
  test('sebetest skeneru (syntetický vstup, záludnost 24)', () => {
    const good = 'export async function main( loadSnapshot( signStep( runTick({ }\nexport async function signStep( tickSign }';
    assert.deepEqual(phaseProblems(good, 'botVeto', ''), []);
    assert.ok(phaseProblems(good.replace('signStep( runTick({', 'runTick({ signStep('), '', '').length > 0, 'prohozené pořadí');
    assert.ok(phaseProblems(good, 'signPhase', '').some((m) => m.includes('bot volá')), 'podpis v botu');
    assert.ok(phaseProblems(good, '', "import './recenzent-signer.mjs'").length > 0);
    assert.ok(phaseProblems('', undefined, '').length > 0);
  });
  test('loadSnapshot nevolá zápis (jen GET přes readOnlyGh) a u B spočítá vetoPlanOk', async () => {
    // T2z: at the level of the upstream test - an endpoint file of the project (content scope `src/**` + a callable in the head content) is risk B,
    // outside the tap paths and inside the veto paths of the sample project, so the veto plan is true and the risk has reasons.
    const methods = [];
    const pulls = [{ number: 10, draft: true, title: 'T', body: 'Refs #1', labels: [], head: { sha: SHA, repo: { full_name: REPO } }, base: { sha: 'b'.repeat(40) } }];
    const gh = {
      repo: REPO,
      paginate: async (p) => (p.startsWith('/pulls?state=open') ? pulls : p === '/pulls/10/files' ? [{ filename: 'src/svc/x.ts' }] : []),
      call: async (m, p) => { methods.push(m); if (p.endsWith('/status')) return { statuses: [] }; if (p.startsWith('/commits/')) return { sha: SHA, commit: { committer: { date: '2026-11-05T08:00:00Z' } }, parents: [] }; return []; },
      raw: async (m, p) => { methods.push(m); return p.includes(`ref=${SHA}`) ? { status: 200, ok: true, data: { encoding: 'base64', content: Buffer.from('export const f = onCall(async () => 1);\n').toString('base64') } } : { status: 404, ok: false }; },
    };
    const config = { project: { repo: REPO, defaultBranch: 'main' }, files: {} };
    const s = await loadSnapshot(gh, { cfg, wq, train: { ...base, riskB: { ...base.riskB, workflowTapFiles: [] } }, riskCfg: loadRisk(FIXTURE_PROJECT), runtimeSa: JSON.parse(readFileSync(join(FIXTURE_PROJECT, 'deploy/service-accounts.json'), 'utf8')), repair, releaseLabels, config, root: FIXTURE_PROJECT, defaultBranch: 'main', actors: ACTORS, now: NOW });
    assert.deepEqual([...new Set(methods)], ['GET']);
    assert.equal(s.prs[0].risk, 'B');
    assert.equal(s.prs[0].vetoPlanOk, true, 'an endpoint in the veto paths outside the tap paths = the veto plan is yes');
    assert.ok(s.prs[0].riskReasons.length > 0);
  });
});
