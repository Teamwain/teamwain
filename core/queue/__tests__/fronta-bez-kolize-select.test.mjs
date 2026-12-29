// Ported from <upstream> scripts/ops/__tests__/fronta-bez-kolize.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md): case (3), the Dispatcher's choice (T2l2, listed as "→ #114" before).
// Cases (1), (2), loadWaitFacts, (4) and the CLI test are ported in queue-collision.test.mjs / parity tests of T2c4. Collision = the `touches` of the issue from `Refs #N` of an open PR, not the files of the PR (POUCENI(#68)).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bodySha256 } from '#core/queue/night-claim.mjs';
import { opusPaths } from '#core/dispatch/dispatch-model.mjs';
import { selectWork } from '#core/dispatch/dispatch-work.mjs';
import { ACTORS, OWNER, REPO, labels, loadDispatch, releaseLabels, repair, wq } from '../../dispatch/__tests__/work-helpers.mjs';

const cfg = { ...loadDispatch(), revize: undefined, repo: REPO };
const ctx = { cfg, wq, repair, labels, releaseLabels, actors: ACTORS };
const SECTIONS = ['## KONTEXT', '## KROK 0 — stav', '## Kritéria přijetí', '## Ověření v produkci', '## STOP', '## DO NOT', '## REPORT'];
const body = (touches) => [`<!-- prompt-meta v1\nlabel: X\nmodel: sonnet\npriority: 1\nrisk: A\ntouches: ${touches}\nbudget: 60\n-->`, '', '# název', 'MODEL: Sonnet', '', ...SECTIONS.flatMap((s) => [s, '- text'])].join('\n');
const review = (b) => ({ id: 1000, author_association: 'OWNER', user: { login: OWNER }, created_at: '2026-11-05T08:00:00Z', updated_at: '2026-11-05T08:00:00Z', body: ['## REVIZE ZADÁNÍ', '', `- body-sha256: ${bodySha256(b)}`, '- Poslední zahrnutý komentář: žádný', '- Verdikt: **OK**'].join('\n') });
const issue = (number, touches) => { const b = body(touches); return { number, state: 'open', body: b, labels: ['prompt', 'prompt:pripraveno'], author_association: 'OWNER', user: { login: OWNER }, comments: [review(b)] }; };
const pr = (number, over = {}) => ({ number, draft: true, title: 'T', body: `Refs #${number + 1000}`, labels: [], head: { sha: 'a'.repeat(40), repoFull: REPO }, headDate: '2026-11-05T08:30:00Z', comments: [], files: ['src/a.ts'], risk: 'A', statuses: [], ...over });
const snap = (issues, prs) => ({ now: new Date('2026-11-05T10:00:00Z'), repo: REPO, issues, closedOrMerged: new Set(), prs, recentPrs: [], captain: { readyCount: 0, lastRunAt: '2026-11-05T10:00:00Z' } });

describe('FRONTA-BEZ-KOLIZE-1 (výběr Dispečera)', () => {
  test('(3) tři zadání priority 1, dvě kolidují s otevřenými PR → Dispečer vybere třetí', () => {
    const own = (n, touches) => ({ ...issue(n, touches), labels: ['prompt', 'prompt:review'] }); // issue, které už má PR
    const issues = [issue(1, 'src/a.mjs'), issue(2, 'src/b.mjs'), issue(3, 'src/c.mjs'), own(901, 'src/a.mjs'), own(902, 'src/b.mjs')];
    const w = selectWork(snap(issues, [pr(50, { body: 'Refs #901' }), pr(51, { body: 'Refs #902' })]), { ...ctx, paths: opusPaths(cfg, wq) });
    assert.deepEqual(w.candidates.filter((c) => c.druh === 'implementator').map((c) => c.target), [3]);
  });
  test('poučení 68: kolize se počítá z `touches` issue z Refs, ne ze souborů PR (soubory PR kolidují, issue ne → kandidát)', () => {
    const own = (n, touches) => ({ ...issue(n, touches), labels: ['prompt', 'prompt:review'] });
    const issues = [issue(1, 'src/a.mjs'), own(901, 'src/zzz.mjs')];
    const w = selectWork(snap(issues, [pr(50, { body: 'Refs #901', files: ['src/a.mjs'] })]), { ...ctx, paths: opusPaths(cfg, wq) });
    assert.deepEqual(w.candidates.filter((c) => c.druh === 'implementator').map((c) => c.target), [1]);
    assert.ok(!w.notes.some((n) => n.kind === 'kolize-pr'));
  });
});
