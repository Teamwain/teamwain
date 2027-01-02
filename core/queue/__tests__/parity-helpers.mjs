// Shared helpers for the queue parity tests (ported from upstream scripts/ops/__tests__/*).
// Parity notes (everything here is generic, no upstream project names):
//  - Defaults of loadWorkQueue()/loadReleaseLabels()/loadRisk() read the project root, so it is pinned to the sample project (as upstream read its own deploy/*.json).
//  - The sample project has timezone UTC; upstream tests use clock times of one specific zone, so `cfg` is the sample work-queue with timezone Europe/Prague
//    (the timezone is configuration, the code under test is identical).
//  - `riskConfig` is the sample risk.json extended structurally like upstream deploy/risk.json: extra b.paths (routines, *.rules, `**/CLAUDE.md` = "anywhere" glob)
//    and one more contentScope glob. Upstream project paths are replaced by sample ones (core/train, core/queue, api/…, src/pages, templates/routines, rules/db.rules).
//  - The upstream CLI (`prompt-queue.mjs claim --night`) is not in core; `claimNight` is a thin test harness over pickNightClaim with the same input loading rules.
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { loadReleaseLabels, loadWorkQueue, parseMeta } from '#core/queue/prompt-issue.mjs';
import { bodySha256, pickNightClaim } from '#core/queue/night-claim.mjs';
import { loadRisk } from '#core/risk/risk.mjs';

/** The trusted login of the sample project (trust.actors); upstream tests used the real owner's login (#1255). */
export const OWNER = 'acme-owner';

process.env.TEAMWAIN_PROJECT_ROOT = FIXTURE_PROJECT;

export const base = loadWorkQueue(FIXTURE_PROJECT);
export const cfg = { ...base, timezone: 'Europe/Prague' };
export const releaseLabels = loadReleaseLabels(FIXTURE_PROJECT);
const fixtureRisk = loadRisk(FIXTURE_PROJECT);
export const riskConfig = {
  ...fixtureRisk,
  b: {
    ...fixtureRisk.b,
    paths: [...fixtureRisk.b.paths, 'templates/routines/**', 'rules/db.rules', '**/CLAUDE.md'],
    contentScope: [...fixtureRisk.b.contentScope, 'modules/*/src/**'],
  },
};

export const SECTIONS = ['## KONTEXT', '## KROK 0 — stav', '## Kritéria přijetí', '## Ověření v produkci', '## STOP', '## DO NOT', '## REPORT'];
export const NIGHT = '2026-10-21T20:30:00Z'; // 22:30 Prague (summer time until 25 Oct)
export const DAY = '2026-10-21T12:00:00Z'; // 14:00 Prague
export const day = (iso) => new Date(iso);

/** Valid issue body for the queue tests; `meta` overrides header fields (undefined = omit), `omit` drops a section, `model` is the MODEL: line. */
export function body({ meta = {}, omit = [], model = 'Sonnet (rozhodnutí hotová)', nl = '\n' } = {}) {
  const m = { label: 'P2', model: 'sonnet', priority: '1', depends: '', window: 'any', risk: 'A', touches: 'scripts/ops/a.mjs, scripts/ops/lib/', shared: '', budget: '90', ...meta };
  const head = Object.entries(m).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join('\n');
  const parts = [`<!-- prompt-meta v1\n${head}\n-->`, '', '# P2 název', `MODEL: ${model}`, ...SECTIONS.filter((s) => !omit.includes(s)).flatMap((s) => [s, '- text'])];
  return parts.join('\n').replace(/\n/g, nl);
}

/** Valid night issue body (low-risk touches). */
export function nightBody({ meta = {}, model = 'Sonnet' } = {}) {
  const m = { label: 'NOC', model: 'sonnet', priority: '2', risk: 'A', touches: 'console/src/a.ts', budget: '60', ...meta };
  const head = Object.entries(m).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join('\n');
  return [`<!-- prompt-meta v1\n${head}\n-->`, '', '# název', `MODEL: ${model}`, ...SECTIONS.flatMap((s) => [s, '- text'])].join('\n');
}

/** Spec-reviewer comment for text `b` (hash, last included comment, verdict). */
export const review = (b, over = {}) => ({
  id: 1000, author_association: 'OWNER', user: { login: OWNER }, created_at: '2026-10-21T10:00:00Z', updated_at: '2026-10-21T10:00:00Z',
  body: ['## REVIZE ZADÁNÍ', '', '- Zkontrolováno: issue #100', `- body-sha256: ${bodySha256(b)}`, '- Poslední zahrnutý komentář: žádný', '- Verdikt: **OK**'].join('\n'), ...over,
});
export const ready = (over = {}, b = nightBody()) => ({ body: b, labels: ['prompt', 'prompt:pripraveno'], author_association: 'OWNER', user: { login: OWNER }, comments: [review(b)], ...over });

/**
 * Harness equal to upstream `claim --night`: open issues with the prompt label (no PRs), dependencies from the scenario
 * (closed + completed, or open with the merged label), decision by pickNightClaim, `apply` adds the running label (recorded in `writes`).
 * Returns { code, out, writes }: 0 + issue number, or 2 + reasons.
 */
export function claimNight(scenario, { now = NIGHT, apply = false, config = cfg } = {}) {
  const all = scenario.issues ?? {};
  const asIssue = (n, i) => ({ number: Number(n), state: i.state ?? 'open', labels: i.labels ?? [], body: i.body ?? '', author_association: i.author_association, user: i.user, performed_via_github_app: i.performed_via_github_app, comments: i.comments ?? [], pull_request: i.pull_request });
  const candidates = Object.entries(all).filter(([, i]) => (i.state ?? 'open') === 'open' && (i.labels ?? []).includes(config.labels.prompt)).map(([n, i]) => asIssue(n, i)).filter((i) => !i.pull_request);
  const deps = [...new Set(candidates.flatMap((i) => parseMeta(i.body, config).meta?.depends ?? []).map((d) => Number(String(d).replace('#', ''))))];
  const closedOrMerged = new Set(deps.filter((n) => {
    const d = all[n];
    if (!d) return false;
    return (d.state ?? 'open') === 'closed' ? d.state_reason === 'completed' : (d.labels ?? []).includes(config.labels.state.slouceno);
  }));
  const { number, rows } = pickNightClaim(candidates, { closedOrMerged, now: new Date(now), actors: [OWNER] }, config, releaseLabels, riskConfig);
  const writes = [];
  if (number === null) {
    const out = `Žádné issue k rezervaci:\n${rows.length === 0 ? '  (fronta je prázdná)' : rows.map((r) => `  #${r.number}: ${r.reasons.join('; ')}`).join('\n')}`;
    return { code: 2, out, writes };
  }
  if (apply) {
    writes.push({ method: 'POST', path: `/issues/${number}/labels`, body: { labels: [config.labels.state.bezi] } });
    const target = all[number];
    target.labels = [...new Set([...(target.labels ?? []), config.labels.state.bezi])];
  }
  return { code: 0, out: String(number), writes };
}
