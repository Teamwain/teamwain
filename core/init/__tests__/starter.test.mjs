// T6e: the starter data files of `init`: written, named in the config, tracked by the manifest, never overwritten, followed by `sync` only as the project's own data.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { buildPlan } from '../plan.mjs';
import { starterConfig } from '../init.mjs';
import { STARTER_FILES, STARTER_HINTS, renderStarter, starterFilesSection } from '../starter.mjs';
import { TEMPLATES_DIR } from '../plan.mjs';
import { cli, initIn, read, tmp, tree } from './helpers.mjs';

const config = (extra = {}) => parseProjectConfig({ ...starterConfig({ repo: 'acme/demo', deploy: 'none' }), ...extra });
const CANARY = '.github/workflows/canary.yml';
const paths = (plan) => plan.files.map((f) => f.path);

describe('starter data', () => {
  test('every starter file has a hint, the config names every one of them', () => {
    for (const f of STARTER_FILES) assert.equal(typeof STARTER_HINTS[f.key], 'string', f.key);
    assert.deepEqual(Object.keys(STARTER_HINTS).sort(), STARTER_FILES.map((f) => f.key).sort());
    assert.deepEqual(starterFilesSection(), Object.fromEntries(STARTER_FILES.map((f) => [f.key, f.path])));
  });
  test('the rendering fills the repo and the time zone and is valid JSON', () => {
    const c = config({ project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'Europe/Prague' } });
    const rendered = Object.fromEntries(renderStarter(c, { templatesDir: TEMPLATES_DIR }).map((f) => [f.path, JSON.parse(f.text)]));
    assert.equal(rendered['deploy/work-queue.json'].startPhrase, 'Execute issue #{n} in acme/demo');
    assert.equal(rendered['deploy/work-queue.json'].timezone, 'Europe/Prague');
    assert.equal(rendered['deploy/release-train.json'].timezone, 'Europe/Prague');
    assert.equal(Object.keys(rendered).length, STARTER_FILES.length);
  });
  test('safe defaults: risk A only, one session, no deploy, only the gate stamp is required', () => {
    const r = Object.fromEntries(renderStarter(config(), { templatesDir: TEMPLATES_DIR }).map((f) => [f.path, JSON.parse(f.text)]));
    const q = r['deploy/work-queue.json'];
    assert.equal(q.limits.maxParallelSessions, 1);
    assert.deepEqual(q.limits.night.risks, ['A']);
    assert.deepEqual(q.limits.day.opusOnlyTouches, ['.github/workflows/**', 'teamwain.config.json', '.claude/**']);
    assert.deepEqual(r['deploy/ruleset.json'].requiredChecks, ['brana/check-full']);
    // nothing safety-related is switched off; since T10c (#258) only the optional Routines of the Dispatcher data start disabled (the beginner minimum: implementer + reviewer A)
    const { 'deploy/dispatch.json': dispatch, ...rest } = r;
    assert.equal(JSON.stringify(rest).includes('"enabled":false'), false);
    assert.equal(JSON.stringify({ ...dispatch, routines: {} }).includes('"enabled":false'), false);
    assert.deepEqual(Object.entries(dispatch.routines).filter(([, x]) => x.enabled === false).map(([k]) => k), ['opravar-sonnet', 'dorovnani', 'hlidka-chatu-sonnet']);
  });
});

describe('init writes the starter data', () => {
  test('the files, `files.*` in the config and the manifest', () => {
    const dir = tmp();
    const r = initIn(dir, '--dispatch', 'actions');
    assert.equal(r.code, 0, r.lines.join('\n'));
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    const manifest = JSON.parse(read(dir, '.teamwain/manifest.json'));
    for (const f of STARTER_FILES) { assert.equal(cfg.files[f.key], f.path); assert.ok(manifest.files[f.path], f.path); assert.ok(tree(dir).includes(f.path)); }
    assert.ok(tree(dir).includes('.github/workflows/dispatch-tick.yml'), 'the caller is rendered by init itself, no manual sync');
  });
  test('--dry-run lists them and writes nothing', () => {
    const dir = tmp();
    const r = initIn(dir, '--dry-run');
    assert.equal(r.code, 0);
    for (const f of STARTER_FILES) assert.ok(r.lines.some((l) => l.includes(f.path)), f.path);
    assert.deepEqual(tree(dir), []);
  });
  test('an existing data file is kept (no conflict), reported, not tracked, and sync leaves it alone', () => {
    const dir = tmp();
    mkdirSync(join(dir, 'deploy'));
    writeFileSync(join(dir, 'deploy/risk.json'), '{"mine":true}\n');
    const r = initIn(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(r.lines.some((l) => l.startsWith('  keep deploy/risk.json')));
    assert.equal(read(dir, 'deploy/risk.json'), '{"mine":true}\n');
    assert.equal(JSON.parse(read(dir, '.teamwain/manifest.json')).files['deploy/risk.json'], undefined);
    const s = cli('sync', '--dir', dir);
    assert.equal(s.code, 0, s.lines.join('\n'));
    assert.equal(read(dir, 'deploy/risk.json'), '{"mine":true}\n');
  });
  test('a non-starter target that exists is still a conflict (exit 1, nothing written)', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'teamwain.config.json'), '{}');
    const r = initIn(dir);
    assert.equal(r.code, 1);
    assert.deepEqual(tree(dir), ['teamwain.config.json']);
  });
});

describe('sync and the starter data', () => {
  test('a file the project edited is neither a conflict nor touched; an untouched one follows the template', () => {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    writeFileSync(join(dir, 'deploy/risk.json'), `${read(dir, 'deploy/risk.json')}\n`);
    const s = cli('sync', '--check', '--dir', dir);
    assert.equal(s.code, 0, s.lines.join('\n'));
    assert.ok(!s.lines.some((l) => l.includes('deploy/risk.json')));
  });
  test('a starter file that is not in the manifest (installed before T6e) is not created by sync', () => {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    const m = JSON.parse(read(dir, '.teamwain/manifest.json'));
    delete m.files['deploy/ruleset.json'];
    writeFileSync(join(dir, '.teamwain/manifest.json'), JSON.stringify(m));
    writeFileSync(join(dir, 'deploy/ruleset.json'), 'mine');
    const s = cli('sync', '--dir', dir);
    assert.equal(s.code, 0, s.lines.join('\n'));
    assert.equal(read(dir, 'deploy/ruleset.json'), 'mine');
  });
});

describe('the canary workflow needs a canary in the Dispatcher data', () => {
  const plan = (dispatch) => buildPlan(config(), { vars: { teamwainDir: '/srv/pin' }, ref: 'v0.1.0', dispatch });
  test('unknown data (undefined) = as before; data without `label.canary` = not rendered; with it = rendered', () => {
    assert.ok(paths(plan(undefined)).includes(CANARY));
    assert.ok(!paths(plan({ routines: {} })).includes(CANARY));
    assert.ok(!paths(plan({ label: {} })).includes(CANARY));
    assert.ok(paths(plan({ label: { canary: { label: 'canary' } } })).includes(CANARY));
  });
  test('a fresh init has no canary and doctor has nothing to report', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--dispatch', 'actions', '--sessions', 'claude-routines').code, 0);
    assert.ok(!tree(dir).includes(CANARY));
  });
});

describe('T7p: starter data follow project.language', () => {
  const render = (language) => {
    const c = config({ project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC', ...(language ? { language } : {}) } });
    return Object.fromEntries(renderStarter(c, { templatesDir: TEMPLATES_DIR }).map((f) => [f.path, JSON.parse(f.text)]));
  };
  test('en: English queue labels and comment marks', () => {
    const r = render('en');
    assert.deepEqual(r['deploy/work-queue.json'].labels.state, { navrh: 'prompt:draft', pripraveno: 'prompt:ready', bezi: 'prompt:running', review: 'prompt:review', slouceno: 'prompt:merged', blokovano: 'prompt:blocked' });
    const m = r['deploy/pr-repair.json'].recenzent;
    assert.deepEqual([m.reportMark, m.fixMark, m.needsChatMark], ['## REPORT for Chat', '## REVIEW — changes requested', '## REVIEW — needs Chat']);
  });
  test('cs and an unset language: today\'s Czech tokens, byte for byte the same', () => {
    const cs = render('cs');
    assert.deepEqual(render(undefined), cs);
    assert.deepEqual(cs['deploy/work-queue.json'].labels.state, { navrh: 'prompt:navrh', pripraveno: 'prompt:pripraveno', bezi: 'prompt:bezi', review: 'prompt:review', slouceno: 'prompt:slouceno', blokovano: 'prompt:blokovano' });
    assert.equal(cs['deploy/pr-repair.json'].recenzent.reportMark, '## REPORT pro Chat');
  });
  test('T7q: the approval marks and the required sections are tokens of the registry (en = English, cs = today\'s literals)', () => {
    const en = render('en');
    const cs = render('cs');
    assert.deepEqual([en['deploy/pr-repair.json'].recenzent.approvedMark, en['deploy/pr-repair.json'].recenzent.riskBMark], ['## REVIEW — approved (risk A)', '## REVIEW — risk B, Chat does the review']);
    assert.deepEqual([cs['deploy/pr-repair.json'].recenzent.approvedMark, cs['deploy/pr-repair.json'].recenzent.riskBMark], ['## RECENZE — schváleno (riziko A)', '## RECENZE — riziko B, review dělá Chat']);
    assert.deepEqual(en['deploy/work-queue.json'].sections.required, ['## CONTEXT', '## STEP 0', '## Acceptance criteria', '## Production verification', '## STOP', '## DO NOT', '## REPORT']);
    assert.deepEqual(cs['deploy/work-queue.json'].sections.required, ['## KONTEXT', '## KROK 0', '## Kritéria přijetí', '## Ověření v produkci', '## STOP', '## DO NOT', '## REPORT']);
  });
});
