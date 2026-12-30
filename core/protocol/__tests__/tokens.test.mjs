// Tests of the protocol token registry (T7b, issue #191): emit/accepts, parity of `cs` with today's literals, en read paths, and the "no token literal outside the registry" scan.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { TOKENS, TOKEN_IDS, accepts, emit, includesWord, markPattern, startsWithMark, stateLabel, stateLabelsFor } from '../tokens.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { reviewsForHead, chatOksForHead } from '../../dispatch/head-facts.mjs';
import { labelComments, labelCommentBody, dropCommentBody, canaryLabelCommentBody, labelWriter } from '../../dispatch/dispatch-label.mjs';
import { reviewKind } from '../../dispatch/bin/hlidka-fakta.mjs';
import { outcomeFromSnapshot } from '../../dispatch/dispatch-ledger.mjs';
import { stopMark, stopMarks } from '../../dispatch/owner-names.mjs';
import { canaryBody } from '../../dispatch/canary.mjs';
import { detectFlow } from '../../dispatch/flow-watch.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');

// Today's literals (cs) — what the factory wrote before the registry existed. `emit(id, 'cs')` must stay character for character the same.
const CS = {
  'label.navrh': 'prompt:navrh', 'label.pripraveno': 'prompt:pripraveno', 'label.veFronte': 'prompt:ve-fronte', 'label.bezi': 'prompt:bezi', 'label.review': 'prompt:review', 'label.slouceno': 'prompt:slouceno', 'label.blokovano': 'prompt:blokovano',
  'heading.report': '## REPORT pro Chat', 'heading.reportOpravar': '## REPORT pro Chat — Opravář', 'heading.review': '## RECENZE', 'review.ok': '## RECENZE — OK',
  'review.approved': '## RECENZE — schváleno', 'review.approvedVeto': '## RECENZE — schváleno (B, veto)', 'review.fix': '## RECENZE — oprav', 'review.needsChat': '## RECENZE — potřebuje Chat',
  'review.waitSha': '## RECENZE — čeká na review-sha', 'review.dropped': '## RECENZE — čeká na review-sha (Dispečer)', 'review.labelled': '## RECENZE — štítek Dispečerem',
  'review.approvedA': '## RECENZE — schváleno (riziko A)', 'review.approvedANoLabel': '## RECENZE — schváleno (riziko A), bez štítku', 'review.riskB': '## RECENZE — riziko B, review dělá Chat', 'review.person': '## RECENZE — riziko B, čeká na vás',
  'section.context': '## KONTEXT', 'section.step0': '## KROK 0', 'section.criteria': '## Kritéria přijetí', 'section.production': '## Ověření v produkci',
  'section.stop': '## STOP', 'section.doNot': '## DO NOT', 'section.report': '## REPORT',
  'text.metaShared': 'seznam cest „jeden soubor na záznam“ (např. záznam registru zapojení), které se do kolize touches nepočítají',
  'text.criteriaPattern': '(ověř\\\\w*\\\\s+(volající|identit|autent)|volající|autentizac|autoriz|app check|z klienta|klientsk|limit\\\\w*\\\\s+vol|rate.?limit)',
  'text.class.opravaProdukce': 'issue má GitHub štítek z deploy/release-train.json → labels.<match.oprava-produkce.releaseTrainLabel> (hotfix)', 'text.class.deadline': 'hlavička má pole deadline',
  'text.class.c8': 'label v hlavičce odpovídá match.c8.labelPattern (C8, C8-rez1; ne C80)', 'text.class.ostatni': 'všechno ostatní',
  'heading.day': '## DEN', 'heading.dayStop': '## DEN — STOP', 'heading.start': '## START', 'heading.queueRevision': '## Revize fronty',
  // T7r
  'heading.taskReview': '## REVIZE ZADÁNÍ',
  'heading.taskReviewOutOfScope': '## REVIZE ZADÁNÍ — mimo rozsah',
  'word.verdictLine': 'Verdikt',
  'word.lastIncludedLine': 'Poslední zahrnutý komentář',
  'word.holes': 'DÍRY',
  'heading.scopeExtension': '## Rozšíření rozsahu',
  'heading.chatDecision': '## Rozhodnutí Chatu',
  'heading.watchDecision': '## Rozhodnutí Hlídky',
  'heading.night': '## NOC',
  'heading.nightReservation': '## NOC rezervace',
  'heading.nightCancelled': '## NOC rezervace-zrušena',
  'heading.nightSuspicious': '## NOC — zadání vypadá podezřele',
  'heading.reportDorovnani': '## REPORT pro Chat — Dorovnání',
  'heading.approvalNotCounted': '## SCHVÁLENÍ — nepočítá se',
  'word.nightPrefix': 'NOC:',
  'word.dayPrefix': 'DEN:',
  'word.noPr': 'bez PR',
  'word.reasonWord': 'důvod',
  'word.nothingToStart': 'nic ke spuštění',
  'text.invalidPayload': 'DISPEČER: neplatný payload',
  'word.outsideTouches': 'mimo-touches:',
  'word.workflowGuard': 'Strážce workflow:',
  'word.screensLine': 'Obrazovky',
  'word.missingInTask': 'Co v zadání chybělo nebo nesedělo',
  'text.captain.blocked': '🚫 Kapitán sloučení tohle PR do okna nevzal.',
  'text.captain.reasonLabel': '**Důvod:**',
  'text.captain.runLabel': 'Běh:',
  'word.fix': 'oprav', 'word.approved': 'schváleno', 'word.needsChat': 'potřebuje Chat', 'word.riskB': 'riziko B',
};

describe('registry', () => {
  test('emit(cs) and emit(no language) are today\'s literals', () => {
    assert.deepEqual(Object.keys(CS).sort(), [...TOKEN_IDS].sort(), 'the parity table covers every token');
    for (const [id, text] of Object.entries(CS)) { assert.equal(emit(id, 'cs'), text, id); assert.equal(emit(id), text, `${id} without a language = cs`); assert.equal(emit(id, 'xx'), text, `${id} unknown language = cs`); }
  });
  test('every token has every language of core/i18n and a non-empty text', () => {
    for (const [id, e] of Object.entries(TOKENS)) for (const l of LANGUAGES) assert.ok(typeof e[l] === 'string' && e[l].trim() !== '', `${id}.${l}`);
  });
  test('en headings keep the structure of cs (## prefix, " — " verdict separator, same parentheses)', () => {
    for (const [id, e] of Object.entries(TOKENS)) {
      if (id.startsWith('label.') || id.startsWith('word.')) continue;
      if (id.startsWith('text.')) { assert.ok(!e.cs.includes('"') && !e.en.includes('"'), `${id}: no ASCII double quote (the text is pasted into JSON)`); continue; }
      if (id.startsWith('section.')) { assert.ok(e.en.startsWith('## ') && e.cs.startsWith('## '), id); continue; }
      assert.ok(e.en.startsWith('## '), id);
      assert.equal(e.en.includes(' — '), e.cs.includes(' — '), `${id}: separator`);
      assert.equal((e.en.match(/\(/g) ?? []).length, (e.cs.match(/\(/g) ?? []).length, `${id}: parentheses`);
    }
  });
  test('accepts = cs + en (+ the project data for a label), no duplicates', () => {
    assert.deepEqual(accepts('review.ok'), ['## RECENZE — OK', '## REVIEW — OK']);
    assert.deepEqual(accepts('label.review'), ['prompt:review'], 'same text in both languages = one entry');
    assert.deepEqual(accepts('label.bezi'), ['prompt:bezi', 'prompt:running']);
    assert.deepEqual(accepts('label.bezi', { labels: { state: { bezi: 'work:running' } } }), ['prompt:bezi', 'prompt:running', 'work:running']);
    assert.deepEqual(accepts('label.bezi', { labels: { state: { bezi: 'prompt:bezi' } } }), ['prompt:bezi', 'prompt:running']);
    assert.deepEqual(accepts('heading.start'), ['## START']);
    assert.deepEqual(accepts('section.step0'), ['## KROK 0', '## STEP 0']);
    assert.deepEqual(accepts('section.stop'), ['## STOP'], 'the same text in both languages is one entry');
    assert.throws(() => emit('nope'), /unknown protocol token/);
    assert.throws(() => accepts('nope'), /unknown protocol token/);
  });
  test('emit(en) is the english name; stateLabel prefers the project data', () => {
    assert.equal(emit('label.pripraveno', 'en'), 'prompt:ready');
    assert.equal(emit('heading.report', 'en'), '## REPORT for Chat');
    assert.equal(stateLabel('bezi', { labels: { state: { bezi: 'x:y' } } }, 'en'), 'x:y');
    assert.equal(stateLabel('bezi', null, 'en'), 'prompt:running');
    assert.deepEqual(stateLabelsFor('cs'), { navrh: 'prompt:navrh', pripraveno: 'prompt:pripraveno', bezi: 'prompt:bezi', review: 'prompt:review', slouceno: 'prompt:slouceno', blokovano: 'prompt:blokovano' });
    assert.equal(stateLabelsFor('en').slouceno, 'prompt:merged');
    for (const l of LANGUAGES) assert.ok(!('veFronte' in stateLabelsFor(l)) && !Object.values(stateLabelsFor(l)).includes(emit('label.veFronte', l)), 'T35k: `init` never creates the switch of the shared queue');
  });
  test('helpers: startsWithMark (string / list / CRLF), includesWord, markPattern escapes', () => {
    assert.ok(startsWithMark('## REVIEW — OK\r\nx', accepts('review.ok')));
    assert.ok(startsWithMark('## RECENZE', '## RECENZE'));
    assert.ok(!startsWithMark(null, accepts('review.ok')));
    assert.ok(includesWord('## REVIEW — Changes Requested', accepts('word.fix')));
    assert.ok(new RegExp(`^(?:${markPattern('review.approvedVeto')})$`).test('## REVIEW — approved (B, veto)'));
  });
});

describe('read paths accept en and cs (dispatch)', () => {
  const sha = (c) => c.repeat(40);
  const H = sha('1');
  const owner = (body, id, at = '2026-11-06T10:00:00Z') => ({ id, user: { login: 'acme-owner' }, body, created_at: at, updated_at: at });
  const ACTORS = ['acme-owner'];
  const pr = (comments) => ({ number: 1, head: { sha: H }, acceptShas: [H], headDate: '2026-11-06T09:00:00Z', comments });
  test('reviewsForHead / chatOksForHead take a REVIEW heading as well as RECENZE', () => {
    const p = pr([owner(`## REVIEW — approved\n<!-- recenzent:${H} -->`, 1), owner(`## RECENZE — OK\n<!-- recenzent:${H} -->`, 2), owner(`## REVIEW — OK (Chat, risk B)\n<!-- chat-ok:${H} -->`, 3), owner(`## REPORT\n<!-- recenzent:${H} -->`, 4)]);
    assert.deepEqual(reviewsForHead(p, ACTORS).map((c) => c.id), [1, 2]);
    assert.deepEqual(chatOksForHead(p, ACTORS).map((c) => c.id), [3]);
  });
  test('reviewKind: the verdict word of an en heading; needsChat check follows the registry', () => {
    assert.equal(reviewKind({ body: '## REVIEW — needs Chat (x)' }), 'needs Chat');
    assert.equal(reviewKind({ body: '## RECENZE — potřebuje Chat' }), 'potřebuje Chat');
    assert.equal(reviewKind({ body: '## REVIEW' }), 'jiná');
    assert.equal(reviewKind({ body: 'plain' }), 'jiná');
  });
  test('Dispatcher label comments: written in the language, read in both; the writer allows both', async () => {
    const calls = [];
    const w = labelWriter({ call: async (...a) => { calls.push(a); } }, { ready: 'ready-to-ship' });
    assert.ok(labelCommentBody(H).startsWith('## RECENZE — štítek Dispečerem (chat-ok '));
    assert.ok(labelCommentBody(H, 'en').startsWith('## REVIEW — label by Dispatcher (chat-ok '));
    assert.ok(canaryLabelCommentBody(H, 'en').startsWith('## REVIEW — label by Dispatcher'));
    assert.ok(dropCommentBody(H, 'en').startsWith('## REVIEW — waiting for review-sha (Dispatcher)\n'));
    for (const lang of ['cs', 'en', undefined]) { await w.comment(1, labelCommentBody(H, lang)); await w.comment(1, dropCommentBody(H, lang)); }
    assert.equal(calls.length, 6);
    assert.throws(() => w.comment(1, '## REVIEW — something else'), /zakázaný/);
    const p = { ...pr([owner(labelCommentBody(H, 'en'), 1), owner(labelCommentBody(H), 2)]) };
    assert.deepEqual(labelComments(p, H, ACTORS).map((c) => c.id), [1, 2]);
  });
  test('STOP mark: written in the language, read in both', () => {
    assert.equal(stopMark(['filip']), '## DEN — STOP → filip');
    assert.equal(stopMark(['filip'], 'en'), '## DAY — STOP → filip');
    assert.deepEqual(stopMarks(['filip']), ['## DEN — STOP → filip', '## DAY — STOP → filip']);
  });
  test('ledger outcome: an en queue label and en headings count like the cs ones', () => {
    const e = { druh: 'chat', target: 5, ts: '2026-11-06T10:00:00Z', key: 'k' };
    const issue = (labels, comments) => ({ number: 5, labels, comments });
    const at = '2026-11-06T10:05:00Z';
    assert.equal(outcomeFromSnapshot(e, { issues: [issue(['prompt:draft'], [])] }), null);
    assert.equal(outcomeFromSnapshot(e, { issues: [issue(['prompt:ready'], [])] }), 'uspech');
    assert.equal(outcomeFromSnapshot(e, { issues: [issue(['prompt:draft'], [{ body: '## Queue revision\nx', created_at: at }])] }), 'uspech');
    assert.equal(outcomeFromSnapshot(e, { issues: [issue(['prompt:draft'], [{ body: '## DAY — STOP → filip', created_at: at, user: { login: 'filip' } }])] }, { actors: ['filip'] }), 'uspech');
    assert.equal(outcomeFromSnapshot(e, { issues: [issue(['x:draft'], [])] }, { wq: { labels: { state: { navrh: 'x:draft' } } } }), null, 'the project label counts');
    const prE = { number: 7, head: { sha: H }, comments: [{ body: '## REVIEW — fix', created_at: at }] };
    assert.equal(outcomeFromSnapshot({ druh: 'chat', target: 7, ts: e.ts }, { prs: [prE] }), 'uspech');
    assert.equal(outcomeFromSnapshot({ druh: 'opravar', target: 7, ts: e.ts }, { prs: [{ number: 7, comments: [{ body: '## REPORT for Chat — Fixer', created_at: at }] }] }), 'uspech');
  });
  test('canaryBody writes the REPORT heading in the language of the project', () => {
    const args = { file: 'docs/c.md', refs: 1, label: 'canary' };
    assert.ok(canaryBody('2026-11-06T10:00:00Z', args).includes('\n## REPORT pro Chat\n'));
    assert.ok(canaryBody('2026-11-06T10:00:00Z', { ...args, lang: 'en' }).includes('\n## REPORT for Chat\n'));
  });
  test('flow-watch: the labels of the project data decide, tokens are not needed', () => {
    const flow = detectFlow({ snap: { issues: [{ number: 3, labels: ['prompt:running'] }], prs: [] }, tick: {}, labels: { bezi: 'prompt:running', pripraveno: 'prompt:ready' }, now: new Date('2026-11-06T10:00:00Z') });
    assert.equal(flow[0]?.state, 'session');
  });
});

// ---- the registry is the only place with a token literal -------------------------------------------------------------------------------------------------------
/** Source without comments (// and /* *​/ outside string literals); string and template literals stay. */
export function stripComments(src) {
  let out = '';
  for (let i = 0; i < src.length;) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { const j = src.indexOf('*/', i + 2); i = j < 0 ? src.length : j + 2; continue; }
    if (c === '\'' || c === '"' || c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) { if (src[j] === '\\') j++; if (c !== '`' && src[j] === '\n') break; j++; }
      out += src.slice(i, j + 1); i = j + 1; continue;
    }
    if (c === '/' && /[=(,:;!&|?{}[\n]\s*$/.test(out.slice(-3) + ' ') && d !== ' ') { // a regex literal: copy to its closing slash
      let j = i + 1; while (j < src.length && src[j] !== '/' && src[j] !== '\n') { if (src[j] === '\\') j++; j++; }
      out += src.slice(i, j + 1); i = j + 1; continue;
    }
    out += c; i++;
  }
  return out;
}
const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (n === 'node_modules' || n === '__tests__' || n === 'fixtures') return [];
  return statSync(p).isDirectory() ? walk(p) : (p.endsWith('.mjs') ? [p] : []);
});
// language-specific token texts (what must live ONLY in the registry); neutral ones (chat-ok, prompt-meta, `## START`) are not looked for
// (T7q: `text.*` are descriptions, not protocol tokens, and a token with the same text in every language — `## START`, `## STOP`, `## DO NOT`, `## REPORT` — is neutral and not looked for)
const LITERALS = [...new Set(Object.entries(TOKENS).filter(([id, e]) => !id.startsWith('word.') && !id.startsWith('text.') && e.cs !== e.en).flatMap(([, e]) => Object.values(e)))];
const literalsIn = (file) => { const code = stripComments(readFileSync(file, 'utf8')); return LITERALS.filter((l) => code.includes(l)); };

// Files OUTSIDE the touches of T7b that still hold a token literal (their slice is T7d/T7i/T7j/T7k/T7l/T7n; the list is pinned so a stale entry fails the test).
const PENDING = Object.freeze({
  'adapters/sessions-codex/lib/fire.mjs': 'T7m', 'adapters/sessions-github-copilot/lib/constants.mjs': 'T7m',
});
describe('no token literal outside the registry', () => {
  const scanned = [join(ROOT, 'core'), join(ROOT, 'bin'), join(ROOT, 'adapters'), join(ROOT, 'scripts', 'workflows'), join(ROOT, 'actions')].flatMap((d) => { try { return walk(d); } catch { return []; } });
  const rel = (f) => relative(ROOT, f).split('\\').join('/');
  test('stripComments keeps strings and drops comments', () => {
    assert.equal(stripComments("a('## RECENZE'); // ## DEN\nb /* prompt:bezi */ c"), "a('## RECENZE'); \nb  c");
  });
  test('core, bin, adapters, workflows: only the registry (and the pinned pending files) carry a literal', () => {
    const found = {};
    for (const f of scanned) { const r = rel(f); if (r === 'core/protocol/tokens.mjs') continue; const l = literalsIn(f); if (l.length) found[r] = l; }
    const offenders = Object.keys(found).filter((r) => !PENDING[r]);
    assert.deepEqual(offenders.map((r) => `${r}: ${found[r].join(' | ')}`), [], 'a token literal outside the registry — use emit/accepts');
    const stale = Object.keys(PENDING).filter((r) => !found[r]);
    assert.deepEqual(stale, [], 'listed as pending but clean now — remove from PENDING');
  });
});
