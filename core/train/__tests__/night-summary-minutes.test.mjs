// T69h (#650): wiring of the minutes watch in cli/night-summary.mjs — DRY_RUN writes nothing, a failing read never stops the summary. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { main } from '#core/train/cli/night-summary.mjs';

process.env.TEAMWAIN_PROJECT_ROOT = FIXTURE_PROJECT;
const NOW = new Date('2026-12-19T05:50:00Z');
const workQueue = { ...loadWorkQueue(FIXTURE_PROJECT), timezone: 'Europe/Prague' };
const run = async ({ dry, failRuns = false, project }) => {
  const writes = []; const sent = [];
  const gh = {
    repo: 'a/b',
    call: async (m, p, b) => {
      if (m !== 'GET') { writes.push([m, p, b]); return {}; }
      if (p.startsWith('/pulls')) return [];
      if (p === '') return { private: true };
      if (p.includes('/jobs')) return { jobs: [{ runner_name: 'GitHub Actions 1', labels: ['ubuntu'], started_at: '2026-12-02T10:00:00Z', completed_at: '2026-12-02T20:00:00Z' }] };
      if (p.startsWith('/actions/runs')) { if (failRuns) throw new Error('boom'); return { workflow_runs: [{ id: 1 }] }; }
      return {};
    },
    paginate: async () => [],
  };
  const code = await main({ argv: [], env: { EVENT: 'workflow_dispatch', DRY_RUN: dry ? 'true' : 'false', GITHUB_REPOSITORY: 'a/b' }, deps: {
    workQueue, now: () => NOW, makeGh: () => gh, notify: { send: async (m) => sent.push(m.text), redact: (t) => t },
    loadTrainContext: async () => ({ project, cfg: { actionsQuotaMin: 600, minutesWatch: 'brake', labels: { platformBrake: 'platform-brake' } } }), log: () => {} } });
  return { code, writes, sent };
};
test('night-summary: DRY_RUN writes no brake issue and sends nothing from the watch', async () => {
  const d = await run({ dry: true }); assert.equal(d.code, 0);
  assert.equal(d.writes.filter(([, p]) => p === '/issues' ).length, 0);
  const w = await run({ dry: false }); assert.equal(w.code, 0);
  assert.ok(w.writes.some(([m, p, b]) => m === 'POST' && p === '/issues' && /platform/i.test(b.title)), '600 min of 600 → brake issue');
});
test('night-summary: a failing usage read does not stop the summary', async () => {
  const r = await run({ dry: false, failRuns: true });
  assert.equal(r.code, 0); 
  assert.ok(!r.writes.some(([, , b]) => /platform/i.test(b?.title ?? '')), 'no brake on read failure');
});
test('night-summary: the warning issue comes in the language of the project (T280)', async () => {
  const titles = { cs: /^Balíček na zkoušení změn/, en: /^The allowance for checking changes/, de: /^Das Paket für das Prüfen/ };
  for (const [language, title] of Object.entries(titles)) {
    const r = await run({ dry: false, project: { project: { language } } });
    assert.equal(r.writes.filter(([m, p, b]) => m === 'POST' && p === '/issues' && title.test(b.title)).length, 1, language);
  }
});
