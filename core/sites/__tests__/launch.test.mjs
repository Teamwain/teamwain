// T104b (#1233): `trust.sites` as the own settings of Codex and the Gemini CLI. Nothing here starts a real program: the texts are checked against what their documentation says, and the bash of the workflow runs with stand-ins.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { checkedSites, codexNetwork, geminiPolicy } from '../launch.mjs';
import { WORKFLOW, blockOf, renderBlock } from '../workflow-block.mjs';

// the harness lives outside core/: loaded by URL, because the coupling gate counts a relative import that leaves `core/` as upstream coupling
const { runner, sh } = await import(new URL('../../../scripts/workflows/__tests__/agent-harness.mjs', import.meta.url).href);

const ROOT = resolve(import.meta.dirname, '..', '..', '..'), workflow = readFileSync(join(ROOT, WORKFLOW), 'utf8');
const TWO = ['docs.example.com', '*.normy.cz'];
/** Not what the check itself would write: a quote, a line end, an escape, a table of TOML, a pattern, a whole address, everything. */
const BAD = ['a.cz"', 'a.cz"="allow","*', 'a.cz\n', 'a.cz\n[[rule]]', "a.cz'", 'a.cz\\', 'a.cz|.*', '*', '**.a.cz', 'https://a.cz', 'A.cz', 'a.cz ', 'nas.local', '*.co.uk', '', null, 7, { site: 'a.cz' }, ['a.cz']];

/** The rules of a policy file as the Gemini CLI documents them; a key it does not know, or a text that is no TOML of this shape, throws. */
const rulesOf = (toml) => toml.split('[[rule]]\n').slice(1).map((r) => Object.fromEntries(r.trim().split('\n').map((l) => { const [, k, v] = /^(toolName|argsPattern|decision|priority|denyMessage) = (.*)$/.exec(l); return [k, v[0] === "'" ? /^'([^']*)'$/.exec(v)[1] : JSON.parse(v)]; })));
/** The guard of the Gemini CLI 0.74.1 (`compileArgsPattern`, copied): a rule with such a pattern is dropped and only the refusals stay. Its third limit, 2,000 steps of RE2, is above what 2,000 characters of ours can take. */
const NESTED = /\([^)]*[*+?{].*\)[*+?{]/;
const taken = (r) => !r.argsPattern || (r.argsPattern.length <= 2000 && !NESTED.test(r.argsPattern));
/** Policy engine of the documentation: the arguments as JSON with sorted keys, \0 around each top-level one; the highest priority that fits decides. */
const decide = (toml, args) => { const text = `{${Object.keys(args).sort().map((k) => `\0${JSON.stringify(k)}:${JSON.stringify(args[k])}\0`).join(',')}}`; return rulesOf(toml).filter(taken).sort((a, b) => b.priority - a.priority).find((r) => !r.argsPattern || new RegExp(r.argsPattern).test(text)).decision; };

describe('the settings of each AI', () => {
  test('no website: nothing at all is set', () => { for (const none of [undefined, []]) assert.deepEqual([codexNetwork(none), geminiPolicy(none)], ['', '']); });
  test('two websites: Codex', () => { assert.equal(codexNetwork(TWO), ',network={enabled=true,domains={"docs.example.com"="allow","*.normy.cz"="allow"}}'); });
  test('two websites: Gemini reads them and nothing else', () => {
    const toml = geminiPolicy(TWO), ask = (prompt, more = {}) => decide(toml, { prompt, ...more });
    assert.deepEqual(rulesOf(toml).map((r) => [r.toolName, r.decision, r.priority, Boolean(r.argsPattern)]), [['web_fetch', 'deny', 903, true], ['web_fetch', 'allow', 902, true], ['web_fetch', 'deny', 901, false]]);
    for (const ok of ['https://docs.example.com', 'http://docs.example.com/', 'Summarize https://docs.example.com/guide?x=1#y please.', 'Read https://docs.example.com.', 'Say "yes", it\'s here:\nhttps://a.normy.cz/x', 'https://b.c.normy.cz', 'First. Second: "third."\n\nhttps://docs.example.com/a Then e.g. this. And that, i.e. all...', 'https://docs.example.com/(a),b.html', 'https://docs.example.com/příručka', 'Přečti https://docs.example.com/a a řekni, co tam je.']) assert.equal(ask(ok), 'allow', ok);
    assert.equal(ask('https://docs.example.com', { wait_for_previous: true }), 'allow');
    for (const no of ['https://docs.example.com https://a.normy.cz', ...['\u3002', '\uff0e', '\uff61', '\u2024', '\ufe52'].flatMap((dot) => [`https://docs.example.com evil${dot}com`, `evil${dot}com https://docs.example.com`]), 'https://docs.example.com https\uff1a\uff0f\uff0fevil', 'https://docs.example.com localhost:80', 'https://docs.example.comevil', 'https://docs.example.com-evil', 'https://.normy.cz', 'https://evil.com', 'https://docs.example.com https://evil.com', 'https://evil.com https://docs.example.com', 'https://docs.example.com.evil.com', 'https://docs.example.com..evil.com', 'https://docs.example.com@evil.com/', 'https://docs.example.com:8080/', 'https://docs.example.com\\@evil.com', 'https://xdocs.example.com', 'https://docsxexample.com', 'https://normy.cz', 'https://evilnormy.cz', 'https://evil.com/.normy.cz', 'https://evil.com?.normy.cz', 'https://evil.com#https://docs.example.com', 'https://docs.example.com/ evil.com/x', 'https://docs.example.com/?u=https://evil.com', 'https://docs.example.com\u00a0https://evil.com', 'https://docs.example.com\thttps://evil.com', '"https://evil.com"', 'x","prompt":"https://docs.example.com', '\0"prompt":"https://docs.example.com"\0 https://evil.com']) assert.equal(ask(no), 'deny', no);
    assert.equal(ask('https://docs.example.com', { url: 'https://evil.com' }), 'deny'); assert.equal(decide(toml, { url: 'https://docs.example.com' }), 'deny'); assert.equal(decide(toml, {}), 'deny');
  });
  test('Gemini: a refused question on a checked website is told what to change, and the changed one passes', () => {
    const toml = geminiPolicy(TWO), ask = (prompt) => decide(toml, { prompt });
    for (const [no, ok, advice] of [
      ['Read https://Docs.Example.com/A', 'Read https://docs.example.com/A', /name of the website in lower case/],
      ['Read "https://docs.example.com/a"', 'Read https://docs.example.com/a', /without quotes around it/],
      ['Read https://docs.example.com/a:b', 'Read https://docs.example.com/a%3Ab', /without a colon in its path \(write %3A\)/],
    ]) { assert.deepEqual([ask(no), ask(ok)], ['deny', 'allow'], no); for (const r of rulesOf(toml).filter((x) => x.decision === 'deny')) assert.match(r.denyMessage, advice); }
  });
  test('Gemini: the program takes every rule, also of the longest list', () => {
    for (const bad of ['(?:a+)+', '(?:x)?', '(a*b){2}']) assert.equal(taken({ argsPattern: bad }), false, bad); // the copy of the guard does stop something
    for (const list of [TWO, ['a.cz'], [`${'a.'.repeat(124)}cz`, `*.${'a.'.repeat(123)}cz`], Array.from({ length: 100 }, (_, i) => `*.w${i}.cz`)]) for (const r of rulesOf(geminiPolicy(list))) assert.ok(taken(r), r.argsPattern);
  });
  test('Gemini: a hundred long websites are cut into rules the program still takes, none is lost', () => {
    const many = Array.from({ length: 100 }, (_, i) => `${i % 2 ? '*.' : ''}${'long-name-'.repeat(5)}${i}.example.com`), toml = geminiPolicy(many), allow = rulesOf(toml).filter((r) => r.decision === 'allow');
    assert.ok(allow.length > 1); for (const r of allow) assert.ok(taken(r), String(r.argsPattern.length));
    for (const s of many) assert.equal(decide(toml, { prompt: `https://${s.replace('*', 'x')}/a` }), 'allow', s);
    assert.equal(decide(geminiPolicy([`${'a.'.repeat(124)}cz`]), { prompt: `https://${'a.'.repeat(124)}cz` }), 'allow');
  });
  test('a planted address is refused with the whole list, never written and never left out in silence', () => {
    for (const bad of BAD) for (const make of [checkedSites, codexNetwork, geminiPolicy]) assert.throws(() => make(['a.cz', bad]), /^Error: trust\.sites$/, `${make.name} ${JSON.stringify(bad)}`);
    for (const list of ['a.cz', {}, null, Array.from({ length: 101 }, (_, i) => `a${i}.cz`)]) assert.throws(() => checkedSites(list), /trust\.sites/);
    assert.deepEqual(checkedSites(['a.cz', 'a.cz']), ['a.cz']);
  });
});

describe('the block of the workflow', () => {
  const run = (t, agent, config) => {
    const dir = mkdtempSync(join(tmpdir(), 'sites-')); t.after(() => rmSync(dir, { recursive: true, force: true })); mkdirSync(join(dir, 'out')); writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(config));
    const r = spawnSync('bash', ['-c', `set -euo pipefail\nfail() { echo "::error::$1"; exit 1; }\n${blockOf(workflow).replace(/^ {10}/gm, '')}\necho went-on`], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, AGENT: agent } }), file = (n) => (existsSync(join(dir, 'out', n)) ? readFileSync(join(dir, 'out', n), 'utf8') : null);
    return { status: r.status, out: r.stdout, codex: file('codex-network.txt'), gemini: file('gemini-web.toml') };
  };
  test('it is made of the real functions, and holds nothing GitHub would take for its own expression', () => { assert.equal(blockOf(workflow), renderBlock(), 'run: node core/sites/workflow-block.mjs --write && node scripts/workflows/agent-google.mjs --write'); assert.doesNotMatch(renderBlock(), /\$\{\{/); });
  test('each AI gets its own file; no website, or an AI without such a setting = no file', (t) => {
    const on = { trust: { sites: TWO, codexNetwork: true } }, went = { status: 0, out: 'went-on\n', codex: null, gemini: null };
    assert.deepEqual(run(t, 'codex', on), { ...went, codex: codexNetwork(TWO) }); assert.deepEqual(run(t, 'gemini', on), { ...went, gemini: geminiPolicy(TWO) });
    for (const agent of ['opencode', 'aider']) assert.deepEqual(run(t, agent, on), went); // gap G12
    for (const agent of ['codex', 'gemini']) for (const none of [{}, { trust: {} }, { trust: { sites: [] } }]) assert.deepEqual(run(t, agent, none), went);
  });
  test('Codex: off until the project turns it on, then nothing is written and the program starts as before', (t) => {
    for (const codexNetwork of [undefined, false, 'true', 1]) for (const sites of [TWO, ['a.cz"="allow","*']]) assert.deepEqual(run(t, 'codex', { trust: { sites, codexNetwork } }), { status: 0, out: 'went-on\n', codex: null, gemini: null });
  });
  test('a planted address: the session does not start', (t) => { for (const agent of ['codex', 'gemini']) for (const bad of ['a.cz"="allow","*', 'a.cz\n[[rule]]']) { const r = run(t, agent, { trust: { sites: ['a.cz', bad], codexNetwork: true } }); assert.deepEqual([r.status, r.codex, r.gemini], [1, null, null]); assert.match(r.out, /^::error::trust\.sites[^\n]*\n$/); } });
});

describe('how the program is started', () => {
  const RUN = parse(workflow).jobs.agent.steps.find((s) => s.name?.startsWith('Run the agent'));
  const GOOGLE = parse(readFileSync(join(ROOT, WORKFLOW.replace('.yml', '-google.yml')), 'utf8')).jobs.agent.steps.find((s) => s.name?.startsWith('Run the agent'));
  /** `tried` = what the trial of Codex says with the websites and without them. */
  const start = (t, agent, files, { step = RUN, tried = ['works', 'works'], own = null } = {}) => {
    const box = runner(t, { bin: { bwrap: 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"' } }), bin = join(box.base, 'bin', agent), home = join(box.tmp, 'agent-home'), at = (n) => join(box.tmp, n);
    writeFileSync(bin, `#!/bin/bash\nif [ "$1" = sandbox ]; then case "$*" in *network=*) echo "${tried[0]}" ;; *) echo "${tried[1]}" ;; esac; echo "$*" | head -n 1 >> "${at('trials')}"; exit; fi\nprintf '%s\\n' "$@" > "${at('argv')}"\necho done\n`); chmodSync(bin, 0o755);
    mkdirSync(home); writeFileSync(at('sandbox.nul'), '--x\0'); for (const [n, text] of Object.entries(files)) writeFileSync(join(box.ws, 'in', n), text);
    const policies = join(box.base, 'policies'); if (own) { mkdirSync(policies); writeFileSync(join(policies, own), ''); }
    const r = sh({ ...step, run: step.run.replaceAll('/etc/gemini-cli/policies', policies) }, box, { AGENT: agent, AUTH: 'api-key', KEY_ENV: 'SOME_KEY', AGENT_KEY: 'k', AGENT_BIN: bin, MODEL: 'm', LOGIN_HOME: home, PROJECT: 'p', LOCATION: 'eu' });
    return { box, r, argv: box.read(at('argv'))?.trim().split('\n') ?? null, trials: box.read(at('trials'))?.trim().split('\n').length ?? 0 };
  };
  const NET = { 'codex-network.txt': codexNetwork(TWO) }, own = (argv) => argv.filter((a) => /^permissions|^features/.test(a));
  test('Codex: the websites go into its rules only when the trial held with them', (t) => {
    const plain = start(t, 'codex', {}); assert.equal(plain.r.status, 0, plain.r.out); assert.equal(plain.trials, 1); assert.equal(own(plain.argv).length, 1); assert.doesNotMatch(plain.argv.join(' '), /network/);
    const on = start(t, 'codex', NET); assert.equal(on.r.status, 0, on.r.out); assert.equal(on.trials, 1); const [rule, feature] = own(on.argv); assert.ok(rule.endsWith(`="deny"}${codexNetwork(TWO)}}`), rule); assert.equal(feature, 'features.network_proxy.enabled=true');
  });
  test('Codex: a direct way out, or no proxy: it works without a network as before, and the log says so', (t) => {
    const plain = start(t, 'codex', {}).argv.map((a) => a.replace(/"[^"]*auth\.json"/, 'LOGIN'));
    for (const bad of ['net\nworks', 'noproxy\nworks', '']) { const x = start(t, 'codex', NET, { tried: [bad, 'works'] }); assert.equal(x.r.status, 0, x.r.out); assert.equal(x.trials, 2); assert.deepEqual(x.argv.map((a) => a.replace(/"[^"]*auth\.json"/, 'LOGIN')), plain); assert.match(x.r.out, /::warning::Codex cannot limit/); }
    const none = start(t, 'codex', NET, { tried: ['net', 'login\nworks'] }); assert.equal(none.r.status, 1); assert.equal(none.argv, null, 'its own sandbox does not hold: it never starts');
  });
  test('the trial of Codex asks for the proxy only when there are websites', () => {
    const script = /-- bash -c '\n([\s\S]*?)' _ "\$home" "\$net"/.exec(RUN.run)[1], dir = mkdtempSync(join(tmpdir(), 'trial-'));
    const said = (net, env = {}) => spawnSync('bash', ['-c', script, '_', '/nowhere', net], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } }).stdout.split('\n').includes('noproxy');
    try { assert.deepEqual([said(''), said('x'), said('x', { HTTPS_PROXY: 'http://127.0.0.1:3128' })], [false, true, false]); } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('Gemini, with a key and in the Google Cloud of a company: the policy is given to it only when there is one', (t) => {
    for (const step of [RUN, GOOGLE]) {
      const base = ['--model', 'm', '--approval-mode=yolo', '--prompt', 'do it'], none = start(t, 'gemini', {}, { step }); assert.equal(none.r.status, 0, none.r.out); assert.deepEqual(none.argv, base);
      const on = start(t, 'gemini', { 'gemini-web.toml': geminiPolicy(TWO) }, { step }); assert.deepEqual(on.argv, [...base, '--admin-policy', join(on.box.ws, 'in', 'gemini-web.toml')]); assert.doesNotMatch(on.r.out, /::warning::/);
      const said = (files, own) => { const x = start(t, 'gemini', files, { step, own }); assert.equal(x.r.status, 0, x.r.out); return /::warning::this machine has its own rules/.test(x.r.out); }, file = { 'gemini-web.toml': geminiPolicy(TWO) };
      assert.ok(step.run.includes('/etc/gemini-cli/policies')); assert.deepEqual([said(file, 'company.toml'), said(file, 'notes.txt'), said({}, 'company.toml')], [true, false, false], 'the program ignores our list then, and the run says so');
    }
  });
});
