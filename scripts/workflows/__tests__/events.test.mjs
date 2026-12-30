// T94c (#904): where the signing secret goes. The unbound adapters read `events` from the checkout, so a job with the secret must never check out a pull request (its config could send the button codes elsewhere).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_SECRET_ENV } from '#core/events/config.mjs';
import { main as hostingMain } from '#core/train/cli/hosting-notify.mjs';
import { project, scripted } from '../../../core/train/__tests__/cli-helpers.mjs';
import { createNotifyTelegram } from '../../../adapters/notify-telegram/index.mjs';
import { TASKS } from '../run-task.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const readAll = (dir) => Object.fromEntries(readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.yml')).map((f) => [f, readFileSync(join(ROOT, dir, f), 'utf8')]));
const WF = readAll('.github/workflows');
const CALLERS = readAll('templates/workflows');
const READS = 'secrets.EVENT_HMAC';
const STEP = new RegExp(`^ {10}${DEFAULT_SECRET_ENV}: \\$\\{\\{ secrets\\.EVENT_HMAC \\}\\}$`, 'm');
/** `{ file, name, text }` of every job that reads the secret. */
const jobsWith = (files) => Object.entries(files).flatMap(([file, text]) => (text.split(/^jobs:$/m)[1] ?? '').split(/^(?= {2}[a-z][\w-]*:$)/m).filter((job) => job.includes(READS)).map((job) => ({ file, name: job.trim().split(':')[0], text: job })));
const jobs = jobsWith(WF);

/** Jobs that read the secret and may work with something else than the default branch (or the commit of a run that is allowed on the default branch only). */
function badCheckouts(files) {
  const out = Object.entries(files).filter(([, text]) => text.split(/^jobs:$/m)[0].includes(READS)).map(([file]) => `${file}: the secret above the jobs`);
  for (const j of jobsWith(files)) {
    const refs = [...j.text.matchAll(/uses: actions\/checkout@[\s\S]*?(?=\n {6}- |$(?![\s\S]))/g)].map((m) => /^ {10}ref: (.+)$/m.exec(m[0])?.[1].trim());
    const onDefault = /^ {4}if: .*github\.ref == format\('refs\/heads\/\{0\}', inputs\.default-branch\)/m.test(j.text);
    if (!refs.length || !refs.every((ref) => ref === '${{ inputs.default-branch }}' || (ref === '${{ github.sha }}' && onDefault))) out.push(`${j.file} ${j.name}`);
  }
  return out;
}

/** Steps with the Telegram token but without the signing secret. */
const telegramOnly = (files) => Object.entries(files).flatMap(([file, text]) => text.split(/\n {6}- /).filter((s) => /^\s+TELEGRAM_BOT_TOKEN: /m.test(s) && !STEP.test(s)).map((s) => `${file} › ${/^\s+task: (\S+)$/m.exec(s)?.[1]}`));

/** The secret stays optional (an older caller does not pass it) and every caller template of a workflow that knows it passes it by name. */
function badPassing(files, callers) {
  const out = [];
  for (const [file, text] of Object.entries(files).filter(([, t]) => t.includes(READS) && /^ {2}workflow_call:/m.test(t))) if (!/^ {6}EVENT_HMAC:(?: \{ required: false \}|\n {8}required: false)$/m.test(text)) out.push(`${file}: not declared as optional`);
  for (const [file, text] of Object.entries(callers)) {
    const lib = /uses: teamwain\/teamwain\/\.github\/workflows\/([\w.-]+)@/.exec(text)?.[1];
    if (files[lib]?.includes(READS) && !/^ {6}EVENT_HMAC: \$\{\{ secrets\.__EVENT_HMAC_SECRET__ \}\}$/m.test(text)) out.push(`${file}: does not pass the secret`);
  }
  return out;
}

test('every job with the secret checks out the default branch, or the commit of a run that is allowed on the default branch only', () => {
  assert.ok(jobs.length >= 27, `${jobs.length} jobs found`);
  assert.deepEqual(badCheckouts(WF), []);
});

test('a step with the Telegram token has the signing secret too', () => {
  assert.ok(Object.values(WF).join('\n').match(/^\s+TELEGRAM_BOT_TOKEN: /gm).length >= 30);
  assert.deepEqual(telegramOnly(WF), []);
});

test('the secret is optional in every reusable workflow and every caller template passes it by its configured name', () => {
  assert.ok(Object.values(CALLERS).filter((t) => t.includes('__EVENT_HMAC_SECRET__')).length >= 18);
  assert.deepEqual(badPassing(WF, CALLERS), []);
});

test('mutations of each deploy workflow: a pull request checkout, a missing or required secret and a caller that forgets it are all found', () => {
  const deploys = Object.keys(WF).filter((f) => f.startsWith('teamwain-lib-deploy-') && WF[f].includes(READS));
  assert.equal(deploys.length, 6, deploys.join(', '));
  const LINE = new RegExp(`${STEP.source}\\n`, 'm');
  for (const f of deploys) {
    const caller = f.replace('teamwain-lib-', '');
    const ref = [...WF[f].matchAll(/ref: \$\{\{ (?:inputs\.default-branch|github\.sha) \}\}/g)].at(-1); // the last job (the one with the secret); T94q: the rules check out the commit of the run
    const at = ref.index;
    const edit = (text, from, to) => { const next = text.replace(from, () => to); assert.notEqual(next, text, `${f}: the mutation must change something`); return next; };
    const pr = WF[f].slice(0, at) + edit(WF[f].slice(at), ref[0], 'ref: ${{ github.event.pull_request.head.sha }}');
    assert.equal(badCheckouts({ [f]: pr }).length, 1, `${f}: a pull request`);
    assert.equal(badCheckouts({ [f]: WF[f].slice(0, at) + WF[f].slice(at).replace(/ref: .+\n\s+/, '') }).length, 1, `${f}: no ref`);
    assert.equal(badCheckouts({ [f]: edit(WF[f], /^jobs:$/m, `env:\n  X: \${{ ${READS} }}\njobs:`) }).length, 1, `${f}: above the jobs`);
    assert.equal(telegramOnly({ [f]: edit(WF[f], LINE, '') }).length, 1, `${f}: a step without it`);
    assert.equal(badPassing({ [f]: edit(WF[f], 'EVENT_HMAC:\n        required: false', 'EVENT_HMAC:\n        required: true') }, {}).length, 1, `${f}: required`);
    assert.equal(badPassing({ [f]: WF[f] }, { [caller]: edit(CALLERS[caller], /^ {6}EVENT_HMAC: .+\n/m, '') }).length, 1, `${caller}: not passed`);
  }
});

test('the workflows that ask for and close an approval have the secret in the step of the task', () => {
  const steps = jobs.flatMap((j) => j.text.split(/\n {6}- /)).filter((s) => s.includes(`${DEFAULT_SECRET_ENV}: \${{`));
  const has = (task, flag) => steps.some((s) => new RegExp(`task: ${task}\\n\\s+args: .*${flag}`).test(s));
  for (const [task, flag] of [['captain-b-approval', '--tap'], ['newfn-request', '--tap'], ['captain-report', '--ship-workflows'], ['captain-b-approval', '--request'], ['captain-approval', '--request'], ['newfn-request', '--request']]) {
    assert.ok(Object.hasOwn(TASKS, task), task);
    assert.ok(has(task, flag), `${task} ${flag}`);
  }
});

test('the job that closes a workflow approval hands `closed` to the report, the only job that announces it', () => {
  const job = (id) => WF['teamwain-lib-ship-workflows.yml'].split(/^(?= {2}[a-z][\w-]*:$)/m).find((b) => b.startsWith(`  ${id}:`));
  assert.match(job('close'), /^ {6}closed: \$\{\{ steps\.c\.outputs\.closed \}\}$/m);
  assert.match(job('close'), /^ {8}id: c$[\s\S]*task: captain-approval\n {10}args: --close /m);
  assert.match(job('report'), /^ {4}needs: \[.*\bclose\b.*\]$/m);
  assert.match(job('report'), /^ {10}CLOSED: \$\{\{ needs\.close\.outputs\.closed \}\}$/m);
  assert.ok(!job('close').includes(READS) && !job('verify').includes(READS), 'the signing secret stays out of the jobs that decide');
});

test('a failed deploy reaches the dashboard as an alarm; without the secret (an older caller) or without `events` only the chat gets it', async (t) => {
  const p = project();
  t.after(p.cleanup);
  const hosting = async ({ secret = 'test-signing-value', events = { url: 'https://dash.example.test/in' } } = {}) => {
    const urls = [], bodies = [];
    const env = { ORIGIN: 'window', MODE: 'deploy', SITES: '', RESULT: 'failure', SMOKE_RESULT: 'skipped', TELEGRAM_BOT_TOKEN: 'bot', TELEGRAM_CHAT_ID: '1', FACTORY_EVENT_HMAC: secret };
    const fetchImpl = async (url, init) => {
      urls.push(new URL(url).host); bodies.push(JSON.parse(init.body));
      return new Response('{"ok":true,"result":{"message_id":1}}', { status: 200 });
    };
    const code = await hostingMain({ argv: [], env, deps: { root: p.dir, readRef: p.readRef, makeGh: scripted([]).makeGh, notify: createNotifyTelegram({ config: { ...(events ? { events } : {}) }, env, fetchImpl }) } });
    return { code, urls, last: bodies.at(-1) };
  };
  const on = await hosting();
  assert.deepEqual([on.code, on.urls, on.last.kind, on.last.verdict], [0, ['api.telegram.org', 'dash.example.test'], 'message', 'alarm']);
  for (const o of [{ secret: '' }, { events: null }]) { const r = await hosting(o); assert.deepEqual([r.code, r.urls], [0, ['api.telegram.org']]); }
});
