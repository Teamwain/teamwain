// T7i (issue #203): the comments and messages of core/approval under `en`. `cs` / no language stays today's text (the ported tests pin it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildChatOk, run as runChatOk } from '#core/approval/chat-ok.mjs';
import { reviewChangedBody, reviewMissingBody, rejectReviewPr } from '#core/approval/review-record.mjs';
import { rejectPr, reviewVerdict, whatChanges } from '#core/approval/b-approval.mjs';
import { skippedMessage } from '#core/approval/b-approval-pending.mjs';
import { vetoMessage, captainRunLabel } from '#core/approval/recenzent-code.mjs';
import { reviewsForHead, chatOksForHead } from '#core/dispatch/head-facts.mjs';
import { REASONS } from '../overview-approval.mjs';
import { LOCALES_DIR } from '#core/i18n/index.mjs';

const SHA = 'c94128409efebf5a34761845d2642a5c0d532b1e';
const CZECH = /[áčďéěíňóřšťúůýžÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]/;
const CFG_EN = { project: { language: 'en' }, labels: { ready: 'prompt:ready', blocked: 'ship-blocked' }, trust: { actors: ['acme-owner'] } };
const CFG_CS = { labels: { ready: 'ready-to-ship', blocked: 'ship-blocked' }, trust: { actors: ['acme-owner'] } };

test('chat-ok: the en comment has the REVIEW heading the readers accept; cs stays', () => {
  const b = buildChatOk({ sha: SHA, scope: ['a/b.mjs'], note: 'fine', lang: 'en' });
  assert.ok(b.startsWith('## REVIEW — OK (Chat, risk B) — head `c941284`'));
  assert.ok(b.includes('Scope accepted: `a/b.mjs`') && b.includes('Note: fine'));
  assert.ok(buildChatOk({ sha: SHA, lang: 'cs' }).startsWith('## RECENZE — OK (Chat, riziko B) — hlava `c941284`'));
  assert.equal(buildChatOk({ sha: SHA }), buildChatOk({ sha: SHA, lang: 'cs' }), 'no language = cs');
  assert.equal(buildChatOk({ sha: SHA, lang: 'xx' }), buildChatOk({ sha: SHA }), 'unknown language = cs');
  // the dispatcher reads the en comment as a Chat OK of that head
  const owner = { id: 1, user: { login: 'acme-owner' }, body: b, created_at: '2026-11-06T10:00:00Z', updated_at: '2026-11-06T10:00:00Z' };
  assert.deepEqual(chatOksForHead({ number: 1, head: { sha: SHA }, acceptShas: [SHA], headDate: '2026-11-06T09:00:00Z', comments: [owner] }, ['acme-owner']).map((c) => c.id), [1]);
});
test('chat-ok run(): the language of the project reaches the written comment', async () => {
  const posts = [];
  const gh = { call: async (m, p, body) => { if (m === 'GET') return { number: 7, state: 'open', title: 'T', head: { sha: SHA, repo: { full_name: 'a/b' } } }; posts.push(body.body); return { user: { login: 'o' } }; } };
  assert.equal(await runChatOk(gh, { n: 7, head: SHA.slice(0, 7), scope: null, note: '' }, { repo: 'a/b', actors: ['o'], write: () => {}, lang: 'en' }), 0);
  assert.ok(posts[0].startsWith('## REVIEW — OK (Chat, risk B)'));
});
test('review-record: en bodies of the "changed after review" / "record missing" comments', () => {
  const a = reviewChangedBody({ reason: 'r', sha: SHA, runUrl: 'https://run', readyLabel: 'prompt:ready', lang: 'en' });
  assert.ok(a.startsWith(`<!-- captain:review-changed ${SHA} -->\n🟡 The merge captain did not take this PR: **changed after review.**`));
  assert.ok(a.includes('**Reason:** r') && a.includes('I removed the label `prompt:ready`') && a.includes('Run: https://run'));
  assert.ok(!CZECH.test(a));
  const m = reviewMissingBody({ reason: 'r', sha: SHA, lang: 'en' });
  assert.ok(m.includes('**the review record is missing — add the label again.**') && !m.includes('Run:'));
  assert.ok(reviewChangedBody({ reason: 'r', sha: SHA }).includes('**Důvod:** r'), 'cs default');
});
test('rejectReviewPr / rejectPr: the comment language comes from project.language of the config', async () => {
  const posts = [];
  const gh = { call: async (m, p, body) => { if (body?.body) posts.push(body.body); return {}; }, raw: async () => ({}), paginate: async () => [] };
  await rejectReviewPr(gh, CFG_EN, 5, { reason: 'x', sha: SHA, runUrl: '', kind: 'changed' });
  await rejectReviewPr(gh, CFG_CS, 5, { reason: 'x', sha: SHA, runUrl: '', kind: 'missing' });
  await rejectPr(gh, CFG_EN, 6, { sha: SHA, runUrl: 'https://run' });
  await rejectPr(gh, CFG_CS, 6, { sha: SHA });
  assert.ok(posts[0].includes('**changed after review.**'));
  assert.ok(posts[1].includes('**chybí záznam review — dejte štítek znovu.**'));
  assert.ok(posts[2].startsWith('🚫 The control-system change was rejected by a tap (`c94128409efe`).') && posts[2].includes('`prompt:ready` is removed') && posts[2].includes('Run: https://run'));
  assert.ok(posts[3].startsWith('🚫 Změna řídicího systému byla zamítnuta klepnutím'));
});
test('b-approval request texts: verdict (read cs and en headings, written in lang), what changes', () => {
  const c = (body) => ({ user: { login: 'acme-owner' }, body: `${body}\n<!-- recenzent:${SHA} -->`, created_at: '2026-12-29T10:00:00Z', updated_at: '2026-12-29T10:00:00Z' });
  const trust = { actors: ['acme-owner'] };
  assert.equal(reviewVerdict([c('## REVIEW — approved')], SHA, trust, 'en'), 'no findings');
  assert.equal(reviewVerdict([c('## REVIEW — changes requested')], SHA, trust, 'en'), 'to be fixed');
  assert.equal(reviewVerdict([c('## REVIEW — needs Chat')], SHA, trust, 'en'), 'needs Chat');
  assert.equal(reviewVerdict([c('## RECENZE — oprav')], SHA, trust, 'en'), 'to be fixed', 'a cs heading is read under en too');
  assert.equal(reviewVerdict([c('## REVIEW — risk B, Chat reviews')], SHA, trust, 'en'), 'B, Chat reviews');
  assert.equal(reviewVerdict([], SHA, trust, 'en'), 'no review on this head');
  assert.equal(reviewVerdict([], SHA, trust), 'bez recenze na této hlavě');
  assert.equal(whatChanges([], 'en'), 'changes the control system');
  assert.equal(whatChanges(['x patří mezi citlivé cesty (functions/**)', 'mění funkci účtu'], 'en'), 'changes a sensitive path functions/** (+1 more)');
  assert.equal(whatChanges(['mění funkci účtu']), 'mění funkci s širokými právy');
  assert.equal(skippedMessage([{ n: 3, reason: 'no  review' }], { manual: true, lang: 'en' }), '✅ #3 cannot be offered for a tap: no review');
});
test('veto message: en lines and day words', () => {
  const cfg = { morning: { captain: '06:30' }, windows: {}, riskB: { vetoNight: true } };
  const now = new Date('2026-11-06T10:00:00Z');
  const nb = Math.floor(Date.parse('2026-11-07T04:00:00Z') / 1000);
  const when = captainRunLabel(nb, { cfg, now, timeZone: 'Europe/Prague', lang: 'en' });
  assert.ok(/^tomorrow \d\d:\d\d$/.test(when), when);
  assert.ok(/^zítra \d\d:\d\d$/.test(captainRunLabel(nb, { cfg, now, timeZone: 'Europe/Prague' })));
  const m = vetoMessage([{ n: 4, sha: SHA, nb }], { repo: 'a/b', cfg, now, timeZone: 'Europe/Prague', lang: 'en' });
  assert.ok(m.startsWith('🟡 I will merge #4 (c941284) in the captain run ≥ tomorrow ') && m.endsWith('→ 🚫 /veto_4 · https://github.com/a/b/pull/4'), m);
  assert.ok(vetoMessage([{ n: 4, sha: SHA, nb }], { repo: 'a/b', cfg, now, shadow: true, timeZone: 'Europe/Prague', lang: 'en' }).startsWith('ℹ️ (shadow, tap mode) I would merge #4'));
  assert.ok(vetoMessage([{ n: 4, sha: SHA, nb }], { repo: 'a/b', cfg, now, timeZone: 'Europe/Prague' }).startsWith('🟡 Sloučím #4'));
});

test('catalog keys used by core/approval exist in en and cs; no catalog key is unused', () => {
  const dir = resolve(import.meta.dirname, '..');
  const cats = Object.fromEntries(['en', 'cs'].map((l) => [l, JSON.parse(readFileSync(join(LOCALES_DIR, l, 'approval.json'), 'utf8'))]));
  const used = new Set();
  for (const f of [...readdirSync(dir), ...readdirSync(join(dir, 'bin')).map((n) => join('bin', n))].filter((n) => n.endsWith('.mjs'))) {
    const src = readFileSync(join(dir, f), 'utf8');
    for (const m of src.matchAll(/'approval\.([A-Za-z0-9.]+)'/g)) used.add(m[1]);
  }
  for (const kind of ['reviewChanged', 'reviewMissing']) for (const part of ['lead', 'rest']) used.add(`${kind}.${part}`); // `approval.${kind}.${part}` in review-record.mjs
  for (const k of ['no', 'done', 'donePublishing', 'publishFailed', ...[...REASONS, 'merge', 'broken'].map((r) => `why.${r}`)]) used.add(`overview.${k}`); // T86b3: `approval.overview.*` in scripts/workflows/approve-pr.mjs
  for (const k of used) for (const l of ['en', 'cs']) assert.ok(k in cats[l], `${l}: approval.${k}`);
  assert.deepEqual(Object.keys(cats.en).filter((k) => !used.has(k)), [], 'a catalog key that no code uses');
});
