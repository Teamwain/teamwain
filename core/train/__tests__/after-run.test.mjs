// The `after` job (cli/after-run.mjs) with a scripted GitHub, an injected notify and a stub deploy adapter — node --test, NO network, nothing is really dispatched.
// Ported from <upstream> scripts/release/__tests__/rollback-simulation.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — the `after-run` part (rollback → release-halt issue, wave marker),
// plus the port's own tests: hosting through ONE dispatch, `mergeBlocked`, an unreadable context, `deploy-none`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '#core/train/cli/after-run.mjs';
import deployNone from '#adapters/deploy-none/index.mjs';
import { runCli, stubDeploy, HOSTING, SHA40 } from './after-helpers.mjs';

const WAVE = '🟡 Velká vlna: nasazeno 40 z 80, zbytek 40 kroků v dalším okně (nic nedělejte)';
const WAVE_OLD = WAVE.replace('nedělejte', 'nedělej');
const AFTER = { ORIGIN: 'window', DRY_RUN: 'false', CONTEXT: '{"window":"noon","source":"timer"}', ONLY: 'analytics_launchOverview', DEPLOYED: 'analytics_launchOverview',
  DEPLOY_RESULT: 'success', RECORDS_RESULT: 'success', SMOKE_RESULT: 'success', GITHUB_SHA: SHA40, GITHUB_REF: 'refs/heads/main', GITHUB_SERVER_URL: 'https://github.com' };

/** Scripted GitHub state: open issues by label, a created issue gets number 42; `issueStatus` ≠ 201 makes POST /issues fail. */
function routes({ halt = [], wave = [], issueStatus = 201, runs = [] } = {}) {
  return [
    ['GET', /^\/issues$/, (m, b, u) => { const l = u.searchParams.get('labels'); return l === 'release-halt' ? halt : l === 'velka-vlna' ? wave : []; }],
    ['GET', /^\/labels\/[\w-]+$/, { name: 'x' }],
    ['POST', /^\/issues$/, { status: issueStatus, data: issueStatus === 201 ? { number: 42 } : { message: 'denied' } }],
    ['POST', /^\/issues\/\d+\/comments$/, { id: 1 }],
    ['PATCH', /^\/issues\/\d+$/, { number: 77 }],
    ['GET', /^\/actions\/workflows\/[\w.-]+\/runs$/, (m, b, u) => ({ workflow_runs: u.searchParams.get('status') === 'success' ? runs : [] })],
    ['GET', /^\/actions\/runs\/9$/, { created_at: new Date(Date.now() - 12 * 60000).toISOString() }],
    ['GET', /^\/compare\/.+$/, { files: [] }],
    ['POST', /^\/actions\/workflows\/[\w.-]+\/dispatches$/, { status: 204, data: null }],
  ];
}
/** The verdict + action part of the merged notification (the detail starts at the first `Funkce:` / `Hosting` line). */
const body = (r) => r.sent[0].text.split(/\n(?=Funkce:|Hosting |Chyby:|Zkouška )/)[0];
const go = (env, opts = {}) => runCli(main, { env: { ...AFTER, ...env }, routes: routes(opts.state), ...opts });
const issuePost = (r) => r.s.calls.find((c) => c.method === 'POST' && c.path === '/issues');
const issueWrites = (r) => r.s.calls.filter((c) => c.method !== 'GET' && c.path.startsWith('/issues'));

test('after: smoke selže → rollback prošel → issue release-halt (#42) + oznámení „↩️ ROLLBACK… issue #42“, hosting se nespouští, exit 0', async () => {
  const r = await go({ SMOKE_RESULT: 'failure', ROLLBACK_RESULT: 'success', RECORDS_RESULT: 'skipped' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  const issue = issuePost(r);
  assert.deepEqual(issue.body.labels, ['release-halt']);
  assert.match(issue.body.title, /ROLLBACK proběhl/);
  for (const part of ['Okno nasazení 12:00 skončilo chybou (failure)', 'analytics_launchOverview', 'HTTP smoke (smoke-http)', 'https://github.com/acme/demo/actions/runs/9', 'bbbbbbbbbbbb']) assert.ok(issue.body.body.includes(part), part);
  assert.equal(r.sent.length, 1);
  assert.match(r.sent[0].text, /🔴 Rollback proběhl — provoz vrácen na předchozí revize\. Okna stojí do zavření issue #42\. → nechte opravit příčinu, je ve výpisu běhu/);
  assert.ok(!r.dispatches.length, 'hosting se po rollbacku nedispatchuje');
});

test('after: job Rollback selhal (např. 403 bez IAM) → issue „rollback SELHAL“ + oznámení 🚨', async () => {
  const r = await go({ SMOKE_RESULT: 'failure', ROLLBACK_RESULT: 'failure', RECORDS_RESULT: 'skipped' });
  assert.equal(r.code, 0);
  assert.match(issuePost(r).body.title, /rollback SELHAL/);
  assert.match(r.sent[0].text, /🔴 Rollback selhal nebo něco vrátit nešlo.*issue #42/);
  assert.match(r.sent[0].text, /^🔴 Okno 12:00 — selhalo: HTTP smoke \(smoke-http\), rollback \(Rollback\) → podívejte se do běhu, co spadlo, a nechte to opravit/);
});

test('after: smoke přeskočen (prázdný výběr okna) → rollback přeskočen → žádné issue, oznámení bez rollbacku', async () => {
  const r = await go({ ONLY: '', DEPLOYED: '', SMOKE_RESULT: 'skipped', ROLLBACK_RESULT: 'skipped', RECORDS_RESULT: 'skipped' });
  assert.equal(r.code, 0);
  assert.deepEqual(issueWrites(r), []);
  // The channel adapter gets text + detail merged (makeNotify); an empty verdict means the message starts with the detail, not with a verdict line.
  assert.doesNotMatch(r.sent[0]?.text ?? '', /^(✅|🟡|🔴)/, 'prázdné okno (nic k nasazení, žádná akce) → žádný verdikt oznámení (TG-1)');
});

test('after: smoke OK (rollback skipped) → žádné issue; stará verze after bez ROLLBACK_RESULT se chová stejně', async () => {
  for (const extra of [{ ROLLBACK_RESULT: 'skipped' }, {}]) {
    const r = await go({ SMOKE_RESULT: 'success', RECORDS_RESULT: 'success', ...extra });
    assert.equal(r.code, 0);
    assert.deepEqual(issueWrites(r), []);
    assert.doesNotMatch(r.sent[0].text, /Rollback/);
    assert.match(r.sent[0].text, /^✅ Okno 12:00 — nasazeno 1 funkce/);
  }
});

test('after: zrušený běh (rollback cancelled / skipped) → žádné issue', async () => {
  const r = await go({ DEPLOY_RESULT: 'cancelled', SMOKE_RESULT: 'cancelled', ROLLBACK_RESULT: 'skipped', RECORDS_RESULT: 'skipped' });
  assert.deepEqual(issueWrites(r), []);
  assert.match(r.sent[0].text, /zrušeno/);
});

test('after (hotfix): rollback prošel → issue „Hotfix (důvod) skončil chybou“ + oznámení', async () => {
  const r = await go({ ORIGIN: 'hotfix', CONTEXT: '{"reason":"zkouška rollbacku"}', SMOKE_RESULT: 'failure', ROLLBACK_RESULT: 'success', RECORDS_RESULT: 'skipped' });
  assert.equal(r.code, 0);
  assert.match(issuePost(r).body.body, /^Hotfix \(zkouška rollbacku\) skončil chybou \(failure\)\./);
  assert.match(r.sent[0].text, /🔴 Hotfix — selhalo/);
  assert.match(r.sent[0].text, /🔴 Rollback proběhl.*issue #42/);
});

test('after: otevřené issue se stejným titulkem → jen komentář (žádná lavina issue)', async () => {
  const halt = [{ number: 7, title: 'release: ROLLBACK proběhl — okna nasazení zastavena', labels: [{ name: 'release-halt' }] }];
  const r = await go({ SMOKE_RESULT: 'failure', ROLLBACK_RESULT: 'success' }, { state: { halt } });
  assert.equal(r.code, 0);
  assert.equal(issuePost(r), undefined);
  assert.ok(r.s.has('POST', /^\/issues\/7\/comments$/));
  assert.match(r.sent[0].text, /issue #7/);
});

test('after: issue nejde založit (403) → exit 1 a oznámení „okna NESTOJÍ“ (brzda chybí, člověk to musí vědět)', async () => {
  const r = await go({ SMOKE_RESULT: 'failure', ROLLBACK_RESULT: 'success' }, { state: { issueStatus: 403 } });
  assert.equal(r.code, 1);
  assert.match(r.sent[0].text, /🔴 Issue release-halt se nepodařilo založit — okna NESTOJÍ/);
});

test('after: neplatný context + rollback proběhl → issue se přesto založí (brzda nesmí chybět), oznámení s chybou i rollbackem, exit 1', async () => {
  const r = await go({ CONTEXT: '{"x":1}', SMOKE_RESULT: 'failure', ROLLBACK_RESULT: 'success' });
  assert.equal(r.code, 1);
  assert.ok(issuePost(r));
  assert.match(r.sent[0].text, /🔴 Souhrn nasazení \(window\) — neplatný vstup context/);
  assert.match(r.sent[0].text, /🔴 Rollback proběhl.*issue #42/);
  assert.ok(!r.dispatches.length, 'hosting se nespouští (fail closed)');
});

test('after: okno se zbytkem velké vlny → založí značku (issue se štítkem velka-vlna) a oznámení řekne „nic nedělej“', async () => {
  for (const line of [WAVE, WAVE_OLD]) { // T232 (#1504): the line of 0.8.0 sets the brake as well
    const r = await go({ WINDOW_WARNING: line });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const issue = issuePost(r);
    assert.deepEqual(issue.body.labels, ['velka-vlna']);
    assert.match(issue.body.body, /Velká vlna: nasazeno 40 z 80/);
    assert.match(r.sent[0].text, /^✅ Okno 12:00 — nasazeno 1 funkce/);
    assert.ok(r.sent[0].text.includes(WAVE), 'a person reads the formal line');
  }
});

test('after: další okno téže vlny značku jen okomentuje (druhá se nezakládá); okno bez zbytku ji zavře', async () => {
  const wave = [{ number: 77, title: 'release: velká vlna — zbytek nasazení čeká na další okno', labels: [{ name: 'velka-vlna' }] }];
  const again = await go({ WINDOW_WARNING: WAVE }, { state: { wave } });
  assert.equal(issuePost(again), undefined);
  assert.ok(again.s.has('POST', /^\/issues\/77\/comments$/));
  const done = await go({}, { state: { wave } });
  assert.equal(done.code, 0);
  assert.deepEqual(done.s.calls.filter((c) => c.method === 'PATCH').map((c) => [c.path, c.body.state]), [['/issues/77', 'closed']]);
  assert.doesNotMatch(done.sent[0].text, /Velká vlna/);
});

test('after: selhané okno se zbytkem vlny značku OTEVŘE (zbytek existuje), selhané okno bez zbytku ji nezavře; dry-run ji nemění', async () => {
  const wave = [{ number: 77, labels: [{ name: 'velka-vlna' }] }];
  const failedEnv = { DEPLOY_RESULT: 'failure', SMOKE_RESULT: 'skipped', RECORDS_RESULT: 'skipped' };
  const failed = await go({ ...failedEnv, WINDOW_WARNING: WAVE });
  assert.deepEqual(issuePost(failed).body.labels, ['velka-vlna']);
  assert.doesNotMatch(body(failed), /Velká vlna/, 'oznámení o vlně mlčí, okno je červené');
  const again = await go({ ...failedEnv, WINDOW_WARNING: WAVE }, { state: { wave } });
  assert.equal(issuePost(again), undefined);
  assert.deepEqual(again.s.calls.filter((c) => c.method === 'PATCH'), []);
  const noLine = await go({ ...failedEnv, WINDOW_WARNING: '' }, { state: { wave } });
  assert.deepEqual(issueWrites(noLine), []);
  for (const warning of [WAVE, '']) {
    const r = await go({ DRY_RUN: 'true', SMOKE_RESULT: 'skipped', RECORDS_RESULT: 'skipped', WINDOW_WARNING: warning }, { state: { wave } });
    assert.deepEqual(issueWrites(r), []);
  }
});

test('after: značku vlny nejde zapsat (403) → exit 1 a 🟡 řádek v oznámení (kapitán by mohl slít další [shared])', async () => {
  const r = await go({ WINDOW_WARNING: WAVE }, { state: { issueStatus: 403 } });
  assert.equal(r.code, 1);
  assert.match(r.sent[0].text, /🟡 Značku velké vlny se nepodařilo zapsat/);
});

// ── port: hosting, branch, fail closed ──────────────────────────────────────────────────────────────────────────────

test('after: okno + zelený deploy → hosting JEDNÍM dispatchem (sites=app,site, sha), ref = výchozí větev, ve frontě nic nečeká', async () => {
  const r = await go({ SMOKE_RESULT: 'success' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(r.dispatches.length, 1);
  assert.equal(r.dispatches[0].path, '/actions/workflows/deploy-hosting.yml/dispatches');
  assert.equal(r.dispatches[0].body.ref, 'main');
  assert.deepEqual(r.dispatches[0].body.inputs, { mode: 'deploy', sites: 'app,site', origin: 'window', sha: SHA40 });
  assert.match(r.sent[0].text, /^✅ Okno 12:00 — nasazeno 1 funkce/);
});

test('after: čekající běh ve skupině nasazení → hosting se nedispatchne (nový dispatch by čekající běh zrušil)', async () => {
  const r = await runCli(main, { env: { ...AFTER }, routes: [
    ['GET', /^\/actions\/workflows\/[\w.-]+\/runs$/, (m, b, u) => ({ workflow_runs: u.searchParams.get('status') === 'queued' ? [{ id: 5, status: 'queued', html_url: 'https://github.com/acme/demo/actions/runs/5' }] : [] })],
    ...routes(),
  ] });
  assert.equal(r.code, 0);
  assert.equal(r.dispatches.length, 0);
});

test('after: origin=manual nic nedělá; neznámý origin = exit 1', async () => {
  const m = await go({ ORIGIN: 'manual' });
  assert.equal(m.code, 0);
  assert.deepEqual(m.s.calls, []);
  assert.equal((await go({ ORIGIN: 'evil' })).code, 1);
});

test('after: mergeBlocked (config checkoutu ≠ výchozí větev) → nic se nedispatchuje (okno, sonda), jen značka velké vlny se otevře, oznámení 🟡', async () => {
  const edit = { 'teamwain.config.json': (c) => { c.project = { ...c.project, timezone: 'Europe/Prague' }; } };
  const r = await runCli(main, { env: { ...AFTER, WINDOW_WARNING: WAVE }, routes: routes(), edit, checkoutToo: false });
  assert.equal(r.code, 0);
  assert.deepEqual(r.dispatches, []);
  // Port fix (review PR #75): the big-wave brake does not depend on the config — the marker is OPENED (never closed) even on mergeBlocked.
  assert.ok(r.posts.length >= 1 && r.posts.every((p) => /\/issues/.test(p.path)), 'jen značka velké vlny');
  assert.match(r.sent[0].text, /^🟡 Souhrn nasazení \(window\) — konfigurace v checkoutu se liší od výchozí větve/);
});

test('after: mergeBlocked + rollback proběhl → release-halt issue se přesto založí (chybějící brzda je nebezpečnější směr), nic dalšího', async () => {
  const edit = { 'teamwain.config.json': (c) => { c.project = { ...c.project, timezone: 'Europe/Prague' }; } };
  const r = await runCli(main, { env: { ...AFTER, SMOKE_RESULT: 'failure', ROLLBACK_RESULT: 'success' }, routes: routes(), edit, checkoutToo: false });
  assert.deepEqual(issuePost(r).body.labels, ['release-halt']);
  assert.deepEqual(r.dispatches, []);
});

test('after: nečitelná konfigurace vlaku → exit 1, nic se nedispatchuje, oznámení říká proč', async () => {
  const r = await runCli(main, { env: { ...AFTER }, routes: routes(), deps: { readRef: async () => { throw new Error('404'); } } });
  assert.equal(r.code, 1);
  assert.deepEqual(r.dispatches, []);
  assert.match(r.sent[0].text, /neplatný vstup context, hosting se nespouští/);
  assert.match(r.sent[0].text + (r.sent[0].links ?? []).join(''), /Výsledek funkcí|konfigurace vlaku nečitelná/);
});

test('after: neplatný hosting v datech vlaku → hosting se nespouští, 🔴 řádek, exit 1', async () => {
  const r = await runCli(main, { env: { ...AFTER }, routes: routes(), edit: { 'deploy/release-train.json': (t) => { t.hosting = [{ id: 'X!', workflow: 'x.yml' }]; } } });
  assert.equal(r.code, 1);
  assert.equal(r.dispatches.length, 0);
  assert.match(r.sent[0].text, /🔴 Hosting hosting se nespustil/);
});

test('after: deploy-none → krok po nasazení bez Firebase kroků (žádný hosting, žádná pravidla), souhrn ✅', async () => {
  const r = await runCli(main, { env: { ...AFTER }, routes: routes(), edit: { 'deploy/release-train.json': () => {} }, deps: { deploy: deployNone } });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(r.dispatches.length, 0);
  assert.match(r.sent[0].text, /^✅ Okno 12:00 — nasazeno 1 funkce/);
});

test('after: rozdíl pravidel z adaptéru → 🟡 řádek jen z prvního okna dne; zkouška pravidel je volání adaptéru (dry-run, ne core)', async () => {
  const edit = { 'deploy/release-train.json': (t) => { t.hosting = HOSTING; t.windows.deploy = ['12:00', '20:00']; } }; // noon = the first window of the day
  const sentence = '⚠️ Pravidla v masteru ≠ živá: 4 řádků (+4 jen v masteru, −0 jen živě).';
  const calls = [];
  const deploy = stubDeploy({
    driftAction: (drift) => (drift ? { actions: ['🟡 pravidla se liší → schval zkoušku'], detail: [drift] } : { actions: [], detail: [] }),
    runRulesDry: async (a) => { calls.push(a); return { status: '🧪 zkouška spuštěna (firestore-rules)', dispatched: true, what: 'firestore-rules' }; },
  });
  const first = await runCli(main, { env: { ...AFTER, RULES_DRIFT: sentence, RULES_DRIFT_ERROR: 'false' }, routes: routes(), edit, deps: { deploy } });
  assert.match(body(first), /🟡 pravidla se liší/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].origin, 'window');
  assert.equal(calls[0].onMaster, true);
  assert.equal(calls[0].dryRun, false);
  const second = await runCli(main, { env: { ...AFTER, CONTEXT: '{"window":"evening"}', RULES_DRIFT: sentence }, routes: routes(), edit, deps: { deploy } });
  assert.doesNotMatch(body(second), /pravidla se liší/, 'jen první okno dne');
});

test('after-run.mjs: dispatch sondy je AŽ PO dispatchi hostingu a před souhrnem; selhání dispatche rc nemění', async () => {
  const edit = { 'deploy/release-train.json': (t) => { t.hosting = HOSTING; t.names = { ...(t.names ?? {}), probeWorkflow: 'endpoint-probe.yml' }; } };
  const ok = await go({ TRIGGERING_ACTOR: 'github-actions[bot]' }, { edit });
  const order = ok.dispatches.map((d) => d.path.split('/workflows/')[1].split('/')[0]);
  assert.deepEqual(order, ['deploy-hosting.yml', 'endpoint-probe.yml']);
  assert.match(ok.sent[0].text, /Zkouška endpointů: /);
  const bad = await go({ TRIGGERING_ACTOR: 'github-actions[bot]' }, { edit, routes: [['POST', /endpoint-probe\.yml\/dispatches$/, { status: 500, data: { message: 'boom' } }], ...routes()] });
  assert.equal(bad.code, 0, 'selhání sondy rc nemění');
  assert.match(bad.sent[0].text, /dispatch selhal/);
});
