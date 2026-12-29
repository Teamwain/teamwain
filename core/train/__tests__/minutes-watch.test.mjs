// T69h (#650): minutes watch — levels, decisions, text, orchestration (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WARN_PCT, BRAKE_PCT, minutesLevel, watchDecision, watchText, quotaFor, periodOf, watchMode, MINUTES_BRAKE_MARKER } from '#core/train/minutes-watch.mjs';
import { runMinutesWatch } from '#core/train/minutes-watch-run.mjs';
import { osMultiplier, monthStartIso, estimateActionsMinutes } from '#core/train/actions-minutes.mjs';

const lv = (pct) => minutesLevel({ used: pct, included: 100 });
const NOW = new Date('2026-12-19T05:00:00Z');

test('levels: boundaries 79.99 / 80 / 94.99 / 95 / 150', () => {
  assert.deepEqual([79.99, 80, 94.99, 95, 150].map(lv), ['ok', 'warn', 'warn', 'brake', 'brake']);
  assert.equal(WARN_PCT, 80); assert.equal(BRAKE_PCT, 95);
});
test('levels: bad input is unknown, never brake', () => {
  for (const [used, included] of [[50, 0], [50, NaN], [50, -3], [NaN, 100], [0, 100], [50, Infinity]]) assert.equal(minutesLevel({ used, included }), 'unknown');
});
test('decision: an incomplete estimate is a lower bound — it may pull the brake', () => {
  assert.equal(watchDecision({ level: 'brake', incomplete: true }).pullBrake, true);
  assert.equal(watchDecision({ level: 'brake' }).pullBrake, true);
});
test('decision: brake closed this month → no new brake', () => assert.equal(watchDecision({ level: 'brake', brakeClosedThisMonth: true }).pullBrake, false));
test('decision: open brake → no second issue', () => assert.equal(watchDecision({ level: 'brake', brakeOpen: true }).pullBrake, false));
test('decision: same level twice = one notification, warn → brake notifies again', () => {
  assert.equal(watchDecision({ level: 'warn', notified: 'none' }).notify, 'warn');
  assert.equal(watchDecision({ level: 'warn', notified: 'warn' }).notify, 'none');
  assert.equal(watchDecision({ level: 'brake', notified: 'warn' }).notify, 'brake');
});
test('new month resets the period key', () => assert.notEqual(periodOf(NOW), periodOf(new Date('2027-01-01T00:00:00Z'))));
test('public repo → unlimited quota; plan quotas', () => {
  assert.equal(quotaFor({}, { isPublic: true }), Infinity);
  assert.equal(quotaFor({ plan: 'free' }), 2000); assert.equal(quotaFor({}), 2000, 'T280: no plan = the free account'); assert.equal(quotaFor({ plan: 'Enterprise' }), 50000);
  assert.ok(Number.isNaN(quotaFor({ plan: 'entrprise' })), 'unknown plan = NaN');
});
test('text: warn and brake', () => {
  const warn = watchText({ level: 'warn', used: 2400, included: 3000, now: NOW });
  assert.match(warn, /80 % balíčku \(podle ceny strojů \$14\.40 z \$18\.00\) → tempo ~\$0\.76 za den/);
  for (const text of [warn, watchText({ level: 'brake', used: 2900, included: 3000, now: NOW })]) assert.doesNotMatch(text, /zbývá|\d min/, 'what the account has left is unknown and the converted minutes are not real ones');
  assert.match(watchText({ level: 'brake', used: 2900, included: 3000, now: NOW, braked: true }), /brzda vlaku zatažena/);
  assert.equal(watchText({ level: 'ok', used: 1, included: 100, now: NOW }), '');
});
test('os multiplier and month window; estimate with since', async () => {
  assert.equal(osMultiplier({ labels: ['macos-14'] }), 10); assert.equal(osMultiplier({ labels: ['windows-latest'] }), 2); assert.equal(osMultiplier({}), 1);
  assert.equal(monthStartIso(NOW), '2026-12-01T00:00:00Z');
  const paths = [];
  const client = { call: async (m, p) => { paths.push(p); return p.includes('/jobs') ? { jobs: [{ runner_name: 'GitHub Actions 1', labels: ['macos'], started_at: '2026-12-02T10:00:00Z', completed_at: '2026-12-02T10:01:00Z' }] } : { workflow_runs: [{ id: 1 }] }; } };
  const r = await estimateActionsMinutes(client, NOW, { since: monthStartIso(NOW) });
  assert.equal(r.minutes, 10); assert.match(paths[0], /2026-12-01T00%3A00%3A00Z/);
});

// T280: from 80 % up the watch also opens the one warning issue; these tests are about the brake
const brakes = (writes) => writes.filter(([m, p, b]) => m === 'POST' && p === '/issues' && b.body.includes(MINUTES_BRAKE_MARKER));
const mk = ({ minutes, incomplete = false, brake = [], closed = [], priv = true, fail = false, plan, mode = 'brake' }) => {
  const writes = []; const sent = []; const logs = [];
  const client = { call: async (m, p, b) => { if (m === 'GET') return { private: priv }; writes.push([m, p, b]); return {}; }, paginate: async (p) => (p.includes('state=closed') ? closed : brake) };
  const estimate = async () => { if (fail) throw new Error('boom'); return { minutes, incomplete }; };
  const run = (dryRun = false) => runMinutesWatch({ client, cfg: { plan, minutesWatch: mode, labels: { platformBrake: 'platform-brake' } }, now: NOW, dryRun, runUrl: 'https://x/run', send: async (t) => sent.push(t), log: (l) => logs.push(l), estimate });
  return { run, writes, sent, logs };
};
test('run: 95 % opens one brake issue and notifies; DRY_RUN writes nothing', async () => {
  const a = mk({ minutes: 2900 }); await a.run();
  assert.equal(brakes(a.writes).length, 1); assert.equal(a.sent.length, 1);
  const b = mk({ minutes: 2900 }); await b.run(true);
  assert.equal(b.writes.length, 0); assert.equal(b.sent.length, 0);
});
test('run: open brake / incomplete → no issue; read failure → no brake', async () => {
  const a = mk({ minutes: 2900, brake: [{ number: 5 }] }); await a.run(); assert.equal(brakes(a.writes).length, 0);
  const b = mk({ minutes: 2900, incomplete: true }); await b.run();
  assert.equal(brakes(b.writes).length, 1, 'lower bound >= 95 % brakes'); assert.match(b.sent[0], /145 % balíčku.*odhad: spočítané jen nejnovější běhy/);
  const b2 = mk({ minutes: 2500, incomplete: true }); await b2.run(); assert.equal(brakes(b2.writes).length, 0); assert.match(b2.sent[0], /odhad: spočítané jen nejnovější běhy/);
  const c = mk({ minutes: 0, fail: true }); const r = await c.run(); assert.equal(r.error, true); assert.equal(c.writes.length, 0);
});
test('run: public repo does nothing', async () => {
  const a = mk({ minutes: 9999, priv: false }); const r = await a.run(); assert.equal(r.skipped, true); assert.equal(a.sent.length, 0);
});
test('run: brake closed this month → no new brake; closed last month → brake allowed', async () => {
  const a = mk({ minutes: 2900, closed: [{ number: 7, body: MINUTES_BRAKE_MARKER, closed_at: '2026-12-10T08:00:00Z' }] }); await a.run();
  assert.equal(brakes(a.writes).length, 0); assert.doesNotMatch(a.sent[0] ?? '', /zatažena/);
  const b = mk({ minutes: 2900, closed: [{ number: 7, body: MINUTES_BRAKE_MARKER, closed_at: '2026-11-28T08:00:00Z' }] }); await b.run();
  assert.equal(brakes(b.writes).length, 1);
});
test('run: unknown plan → no brake, one line; enterprise 2900 min is fine', async () => {
  const a = mk({ minutes: 2900, plan: 'entrprise' }); const r = await a.run();
  assert.equal(r.skipped, true); assert.equal(a.writes.length, 0); assert.ok(a.logs.some((l) => /neznámý plán entrprise/.test(l)));
  const b = mk({ minutes: 2900, plan: 'enterprise' }); await b.run(); assert.equal(b.writes.length, 0); assert.equal(b.sent.length, 0);
});
test('run: closed brake without our marker does not block a new brake', async () => {
  const a = mk({ minutes: 2900, closed: [{ number: 8, body: 'manual STOP', closed_at: '2026-12-10T08:00:00Z' }] }); await a.run();
  assert.equal(brakes(a.writes).length, 1);
});
test('run: minutesWatch off / warn / brake / unknown value', async () => {
  const off = mk({ minutes: 2900, mode: 'off' }); const r = await off.run();
  assert.equal(r.skipped, true); assert.equal(off.writes.length, 0); assert.equal(off.sent.length, 0); assert.ok(off.logs.some((l) => /vypnutý/.test(l)));
  const w = mk({ minutes: 2900, mode: 'warn' }); await w.run(); assert.equal(brakes(w.writes).length, 0); assert.equal(w.sent.length, 1);
  const u = mk({ minutes: 2900, mode: 'bogus' }); await u.run(); assert.equal(brakes(u.writes).length, 0); assert.equal(watchMode({ minutesWatch: 'bogus' }), 'warn');
  const b = mk({ minutes: 2900, mode: 'brake' }); await b.run(); assert.equal(brakes(b.writes).length, 1);
  assert.equal(watchMode({}), 'warn');
  const m = mk({ minutes: 2900, mode: null }); await m.run(); assert.equal(brakes(m.writes).length, 0); assert.equal(m.sent.length, 1); // an existing project without the key: warning only, never the brake
});
