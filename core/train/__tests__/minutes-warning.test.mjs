// T280 (#1641): the warning that comes in time — the free account by default, the price of the machine, one issue a month in the language of the project. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateActionsMinutes, osMultiplier } from '#core/train/actions-minutes.mjs';
import { runMinutesWatch } from '#core/train/minutes-watch-run.mjs';
import { warningIssue } from '#core/train/minutes-warning.mjs';
import { MINUTES_BRAKE_MARKER, warningMark } from '#core/train/minutes-watch.mjs';

const NOW = new Date('2026-12-19T05:00:00Z');
const watch = async ({ minutes, likely, incomplete = false, cfg = {}, project = { project: { language: 'en' } }, issues = [], dryRun = false, failIssue = false }) => {
  const opened = []; const sent = []; const paths = [];
  const client = {
    call: async (m, p, b) => { if (m === 'GET') return { private: true }; if (p === '/issues') { if (failIssue) throw new Error('403'); opened.push(b); } return {}; },
    paginate: async (p) => { paths.push(p); return issues; },
  };
  const result = await runMinutesWatch({ client, cfg: { labels: { platformBrake: 'platform-brake' }, ...cfg }, project, now: NOW, dryRun, send: async (x) => sent.push(x), log: () => {}, estimate: async () => ({ minutes, ...(likely === undefined ? {} : { likely }), incomplete }) });
  return { opened, sent, paths, result };
};

test('a free account (no plan written) is warned at 1 600 minutes, not only at 2 400; below that nothing', async () => {
  assert.equal((await watch({ minutes: 1599 })).opened.length, 0);
  const w = await watch({ minutes: 1600 });
  assert.equal(w.opened.length, 1); assert.equal(w.sent.length, 1); assert.equal(w.result.level, 'warn');
  assert.match(w.opened[0].body, /about 80 %/); assert.match(w.opened[0].body, /9\.60 of roughly 12\.00 USD/);
  assert.equal((await watch({ minutes: 1600, cfg: { plan: 'pro' } })).opened.length, 0, 'a paid plan the project names is respected');
  assert.equal((await watch({ minutes: 2400, cfg: { plan: 'pro' } })).opened.length, 1);
});

test('the first look of a month may already see 95 % and more: the issue comes too and the brake is not pulled unless it was switched on', async () => {
  for (const minutes of [1900, 2500, 3750]) {
    const w = await watch({ minutes });
    assert.equal(w.result.level, 'brake'); assert.equal(w.result.pulled, false); assert.equal(w.sent.length, 1);
    assert.deepEqual(w.opened.map((i) => [i.body.includes(warningMark(NOW)), i.body.includes(MINUTES_BRAKE_MARKER)]), [[true, false]], String(minutes));
  }
  assert.match((await watch({ minutes: 2500 })).opened[0].body, /about 125 %/);
});

const LANGS = ['cs', 'en', 'de'];
const FREE = { cs: /zdarma|bezplatn/i, en: /free/i, de: /kostenlos/i };
const CARD = { cs: /kart/i, en: /card/i, de: /Karte/ };
const textOf = async (lang, minutes, cfg, project = {}) => { const [i] = (await watch({ minutes, cfg, project: { project: { language: lang }, ...project } })).opened; return `${i.title}\n${i.body}`; };

test('a project that names a paid plan reads nothing about a free allowance, a missing card or buying a plan, below 100 % and above it', async () => {
  for (const lang of LANGS) for (const [plan, quota] of [['pro', 3000], ['Team', 3000], ['enterprise', 50000]]) for (const share of [0.9, 1.25]) {
    const paid = await textOf(lang, quota * share, { plan });
    assert.doesNotMatch(paid, FREE[lang], `${lang} ${plan}`); assert.doesNotMatch(paid, CARD[lang], `${lang} ${plan}`); assert.doesNotMatch(paid, /\{[a-z]+\}|minutesWarning|github\.com\/pricing|`"plan"`/i);
    assert.match(paid, /settings\/billing/); assert.match(paid, /Stop usage when budget limit is reached/);
  }
});

test('"free" and "nothing is charged" are promised only to plan: free; a quota alone says neither free nor paid, no plan at all is said to be assumed', async () => {
  const promise = { cs: /Bez vaší karty se nestrhne nic/, en: /Without your card nothing is charged/, de: /Ohne Ihre Karte wird nichts abgebucht/ };
  const only = { cs: /Pokud u GitHubu nemáte kartu/, en: /If you have no card at GitHub/, de: /Wenn Sie bei GitHub keine Karte/ };
  for (const lang of LANGS) {
    const free = await textOf(lang, 1700, { plan: 'free' });
    assert.match(free, promise[lang]); assert.match(free, FREE[lang]); assert.match(free, /github\.com\/pricing/);
    for (const [minutes, actionsQuotaMin] of [[2700, 3000], [41000, 50000]]) {
      const quota = await textOf(lang, minutes, { actionsQuotaMin });
      assert.doesNotMatch(quota, FREE[lang]); assert.doesNotMatch(quota, promise[lang]); assert.doesNotMatch(quota, /github\.com\/pricing/); assert.match(quota, only[lang]);
    }
    const none = await textOf(lang, 1700, {});
    assert.doesNotMatch(none, promise[lang]); assert.match(none, only[lang]); assert.match(none, FREE[lang], 'the assumed free account is named');
  }
});

test('from 100 % up nothing is "running out" any more: probably used up, may be charged, a limit and where to write the plan', async () => {
  const future = { cs: /Až dojde|dochází|nestrhne/i, en: /When it runs out|running out|nothing is charged/i, de: /Wenn es aufgebraucht|geht zu Ende|nichts abgebucht/ };
  const usedUp = { cs: /vyčerpaný/, en: /used up/, de: /aufgebraucht/ };
  const charged = { cs: /účtovat|účtuje/, en: /charge/, de: /abgerechnet|rechnet/ };
  const guess = { cs: /nejspíš o placený účet nebo o účet s kartou/, en: /most likely a paid account or an account with a card/, de: /bezahltes Konto oder ein Konto mit Karte/ };
  for (const lang of LANGS) {
    for (const [cfg, included] of [[{}, 2000], [{ plan: 'free' }, 2000], [{ actionsQuotaMin: 50000 }, 50000], [{ plan: 'pro' }, 3000]]) {
      const name = `${lang} ${JSON.stringify(cfg)}`;
      assert.match(await textOf(lang, included * 0.99, cfg), future[lang], `${name}: 99 %`);
      for (const share of [1, 1.25]) {
        const over = await textOf(lang, included * share, cfg, { files: { releaseTrain: 'data/train.json' } });
        assert.doesNotMatch(over, future[lang], name); assert.match(over, usedUp[lang], name); assert.match(over, charged[lang], name);
        assert.match(over, /Stop usage when budget limit is reached/); assert.doesNotMatch(over, /github\.com\/pricing|\{[a-z]+\}|minutesWarning/i, name);
        if (cfg.plan !== 'pro') { assert.match(over, /`data\/train\.json`/, name); assert.match(over, /`"plan"`.*`"pro"`/, name); }
      }
    }
    assert.match(await textOf(lang, 2500, {}), guess[lang]);
    assert.match(await textOf(lang, 2500, {}), /`deploy\/release-train\.json`/, 'the default place of the plan');
    assert.doesNotMatch(await textOf(lang, 62500, { actionsQuotaMin: 50000 }), FREE[lang]);
  }
});

test('a busy month: the scaled number alone brings the issue and the message, both say it is an estimate; the brake is not pulled', async () => {
  const w = await watch({ minutes: 1000, likely: 2900, incomplete: true, cfg: { minutesWatch: 'brake' } });
  assert.equal(w.opened.length, 1); assert.ok(w.opened[0].body.includes(warningMark(NOW))); assert.equal(w.result.pulled, false); assert.equal(w.result.used, 2900);
  assert.match(w.opened[0].body, /about 145 %/); assert.match(w.opened[0].body, /This is an estimate/); assert.match(w.sent[0], /145 %.*odhad: spočítané jen nejnovější běhy/);
  const whole = await watch({ minutes: 1700, likely: 1700 });
  assert.doesNotMatch(whole.opened[0].body, /This is an estimate/); assert.doesNotMatch(whole.sent[0], /odhad/);
});

test('one issue a month: an open or a closed one of this month stops the next, one of the last month does not; a dry run and "off" open none', async () => {
  const had = (body, extra = {}) => watch({ minutes: 1700, issues: [{ number: 3, body, ...extra }] });
  assert.equal((await had(`${warningMark(NOW)}\nx`, { state: 'closed' })).opened.length, 0);
  assert.equal((await had(warningMark(new Date('2026-11-19T05:00:00Z')))).opened.length, 1);
  assert.equal((await had(warningMark(NOW), { pull_request: {} })).opened.length, 1);
  assert.match((await watch({ minutes: 1700 })).paths[0], /state=all&since=2026-12-01T00%3A00%3A00Z/);
  assert.equal((await watch({ minutes: 1700, dryRun: true })).opened.length, 0);
  assert.equal((await watch({ minutes: 1700, cfg: { minutesWatch: 'off' } })).opened.length, 0);
});

test('an issue that cannot be written does not stop the message', async () => {
  const w = await watch({ minutes: 1700, failIssue: true });
  assert.equal(w.sent.length, 1); assert.equal(w.result.warned, false);
});

test('the brake stays off unless asked for; opted in without a plan it still counts with Pro, so 1 950 minutes do not stop a train', async () => {
  const brake = (o) => o.opened.filter((i) => i.body.includes(MINUTES_BRAKE_MARKER)).length;
  assert.equal(brake(await watch({ minutes: 2900 })), 0);
  assert.equal(brake(await watch({ minutes: 1950, cfg: { minutesWatch: 'brake' } })), 0);
  assert.equal(brake(await watch({ minutes: 2850, cfg: { minutesWatch: 'brake' } })), 1);
  assert.equal(brake(await watch({ minutes: 1900, cfg: { minutesWatch: 'brake', plan: 'free' } })), 1);
  assert.equal(brake(await watch({ minutes: 1000, likely: 2900, incomplete: true, cfg: { minutesWatch: 'brake' } })), 0, 'a scaled number warns, it never brakes');
});

test('the text in every language: the app keeps running first, only this project, three ways in order, a card always with a limit; no server, nothing has to be bought', () => {
  const must = {
    cs: [/běží dál, nic se nerozbilo/, /Tenhle projekt sám spotřeboval asi 85 %/, /společný pro všechny vaše projekty/, /Bez vaší karty/, /\*\*Počkat/, /karta a strop najednou/, /Placený GitHub\*\*.*zamčenou/],
    en: [/keeps running, nothing is broken/, /This project alone has used about 85 %/, /shared by all your projects/, /Without your card/, /\*\*Wait/, /a card and a limit together/, /paid GitHub plan\*\*.*locked/],
    de: [/läuft weiter, nichts ist kaputt/, /Dieses Projekt allein hat etwa 85 %/, /gemeinsam für alle Ihre Projekte/, /Ohne Ihre Karte/, /\*\*Warten/, /Karte und Obergrenze zusammen/, /bezahltes GitHub-Konto\*\*.*sperren/],
  };
  for (const [lang, words] of Object.entries(must)) {
    const { body } = warningIssue({ used: 1700, included: 2000, now: NOW, account: 'free', lang });
    assert.ok(body.startsWith(warningMark(NOW)));
    for (const w of words) assert.match(body, w, lang);
    const at = words.map((w) => body.search(w));
    assert.deepEqual(at, at.toSorted((a, b) => a - b), `${lang}: order`);
    assert.match(body, /github\.com\/settings\/billing/); assert.match(body, /github\.com\/pricing/); assert.match(body, /Stop usage when budget limit is reached/);
    assert.doesNotMatch(body, /server|\{[a-z]+\}|minutesWarning/i, lang);
  }
});

test('the measured minutes count the price of the machine: three minutes on ubuntu-slim are one standard minute; a cut-off list is scaled to all runs', async () => {
  assert.equal(osMultiplier({ labels: ['ubuntu-slim'] }), 1 / 3);
  const job = (label) => ({ runner_name: 'GitHub Actions 1', labels: [label], started_at: '2026-12-02T10:00:00Z', completed_at: '2026-12-02T10:01:00Z' });
  const client = (label, total) => ({ call: async (m, p) => (p.includes('/jobs') ? { jobs: [job(label)] } : { total_count: total, workflow_runs: Array.from({ length: 100 }, (_, id) => ({ id })) }) });
  const slim = await estimateActionsMinutes(client('ubuntu-slim', 900), NOW, { maxRuns: 300 });
  assert.deepEqual([slim.minutes, slim.likely, slim.incomplete], [100, 300, true]); assert.ok(Math.abs(slim.usd - 0.6) < 1e-9);
  assert.equal((await estimateActionsMinutes(client('ubuntu-24.04', 900), NOW, { maxRuns: 300 })).minutes, 300);
});
