// T59W: the AI of a project paid by a key, or a model of one's own, in one command. OFFLINE: made-up answers of the providers, invented names; no key is real.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USAGE, main } from '#bin/commands/ai.mjs';
import { runDoctor } from '#core/doctor/run.mjs';
import { runInit } from '#core/init/init.mjs';
import { runSync } from '#core/init/sync.mjs';
import { t } from '#core/i18n/index.mjs';
import { withAi } from '../key/apply.mjs';
import { MEMORY, pick } from '../key/choose.mjs';
import { probe } from '../key/probe.mjs';
import { PROVIDERS, TIERS, VERSIONS } from '../key/providers.mjs';
import { AGENTS } from '../lib/constants.mjs';

const KEY = 'made-up-key-0123456789', HOSTS = { openai: 'api.openai.com', gemini: 'generativelanguage.googleapis.com', claude: 'api.anthropic.com' };
// The shapes of real names of December 2026: every provider names its models in its own way and changes it, so only the price and the day decide. `price` = USD for a million tokens of an answer.
const m = (price, day, more = {}) => ({ tool_call: true, modalities: { output: ['text'] }, limit: { context: 1_000_000 }, cost: { output: price }, release_date: day, ...more });
const MODELS = {
  openai: { 'gpt-5.3-codex': m(14, '2026-02-05', { status: 'deprecated' }), 'gpt-5.5': m(30, '2026-04-23'), 'gpt-5.5-pro': m(180, '2026-04-23'), 'gpt-6-luna': m(0.5, '2026-09-22'), 'gpt-6-luna-healthcare': m(0.5, '2026-12-11'), 'gpt-6.1-terra': m(5, '2026-10-26'), 'gpt-6.2-sol': m(10, '2026-11-17'), 'gpt-6.3-astra-healthcare': m(40, '2026-12-11'), 'gpt-6.3-astra': m(40, '2026-12-11'), 'gpt-image-9': m(1, '2026-12-20', { modalities: { output: ['image'] } }) },
  google: { 'gemini-2.5-pro': m(10, '2025-06-17', { status: 'deprecated' }), 'gemini-3.1-pro-preview': m(12, '2026-12-19', { status: 'beta' }), 'gemini-3.8-flash': m(7.5, '2026-09-02'), 'gemini-flash-latest': m(7.5, '2026-12-24'), 'gemini-3.5-flash': m(7.5, '2026-05-19'), 'gemini-3.5-flash-lite': m(2.5, '2026-07-21'), 'gemini-4-hydrogen': m(7.5, '2026-11-12'), 'gemini-4-carbon': m(20, '2026-11-10'), 'gemma-9-it': m(0, '2026-12-20') },
  anthropic: { 'claude-opus-4-5-20251101': m(25, '2025-11-24'), 'claude-opus-5-5': m(20, '2026-09-22'), 'claude-opus-5': m(20, '2026-07-24'), 'claude-sonnet-5-6': m(10, '2026-12-21'), 'claude-haiku-5-5': m(0.5, '2026-10-07') },
};
const WANTED = { openai: ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'], gemini: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-4-carbon'], claude: ['anthropic/claude-haiku-5-5', 'anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-5'] };
const answerOf = (provider, names) => (provider === 'gemini' ? { models: [...names.map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })), { name: 'models/gemini-99-embedding', supportedGenerationMethods: ['embedContent'] }] } : { data: names.map((id) => ({ id })) });
/** Every provider checks who asks and how; `refuse` = models which this account may not use, `prices: null` = the public list does not answer; `s.asked` = what went out. */
function net({ status = 200, models = MODELS, refuse = [], refusal = 429, prices = models } = {}) {
  const s = { asked: [] };
  s.fetchImpl = async (url, init) => {
    const { host } = new URL(url), provider = Object.keys(HOSTS).find((p) => HOSTS[p] === host), body = init.body ? JSON.parse(init.body) : null;
    s.asked.push({ provider: provider ?? host, url: String(url), headers: init.headers, body });
    if (host === 'models.dev') return prices ? Response.json(Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, { models: v }]))) : new Response('', { status: 503 });
    const key = { openai: init.headers.Authorization?.slice(7), gemini: init.headers['x-goog-api-key'], claude: init.headers['x-api-key'] }[provider];
    assert.equal(init.redirect, 'manual', 'or the key would go where somebody sends us'); if (provider === 'claude') assert.equal(init.headers['anthropic-version'], '2023-06-01');
    if (status !== 200 || key !== KEY) return new Response(KEY, { status: status === 200 ? 401 : status });
    if (!body) return Response.json(answerOf(provider, Object.keys(models[PROVIDERS[provider].catalogue])));
    const name = body.model ?? /models\/([^:]+):generateContent$/.exec(url)?.[1];
    if (body) assert.deepEqual({ openai: [body.store, body.max_output_tokens], gemini: [body.generationConfig?.maxOutputTokens], claude: [body.max_tokens] }[provider], provider === 'openai' ? [false, 16] : [16]);
    return refuse.includes(name) ? new Response(KEY, { status: refusal }) : Response.json({ ok: 1 });
  };
  return s;
}
const dir = mkdtempSync(join(tmpdir(), 'ai-key-'));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
/** A project as `init` makes it. */
const project = (more = {}) => { const at = join(dir, `p${n += 1}`); mkdirSync(at); const r = runInit({ dir: at, repo: 'acme/app', owner: 'anna', language: 'cs', ...more }); assert.equal(r.code, 0, r.lines.join('\n')); return at; };
const text = (at) => readFileSync(join(at, 'teamwain.config.json'), 'utf8'), config = (at) => JSON.parse(text(at));
async function ai(at, args, { fetchImpl = net().fetchImpl, env = { OPENAI_API_KEY: KEY, GEMINI_API_KEY: KEY, ANTHROPIC_API_KEY: KEY }, io, sync } = {}) {
  const out = [], code = await main([...args, '--dir', at], { env, deps: { fetchImpl, io, sync, wait: async () => {} }, write: (l) => out.push(l) });
  return { code, out: out.join('\n') };
}

describe('which models', () => {
  const of = async (provider, o = {}) => { const s = net(o), r = await probe({ provider, key: KEY, fetchImpl: s.fetchImpl, wait: async () => { s.waited = (s.waited ?? 0) + 1; } }); return { three: TIERS.map((x) => r.models[x]), refused: r.refused, s }; };
  for (const provider of Object.keys(HOSTS)) test(`${provider}: three sizes by the price, the newest of each; each of them answered once and the key went only in a header of its own provider`, async () => {
    const { three, s } = await of(provider);
    assert.deepEqual(three, WANTED[provider]);
    assert.deepEqual(s.asked.map((a) => a.provider), [provider, 'models.dev', provider, provider, provider]);
    for (const a of s.asked) { assert.ok(!`${a.url}${JSON.stringify(a.body)}`.includes(KEY)); assert.equal(JSON.stringify(a.headers).includes(KEY), a.provider !== 'models.dev'); }
  });
  test('a model which this account may not use is left out and the next best takes its place; it is said', async () => {
    const free = await of('gemini', { refuse: ['gemini-4-carbon'] });
    assert.deepEqual([free.three, free.refused], [['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-4-hydrogen'], ['gemini-4-carbon']]);
    assert.deepEqual((await of('gemini', { refuse: ['gemini-4-carbon', 'gemini-4-hydrogen'], refusal: 404 })).three, ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.8-flash']);
    assert.equal((await of('openai', { refuse: ['gpt-6-luna'] })).three[0], 'gpt-6.2-sol', 'not its special edition');
    const r = await ai(project(), ['gemini'], { fetchImpl: net({ refuse: ['gemini-4-carbon'] }).fetchImpl }); assert.match(r.out, /neodpověděly[^]*gemini-4-carbon/);
    await assert.rejects(of('openai', { refuse: Object.keys(MODELS.openai) }), { word: 'limit' });
    // busy for a moment = asked once more, busy again = nothing weaker is chosen for good, the person hears "try again in a while"
    await assert.rejects(of('gemini', { refuse: ['gemini-4-carbon'], refusal: 503 }), (e) => e.word === 'status' && e.values.status === 503);
    const s = net(), { fetchImpl } = s; let busy = 1; s.fetchImpl = async (url, init) => (String(url).includes('carbon:') && busy-- > 0 ? new Response('', { status: 503 }) : fetchImpl(url, init)); assert.equal((await probe({ provider: 'gemini', key: KEY, fetchImpl: s.fetchImpl, wait: async () => {} })).models.large, 'gemini-4-carbon');
    await assert.rejects(of('openai', { refuse: Object.keys(MODELS.openai), refusal: 403 }), { word: 'refused' });
    const strict = await of('claude', { refuse: ['claude-haiku-5-5'], refusal: 400 }); assert.equal(strict.s.asked.filter((a) => a.body?.model === 'claude-haiku-5-5').length, 1, 'only a server of one\'s own is asked in another way');
  });
  test('without the public list, or when it knows none of the models, the person chooses; the chosen one has to answer too', async () => {
    await assert.rejects(of('openai', { prices: null }), (e) => e.word === 'which' && e.values.list.startsWith('gpt-image-9, gpt-6.3-astra'));
    await assert.rejects(of('openai', { prices: { openai: {} } }), { word: 'which' });
    const at = project();
    assert.match((await ai(at, ['openai', '--model', 'gpt-6-luna'], { fetchImpl: net({ prices: null }).fetchImpl })).out, /Všechno bude dělat gpt-6-luna/);
    assert.match((await ai(at, ['openai', '--model', 'gpt-6-luna'], { fetchImpl: net({ refuse: ['gpt-6-luna'], refusal: 404 }).fetchImpl })).out, /model gpt-6-luna na něj neodpovídá \(chyba 404\)/);
  });
  test('a size that is not offered is replaced by the nearest one, never left empty; nothing special, dying or too dear is chosen', () => {
    const three = (list) => { const r = pick(Object.keys(list), list); return r && TIERS.map((x) => r[x]); };
    assert.deepEqual(three({ a: m(1, '2026-01-01') }), ['a', 'a', 'a']);
    assert.deepEqual(three({ a: m(1, '2026-01-01'), c: m(40, '2026-01-01') }), ['a', 'c', 'c']);
    assert.deepEqual(three({ b: m(10, '2026-01-01'), c: m(40, '2026-01-01') }), ['b', 'b', 'c']);
    assert.deepEqual([three({ b: m(10, '2026-11-01'), c: m(30, '2023-11-01') }), three({ b: m(10, '2026-11-01'), c: m(30, '2026-08-01') })], [['b', 'b', 'b'], ['b', 'b', 'c']], 'a big one of an older generation is no good for the hardest tasks');
    assert.deepEqual(pick(['x', 'x-lab'], { x: m(1, '2026-01-01'), 'x-lab': m(1, '2026-02-01') }, ['x']), null, 'a special edition does not come in the place of the refused one');
    for (const odd of [m(180, '2026-01-01'), m(1, '2026-01-01', { status: 'beta' }), m(1, '2026-01-01', { tool_call: false }), m(1, '2026-01-01', { limit: { context: MEMORY - 1 } }), m(1, undefined), m(1, 20260101), m(1, 'soon'), { ...m(1, '2026-01-01'), modalities: { output: 'text' } }, {}, 7, null]) assert.equal(three({ a: odd }), null, JSON.stringify(odd));
    assert.equal(pick(['toString', 'a'], {}), null); assert.equal(pick(['a'], null), null);
  });
  test('the versions are those of the rehearsal and every way of paying has a program that can do it', async () => {
    const run = readFileSync(new URL('../../../scripts/ai-rehearsal/run.mjs', import.meta.url), 'utf8');
    for (const [agent, version] of Object.entries(VERSIONS)) assert.ok(new RegExp(`${agent}: \\{ version: '${version.replaceAll('.', '\\.')}'`).test(run), agent);
    for (const p of Object.values(PROVIDERS)) assert.equal(AGENTS[p.agent].pkg === null, VERSIONS[p.agent] === undefined, p.agent);
  });
});

describe('the command', () => {
  for (const provider of Object.keys(HOSTS)) test(`${provider}: first only says it, then writes settings the doctor accepts, and the key is nowhere`, async () => {
    const at = project(), before = text(at), plan = await ai(at, [provider]);
    assert.deepEqual([plan.code, text(at)], [0, before]); assert.match(plan.out, /klíč funguje[^]*Zatím se nic nezměnilo/);
    const { code, out } = await ai(at, [provider, '--yes']);
    assert.equal(code, 0, out);
    for (const s of ['https://github.com/acme/app/settings/environments', 'AGENT_API_KEY', 'https://github.com/acme/app/actions/workflows/agent-session.yml']) assert.ok(out.includes(s), s);
    const files = readdirSync(at, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name), 'utf8'));
    assert.ok(!`${out}${files.join('')}`.includes(KEY));
    assert.match(readFileSync(join(at, '.github/workflows/agent-session.yml'), 'utf8'), new RegExp(`agent: ${PROVIDERS[provider].agent}\\n`));
    const doctor = await runDoctor({ dir: at, env: {} }); assert.equal(doctor.code, 0, doctor.lines.join('\n'));
  });
  test('the rest of the settings stays; Claude working from a scheduled task is said', async () => {
    const at = project({ aiMode: 'chat-task' }), old = config(at), { out } = await ai(at, ['gemini', '--yes']), now = config(at);
    assert.equal(old.ai.mode, 'chat-task'); assert.match(out, /Vypněte ji v Claude/);
    for (const x of [old, now]) { delete x.ai; delete x.adapterOptions; delete x.adapters.sessions; delete x.trust.sessionBots; }
    assert.deepEqual(now, old);
    assert.doesNotMatch((await ai(project(), ['gemini', '--yes'])).out, /Vypněte ji v Claude/);
  });
  test('the settings which have nothing to do with the choice of an AI stay; the key goes where the project really has it', async () => {
    const at = project({ sessions: 'agent-cli', agent: 'gemini' }), path = join(at, 'teamwain.config.json'), c = config(at);
    const mine = { repo: 'acme/work', workflowFile: 'my-ai.yml', dispatchTokenEnv: 'MY_TOKEN', agentEnvironment: 'our-ai', runsOn: ['self-hosted', 'Linux', 'office'], roleTiers: { implementator: 'large' } };
    Object.assign(c.adapterOptions['sessions-agent-cli'], mine); writeFileSync(path, JSON.stringify(c));
    for (const args of [['gemini'], ['openai'], ['claude']]) {
      const r = await ai(at, [...args, '--yes']); assert.equal(r.code, 0, r.out);
      const o = config(at).adapterOptions['sessions-agent-cli']; assert.deepEqual(Object.fromEntries(Object.keys(mine).map((k) => [k, o[k]])), mine);
      assert.match(r.out, /environment „our-ai“/); assert.match(r.out, /acme\/work\/settings\/environments[^]*acme\/work\/settings\/actions[^]*acme\/work\/actions\/workflows\/my-ai\.yml/); assert.doesNotMatch(r.out, /agent-session“|runners\/new/);
    }
    const near = withAi(config(at), { provider: 'own', models: { small: 'x', medium: 'x', large: 'x' }, endpoint: 'http://127.0.0.1:11434/v1' }); assert.deepEqual([near.config.adapterOptions['sessions-agent-cli'].runsOn, near.runner], [mine.runsOn, false]);
    c.adapterOptions['sessions-agent-cli'].runsOn = 'ubuntu-24.04';
    const far = withAi(c, { provider: 'own', models: { small: 'x', medium: 'x', large: 'x' }, endpoint: 'http://127.0.0.1:11434/v1' }); assert.deepEqual([far.config.adapterOptions['sessions-agent-cli'].runsOn, far.runner], [['self-hosted', 'Linux'], true]);
  });
  test('the steps lead to a pull request: the setting that lets the AI hand its work in, and the label without which nothing starts, in the words of the project', async () => {
    const wf = (at) => readFileSync(join(at, '.github/workflows/agent-session.yml'), 'utf8');
    const cs = project({ language: 'cs' }), a = await ai(cs, ['gemini', '--yes']); assert.match(a.out, /settings\/actions[^]*create and approve pull requests[^]*dejte mu štítek prompt:pripraveno/); assert.match(wf(cs), /label-ready: 'prompt:pripraveno'/);
    const en = project({ language: 'en' }), b = await ai(en, ['openai', '--yes']); assert.match(b.out, /label prompt:ready/); assert.match(wf(en), /label-ready: 'prompt:ready'\n +label-running: 'prompt:running'\n +label-review: 'prompt:review'/);
  });
  test('a file changed by hand stops it before anything is written; a file of the project itself is said by its name', async () => {
    const all = (at) => readdirSync(at, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => [join(f.parentPath, f.name), readFileSync(join(f.parentPath, f.name), 'utf8')]);
    const at = project(), other = join(at, '.claude/rules', readdirSync(join(at, '.claude/rules'))[0]); writeFileSync(other, `${readFileSync(other, 'utf8')}\nour own line\n`); const before = all(at);
    const r = await ai(at, ['gemini', '--yes']); assert.equal(r.code, 2); assert.match(r.out, /Nastavení zůstalo, jak bylo:[^]*our own line/); assert.deepEqual(all(at), before);
    const gone = project({ sessions: 'agent-cli', agent: 'gemini' }), file = join(gone, '.github/workflows/agent-session.yml'); rmSync(file); const left = all(gone);
    const g = await ai(gone, ['openai', '--yes']); assert.equal(g.code, 2); assert.match(g.out, /agent-session\.yml je v tomhle projektu váš vlastní, nebo ho někdo smazal[^]*--replace/); assert.deepEqual(all(gone), left);
    // --replace works for all three: a deleted file, one of the project itself where no AI with a key was yet, and one changed by hand
    const mineFile = project(), wf = join(mineFile, '.github/workflows/agent-session.yml'), manifest = join(mineFile, '.teamwain/manifest.json'); writeFileSync(wf, 'name: ours\n'); writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), own: ['.github/workflows/agent-session.yml'] }));
    const kept = all(mineFile); for (const word of ['smazal', 'commit']) assert.match(g.out, new RegExp(word));
    const no = await ai(mineFile, ['gemini', '--yes']); assert.equal(no.code, 2); assert.match(no.out, /--replace/); assert.deepEqual(all(mineFile), kept);
    const changed = project({ sessions: 'agent-cli', agent: 'gemini' }); writeFileSync(join(changed, '.github/workflows/agent-session.yml'), `${readFileSync(join(changed, '.github/workflows/agent-session.yml'), 'utf8')}# ours\n`);
    const offered = await ai(changed, ['openai', '--yes']); assert.equal(offered.code, 2); assert.match(offered.out, /# ours[^]*agent-session\.yml nahradit naším[^]*commit[^]*--replace/); assert.doesNotMatch(r.out, /--replace/, 'it would not help with another file');
    const both = project({ sessions: 'agent-cli', agent: 'gemini' }); for (const f of ['.github/workflows/agent-session.yml', `.claude/rules/${readdirSync(join(both, '.claude/rules'))[0]}`]) writeFileSync(join(both, f), `${readFileSync(join(both, f), 'utf8')}\n# ours\n`); assert.doesNotMatch((await ai(both, ['openai', '--yes'])).out, /--replace/, 'it would replace only one of them');
    for (const p of [gone, mineFile, changed]) { const y = await ai(p, ['openai', '--yes', '--replace']); assert.equal(y.code, 0, y.out); assert.equal(/Nahradili jsme \.github\/workflows\/agent-session\.yml/.test(y.out), p !== gone, 'said when there was something'); assert.match(readFileSync(join(p, '.github/workflows/agent-session.yml'), 'utf8'), /agent: codex\n/); assert.equal((await runDoctor({ dir: p, env: {} })).code, 0); }
  });
  test('it never says "done" when nothing would start the AI', async () => {
    const at = project(), path = join(at, 'teamwain.config.json'), before = readFileSync(path, 'utf8'); writeFileSync(path, JSON.stringify({ ...JSON.parse(before), takeover: { parts: ['checks'] } })); const taken = text(at);
    const r = await ai(at, ['gemini', '--yes']); assert.equal(r.code, 2); assert.match(r.out, /takeover\.parts[^]*dispatch/); assert.doesNotMatch(r.out, /Nastaveno/); assert.equal(text(at), taken);
    writeFileSync(path, before); const none = await ai(at, ['gemini', '--yes'], { sync: () => ({ code: 0, lines: ['nothing'], conflicts: 0 }) }); assert.equal(none.code, 2); assert.match(none.out, /nevytvořil[^]*agent-session\.yml/); assert.equal(readFileSync(path, 'utf8'), before);
    const own = project({ sessions: 'agent-cli', agent: 'gemini' }), c = config(own); c.adapterOptions['sessions-agent-cli'].workflowFile = 'my-ai.yml'; writeFileSync(join(own, 'teamwain.config.json'), JSON.stringify(c));
    assert.match((await ai(own, ['openai', '--yes'])).out, /1\. Úkoly u vás spouští váš vlastní soubor \.github\/workflows\/my-ai\.yml/); assert.doesNotMatch((await ai(project(), ['openai', '--yes'])).out, /váš vlastní soubor/);
  });
  test('writing that stops halfway is said as it is, and the same command finishes it', async () => {
    const at = project(); let runs = 0;
    const r = await ai(at, ['gemini', '--yes'], { sync: (o) => { runs += 1; const manifest = join(at, '.teamwain/manifest.json'), old = readFileSync(manifest, 'utf8'), real = runSync(o); if (o.check) return real; writeFileSync(manifest, old); return { code: 2, lines: ['ENOSPC'], conflicts: 0 }; } }); // the files are new, the record of them is not
    assert.deepEqual([r.code, runs], [2, 2]); assert.match(r.out, /část souborů už je změněná[^]*ENOSPC/); assert.doesNotMatch(r.out, /zůstalo, jak bylo/); assert.equal(config(at).adapters.sessions, 'agent-cli');
    assert.equal((await ai(at, ['gemini', '--yes'])).code, 0); assert.equal((await runDoctor({ dir: at, env: {} })).code, 0);
    // what only the old settings know is said at once: the next run would not know it any more
    const stops = (o) => (o.check ? runSync(o) : { code: 2, lines: ['ENOSPC'], conflicts: 0 }), hourly = project({ aiMode: 'chat-task' }), half = await ai(hourly, ['gemini', '--yes'], { sync: stops }); assert.match(half.out, /ENOSPC[^]*Vypněte ji v Claude/); assert.doesNotMatch(half.out, /runners\/new/);
    const near = await ai(project(), ['own', '--address', 'http://10.0.0.5:11434/v1', '--yes'], { fetchImpl: async (url) => (String(url).endsWith('/show') ? new Response('', { status: 404 }) : Response.json({ data: [{ id: 'x' }] })), sync: stops }); assert.match(near.out, /ENOSPC[^]*settings\/actions\/runners\/new/); assert.doesNotMatch(near.out, /Vypněte ji v Claude/);
    const was = project(); assert.equal((await ai(was, ['own', '--address', 'http://10.0.0.5:11434/v1', '--yes'], { fetchImpl: async (url) => (String(url).endsWith('/show') ? new Response('', { status: 404 }) : Response.json({ data: [{ id: 'x' }] })) })).code, 0); assert.match((await ai(was, ['gemini', '--yes'], { sync: stops })).out, /ENOSPC[^]*Úkoly teď poběží na GitHubu/);
  });
  test('a write cut off in the middle leaves the old file whole, so the same command finishes the work', { skip: process.platform === 'win32' }, async () => {
    const at = project(), before = text(at), run = new URL('../../../bin/commands/ai.mjs', import.meta.url).href, script = `import { main } from ${JSON.stringify(run)}; process.exit(await main(['gemini', '--model', 'gemini-4-hydrogen', '--yes', '--dir', ${JSON.stringify(at)}], { env: { GEMINI_API_KEY: ${JSON.stringify(KEY)} }, deps: { fetchImpl: async (url, init) => Response.json(init.body ? { ok: 1 } : ${JSON.stringify(answerOf('gemini', ['gemini-4-hydrogen']))}) } }));`;
    const first = spawnSync('bash', ['-c', 'trap "" XFSZ; ulimit -f 4; exec "$0" --input-type=module -e "$1"', process.execPath, script], { encoding: 'utf8' }); assert.equal(first.status, 2, first.stdout + first.stderr); assert.match(first.stdout, /pusťte stejný příkaz znovu/); assert.notEqual(text(at), before);
    assert.ok(!readdirSync(at, { recursive: true }).some((f) => String(f).endsWith('.teamwain-part'))); const again = await ai(at, ['gemini', '--model', 'gemini-4-hydrogen', '--yes']); assert.equal(again.code, 0, again.out); assert.equal((await runDoctor({ dir: at, env: {} })).code, 0);
  });
  test('without a terminal and without a key it says how to hand the key over', () => {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('../../../bin/teamwain.mjs', import.meta.url)), 'ai', 'gemini', '--dir', project()], { encoding: 'utf8', input: '', env: { PATH: process.env.PATH } });
    assert.equal(r.status, 2); assert.match(r.stdout, /v proměnné GEMINI_API_KEY/); assert.equal(r.stderr, '');
  });
  test('the key is asked without showing it and only when it is not there', async () => {
    const asked = [], io = { askHidden: async (q) => { asked.push(q); return ` ${KEY} `; }, close: () => asked.push('closed') };
    assert.equal((await ai(project(), ['gemini'], { env: {}, io })).code, 0);
    assert.deepEqual([asked.length, asked[1], asked[0].includes('https://aistudio.google.com/apikey')], [2, 'closed', true]);
    assert.deepEqual(await ai(project(), ['gemini'], { env: {}, io: { askHidden: async () => { throw new Error('Ctrl+C'); }, close: () => {} } }), { code: 2, out: '' });
  });
  test('what does not work is said before anything is written, without the answer of the provider', async () => {
    const at = project(), before = text(at);
    for (const [status, says] of [[401, /klíč odmítl/], [429, /limit je vyčerpaný/], [500, /chybou 500/]]) { const r = await ai(at, ['openai', '--yes'], { fetchImpl: net({ status }).fetchImpl }); assert.equal(r.code, 1); assert.match(r.out, says); assert.ok(!r.out.includes(KEY)); }
    assert.match((await ai(at, ['openai', '--yes'], { fetchImpl: async () => { throw new Error(KEY); } })).out, /neodpovídá/);
    assert.match((await ai(at, ['openai', '--yes', '--model', 'gpt-0'])).out, /gpt-0 tam není[^]*gpt-6\.2-sol/);
    const io = { askHidden: async () => 'short', close: () => {} }, s = net(); assert.match((await ai(at, ['openai'], { env: {}, io, fetchImpl: s.fetchImpl })).out, /chybí nebo nemá správný tvar/); assert.equal(s.asked.length, 0);
    assert.equal(text(at), before);
  });
  test('bad words are a usage, never a guess', async () => {
    const at = project();
    for (const args of [[], ['grok'], ['constructor'], ['own'], ['gemini', '--address', 'http://127.0.0.1/v1'], ['gemini', '--with-key'], ['gemini', 'x']]) { const r = await ai(at, args); assert.deepEqual([r.code, r.out.includes(USAGE)], [2, true], args.join(' ')); }
    assert.equal((await ai(join(dir, 'nothing'), ['gemini'])).code, 2);
  });
  test('init leaves placeholders on purpose; the doctor says which command fills them in', async () => {
    for (const sessionAgent of ['gemini', 'opencode', 'codex']) { const r = await runDoctor({ dir: project({ sessions: 'agent-cli', agent: sessionAgent }), env: {} }); assert.equal(r.code, 0, sessionAgent); assert.match(r.lines.join('\n'), /sessions-agent-cli-unfilled[^]*teamwain ai/); }
    assert.doesNotMatch((await runDoctor({ dir: project(), env: {} })).lines.join('\n'), /unfilled/);
  });
  test('every text is in every language with the same blanks', () => {
    const of = (lang) => JSON.parse(readFileSync(new URL(`../../../locales/${lang}/aikey.json`, import.meta.url), 'utf8')), blanks = (s) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();
    for (const lang of ['cs', 'de']) for (const [k, v] of Object.entries(of('en'))) assert.deepEqual(blanks(of(lang)[k]), blanks(v), `${lang} ${k}`);
    assert.equal(t('aikey.own', {}, 'de'), 'Ihr eigenes Modell');
  });
});

describe('a model of one\'s own', () => {
  /** A real server on this computer that speaks like Ollama. */
  async function ollama(models, fn) {
    const seen = [], server = createServer((req, res) => {
      let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
        seen.push(`${req.method} ${req.url} ${req.headers.authorization ?? '-'}`);
        const one = req.url === '/api/show' ? models.find((x) => x.id === JSON.parse(body).model) : null;
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/v1/chat/completions') { assert.deepEqual([JSON.parse(body).max_tokens, JSON.parse(body).stream], [16, false]); res.end('{}'); return; }
        res.end(JSON.stringify(req.url === '/v1/models' ? { data: models.map(({ id }) => ({ id })) } : one?.tools === undefined ? { license: 'x' } : { capabilities: ['completion', ...(one.tools ? ['tools'] : [])], model_info: { 'qwen3.context_length': one.most } }));
      });
    });
    await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
    try { return await fn(`http://127.0.0.1:${server.address().port}/v1`, seen); } finally { server.close(); }
  }
  const GOOD = { id: 'qwen3-coder:30b', tools: true, most: 262_144 }, own = (at, address, ...more) => ai(at, ['own', '--address', address, ...more], { fetchImpl: fetch, env: {} });
  test('one model does everything, on a computer of the company, without any key', () => ollama([GOOD], async (address, seen) => {
    const at = project(), r = await own(at, `${address}/`, '--yes'); assert.equal(r.code, 0, r.out);
    const o = config(at).adapterOptions['sessions-agent-cli'];
    assert.deepEqual([o.agent, o.auth, o.endpoint, o.runsOn, o.models, 'apiKeyEnv' in o], ['opencode', 'endpoint', address, ['self-hosted', 'Linux'], { small: GOOD.id, medium: GOOD.id, large: GOOD.id }, false]);
    assert.match(r.out, /OLLAMA_CONTEXT_LENGTH=65536[^]*settings\/actions\/runners\/new/); assert.doesNotMatch(r.out, /AGENT_API_KEY/);
    assert.deepEqual(seen, ['GET /v1/models -', 'POST /api/show -', 'POST /v1/chat/completions -']);
    assert.equal((await runDoctor({ dir: at, env: {} })).code, 0);
    assert.equal((await own(at, address, '--yes')).code, 0, 'the same once more: nothing to write is fine too'); assert.deepEqual(config(at).adapterOptions['sessions-agent-cli'].runsOn, ['self-hosted', 'Linux'], 'the model is still there');
    // back to an AI of a company: our own mark of a computer in the network goes, a choice of the project stays and is said
    const back = await ai(at, ['gemini', '--yes']); assert.equal(back.code, 0, back.out); assert.ok(!('runsOn' in config(at).adapterOptions['sessions-agent-cli'])); assert.doesNotMatch(back.out, /na vašich počítačích/); assert.match(back.out, /Úkoly teď poběží na GitHubu, ne na počítači[^]*runsOn/);
    const mine = config(at); mine.adapterOptions['sessions-agent-cli'].runsOn = ['self-hosted', 'Linux']; writeFileSync(join(at, 'teamwain.config.json'), JSON.stringify(mine)); const same = await ai(at, ['openai', '--yes']); assert.match(same.out, /na vašich počítačích \(self-hosted, Linux\)/, 'the same two words chosen by the project'); assert.doesNotMatch(same.out, /Úkoly teď poběží na GitHubu/);
    const c = config(at); c.adapterOptions['sessions-agent-cli'].runsOn = ['self-hosted', 'office']; writeFileSync(join(at, 'teamwain.config.json'), JSON.stringify(c)); const kept = await ai(at, ['openai', '--yes']); assert.match(kept.out, /na vašich počítačích \(self-hosted, office\)/); assert.deepEqual(config(at).adapterOptions['sessions-agent-cli'].runsOn, ['self-hosted', 'office']);
  }));
  test('more models = the person chooses; one that cannot use tools or forgets is refused, an unknown server is not guessed about', () => ollama([GOOD, { id: 'talk:latest', tools: false, most: 99_999 }, { id: 'short', tools: true, most: 8192 }, { id: 'other' }], async (address) => {
    const at = project(), before = text(at);
    for (const [model, says] of [[null, /Vyberte model přes --model[^]*talk:latest, short, qwen3-coder:30b/], ['talk', /neumí používat nástroje/], ['short', /jen 8192 tokenů/], ['nope', /nope tam není/]]) { const r = await own(at, address, '--yes', ...(model ? ['--model', model] : [])); assert.equal(r.code, 1, model); assert.match(r.out, says); }
    assert.equal(text(at), before);
    assert.equal((await own(at, address, '--yes', '--model', 'other')).code, 0);
  }));
  test('the address: on the internet only https, and there the key goes along when asked for', async () => {
    const at = project(), s = [], answer = { models: () => Response.json({ data: [{ id: 'acme/coder' }] }), chat: () => Response.json({}) };
    const fetchImpl = async (url, init) => { s.push([String(url), init.headers.Authorization]); return String(url).endsWith('/models') ? answer.models() : String(url).endsWith('/chat/completions') ? answer.chat(init) : new Response('', { status: 404 }); };
    for (const address of ['http://ai.example.com/v1', 'ftp://x/v1', 'https://user:pass@ai.example.com/v1', 'https://ai.example.com/v1?key=x', '']) assert.match((await ai(at, ['own', '--address', address], { fetchImpl })).out, /Adresa má být/, address);
    assert.equal(s.length, 0);
    const own1 = (args = ['--with-key'], env = { AGENT_API_KEY: KEY, OPENAI_API_KEY: 'the-real-key-for-openai' }, io) => ai(at, ['own', '--address', 'https://ai.example.com/v1', ...args], { fetchImpl, env, io });
    const chat = answer.chat; let bodies = []; answer.chat = (init) => { const b = JSON.parse(init.body); bodies.push('max_tokens' in b); return new Response('', { status: b.max_tokens ? 400 : 200 }); }; assert.equal((await own1([])).code, 0); assert.deepEqual(bodies, [true, false], 'a server that does not know max_tokens');
    answer.chat = () => { bodies.push(0); return new Response('', { status: 400 }); }; bodies = []; assert.match((await own1([])).out, /chyba 400/); assert.equal(bodies.length, 2); answer.chat = chat; s.length = 0;
    const r = await own1(['--with-key', '--yes']), o = config(at).adapterOptions['sessions-agent-cli'];
    assert.deepEqual([r.code, [...new Set(s.map(([, a]) => a))], s.map(([u]) => u.slice(22)), o.apiKeyEnv, 'runsOn' in o], [0, [`Bearer ${KEY}`], ['/v1/models', '/api/show', '/v1/chat/completions'], 'OPENAI_API_KEY', false]);
    assert.match(r.out, /AGENT_API_KEY/); assert.doesNotMatch(r.out, /runners\/new/);
    // the key for OpenAI in the usual variable is the key for OpenAI: it never goes to another address, the person is asked
    s.length = 0; const asked = [], io = { askHidden: async (q) => { asked.push(q); return KEY; }, close: () => {} }; assert.equal((await own1(['--with-key'], { OPENAI_API_KEY: 'the-real-key-for-openai' }, io)).code, 0); assert.equal(asked.length, 1); assert.ok(!JSON.stringify(s).includes('the-real-key'));
    assert.match((await own1(['--with-key'], {}, { askHidden: async () => '  ', close: () => {} })).out, /Klíč k modelu chybí/);
    // a list of models is often public; only an answer of the model proves the key
    const before = text(at); for (const [status, says, args] of [[401, /klíč odmítl/, ['--with-key']], [401, /chce klíč. Přidejte --with-key/, []], [404, /model acme\/coder na něj neodpovídá \(chyba 404\)/, ['--with-key']], [429, /limit je vyčerpaný/, ['--with-key']], [503, /chybou 503/, []]]) { answer.chat = () => new Response(KEY, { status }); const out = await own1([...args, '--yes']); assert.equal(out.code, 1); assert.match(out.out, says); } assert.equal(text(at), before);
    // vLLM says the memory in its list; a server behind a key says so, an address without /v1 too
    for (const [models, says] of [[() => Response.json({ data: [{ id: 'x', max_model_len: 8192 }] }), /jen 8192 tokenů/], [() => new Response('', { status: 401 }), /chce klíč. Přidejte --with-key/], [() => new Response('', { status: 404 }), /Adresa má být/]]) { answer.models = models; assert.match((await own1([])).out, says); }
  });
  test('settings that would not be valid are never written', () => { assert.throws(() => withAi({ project: { repo: 'acme/app' } }, { provider: 'own', models: { small: 'x', medium: 'x', large: 'x' }, endpoint: 'http://ai.example.com/v1' }), /endpoint/); });
});
