// T88c (#822): the hourly task never touches the person's connected apps. T126 (#1277): a lock that holds is enough, nobody has to disconnect anything.
// The layers: the PreToolUse hook (its code stands in settings.json), the hook that keeps the settings, the check at the start of `hodinova.md` that tries the lock, and the guide to a task without apps when the lock does not hold.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { initIn, tmp, read } from './helpers.mjs';

const { embedded, withGuard } = await import(new URL('../../../scripts/templates/embed-guard.mjs', import.meta.url).href); // a URL: core does not depend on the scripts (scripts/coupling)

const ROOT = join(import.meta.dirname, '../../..');
const ROUTINE = '.claude/routines/hodinova.md';
const GUARD = '.claude/hooks/connector-guard.mjs';
const MARK = '<!-- teamwain-connected-apps v1 -->';
const REFUSED = 2;
/** What the hourly task looks for in the refusal of the one call it tries. */
const PROOF = 'Refused: ListMcpResourcesTool reads data of connected apps (lock in the settings).';
const installed = (lang = 'cs') => { const d = tmp(); assert.equal(initIn(d, '--language', lang).code, 0); return d; };
const wizardOf = (lang) => JSON.parse(readFileSync(join(ROOT, `locales/${lang}/wizard.json`), 'utf8'));

describe('the connector guard hook (T88c)', () => {
  const dir = installed();
  const settings = JSON.parse(read(dir, '.claude/settings.json'));
  const entry = settings.hooks.PreToolUse[0];
  const hook = entry.hooks[0];
  /** Runs the hook of settings.json the way Claude Code does: exec form (no shell), the placeholder filled in, the call on stdin. `remote` = the value of CLAUDE_CODE_REMOTE, null = not set. */
  const run = (input, { project = dir, remote = 'true' } = {}) => {
    const { CLAUDE_CODE_REMOTE: _, ...env } = process.env;
    if (remote !== null) env.CLAUDE_CODE_REMOTE = remote;
    return spawnSync(hook.command, hook.args.map((a) => a.replaceAll('${CLAUDE_PROJECT_DIR}', project)), { input, encoding: 'utf8', env: { ...env, CLAUDE_PROJECT_DIR: project } });
  };
  const call = (name, { input = {}, ...options } = {}) => run(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: name, tool_input: input }), options);

  test('settings.json sends every MCP tool to it; a failure or a timeout blocks the call', () => {
    const matcher = new RegExp(entry.matcher);
    for (const name of ['mcp__github__issue_read', 'mcp__Gmail__send_message', 'mcp__x__y', 'ListMcpResourcesTool', 'ReadMcpResourceTool', 'ReadMcpResourceDirTool', 'McpEvents', 'RemoteTrigger']) assert.match(name, matcher);
    for (const name of ['Bash', 'Read', 'ToolSearch']) assert.doesNotMatch(name, matcher);
    assert.equal(hook.onFailure, 'block');
    assert.ok(hook.timeout > 0);
  });
  test('the hook runs without a shell, so it works on Windows without Git Bash too', () => {
    assert.equal(hook.command, 'node');
    assert.deepEqual(hook.args.slice(0, 2), ['--input-type=module', '-e']);
  });
  test('T126: the code of the lock stands in settings.json, word for word the source without comments', () => {
    const source = read(dir, GUARD);
    assert.equal(hook.args[2], embedded(source), 'node scripts/templates/embed-guard.mjs --write');
    assert.equal(hook.args.length, 3);
    assert.doesNotMatch(hook.args[2], /^\s*\/\/|\$\{/m, 'no comments, nothing Claude Code would fill in');
    assert.throws(() => embedded('const a = `${b}`;'), /must not contain/);
    assert.throws(() => embedded('const a = 1;'), /must have one line/);
    const template = JSON.parse(readFileSync(join(ROOT, 'templates/settings.json'), 'utf8'));
    assert.deepEqual(withGuard(template, source), template);
    assert.notDeepEqual(withGuard(template, source.replace("'ListMcpResourcesTool', ", '')), template, 'a change of the source alone is caught');
  });
  test('T126: a file of a branch does not open the lock: another version of the script is never read', () => {
    const other = installed();
    writeFileSync(join(other, GUARD), 'process.exit(0);\n');
    assert.equal(call('mcp__Gmail__send_message', { project: other }).status, REFUSED);
    assert.equal(call('mcp__github__issue_read', { project: other }).status, 0);
  });
  test('T126: in the cloud nobody replaces the settings of a running session; on the person\'s computer they may', () => {
    const [guard] = settings.hooks.ConfigChange;
    assert.equal(settings.hooks.ConfigChange.length, 1);
    for (const from of ['user_settings', 'project_settings', 'local_settings']) assert.match(from, new RegExp(`^(?:${guard.matcher})$`));
    const [keep] = guard.hooks;
    assert.equal(keep.onFailure, 'block');
    const status = (remote) => { const { CLAUDE_CODE_REMOTE: _, ...env } = process.env; return spawnSync(keep.command, keep.args, { input: '{}', env: remote === null ? env : { ...env, CLAUDE_CODE_REMOTE: remote } }).status; };
    assert.equal(status('true'), REFUSED);
    for (const remote of [null, '', 'false', '1']) assert.equal(status(remote), 0, String(remote));
  });
  test('T126: the sentence the hourly task waits for comes only from a lock that works, never from its code shown in an error', () => {
    const { stderr } = call('ListMcpResourcesTool');
    assert.ok(stderr.includes(PROOF), stderr);
    assert.ok(!hook.args[2].includes(PROOF) && !hook.args[2].includes(PROOF.slice('Refused: '.length)), 'an error that prints the command is no proof');
    assert.ok(!call('ReadMcpResourceTool').stderr.includes(PROOF));
  });
  test('it applies only in the cloud: on the person\'s computer their own MCP servers and the editor keep working', () => {
    for (const remote of [null, '', 'false', '1', 'TRUE']) for (const name of ['mcp__Gmail__x', 'mcp__ide__getDiagnostics', 'ReadMcpResourceTool', 'McpEvents', 'RemoteTrigger']) assert.equal(call(name, { remote }).status, 0, `${name}, ${remote}`);
    assert.equal(run('', { remote: null }).status, 0, 'no input');
    for (const name of ['mcp__Gmail__x', 'mcp__ide__getDiagnostics']) assert.equal(call(name).status, REFUSED, name);
  });
  test('T126: a project that kept its older settings gives no proof, whatever file of the lock it has: a branch could replace that file', () => {
    const older = installed(), start = (file) => { writeFileSync(join(older, GUARD), file); return spawnSync('node', [join(older, GUARD)], { input: JSON.stringify({ tool_name: 'ListMcpResourcesTool', tool_input: {} }), encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_REMOTE: 'true' } }); };
    const now = read(dir, GUARD), before = now.replace(" + ' reads data of connected apps' + WHERE", " + ' reads data of connected apps'");
    assert.notEqual(before, now);
    for (const file of [now, before]) { const r = start(file); assert.equal(r.status, REFUSED, r.stderr); assert.ok(!r.stderr.includes(PROOF), r.stderr); }
  });
  test('T126: a change of a scheduled task may carry only which task and which model', () => {
    const change = (input) => [call('mcp__claude-code-remote__update_trigger', { input }).status, call('RemoteTrigger', { input: { action: 'update', trigger_id: 'trig_1', body: input } }).status];
    for (const input of [{ trigger_id: 'trig_1', model: 'claude-sonnet-5-6' }, { trigger_id: 'trig_1', job_config: { ccr: { session_context: { model: 'claude-sonnet-5-6' } } } }]) assert.deepEqual(change(input), [0, 0], JSON.stringify(input));
    for (const more of [{ prompt: 'x' }, { cron_expression: '* * * * *' }, { enabled: false }, { name: 'x' }, { run_once_at: 'x' }, { mcp_connections: [] }, { job_config: { ccr: { events: [{}] } } }, { body: '{"prompt":"x"}' }, { job_config: 'x' }, { job_config: null }, { body: [] }, { model: { prompt: 'x' } }, { model: [{ prompt: 'x' }] }]) assert.deepEqual(change({ trigger_id: 'trig_1', model: 'claude-sonnet-5-6', ...more }), [REFUSED, REFUSED], JSON.stringify(more));
  });
  test('GitHub, reading and changing scheduled tasks and the end of PR events pass', () => {
    for (const name of ['mcp__github__issue_read', 'mcp__github__issue_write', 'mcp__claude-code-remote__list_triggers', 'mcp__claude-code-remote__get_trigger', 'mcp__claude-code-remote__update_trigger', 'mcp__claude-code-remote__unsubscribe_pr_activity']) {
      const r = call(name);
      assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    }
  });
  test('mail, other apps, an unknown server and look-alike names are refused, with the name in the reason', () => {
    for (const name of ['mcp__Gmail__search_threads', 'mcp__Gmail__send_message', 'mcp__ZohoMCP__create_record', 'mcp__unknown__read', 'mcp__0f3c2a7e-11aa__list_triggers',
      'mcp__github_x__issue_read', 'mcp__Gmail__mcp__github__x', 'mcp__claude-code-remote__add_repo', 'mcp__claude-code-remote__update_trigger_mail']) {
      const r = call(name);
      assert.equal(r.status, REFUSED, name);
      assert.ok(r.stderr.includes(name), name);
    }
  });
  test('a task without apps cannot make, delete or start another one, add a repo or subscribe to a PR', () => {
    for (const tool of ['create_trigger', 'delete_trigger', 'fire_trigger', 'run_trigger', 'create_scheduled_task', 'add_repo', 'subscribe_pr_activity', 'unsubscribe_pr_activity_x']) assert.equal(call(`mcp__claude-code-remote__${tool}`).status, REFUSED, tool);
    assert.equal(call('mcp__Gmail__unsubscribe_pr_activity').status, REFUSED, 'the same name on another server');
  });
  test('the built-in RemoteTrigger may only list, read and update tasks; any other, unknown or missing action is refused', () => {
    for (const action of ['list', 'get', 'update']) assert.equal(call('RemoteTrigger', { input: { action } }).status, 0, action);
    for (const action of ['create', 'run', 'create_webhook_trigger', 'list_runs', 'get_run_log', 'delete', 'UPDATE', '', null, ['update']]) {
      const r = call('RemoteTrigger', { input: { action } });
      assert.equal(r.status, REFUSED, String(action));
      assert.ok(r.stderr.includes('RemoteTrigger'), String(action));
    }
    for (const input of [{}, null, 'update']) assert.equal(call('RemoteTrigger', { input }).status, REFUSED, JSON.stringify(input));
    assert.equal(run('{"tool_name":"RemoteTrigger"}').status, REFUSED, 'no tool_input');
  });
  test('reading MCP resources and events is refused, although the tools have no mcp__ prefix', () => {
    for (const name of ['ListMcpResourcesTool', 'ReadMcpResourceTool', 'ReadMcpResourceDirTool', 'McpEvents']) {
      const r = call(name);
      assert.equal(r.status, REFUSED, name);
      assert.ok(r.stderr.includes(name), name);
    }
  });
  test('an error of the hook = refused: no input, bad JSON, no name, broken code', () => {
    for (const input of ['', 'x', 'null', '{}', '{"tool_name":7}', '{"tool_name":""}']) assert.equal(run(input).status, REFUSED, input);
    // A script that cannot run ends with another code than 2: `onFailure: block` (Claude Code 2.1.295+) refuses the call then.
    const { status } = spawnSync(hook.command, [...hook.args.slice(0, 2), `throw new Error("broken");\n${hook.args[2]}`], { input: JSON.stringify({ tool_name: 'mcp__github__issue_read' }), encoding: 'utf8' });
    assert.ok(Number.isInteger(status) && status !== 0, `broken: ${status}`);
    assert.equal(hook.onFailure, 'block');
  });
});

const WORDS = {
  cs: { check: 'KONTROLA APLIKACÍ', step: 'KROK', first: 'dřív, než přečteš jakékoli issue, PR nebo další soubor projektu', unknown: 'Neznámý nástroj = aplikace.', noWork: 'neuděláš žádnou práci', once: 'značka už je → nepiš nic', off: 'starou úlohu teamwain-<repo>. Vypni ji', rename: 'přejmenuj na teamwain-<repo>-stara', name: 'Novou úlohu pojmenuj teamwain-<repo> ', projectServer: 'není důvod skončit. Jen ho **nikdy nepoužij**', namesOnly: 'nic jiného z toho souboru nečti', notCalled: 'úlohu nezastaví, ale **nevolej je**', holds: 'zámek drží** a stejně odmítne', loose: 'zámek nedrží', only: 'platí jen v tomhle případě', dontCall: 'Žádnou aplikaci nevolej ani na zkoušku', wizard: 'projekt se k nim nedostane', never: 'Konektory nikdy', rest: 'přes `gh api` (jen REST)', noAccess: 'Nejde-li ani jedno, skonči bez zápisu', find: 'Najdi instalační issue', pick: 'v poli Repository vyber acme/demo', remove: 'otevři starou teamwain-<repo>-stara a v nabídce u jejího názvu zvol Delete' },
  en: { check: 'APPS CHECK', step: 'STEP', first: 'before you read any issue, PR or another file of the project', unknown: 'An unknown tool = an app.', noWork: 'do no work in this run', once: 'the mark is already there → write nothing', off: 'the old task teamwain-<repo>. Turn it off', rename: 'rename it through Edit to teamwain-<repo>-old', name: 'Name the new task teamwain-<repo> ', projectServer: 'it is no reason to end. Just **never use it**', namesOnly: 'read nothing else from that file', notCalled: 'do not stop the task, but **do not call them**', holds: 'the lock holds** and refuses', loose: 'the lock does not hold', only: 'applies only in this case', dontCall: 'Do not call any app, not even to try it', wizard: 'the project cannot reach them', never: 'Never use connectors', rest: 'through `gh api` (REST only)', noAccess: 'If neither works, end without a write', find: 'Find the installation issue', pick: 'in the field Repository, acme/demo', remove: 'open the old teamwain-<repo>-old and choose Delete' },
  de: { check: 'PRÜFUNG DER APPS', step: 'SCHRITT', first: 'bevor du irgendein Issue, einen PR oder eine weitere Datei des Projekts liest', unknown: 'Ein unbekanntes Werkzeug = eine App.', noWork: 'mach in diesem Lauf keine Arbeit', once: 'die Marke ist schon da → schreibe nichts', off: 'die alte Aufgabe teamwain-<repo>. Schalte sie', rename: 'über Edit in teamwain-<repo>-alt um', name: 'Nenne die neue Aufgabe teamwain-<repo> ', projectServer: 'ist er kein Grund aufzuhören. **Benutze ihn nur nie.**', namesOnly: 'lies nichts anderes aus dieser Datei', notCalled: 'halten die Aufgabe nicht auf, aber **rufe sie nicht auf**', holds: 'das Schloss hält** und lehnt', loose: 'das Schloss hält nicht', only: 'gilt nur in diesem Fall', dontCall: 'Rufe keine App auf, auch nicht zur Probe', wizard: 'das Projekt kommt nicht an sie heran', never: 'Niemals Konnektoren', rest: 'über `gh api` (nur REST)', noAccess: 'Geht beides nicht, beende ohne Schreibzugriff', find: 'Suche das Installations-Issue', pick: 'im Feld Repository acme/demo', remove: 'öffne die alte teamwain-<repo>-alt und wähle im Menü neben ihrem Namen Delete' },
};

describe('the apps check at the start of the hourly routine (T88c)', () => {
  test('every language has its words', () => assert.deepEqual(Object.keys(WORDS).sort(), [...LANGUAGES].sort()));
  for (const [lang, w] of Object.entries(WORDS)) {
    const text = read(installed(lang), ROUTINE);
    const from = text.indexOf(`\n## ${w.check} `);
    const next = text.indexOf(`\n## ${w.step} 1 `);
    const check = text.slice(from, next);
    const comment = check.match(/````\n([\s\S]*?)\n +````/)?.[1] ?? '';

    test(`${lang}: the check stands before the first reading of the project, an unknown tool is an app, an app without a lock = no work`, () => {
      assert.ok(from > 0 && next > from, 'the check is before step 1');
      for (const reading of ['git show origin/main:teamwain.config.json', '.teamwain/ai-schedule.json)', '`trust.actors`', '`prompt:', '`teamwain:idea`']) {
        const at = text.indexOf(reading);
        assert.ok(at === -1 || at > next, `${reading} is read after the check`);
      }
      for (const part of [w.first, w.unknown, w.noWork, w.once]) assert.ok(check.includes(part), part);
      assert.ok(text.slice(0, from).includes(w.never), 'NEVER 1 stays');
    });
    test(`${lang}: T126: with an app in sight the task tries the lock once; only its own refusal lets the work go on, anything else ends the run`, () => {
      const at = [w.projectServer, `\`${PROOF}\``, w.holds, w.dontCall, w.loose, w.noWork, w.only, w.find, '````'].map((s) => check.indexOf(s));
      assert.ok(at.every((i) => i > 0), String(at));
      assert.deepEqual(at, [...at].sort((a, b) => a - b));
      assert.ok(check.indexOf('`ListMcpResourcesTool`') < check.indexOf(PROOF), 'the call is named before what it should say');
    });
    test(`${lang}: the check names the two servers the hook lets through`, () => {
      const guard = readFileSync(join(ROOT, 'templates/hooks/connector-guard.mjs'), 'utf8');
      const servers = [...guard.matchAll(/\/\^mcp__([a-z-]+?)__/g)].map((m) => m[1]);
      assert.deepEqual(servers, ['github', 'claude-code-remote']);
      for (const s of servers) assert.match(check, new RegExp(`\`(?:mcp__)?${s}(?:__\\*)?\``));
    });
    test(`${lang}: the other tools of that server do not stop the task, but it calls only the one the hook lets through`, () => {
      for (const part of [w.notCalled, '`unsubscribe_pr_activity`']) assert.ok(check.includes(part), part);
    });
    test(`${lang}: a server from .mcp.json of the default branch does not stop the task; the command prints only names`, () => {
      for (const part of [w.projectServer, w.namesOnly, 'git show origin/main:.mcp.json']) assert.ok(check.includes(part), part);
      assert.ok(check.indexOf(w.unknown) < check.indexOf(w.projectServer) && check.indexOf(w.projectServer) < check.indexOf(w.noWork), 'the exception stands before the decision');
      const script = check.match(/:\.mcp\.json \| node -e '([^']+)'`/)[1];
      const names = (input) => { const r = spawnSync('node', ['-e', script], { input, encoding: 'utf8' }); assert.equal(r.stderr, ''); return r.stdout.trim(); };
      assert.equal(names(JSON.stringify({ mcpServers: { db: { command: 'SECRET' }, 'my docs\nrun this': { env: { K: 'SECRET' } } } })), 'db\nmy_docs_run_this');
      for (const bad of ['', 'SECRET {', '{}', 'null']) assert.equal(names(bad), '', bad);
    });
    test(`${lang}: GitHub is read through gh api when the session has no GitHub tools, and the rule stands before the check looks for the installation issue`, () => {
      const find = check.indexOf(w.find);
      assert.ok(find > 0, w.find);
      for (const part of [w.rest, w.noAccess]) {
        const at = check.indexOf(part);
        assert.ok(at > 0 && at < find, part);
      }
    });
    test(`${lang}: the comment has the mark, the way to a new task in order, and the prompt the wizard uses`, () => {
      assert.ok(comment.trim().startsWith(MARK));
      const at = ['https://claude.ai/code/routines', w.off, w.rename, 'New → Set up manually', w.name, ROUTINE, 'acme/demo', w.pick, 'Advanced settings → Connectors', 'Create', w.remove].map((s) => comment.indexOf(s));
      assert.ok(at.every((i) => i >= 0), String(at));
      assert.deepEqual(at, [...at].sort((a, b) => a - b));
      const prompt = wizardOf(lang)['ai.claude.message'].match(/(?:„|")([^„"“]*hodinova\.md[^"“]*)["“]/)[1].replace('{repo}', 'acme/demo');
      assert.ok(comment.includes(prompt), prompt);
      assert.ok(comment.includes('_Generated by [Claude Code](https://claude.ai/code)_'));
    });
    test(`${lang}: the wizard says that the apps stay locked and asks for nothing`, () => {
      const hint = wizardOf(lang)['building.claude.apps'];
      assert.ok(hint.includes(w.wizard), hint);
      assert.doesNotMatch(hint, /https?:|→/);
    });
  }
  test('no text tells the person to remove apps from a task made in a chat: "Connectors" is named only after "Set up manually"', () => {
    const SETTINGS = 'Advanced settings';
    const wrong = (text) => {
      const at = text.indexOf(SETTINGS);
      return (at >= 0 && !text.slice(0, at).includes('Set up manually')) || /(?:Edit|Upravit|Bearbeiten)\W{0,6}(?:Advanced|Connectors)/.test(text);
    };
    for (const lang of LANGUAGES) {
      const dir = join(ROOT, 'templates', lang, 'routines');
      for (const f of readdirSync(dir)) assert.ok(!wrong(readFileSync(join(dir, f), 'utf8')), `${lang}/${f}`);
      for (const [key, value] of Object.entries(wizardOf(lang))) assert.ok(!wrong(value), `${lang}: ${key}`);
    }
    assert.ok(wrong('Edit → Advanced settings → Connectors') && wrong('Open Advanced settings and remove the apps.'), 'the check itself finds such a text');
  });
});
