// T2v3 (new, no upstream counterpart): the port-level guarantees of the Recenzent B side — one-time code, SHA / PR binding, injected notify, key file rights,
// trust.actors / defaultBranch / needsHumanLabel / timeZone generalisation, no key material in the repo. The key is generated at run time into a tmp dir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { publicKeyOf, RECENZENT_CONTEXT } from '#core/approval/recenzent-sign.mjs';
import { FAIL, codeMarker, isActor, issueCode, matchVerdict, nbFor, quiet } from '#core/approval/recenzent-code.mjs';
import { readOnlyGh, readSigningKey, signPhase, statusWriter } from '#core/approval/recenzent-signer.mjs';
import { pragueNow } from '#core/train/window.mjs';
import { pathCovered } from '#core/train/touches-scope.mjs';
import { cfg as FIXTURE_CFG, runtimeSa, riskConfig, OWNER } from './helpers.mjs';

const REPO = 'acme/demo';
const SHA = 'a'.repeat(40);
const OTHER = 'c'.repeat(40);
const BASE = 'b'.repeat(40);
const T0 = new Date('2026-11-06T10:00:00Z');
const NOW = new Date(T0.getTime() + 10 * 60_000);
const PEM = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' });
const KEY = { pem: PEM, publicKey: publicKeyOf(PEM) };
const rand = () => Buffer.from('0123456789abcdef0123456789abcdef', 'hex');
const iso = (min) => new Date(T0.getTime() + min * 60_000).toISOString();
const CFG = {
  ...FIXTURE_CFG,
  windows: { ...FIXTURE_CFG.windows, captainHourly: { from: '00:30', to: '23:30', everyMin: 60 } }, morning: { captain: '06:30' },
  riskB: { ...FIXTURE_CFG.riskB, mode: 'veto', vetoMin: 50, vetoNight: undefined, recenzent: { maxFiles: 60, maxPatchChars: 400000, maxReviewsPerPr: 2, maxPerDay: 20, publicKey: '' } },
};
const PORT = { actors: [OWNER], defaultBranch: 'main', needsHumanLabel: 'needs-human' };
const verdict = (code, over = {}) => ({ user: { login: OWNER }, created_at: iso(5), updated_at: iso(5), body: `## RECENZE — schváleno (B)\n<!-- recenzent:${SHA} -->\n${codeMarker(SHA, code)}`, ...over });

function world({ comments, pulls = {}, files } = {}) {
  const events = [];
  const statuses = {};
  const { code, record } = issueCode({ pr: 42, sha: SHA, now: T0, ttlMin: 120, rand });
  const pull = { number: 42, state: 'open', title: 'T', labels: [], head: { sha: SHA, repo: { full_name: REPO } }, base: { sha: BASE, ref: 'main', repo: { full_name: REPO } }, ...pulls };
  const fail = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
  const gh = {
    repo: REPO,
    async call(method, path, body) {
      const m = path.match(/^\/statuses\/([0-9a-f]{40})$/);
      if (method === 'POST' && m) { events.push({ post: m[1], ...body }); (statuses[m[1]] ??= []).push(body); return body; }
      if (method === 'GET' && path === '/pulls/42') return structuredClone(pull);
      throw fail(418);
    },
    async raw(method, path) {
      const m = path.match(/^\/contents\/(.+)\?ref=([0-9a-f]{40})$/);
      return m ? { status: 200, ok: true, data: { encoding: 'base64', content: Buffer.from('export const f = onCall(() => 1);').toString('base64') } } : { status: 404, ok: false, data: null };
    },
    async paginate(path) {
      if (path === '/pulls/42/files') return structuredClone(files ?? [{ filename: 'api/x.ts', status: 'modified', patch: '@@ -1,1 +1,2 @@\n const a = 1;\n+const b = 2;' }]);
      if (path === '/issues/42/comments') return structuredClone(comments?.(code) ?? [verdict(code)]);
      if (path === `/commits/${SHA}/statuses`) return structuredClone(statuses[SHA] ?? []);
      throw fail(418);
    },
  };
  return { gh, events, statuses, code, record };
}
async function run(w, { state, send = async () => true, now = NOW, cfg = CFG, ...over } = {}) {
  const sent = [];
  const out = await signPhase({ gh: readOnlyGh(w.gh), writer: statusWriter(w.gh), state: state ?? { records: [w.record] }, cfg, runtimeSa, riskCfg: riskConfig, keyInfo: KEY, now, live: true, ...PORT, ...over, send: async (t) => { sent.push(t); return send(t); }, saveState: () => {} });
  return { ...out, sent };
}
const failures = (w) => w.events.filter((e) => e.post && e.state === 'failure').map((e) => e.description);
const signed = (w) => w.events.filter((e) => e.post && e.state === 'success').length;

test('port: kód použitý podruhé = ne (spotřebovaný / podepsaný záznam už nic nespustí, ani s novým platným verdiktem)', async () => {
  const w = world();
  const first = await run(w);
  assert.equal(first.state.records[0].state, 'signed');
  assert.equal(signed(w), 1);
  const before = w.events.length;
  const again = await run(w, { state: first.state });
  assert.equal(w.events.length, before, 'žádný status ani zpráva podruhé');
  assert.equal(again.sent.length, 0);
  // consumed-then-crashed record: never reused, always a failure
  const crashed = await run(world(), { state: { records: [{ ...world().record, state: 'consumed' }] } });
  assert.equal(crashed.state.records[0].reason, 'chyba');
});

test('port: verdikt s jinou SHA / jiného PR = ne (podpis jen pro hlavu a PR záznamu)', async () => {
  const otherSha = world({ comments: (c) => [verdict(c, { body: `## RECENZE — schváleno (B)\n<!-- recenzent:${SHA} -->\n${codeMarker(OTHER, c)}` })] });
  await run(otherSha);
  assert.deepEqual(failures(otherSha), ['Recenzent B ✗ sha-verdiktu']);
  assert.equal(signed(otherSha), 0);
  const noRecenzentMark = world({ comments: (c) => [verdict(c, { body: `## RECENZE — schváleno (B)\n${codeMarker(SHA, c)}` })] });
  await run(noRecenzentMark);
  assert.deepEqual(failures(noRecenzentMark), ['Recenzent B ✗ sha-verdiktu']);
  // the verdict lives in another PR: the record's PR has no comment with the code → waits, nothing signed or consumed
  const elsewhere = world({ comments: () => [] });
  const r = await run(elsewhere);
  assert.equal(signed(elsewhere), 0);
  assert.equal(r.state.records[0].state, 'issued');
  // the PR head moved after the code was issued
  const moved = world({ pulls: { head: { sha: OTHER, repo: { full_name: REPO } } } });
  await run(moved);
  assert.deepEqual(failures(moved), ['Recenzent B ✗ hlava']);
});

test('port: send vyhodí → žádný podpis; příště znovu, po vypršení failure s důvodem z výčtu FAIL', async () => {
  const w = world();
  const r = await run(w, { send: async () => { throw new Error('síť'); } });
  assert.equal(signed(w), 0);
  assert.equal(r.state.records[0].state, 'consumed-unsent');
  const late = await run(w, { state: r.state, now: new Date(T0.getTime() + 121 * 60_000), send: async () => { throw new Error('síť'); } });
  assert.equal(signed(w), 0);
  const [d] = failures(w);
  assert.equal(d, 'Recenzent B ✗ neodeslano');
  assert.ok(Object.hasOwn(FAIL, late.state.records[0].reason));
  assert.ok(!JSON.stringify([late.lines, w.events]).includes('síť'), 'text výjimky se nevypisuje');
});

test('port: send není funkce / vrací něco jiného než true = nepodepsat (fail closed)', async () => {
  for (const send of [undefined, async () => 'ok', async () => 1, async () => undefined]) {
    const w = world();
    await signPhase({ gh: readOnlyGh(w.gh), writer: statusWriter(w.gh), state: { records: [w.record] }, cfg: CFG, runtimeSa, riskCfg: riskConfig, keyInfo: KEY, now: NOW, live: true, ...PORT, send, saveState: () => {} });
    assert.equal(signed(w), 0, String(send));
  }
});

test('port: prázdné trust.actors → verdikt nikoho neuzná (autor), signPhase nic nepodepíše', async () => {
  for (const actors of [[], undefined, 'acme-owner']) {
    const w = world();
    await run(w, { actors });
    assert.equal(signed(w), 0, JSON.stringify(actors));
    assert.deepEqual(failures(w), ['Recenzent B ✗ autor']);
  }
  assert.equal(isActor('x', []), false);
  assert.equal(isActor('', ['']), false);
  assert.equal(matchVerdict([verdict('0'.repeat(32))], { codeHash: '0'.repeat(64), sha: SHA, issuedAt: iso(0), expiresAt: iso(60) }, { now: NOW }).reason, 'ceka', 'bez owner / actors se komentář s cizím kódem ani nepočítá');
  const { code, record } = issueCode({ pr: 1, sha: SHA, now: T0, ttlMin: 60, rand });
  assert.equal(matchVerdict([verdict(code)], record, { now: NOW }).reason, 'autor', 'bez owner / actors = nikdo');
  assert.equal(matchVerdict([verdict(code)], record, { actors: [OWNER], now: NOW }).ok, true);
});

test('port: defaultBranch / needsHumanLabel z parametru; chybí nebo je neplatný = pr-stav; štítek needs-human = stitek', async () => {
  // Port fix (review PR #68): missing / invalid branch config = set-up error → nothing written, no code burnt (upstream throws at load).
  for (const over of [{ defaultBranch: undefined }, { defaultBranch: '' }, { defaultBranch: 'a..b' }, { needsHumanLabel: undefined }, { needsHumanLabel: '' }]) {
    const w = world();
    const r = await run(w, over);
    assert.deepEqual(failures(w), [], JSON.stringify(over));
    assert.equal(signed(w), 0);
    assert.ok((r?.lines ?? []).some((l) => /nic se nepodepisuje/.test(l)), JSON.stringify(over));
  }
  // valid config, but the PR targets another branch = PR state
  const w = world();
  await run(w, { defaultBranch: 'master' });
  assert.deepEqual(failures(w), ['Recenzent B ✗ pr-stav']);
  assert.equal(signed(w), 0);
  const labelled = world({ pulls: { labels: [{ name: 'needs-human' }] } });
  await run(labelled);
  assert.deepEqual(failures(labelled), ['Recenzent B ✗ stitek']);
  const custom = world({ pulls: { base: { sha: BASE, ref: 'release/1', repo: { full_name: REPO } } } });
  await run(custom, { defaultBranch: 'release/1' });
  assert.equal(signed(custom), 1, 'větev se bere z parametru, ne natvrdo');
});

test('port: klíč s právy 0644, symlink, cizí vlastník nebo ne-Ed25519 = výjimka bez obsahu (skutečný souborový systém v tmp)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-key-'));
  const file = join(dir, 'k.pem');
  writeFileSync(file, PEM, { mode: 0o600 });
  chmodSync(file, 0o600);
  assert.equal(readSigningKey(file).publicKey, KEY.publicKey, 'sebetest: 0600 vlastník');
  chmodSync(file, 0o644);
  assert.throws(() => readSigningKey(file), (e) => /režim 644/.test(e.message) && !e.message.includes('PRIVATE'));
  chmodSync(file, 0o600);
  const link = join(dir, 'link.pem');
  symlinkSync(file, link);
  assert.throws(() => readSigningKey(link), /symlink/);
  assert.throws(() => readSigningKey(file, { uid: process.getuid() + 1 }), /nepatří/);
  assert.throws(() => readSigningKey(file, { proc: {} }), /vlastníka/);
  const rsa = join(dir, 'rsa.pem');
  writeFileSync(rsa, generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  assert.throws(() => readSigningKey(rsa), (e) => !e.message.includes('PRIVATE'));
  assert.throws(() => readSigningKey(file, { mode: 0o644 }), /nepovolený/);
  assert.throws(() => readSigningKey(file, { fs: { statSync, readFileSync } }), /symlink/, 'bez lstatSync se kontrola symlinku nikdy tiše nepřeskočí');
});

test('port: časové pásmo z parametru; výchozí Praha jako upstream', () => {
  const t = Math.floor(Date.parse('2026-11-06T21:30:00Z') / 1000); // 22:30 Praha, 21:30 UTC
  assert.equal(quiet(new Date(t * 1000)), true);
  assert.equal(quiet(new Date(t * 1000), 'UTC'), false);
  const lead = 50 * 60 + 120;
  assert.equal(nbFor(t, { vetoMin: 50, timeZone: 'UTC' }), t + lead);
  assert.equal(nbFor(t, { vetoMin: 50 }), Math.floor(Date.parse('2026-11-07T06:00:00Z') / 1000) + lead);
  assert.equal(pragueNow(new Date(t * 1000)).hhmm, '22:30');
  assert.equal(pragueNow(new Date(t * 1000), 'UTC').hhmm, '21:30');
});

test('port: pathCovered 1:1 — soubor, složka, glob; glob `**/x.json` nepokrývá `site/a.ts`', () => {
  assert.equal(pathCovered('a/b.mjs', ['a']), true);
  assert.equal(pathCovered('a/b.mjs', ['a/b.mjs']), true);
  assert.equal(pathCovered('a/b.mjs', ['a/*.mjs']), true);
  assert.equal(pathCovered('site/a.ts', ['**/x.json']), false);
  assert.equal(pathCovered('x.json', []), false);
});

test('port: statusWriter / signPhase nikdy nezapíše mimo kontexty Recenzenta a klíč ani kód neunikne do výstupu', async () => {
  const w = world();
  const r = await run(w);
  const all = JSON.stringify([r.lines, r.sent, w.events, r.state]);
  assert.ok(!all.includes(w.code) && !all.includes('PRIVATE' + ' KEY'));
  assert.ok(w.events.filter((e) => e.post).every((e) => e.context === RECENZENT_CONTEXT));
});

test('port: v repu (bez kopie PM, T9b) není soukromý klíč ani jednorázový kód', () => {
  const KEY_MARK = new RegExp(['BEGIN', '(?:[A-Z]+ )?PRIVATE', 'KEY'].join(' '));
  const roots = ['core', 'adapters', 'docs', 'examples', 'scripts', 'schemas'];
  const hits = [];
  const SYNTHETIC = new Set(['adapters/deploy-firebase/__tests__/redact.test.mjs']); // a synthetic redaction sample, not key material
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      if (name === 'node_modules' || name === '.git') continue;
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(mjs|json|md|ya?ml)$/.test(name) && !SYNTHETIC.has(p) && KEY_MARK.test(readFileSync(p, 'utf8'))) hits.push(p);
    }
  };
  for (const r of roots) walk(r);
  assert.deepEqual(hits, []);
  // the decision record is left out of the public snapshot (scripts/release/publish-exclude.txt)
  if (existsSync('docs/rozhodnuti/T2v3-recenzent.md')) assert.ok(!/recenzent-b-kod:[0-9a-f]{40}:[0-9a-f]{32}/.test(readFileSync('docs/rozhodnuti/T2v3-recenzent.md', 'utf8')), 'žádný reálný kód v rozhodnutí');
});

// Port fix (review PR #68): the library `run` of chat-ok validates head / PR number itself (upstream does it in the CLI parseArgs).
test('port: chat-ok run — prázdná / krátká / nehex hlava a nečíselné PR = nic se nezapisuje', async () => {
  const { run: chatOk } = await import('#core/approval/chat-ok.mjs');
  const calls = [];
  const gh = { call: async (m, p) => { calls.push(`${m} ${p}`); return { state: 'open', draft: true, head: { sha: 'a'.repeat(40), repo: { full_name: 'o/r' } }, base: { repo: { full_name: 'o/r' } }, user: { login: 'x' }, labels: [] }; } };
  const opts = { repo: 'o/r', ignore: [], actors: ['x'], write: () => {} };
  for (const bad of [{ n: 5, head: '' }, { n: 5, head: 'a' }, { n: 5, head: 'zzzzzzz' }, { n: '5/../../x', head: 'aaaaaaa' }, { n: 0, head: 'aaaaaaa' }, { n: 5 }]) {
    assert.equal(await chatOk(gh, bad, opts), 1, JSON.stringify(bad));
  }
  assert.deepEqual(calls, [], 'žádné volání API při neplatném vstupu');
});
