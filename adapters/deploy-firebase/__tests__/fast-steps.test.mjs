// Fast-deploy steps - node --test (pure functions, no network). Ported from the upstream fast-deploy test on a synthetic project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFastSteps, CRITICAL_GROUP, MAX_PER_COMMAND, onlyArg } from '../lib/fast-steps.mjs';
import { selectSteps } from '../lib/server-steps.mjs';
import { STATUS } from '../lib/plan.mjs';
import { UNIT_STATUS } from '#core/adapters/contract.mjs';
import { CANARY, MAP as map, REGISTRY as registry, fullPlan } from './steps-fixture.mjs';

const UNFROZEN = registry.functions.filter((f) => f.class !== 'frozen').length;
const build = (over = {}) => buildFastSteps({ plan: fullPlan(), map, registry, eventCanary: CANARY, ...over });

test('real plan: all unfrozen functions in account groups, at most 10 per command (synthetic project)', () => {
  const { steps, skipped, errors } = build();
  assert.deepEqual(errors, []);
  assert.deepEqual(skipped, []);
  assert.equal(steps.reduce((n, s) => n + s.names.length, 0), UNFROZEN);
  const all = steps.flatMap((s) => s.names);
  assert.equal(new Set(all).size, all.length);        // no function twice
  assert.ok(!all.includes('legacy'));
});

test('podskupiny téže skupiny: souvislé, jen poslední má groupLast, součet jmen = groupNames, žádný příkaz > 10 / critical > 6', () => {
  const { steps } = build();
  const byGroup = new Map();
  steps.forEach((s, i) => (byGroup.get(s.group) ?? byGroup.set(s.group, []).get(s.group)).push({ s, i }));
  for (const [g, list] of byGroup) {
    const idx = list.map((x) => x.i);
    assert.deepEqual(idx, Array.from({ length: idx.length }, (_, k) => idx[0] + k), `group ${g} is not contiguous`);
    assert.deepEqual(list.map((x) => x.s.part), list.map((_, k) => k + 1));
    assert.equal(list.filter((x) => x.s.groupLast).length, 1);
    assert.equal(list[list.length - 1].s.groupLast, true);
    assert.deepEqual(list.flatMap((x) => x.s.names).sort(), [...list[0].s.groupNames].sort());
    for (const { s } of list) assert.ok(s.names.length <= (s.kind === 'critical' ? CRITICAL_GROUP : MAX_PER_COMMAND));
  }
});

test('dělení: skupina o 25 funkcích = příkazy 10+10+5; maxPerCommand lze snížit', () => {
  const web = build().steps.filter((s) => s.phase === 'callable' && s.account === 'svc-web' && s.codebase === 'default');
  assert.deepEqual(web.map((s) => s.names.length), [10, 10, 5]);
  const small = build({ maxPerCommand: 4 });
  assert.ok(small.steps.filter((s) => s.kind === 'batch').every((s) => s.names.length <= 4));
  assert.equal(small.steps.reduce((n, s) => n + s.names.length, 0), UNFROZEN);
});

test('pořadí: event kanárek první, pak event, callable, rozvrhy, critical, admin nakonec', () => {
  const { steps } = build();
  assert.equal(steps[0].phase, 'event-canary');
  assert.deepEqual(steps[0].names, [CANARY]);
  const phases = steps.map((s) => s.phase);
  const order = ['event-canary', 'event', 'callable', 'schedule', 'critical', 'admin-callable', 'admin-schedule', 'admin-critical'];
  const idx = phases.map((p) => order.indexOf(p));
  assert.deepEqual([...idx].sort((a, b) => a - b), idx, `phase order: ${phases.join(',')}`);
  assert.deepEqual(steps.slice(-3).map((s) => s.phase), ['admin-callable', 'admin-schedule', 'admin-critical']);
  assert.equal(build({ eventCanary: null }).steps.some((s) => s.phase === 'event-canary'), false);   // no canary configured -> no canary phase
});

test('skupina účtu se dělí na podskupiny po nejvýš 10 funkcích (dokumentace Firebase), critical po nejvýš 6', () => {
  const { steps } = build();
  const web = steps.filter((s) => s.phase === 'callable' && s.account === 'svc-web' && s.codebase === 'default');
  assert.ok(web.every((s) => s.groupNames.length === 25 && s.parts === 3));
  assert.deepEqual(web.map((s) => s.part), [1, 2, 3]);
  assert.deepEqual(web.map((s) => s.groupLast), [false, false, true]);      // smoke and logs only after the last sub-group
  for (const s of steps.filter((x) => x.kind === 'batch')) assert.ok(s.names.length <= MAX_PER_COMMAND, s.names.join());
  const crit = steps.filter((x) => x.phase === 'critical' && x.account === 'svc-web');
  assert.deepEqual(crit.map((s) => s.names.length), [6, 2]);
  assert.deepEqual(steps.find((s) => s.names.includes('adminRecover')).names, ['adminRecover']);   // critical + admin is always alone
  for (const s of steps) {
    assert.match(s.kind, /^(batch|critical)$/);
    assert.ok(s.only.split(',').every((x) => x.startsWith(`functions:${s.codebase}:`)));
  }
});

test('--server: funkce účtů bez actAs se přeskočí, nikdy nejdou přes server', () => {
  const r = build({ actAsOnly: true });
  assert.equal(r.steps.some((s) => s.account === 'svc-admin' || s.account === 'svc-copy'), false);
  assert.equal(r.skipped.length, 4);      // 3 admin + 1 copy
  assert.ok(r.skipped.every((k) => /no actAs/.test(k.reason)));
});

test('--include-critical false a --include-admin false přeskočí a vrátí v skipped', () => {
  const r = build({ includeCritical: false, includeAdmin: false });
  assert.equal(r.steps.some((s) => s.kind === 'critical'), false);
  assert.equal(r.steps.some((s) => s.account === 'svc-admin'), false);
  assert.ok(r.skipped.some((k) => /critical/.test(k.reason)) && r.skipped.some((k) => k.reason.includes('admin')));
});

test('chyby: plán s chybou, zamčená funkce v plánu, funkce bez přiřazení, překlep v only', () => {
  assert.ok(build({ plan: { ...fullPlan(), errors: ['frozen'] } }).errors.length);
  const plan = fullPlan();
  plan.rows.find((r) => r.name === 'legacy').status = UNIT_STATUS.changed;
  assert.match(build({ plan }).errors.join(), /frozen/);
  const noMap = { ...map, functions: Object.fromEntries(Object.entries(map.functions).filter(([n]) => n !== 'mailer')) };
  assert.match(build({ map: noMap }).errors.join(), /mailer/);
  assert.match(build({ only: ['neexistuje'] }).errors.join(), /neexistuje/);
});

test('dlouhý --only se dělí podle délky (Windows cmd limit), jinak zůstává jeden příkaz', () => {
  const { steps } = build({ maxChars: 120 });
  assert.ok(steps.every((s) => s.only.length <= 120 || s.names.length === 1));
  assert.ok(steps.length > build().steps.length);
});

test('onlyArg: jmenovitý tvar functions:<cb>:<fn>', () => {
  assert.equal(onlyArg('mail', ['x', 'y']), 'functions:mail:x,functions:mail:y');
});

// server-steps: selection from a plan that carries `steps`
const row = (name, codebase = 'default', status = STATUS.changed, cls = 'normal') => ({ name, codebase, status, class: cls });
const step = (kind, codebase, names) => ({ kind, codebase, names });
const plan = (over = {}) => ({
  rows: [row('a'), row('b'), row('crit', 'default', STATUS.changed, 'critical'), row('m1', 'mail'), row('same', 'default', STATUS.same)],
  steps: [step('batch', 'default', ['a', 'b']), step('critical', 'default', ['crit']), step('batch', 'mail', ['m1'])],
  errors: [], exitCode: 0, ...over,
});

test('bez filtru: vše kromě critical (ten je přeskočen)', () => {
  const r = selectSteps({ plan: plan() });
  assert.deepEqual(r.steps.map((s) => s.names), [['a', 'b'], ['m1']]);
  assert.deepEqual(r.skipped.map((s) => s.names), [['crit']]);
});

test('includeCritical: critical zůstává SAMA v kroku', () => {
  const r = selectSteps({ plan: plan(), includeCritical: true });
  assert.deepEqual(r.steps.map((s) => [s.kind, s.names]), [['batch', ['a', 'b']], ['critical', ['crit']], ['batch', ['m1']]]);
  assert.equal(r.skipped.length, 0);
});

test('codebase filtr', () => {
  assert.deepEqual(selectSteps({ plan: plan(), codebase: 'mail' }).steps.map((s) => s.only), ['functions:mail:m1']);
});

test('only: odebere jména z dávky, prázdný krok zmizí', () => {
  assert.deepEqual(selectSteps({ plan: plan(), only: ['b'] }).steps.map((s) => s.names), [['b']]);
});

test('only: překlep, BEZE ZMĚNY a cizí codebase = chyba', () => {
  assert.match(selectSteps({ plan: plan(), only: ['zzz'] }).errors[0], /neither in the code/);
  assert.match(selectSteps({ plan: plan(), only: ['same'] }).errors[0], /SAME/);
  assert.match(selectSteps({ plan: plan(), codebase: 'default', only: ['m1'] }).errors[0], /belongs to codebase 'mail'/);
});

test('chyba plánu (frozen) = žádné kroky', () => {
  const r = selectSteps({ plan: plan({ errors: ['change in a frozen function'], exitCode: 1 }) });
  assert.equal(r.steps.length, 0);
  assert.ok(r.errors.length >= 1);
});

test('#1256: deployerActAs "false" (řetězec) → actAs false, funkce účtu jdou do skipped', () => {
  const fn = registry.functions.find((f) => f.class !== 'frozen');
  const acc = map.functions[fn.name].target;
  const bad = { ...map, accounts: { ...map.accounts, [acc]: { ...map.accounts[acc], deployerActAs: 'false' } } };
  const { skipped } = buildFastSteps({ plan: fullPlan(), map: bad, registry, eventCanary: CANARY, actAsOnly: true });
  assert.ok(skipped.some((s) => s.names.includes(fn.name)));
});
