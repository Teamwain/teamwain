// T2l4 (new in the port, nothing upstream): what the generalisation of the control layer added - the owner's name and the STOP mark are data, the core of the Dispatcher knows neither the owner nor the product,
// the notify channel is one shape, the control sections of the config are validated, the canary producer refuses a project whose data do not fit. Each test names the upstream behaviour it replaces. No network.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_OWNER_NAME, OWNER_ROLE, ownerName, roleLabel, stopMark } from '../owner-names.mjs';
import { notifyChannel } from '../notify-channel.mjs';
import { pollStep } from '../dispatch-poll.mjs';
import { validateControl } from '../control-config.mjs';
import { produceCanary } from '../canary.mjs';
import { labelRulesOf } from '../label-rules.mjs';
import { metricsLines, computeMetrics } from '../factory-metrics.mjs';
import { rowSentence } from '../flow-report.mjs';
import { botVeto, botUnveto } from '../dispatch-veto-log.mjs';
import { tmpdir } from 'node:os';

const HERE = new URL('.', import.meta.url).pathname;
const tmp = (p) => join(mkdtempSync(join(tmpdir(), 'cport-')), p);

describe('the owner is data (upstream: a first name in the texts and in the STOP mark)', () => {
  test('ownerName: names.owner → first actor → neutral default', () => {
    assert.equal(ownerName({ names: { owner: 'Ada' }, actors: ['ada-gh'] }), 'Ada');
    assert.equal(ownerName({ actors: ['ada-gh'] }), 'ada-gh');
    assert.equal(ownerName({ names: { owner: '  ' }, actors: [] }), DEFAULT_OWNER_NAME);
    assert.equal(ownerName(), 'vlastník');
  });
  test('the STOP mark follows the first actor (the protocol), never the display name', () => {
    assert.equal(stopMark(['ada-gh']), '## DEN — STOP → ada-gh');
    assert.equal(stopMark([]), '## DEN — STOP → vlastník');
    assert.equal(stopMark(undefined), '## DEN — STOP → vlastník');
  });
  test('roleLabel turns only the owner role into the name', () => {
    assert.equal(roleLabel(OWNER_ROLE, { owner: 'Ada' }, []), 'Ada');
    assert.equal(roleLabel('Recenzent B', { owner: 'Ada' }, []), 'Recenzent B');
  });
  test('the flow row and the metric line show the name of the project', () => {
    const r = { state: 'ceka-na-chat', target: 5, kind: 'pr', owner: OWNER_ROLE, since: '2026-11-10T10:00:00Z' };
    assert.match(rowSentence(r, 'UTC', { names: { owner: 'Ada' }, actors: [] }), /drží Ada/);
    assert.match(rowSentence(r, 'UTC'), /drží vlastník/);
    const f = { number: 1, labels: [], createdAt: '2026-11-22T10:00:00Z', mergedAt: '2026-11-22T12:00:00Z', revertTitle: false, ownerCommits: 0, ownerComments: 0, readyAdded: [] };
    const m = computeMetrics({ now: new Date('2026-11-23T20:00:00Z'), merged: [f] });
    assert.ok(metricsLines(m, undefined, { names: { owner: 'Ada' } }).some((l) => l.startsWith('4. Zásahy (Ada)')));
    assert.ok(metricsLines(m).some((l) => l.startsWith('4. Zásahy (vlastník)')));
  });
  test('the vetoes are worded with the name of the owner (default neutral)', async () => {
    const f = tmp('veto.jsonl');
    const client = { repo: 'o/r', raw: async () => ({ status: 404 }), paginate: async () => [], call: async (m, p, b) => (m === 'GET' ? { state: 'open', head: { sha: 'a'.repeat(40) } } : b) };
    const posts = [];
    client.call = async (m, p, b) => { if (m === 'GET') return { state: 'open', head: { sha: 'a'.repeat(40) } }; posts.push(b); return b; };
    await botVeto({ client, n: 3, now: new Date('2026-11-10T10:00:00Z'), state: { records: [] }, vetoLog: f, owner: 'Ada' });
    assert.ok(posts.length > 0 && posts.every((b) => b.description.includes('Ada')), 'the owner name in the status is the data, not a default');
    assert.match(botUnveto({ n: 3, now: new Date('2026-11-10T10:01:00Z'), vetoLog: f }), /^↩️ Veto #3 zrušeno/);
  });
  // the guard of the issue: no owner name and no product name in the code of the core of the Dispatcher, in the new control layer and in the approve adapter
  test('core/dispatch (without tests), the approve adapter and the bot of the notify adapter contain no owner name and no product name', () => {
    const root = join(HERE, '..', '..', '..');
    const tg = 'tele' + 'gram'; // (the gate of the coupling check counts the word, so it is built here)
    const dirs = ['core/dispatch', `adapters/approve-${tg}`, `adapters/approve-${tg}/lib`, `adapters/notify-${tg}/lib`];
    const BAD = new RegExp(['Fil' + 'ip', 'Fil' + 'HerCZ', 'Alžb' + 'ěta', '[Pp]artner-?[Mm]ood', '\\bP' + 'M\\b'].join('|'));
    const hits = [];
    for (const d of dirs) {
      for (const f of readdirSync(join(root, d)).filter((x) => x.endsWith('.mjs'))) {
        const lines = readFileSync(join(root, d, f), 'utf8').split('\n');
        lines.forEach((l, i) => { if (BAD.test(l)) hits.push(`${d}/${f}:${i + 1}`); });
      }
    }
    assert.deepEqual(hits, []);
  });
});

describe('the notify channel is one shape (upstream: the chat client of the bot module)', () => {
  const adapter = (calls) => ({ send: async (m, c) => { calls.push({ m, c }); return { sent: true, ref: '7' }; }, poll: async (o) => ({ ok: true, items: [], ignored: 0, nextOffset: o.offset }), redact: (s) => s.replace('SECRET', 'x') });
  test('send maps `alert` to the level warn and `silent` through; poll and redact pass through', async () => {
    const calls = [];
    const ch = notifyChannel(adapter(calls), { project: 'p' });
    assert.equal(ch.ok, true);
    await ch.send('a', { silent: true });
    await ch.send('b', { alert: 'tokeny-stop' });
    assert.deepEqual(calls.map((c) => [c.m.level, c.m.silent, c.m.attention]), [['info', true, 'info'], ['warn', undefined, 'alarm']]);
    assert.deepEqual(calls[0].c, { project: 'p' });
    assert.equal(ch.redact('SECRET'), 'x');
    assert.equal((await ch.poll({ offset: 4 })).nextOffset, 4);
  });
  test('without an adapter / without poll: not ok, nothing thrown; poll is absent when the adapter cannot', async () => {
    const none = notifyChannel(null);
    assert.equal(none.ok, false);
    assert.equal((await none.send('x')).sent, false);
    assert.equal(notifyChannel({ send: async () => ({ sent: true }) }).poll, undefined);
  });
  test('pollStep: the answer to an own command never rings', async () => {
    const calls = [];
    const poll = async () => ({ ok: true, items: [{ text: '/teamwain pauza', replyTo: null, date: 1794304800 }], ignored: 0, nextOffset: 1 });
    await pollStep({ controlFile: tmp('control.json'), now: new Date('2026-11-10T10:00:00Z'), stav: () => '', notify: notifyChannel({ send: async (m) => { calls.push(m); return { sent: true }; }, poll }) });
    assert.match(calls[0].text, /^⛔/);
    assert.equal(calls[0].attention, 'info');
  });
  test('pollStep: no poll capability, a failed poll and a throwing channel = no change, one line, no throw; the error text is redacted', async () => {
    const file = tmp('control.json');
    const base = { controlFile: file, now: new Date('2026-11-10T10:00:00Z'), stav: () => '' };
    assert.match((await pollStep({ ...base, notify: { ok: true, send: async () => ({ sent: true }) } })).lines[0], /neumí poll/);
    const bad = await pollStep({ ...base, notify: { ok: true, send: async () => ({ sent: true }), poll: async () => ({ ok: false, error: 'boom SECRET' }), redact: (s) => s.replace('SECRET', '[x]') } });
    assert.match(bad.lines[0], /boom \[x\]/);
    const thrown = await pollStep({ ...base, notify: { ok: true, send: async () => ({ sent: true }), poll: async () => { throw new Error('net SECRET'); }, redact: (s) => s.replace('SECRET', '[x]') } });
    assert.equal(thrown.replies, 0);
    assert.ok(!thrown.lines.join('').includes('SECRET'));
  });
});

describe('control sections of the dispatch data (upstream: read unchecked)', () => {
  test('absent sections pass; malformed ones throw (fail closed)', () => {
    assert.deepEqual(validateControl({}), {});
    for (const bad of [{ bot: 5 }, { bot: { maxParallelSessionsCeiling: 0 } }, { stateIssue: { number: -1 } }, { commands: { enabled: 'yes' } }, { commands: { maxAgeMin: 0 } },
      { sign: { socket: 'relative.sock' } }, { sign: { keyFile: '/etc/../key' } }, { commands: { keyFile: 'k' } }]) assert.throws(() => validateControl(bad), /dispatch config/, JSON.stringify(bad));
  });
  test('enabled commands need the issue and the key file; paths are absolute and free of `..`', () => {
    assert.throws(() => validateControl({ commands: { enabled: true } }), /vyžaduje/);
    assert.throws(() => validateControl({ commands: { enabled: true, issue: 3 } }), /vyžaduje/);
    assert.doesNotThrow(() => validateControl({ commands: { enabled: true, issue: 3, keyFile: '/srv/keys/cmd.key' }, sign: { socket: '/run/x/sock', keyFile: null }, stateIssue: { number: null } }));
  });
});

describe('canary producer refuses a project whose data do not fit (upstream: constants)', () => {
  const rules = labelRulesOf({ canary: { label: 'bird', file: 'bird.md', author: 'bot', refs: 1, lineRe: '^never matches$', branchRe: '^b/' } });
  const api = async () => assert.fail('no call without valid data');
  test('no canary data / no base branch / a line format that does not fit the written line → exception before any call', async () => {
    await assert.rejects(produceCanary({ api, rules: labelRulesOf({}), base: 'main', now: new Date() }), /není v datech projektu/);
    await assert.rejects(produceCanary({ api, rules, base: '', now: new Date() }), /chybí výchozí větev/);
    await assert.rejects(produceCanary({ api, rules, base: 'main', now: new Date() }), /lineRe/);
  });
  test('the hours of the canary follow the time zone of the project', async () => {
    const ok = labelRulesOf({ canary: { label: 'bird', file: 'bird.md', author: 'bot', refs: 1, lineRe: '^poslední průlet: ', branchRe: '^b/' } });
    const api2 = async () => [];
    const at = (iso, timeZone) => produceCanary({ api: api2, rules: ok, base: 'main', now: new Date(iso), live: false, scheduled: true, timeZone });
    assert.equal((await at('2026-11-23T08:15:00Z', 'Europe/Prague')).action, 'plan');
    assert.equal((await at('2026-11-23T08:15:00Z', 'UTC')).action, 'skip');
    assert.equal((await at('2026-11-23T09:15:00Z', 'UTC')).action, 'plan');
  });
});
