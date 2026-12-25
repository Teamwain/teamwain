// Work queue: prompt-meta header, issue validation, runnable, ordering and night claim — node --test, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { inNightWindow, loadReleaseLabels, loadWorkQueue, modelFromBody, parseMeta, priorityClass, runnable, sortQueue, validateIssue, validateWorkQueue } from '#core/queue/prompt-issue.mjs';
import { bodySha256, pickNightClaim, releasedLabels, sensitiveTouches } from '#core/queue/night-claim.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { copyProject, FIXTURE_PROJECT } from '#core/fixtures/project.mjs';

const config = loadWorkQueue(FIXTURE_PROJECT);
const labels = loadReleaseLabels(FIXTURE_PROJECT);
const riskConfig = loadRisk(FIXTURE_PROJECT);

const body = (meta = {}, model = 'sonnet') => {
  const m = { label: 'T1-X', model, priority: 1, risk: 'A', touches: 'src/a.js', budget: 30, ...meta };
  const head = Object.entries(m).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join('\n');
  return `<!-- prompt-meta v1\n${head}\n-->\n\n# T1-X\n**MODEL: ${model}**\n\n${config.sections.required.map((h) => `${h}\ntext`).join('\n\n')}\n`;
};
const issue = (n, extra = {}, b = body()) => ({ number: n, state: 'open', labels: ['prompt', 'prompt:pripraveno'], body: b, author_association: 'OWNER', comments: 0, ...extra });

test('project data come from files.workQueue / files.releaseTrain of the project root', () => {
  assert.doesNotThrow(() => validateWorkQueue(config));
  assert.equal(labels.hotfix, 'hotfix');
  assert.equal(config.labels.state.pripraveno, 'prompt:pripraveno');
});

test('parseMeta + validateIssue accept a valid issue and reject unknown fields, bad model, missing section', () => {
  assert.deepEqual(validateIssue(body(), config), []);
  assert.equal(parseMeta(body(), config).meta.budget, 30);
  assert.match(validateIssue(body({ bogus: 1 }), config).join(), /neznámé pole/);
  assert.match(validateIssue(body({ model: 'gpt' }, 'gpt'), config).join(), /není povolený/);
  assert.match(validateIssue(body().replace('## STOP', 'x'), config).join(), /chybí povinná sekce/);
  assert.match(validateIssue('no header', config).join(), /chybí hlavička/);
  assert.equal(modelFromBody(body(), config), 'sonnet');
});

test('runnable: needs labels, no running collision, dependencies closed; fail closed on empty touches', () => {
  assert.equal(runnable(issue(1), {}, config).ok, true);
  assert.match(runnable(issue(1, { labels: ['prompt'] }), {}, config).reasons.join(), /prompt:pripraveno/);
  assert.match(runnable(issue(1, { labels: ['prompt', 'prompt:pripraveno', 'prompt:bezi'] }), {}, config).reasons.join(), /prompt:bezi/);
  assert.match(runnable(issue(1), { running: [{ number: 9, touches: ['src/'] }] }, config).reasons.join(), /překryv/);
  assert.match(runnable(issue(1, {}, body({ depends: '#5' })), {}, config).reasons.join(), /#5/);
  assert.equal(runnable(issue(1, {}, body({ depends: '#5' })), { closedOrMerged: new Set([5]) }, config).ok, true);
  assert.match(runnable(issue(1, {}, body({ touches: '' })), {}, config).reasons.join(), /touches je prázdné/);
});

test('sortQueue: hotfix label first, then deadline, then priority, then number', () => {
  const item = (number, meta, lbl = []) => ({ number, meta, labels: lbl });
  const sorted = sortQueue([
    item(1, { label: 'A', priority: 3 }),
    item(2, { label: 'B', priority: 1 }),
    item(3, { label: 'C', priority: 2, deadline: '2026-01-01' }),
    item(4, { label: 'D', priority: 3 }, ['hotfix']),
  ], config, labels);
  assert.deepEqual(sorted.map((i) => i.number), [4, 3, 2, 1]);
  assert.equal(priorityClass({ label: 'C8-x' }, config, [], labels), 'c8');
});

test('night window respects the configured timezone', () => {
  assert.equal(inNightWindow(new Date('2026-01-01T23:00:00Z'), config), true);
  assert.equal(inNightWindow(new Date('2026-01-01T12:00:00Z'), config), false);
});

test('night claim: picks a runnable A issue by sha-bound review, skips B risk by touches (fail closed)', () => {
  const now = new Date('2026-01-01T23:00:00Z');
  assert.equal(pickNightClaim([], { now }, config, labels, riskConfig).number, null);
  // code that may carry an endpoint is sensitive without a content reader (fail closed); docs are not
  assert.ok(sensitiveTouches(['src/a.js'], riskConfig).length > 0);
  assert.deepEqual(sensitiveTouches(['docs/a.md'], riskConfig), []);
  assert.ok(sensitiveTouches(['deploy/risk.json'], riskConfig).length > 0);
  assert.equal(bodySha256('a\r\nb'), bodySha256('a\nb'));
});

test('releasedLabels swaps running state back', () => {
  const out = releasedLabels(['prompt', 'prompt:bezi'], { withPr: false }, config);
  assert.deepEqual(out, { remove: ['prompt:bezi'], add: ['prompt:navrh'] });
  assert.deepEqual(releasedLabels(['prompt:bezi', 'prompt:pripraveno'], { withPr: true }, config), { remove: ['prompt:bezi', 'prompt:pripraveno'], add: ['prompt:review'] });
});

test('code in another directory than the project: defaults resolve via TEAMWAIN_PROJECT_ROOT', () => {
  const code = `import { loadWorkQueue, loadReleaseLabels } from '#core/queue/prompt-issue.mjs'; console.log(loadWorkQueue().timezone, loadReleaseLabels().ready);`;
  // `#core/*` resolves from the package of the entry point, so run from the teamwain root with a different project root
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: new URL('../../..', import.meta.url).pathname, encoding: 'utf8', env: { ...process.env, TEAMWAIN_PROJECT_ROOT: copyProject() } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'UTC ready-to-ship');
});
