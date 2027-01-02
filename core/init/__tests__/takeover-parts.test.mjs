// T94j (#965): in a taken-over project `sync` adds only the parts a person switched on, and what merges or deploys waits for a switch of its own.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { parseProjectConfig } from '#core/config/index.mjs';
import { CAPTAIN_VARIABLE, PART_SWITCHES, TAKEOVER_PARTS } from '#core/config/takeover.mjs';
import { starterConfig } from '../init.mjs';
import { TEMPLATES_DIR, buildPlan } from '../plan.mjs';
import { NEVER, OWN_SWITCH, WORKFLOW_PARTS, partOf, forTakenOver } from '../takeover-parts.mjs';
import { runSync } from '../sync.mjs';
import { cli, initIn, read, tmp, tree } from './helpers.mjs';

// computed URL on purpose, as in helpers.mjs: a literal relative import out of core/ is counted as coupling
const { evalIf } = await import(pathToFileURL(join(TEMPLATES_DIR, '..', 'scripts', 'workflows', '__tests__', 'wf-helpers.mjs')).href);
const CONFIG = 'teamwain.config.json';
const MANIFEST = '.teamwain/manifest.json';
const WF = '.github/workflows/';
const COMPARE = `${WF}takeover-compare.yml`;
const templates = () => readdirSync(join(TEMPLATES_DIR, 'workflows')).filter((f) => f.endsWith('.yml'));
const snapshot = (dir) => Object.fromEntries(tree(dir).map((p) => [p, read(dir, p)]));
const added = (dir, before) => tree(dir).filter((p) => !(p in before));
const sync = (dir, o = {}) => runSync({ dir, lang: 'en', ref: 'v1.0.0', ...o });

/** A project with automation of its own and the settings of the first takeover; `takeover` = the section. */
function takenOver(takeover, more = {}) {
  const dir = tmp();
  const put = (path, text) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text); };
  put(CONFIG, JSON.stringify({ ...starterConfig({ repo: 'acme/shop', deploy: 'none' }), ...more, takeover }));
  put('teamwain.templates.json', JSON.stringify({ schemaVersion: 1, vars: { teamwainDir: '/srv/pin' } }));
  put('CLAUDE.md', 'our rules\n');
  put(`${WF}release-captain.yml`, 'name: ours\n');
  return dir;
}
const setParts = (dir, takeover) => writeFileSync(join(dir, CONFIG), JSON.stringify({ ...JSON.parse(read(dir, CONFIG)), takeover }));

describe('sync', () => {
  test('T104: checked websites come with the part that starts the AI, the permission never without its rule', () => {
    const RULE = '.claude/rules/proverene-weby.md', trust = { actors: ['acme'], sites: ['docs.example.com'] }, dir = takenOver({ parts: ['dispatch'] }, { trust }), before = snapshot(dir); assert.equal(sync(dir).code, 0);
    assert.match(read(dir, '.claude/settings.json'), /WebFetch\(domain:docs\.example\.com\)/); assert.match(read(dir, RULE), /docs\.example\.com/); assert.ok(!(RULE in before)); writeFileSync(join(dir, CONFIG), JSON.stringify({ ...JSON.parse(read(dir, CONFIG)), trust: { actors: ['acme'] } })); assert.equal(sync(dir).code, 0); assert.ok(!tree(dir).includes(RULE)); assert.doesNotMatch(read(dir, '.claude/settings.json'), /docs\.example\.com/);
    writeFileSync(join(dir, CONFIG), JSON.stringify({ ...JSON.parse(read(dir, CONFIG)), trust })); sync(dir); const holds = () => /careful: \.claude\/rules\/proverene-weby\.md stays here[^\n]*without asking/.test(sync(dir).lines.join('\n')); assert.equal(holds(), false); setParts(dir, { parts: ['reports'] }); assert.ok(holds(), 'switched off: the permission holds on, and it is said');
    writeFileSync(join(dir, CONFIG), JSON.stringify({ ...JSON.parse(read(dir, CONFIG)), trust: { actors: ['acme'] } })); assert.ok(holds(), 'also after the last website is gone'); rmSync(join(dir, RULE)); assert.equal(holds(), false);
    const off = takenOver({ parts: ['reports'] }, { trust }); assert.equal(sync(off).code, 0); assert.ok(!tree(off).some((p) => p === RULE || p === '.claude/settings.json'));
  });
  test('nothing switched on = nothing added, also with a forgotten or an empty list; comparing has a switch of its own', () => {
    for (const takeover of [{}, { parts: [] }, { compare: 'off' }, { readyPulls: 5 }]) {
      const dir = takenOver(takeover);
      const before = snapshot(dir);
      assert.equal(sync(dir).code, 0);
      assert.deepEqual(added(dir, before), [MANIFEST], JSON.stringify(takeover));
      assert.equal(sync(dir, { check: true }).code, 0);
      for (const [path, text] of Object.entries(before)) assert.equal(read(dir, path), text, path);
    }
    const dir = takenOver({ compare: 'on' });
    const before = snapshot(dir);
    sync(dir);
    assert.deepEqual(added(dir, before), [COMPARE, MANIFEST]);
  });
  test('one part adds the workflows of that part and no other; the report names both sides', () => {
    for (const part of TAKEOVER_PARTS) {
      const dir = takenOver({ parts: [part] });
      const before = snapshot(dir);
      const { lines } = sync(dir);
      // the template is named like its library workflow; only the nightly run is installed as teamwain-nightly.yml (T107B)
      const calls = added(dir, before).filter((p) => p.startsWith(WF)).map((p) => (p === `${WF}teamwain-nightly.yml` ? undefined : /teamwain-lib-([a-z-]+\.yml)@/.exec(read(dir, p))?.[1]) ?? p.slice(WF.length));
      assert.ok(calls.length, part);
      assert.deepEqual(calls.filter((f) => !WORKFLOW_PARTS[part].includes(f)), [], part);
      assert.ok(lines.includes(`taken-over project: switched on: ${part}; switched off, nothing of it is added: ${TAKEOVER_PARTS.filter((p) => p !== part).join(', ')}`), lines.join('\n'));
      assert.equal(sync(dir, { check: true }).code, 0);
    }
  });
  test('a newer version changes only what the takeover wrote: no new file, a part switched off again is neither updated nor deleted nor called an orphan', () => {
    const dir = takenOver({ parts: ['checks', 'merge'] });
    sync(dir);
    setParts(dir, { parts: ['checks'] });
    const before = snapshot(dir);
    const { code, lines, pinsStay } = sync(dir, { ref: 'v2.0.0' });
    assert.equal(code, 0);
    assert.ok(pinsStay.includes(`${WF}teamwain-captain.yml`), 'T268: doctor names it instead of advising `sync`');
    assert.deepEqual(added(dir, before), []);
    assert.match(read(dir, `${WF}pr-tests.yml`), /@v2\.0\.0/);
    const captain = `${WF}teamwain-captain.yml`;
    assert.equal(read(dir, captain), before[captain]);
    assert.ok(JSON.parse(read(dir, MANIFEST)).files[captain], 'still ours, so the removal can delete it');
    const stay = lines.find((l) => l.startsWith('files of switched-off parts'));
    assert.ok(stay.includes(captain));
    assert.doesNotMatch(lines.join('\n'), /orphan/);
  });
  test('rules of the takeover are kept up to date, a missing one is not added; a file of the project can be taken over only with its part on', () => {
    const dir = takenOver({ parts: [] });
    const rule = '.claude/rules/brana-git.md';
    const plain = tmp();
    initIn(plain);
    const { [rule]: entry } = JSON.parse(read(plain, MANIFEST)).files;
    mkdirSync(join(dir, '.claude/rules'), { recursive: true });
    mkdirSync(join(dir, '.teamwain'), { recursive: true });
    writeFileSync(join(dir, rule), read(plain, rule));
    writeFileSync(join(dir, `${WF}pr-tests.yml`), 'name: own tests\n');
    writeFileSync(join(dir, MANIFEST), JSON.stringify({ schemaVersion: 1, ref: 'v1.0.0', files: { [rule]: entry }, own: [`${WF}pr-tests.yml`] }));
    const before = snapshot(dir);
    assert.deepEqual([sync(dir).code, added(dir, before)], [0, []]);
    const refused = sync(dir, { adopt: [`${WF}pr-tests.yml`] });
    assert.deepEqual([refused.code, read(dir, `${WF}pr-tests.yml`)], [2, 'name: own tests\n']);
    assert.match(refused.lines.at(-1), /takeover\.parts/);
    setParts(dir, { parts: ['checks'] });
    assert.equal(sync(dir, { adopt: [`${WF}pr-tests.yml`] }).code, 0);
    assert.match(read(dir, `${WF}pr-tests.yml`), /teamwain-lib-pr-tests/);
  });
  test('an unknown part is an error and nothing is written', () => {
    const dir = takenOver({ parts: ['merging'] });
    const before = snapshot(dir);
    assert.equal(sync(dir).code, 2);
    assert.deepEqual(snapshot(dir), before);
  });
  test('a part that is off needs no values: the settings of its deployment may be missing', () => {
    const settings = { adapters: { deploy: 'firebase' } };
    assert.equal(sync(takenOver({ parts: ['reports'] }, settings)).code, 0);
    const on = sync(takenOver({ parts: ['deploy'] }, settings));
    assert.deepEqual([on.code, on.lines.some((l) => l.includes('workflows.wifProvider'))], [2, true]);
  });
});

test('an ordinary project is not touched by any of it: every caller is there, waits for the common switch and has no new line', () => {
  const dir = tmp();
  initIn(dir);
  const before = snapshot(dir);
  const r = cli('sync', '--dir', dir);
  assert.deepEqual([r.code, r.lines.length, snapshot(dir)], [0, 1, before]);
  const text = Object.values(before).join('\n');
  assert.ok(before[`${WF}teamwain-captain.yml`].includes('\n  group: release-train\n') && `${WF}setup-check.yml` in before);
  assert.doesNotMatch(text, /TEAMWAIN_(?:MERGE|DEPLOY)_ENABLED|enabled-variable|teamwain-release-train/);
});

describe('the own switch', () => {
  test('every template of a workflow belongs to exactly one part; a new one without a part is never installed', () => {
    const all = [...Object.values(WORKFLOW_PARTS).flat(), ...OWN_SWITCH, ...NEVER];
    assert.deepEqual([...all].sort(), templates().sort(), 'add the new template to WORKFLOW_PARTS (core/init/takeover-parts.mjs)');
    assert.deepEqual(Object.keys(WORKFLOW_PARTS), [...TAKEOVER_PARTS]);
    assert.equal(partOf('workflows/brand-new.yml'), 'never');
  });

  const deciding = Object.entries(PART_SWITCHES).flatMap(([part, name]) => WORKFLOW_PARTS[part].filter((f) => !['brake-train.yml', 'branches-cleanup.yml', 'teamwain-nightly.yml'].includes(f)).map((file) => ({ file, name })));
  const template = (file) => readFileSync(join(TEMPLATES_DIR, 'workflows', file), 'utf8');
  const bare = (expr) => expr.replace(/^\$\{\{\s*|\s*\}\}$/g, '');
  const condition = (job) => bare(job.if).split(') && (')[0].replace(/^\((?=vars)/, '');

  test('no job of what merges or deploys starts without it: missing, unclear or the switch of an older automation = off', () => {
    for (const { file, name } of deciding) {
      const text = forTakenOver(template(file), file);
      assert.doesNotMatch(text, new RegExp(CAPTAIN_VARIABLE), file);
      const [was, now] = [parse(template(file)), parse(text)];
      assert.deepEqual(Object.keys(now.jobs), Object.keys(was.jobs), file);
      for (const [id, job] of Object.entries(now.jobs)) {
        const starts = (vars) => evalIf(bare(job.if), { 'github.event_name': 'schedule', ...vars });
        for (const off of [{}, { [`vars.${name}`]: '' }, { [`vars.${name}`]: 'yes' }, { [`vars.${name}`]: '1' }, { [`vars.${name}`]: 'false' }, { [`vars.${CAPTAIN_VARIABLE}`]: 'true' }]) assert.ok(!starts(off), `${file} › ${id} ${JSON.stringify(off)}`);
        assert.ok(evalIf(condition(job), { [`vars.${name}`]: 'true' }), `${file} › ${id}`);
        const own = was.jobs[id].if;
        assert.ok(own === undefined ? !job.if.includes(') && (') : job.if.includes(`) && (${bare(own)}) }}`), `${file} › ${id}: the condition it had must stay`);
        delete job.if;
        delete was.jobs[id].if;
      }
      const call = Object.values(now.jobs)[0].with ?? {};
      if (['captain.yml', 'window.yml'].includes(file)) assert.equal(call['enabled-variable'], name);
      for (const input of ['enabled-variable', 'group-prefix']) delete call[input];
      for (const doc of [now, was]) delete doc.concurrency?.group; // its own test below
      assert.deepEqual(now, was, `${file}: nothing else may change`);
    }
  });
  test('only a rehearsal started by hand goes through while it is off', () => {
    const file = 'deploy-functions.yml';
    const job = parse(forTakenOver(template(file), file)).jobs.functions;
    const starts = (event, dry) => evalIf(bare(job.if), { 'github.event_name': event, 'inputs.dry_run': dry });
    assert.deepEqual([starts('workflow_dispatch', true), starts('workflow_dispatch', false), starts('push', true)], [true, false, false]);
    assert.doesNotMatch(forTakenOver(template('ship-workflows.yml'), 'ship-workflows.yml'), /inputs\.dry_run/);
  });
  test('a caller is never in a group of the workflow it calls (GitHub cancels such a run), in an ordinary project neither', () => {
    const groups = (value) => (Array.isArray(value) ? value.flatMap(groups) : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => (k === 'concurrency' ? [v.group ?? v] : groups(v))) : []);
    const called = (doc) => Object.values(doc.jobs).flatMap(({ uses, with: input = {} }) => {
      const lib = /\.github\/workflows\/([^@]+)@/.exec(uses ?? '')?.[1];
      if (!lib) return [];
      const inner = parse(readFileSync(join(TEMPLATES_DIR, '..', '.github', 'workflows', lib), 'utf8'));
      return [...groups(inner).map((g) => g.replace('${{ inputs.group-prefix }}', input['group-prefix'] ?? '')), ...called(inner)];
    });
    const start = (group) => group.split('${{')[0]; // the rest is known only at the run, so two names may meet unless their fixed starts differ
    const meet = (a, b) => (a.includes('${{') || b.includes('${{') ? start(a).startsWith(start(b)) || start(b).startsWith(start(a)) : a === b);
    let pairs = 0;
    for (const file of templates()) for (const text of [template(file), forTakenOver(template(file), file)]) {
      const doc = parse(text);
      for (const own of groups(doc)) for (const other of called(doc)) { pairs++; assert.ok(!meet(own, other), `${file}: ${own} × ${other}`); }
    }
    assert.ok(pairs >= 2, String(pairs));
    assert.ok(meet('teamwain-pr-tests-${{ a }}', 'teamwain-pr-tests-${{ b }}'));
  });
  test('`reports` and `issues` start no script that changes labels, branches or pull requests', async () => {
    const root = join(TEMPLATES_DIR, '..');
    const { TASKS } = await import(pathToFileURL(join(root, 'scripts', 'workflows', 'run-task.mjs')).href);
    const CHANGES = /'(?:DELETE|PUT)'|'POST', `[^`]*\/issues\/[^`]*\/labels|'(?:PATCH|POST)', `[^`]*\/pulls|\bmutation\b/;
    const loaded = (path, seen = new Set()) => {
      if (seen.has(path)) return seen;
      seen.add(path);
      for (const [, from] of readFileSync(path, 'utf8').matchAll(/(?:from|import\()\s*'((?:#core|#adapters|\.)[^']+)'/g)) loaded(from.startsWith('#') ? join(root, from.slice(1)) : join(path, '..', from), seen);
      return seen;
    };
    const changing = (file) => [...read(root, `.github/workflows/teamwain-lib-${file}`).matchAll(/^\s+task: (\S+)$/gm)].flatMap(([, task]) => [...loaded(join(root, TASKS[task]))]).filter((path) => CHANGES.test(readFileSync(path, 'utf8')));
    for (const file of [...WORKFLOW_PARTS.reports, ...WORKFLOW_PARTS.issues]) assert.deepEqual(changing(file), [], file);
    for (const file of ['night-summary.yml', 'pr-health.yml']) assert.ok(changing(file).length, `${file} changes them, so the test sees it`);
  });
  test('no name of a `concurrency` group is shared with the older automation: even a skipped run would cancel a waiting one', () => {
    const groups = (value) => (Array.isArray(value) ? value.flatMap(groups) : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => (k === 'concurrency' ? [v.group ?? v] : groups(v))) : []);
    let seen = 0;
    for (const file of templates()) {
      const doc = parse(forTakenOver(template(file), file));
      for (const group of groups(doc)) { seen++; assert.match(group, /^teamwain-/, file); }
      for (const { uses, with: input = {} } of Object.values(doc.jobs)) {
        const lib = /\.github\/workflows\/([^@]+)@/.exec(uses ?? '')?.[1];
        for (const group of lib ? groups(parse(readFileSync(join(TEMPLATES_DIR, '..', '.github', 'workflows', lib), 'utf8'))) : []) assert.ok(group.startsWith('teamwain-') || (group.startsWith('${{ inputs.group-prefix }}') && input['group-prefix'] === 'teamwain-'), `${lib}: ${group}`);
      }
    }
    assert.ok(seen > 35);
    assert.match(forTakenOver(template('unblock-on-push.yml'), 'unblock-on-push.yml'), /^ {2}group: teamwain-own-release-unblock-\$\{\{/m);
  });
  test('`reports` has no right to write, neither in the caller nor in the library', () => {
    const rights = (doc) => [doc.permissions, ...Object.values(doc.jobs).map((j) => j.permissions)].flatMap((p) => (typeof p === 'object' && p ? Object.values(p) : [p])).filter((v) => ![undefined, 'read', 'none'].includes(v));
    for (const file of WORKFLOW_PARTS.reports) for (const text of [template(file), readFileSync(join(TEMPLATES_DIR, '..', '.github', 'workflows', `teamwain-lib-${file}`), 'utf8')]) assert.deepEqual(rights(parse(text)), [], file);
    assert.deepEqual(rights(parse(template('branches-cleanup.yml'))), ['write']);
  });
  test('the branch cleanup only rehearses until its switch is on, on schedule too', () => {
    const file = 'branches-cleanup.yml';
    const { live } = parse(forTakenOver(template(file), file)).jobs.cleanup.with;
    assert.equal(live, "${{ vars.TEAMWAIN_CLEANUP_ENABLED == 'true' && 'true' || 'false' }}");
    const lib = parse(readFileSync(join(TEMPLATES_DIR, '..', '.github', 'workflows', `teamwain-lib-${file}`), 'utf8'));
    assert.equal(lib.on.workflow_call.inputs.live.default, 'true', 'an ordinary project does not change');
    const [, dry] = /^\$\{\{ (.+) && '--dry-run' \|\| '--ostre' \}\}$/.exec(lib.jobs.cleanup.steps.find((s) => s.with?.args).with.args);
    const rehearses = (input, event, manual) => evalIf(dry, { 'inputs.live': input, 'github.event_name': event, 'inputs.dry-run': manual });
    assert.deepEqual([rehearses('false', 'schedule', 'false'), rehearses('', 'schedule', 'false'), rehearses('false', 'workflow_dispatch', 'false')], [true, true, true]);
    assert.deepEqual([rehearses('true', 'schedule', 'false'), rehearses('true', 'workflow_dispatch', 'true'), rehearses('true', 'workflow_dispatch', 'false')], [false, true, false]);
  });
  test('T107B: the nightly run passes the same switch on to its first job only; the daily summary there does not wait for the variable of the older automation', () => {
    const doc = parse(forTakenOver(template('teamwain-nightly.yml'), 'teamwain-nightly.yml', 'workflows/teamwain-nightly.yml'));
    assert.equal(doc.jobs.nightly.with.live, "${{ vars.TEAMWAIN_CLEANUP_ENABLED == 'true' && 'true' || 'false' }}");
    assert.equal(doc.jobs.hunt.with.live, undefined);
    assert.equal(parse(template('day-summary.yml')).jobs.summary.if, "${{ github.event_name != 'schedule' || vars.RELEASE_TRAIN_ENABLED == 'true' }}");
    assert.equal(parse(forTakenOver(template('day-summary.yml'), 'day-summary.yml')).jobs.summary.if, undefined);
  });
  test('the brake keeps its jobs without a switch; an unknown shape is an error, never a workflow without the switch', () => {
    for (const file of [...WORKFLOW_PARTS.checks, 'brake-train.yml']) assert.deepEqual(parse(forTakenOver(template(file), file)).jobs, parse(template(file)).jobs, file);
    assert.throws(() => forTakenOver('on: push\n', 'hotfix.yml'), /no job found/);
    assert.throws(() => forTakenOver('jobs:\n  a:\n    if: >-\n      x\n', 'hotfix.yml'), /unknown shape/);
    assert.throws(() => forTakenOver('jobs:\n  a:\n    uses: x\n', 'captain.yml'), /no single `with:`/);
  });
  test('the plan renders the callers with it', () => {
    const plan = buildPlan(parseProjectConfig({ ...starterConfig({ repo: 'acme/shop', deploy: 'pages' }), takeover: { parts: ['merge', 'deploy'] } }), { vars: { teamwainDir: '/srv/pin' }, ref: 'v1' });
    const text = (name) => plan.files.find((f) => f.path === WF + name).text;
    for (const name of ['teamwain-captain.yml', 'teamwain-ship-workflows.yml']) assert.match(text(name), /if: \$\{\{ vars\.TEAMWAIN_MERGE_ENABLED == 'true'/);
    for (const name of ['teamwain-window.yml', 'deploy-pages.yml', 'hotfix.yml']) assert.match(text(name), /if: \$\{\{ \(?vars\.TEAMWAIN_DEPLOY_ENABLED == 'true'/);
  });
});
