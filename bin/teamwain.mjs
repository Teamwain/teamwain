#!/usr/bin/env node
// bin/teamwain.mjs — `teamwain init | sync | update | setup | template | ui | profile | routines | server | repomap | doctor | migrate | inspect | takeover plan|apply|remove|compare | blocks add|remove | addon check | sites | story | evals check | ai | office setup|app|refresh|files | chat-ok | approval require | touches-scope | dispatch | build | team`. `main` (init, sync) is synchronous; `run` also dispatches the async commands.
// Exit codes of init / sync: 0 ok, 1 conflict / drift under --check, 2 bad input. The other commands document theirs in bin/commands/*.mjs and core/doctor/run.mjs.
import { parseArgs } from 'node:util';
import { isDirectRun } from '#core/direct-run.mjs';
import { computerTimezone, runInit } from '#core/init/init.mjs';
import { runSync } from '#core/init/sync.mjs';
import { runDoctor } from '#core/doctor/run.mjs';
import { pickLanguage, t } from '#core/i18n/index.mjs';
import { main as chatOk, USAGE as CHAT_OK_USAGE } from './commands/chat-ok.mjs';
import { main as approval, USAGE as APPROVAL_USAGE } from './commands/approval.mjs';
import { main as touchesScope, USAGE as TOUCHES_USAGE } from './commands/touches-scope.mjs';
import { main as dispatch, USAGE as DISPATCH_USAGE } from './commands/dispatch.mjs';
import { main as secrets, USAGE as SECRETS_USAGE } from './commands/secrets.mjs';
import { main as build, USAGE as BUILD_USAGE } from './commands/build.mjs';
import { main as setup, USAGE as SETUP_USAGE } from './commands/setup.mjs';
import { main as team, USAGE as TEAM_USAGE } from './commands/team.mjs';
import { main as routines, USAGE as ROUTINES_USAGE } from './commands/routines.mjs';
import { main as server, USAGE as SERVER_USAGE } from './commands/server.mjs';
import { main as overview, USAGE as OVERVIEW_USAGE } from './commands/overview.mjs';
import { main as template, USAGE as TEMPLATE_USAGE } from './commands/template.mjs';
import { main as ui, USAGE as UI_USAGE } from './commands/ui.mjs';
import { main as profile, USAGE as PROFILE_USAGE } from './commands/profile.mjs';
import { main as repomap, USAGE as REPOMAP_USAGE } from './repomap.mjs';
import { main as migrate, USAGE as MIGRATE_USAGE } from './commands/migrate.mjs';
import { main as inspect, USAGE as INSPECT_USAGE } from './commands/inspect.mjs';
import { main as takeover, USAGE as TAKEOVER_USAGE } from './commands/takeover.mjs';
import { main as blocks, USAGE as BLOCKS_USAGE } from './commands/blocks.mjs';
import { main as addon, USAGE as ADDON_USAGE } from './commands/addon.mjs';
import { main as sites, USAGE as SITES_USAGE } from './commands/sites.mjs';
import { main as story, USAGE as STORY_USAGE } from './commands/story.mjs';
import { main as office, USAGE as OFFICE_USAGE } from './commands/office.mjs';
import { main as evals, USAGE as EVALS_USAGE } from './commands/evals.mjs';
import { main as ai, USAGE as AI_USAGE } from './commands/ai.mjs';
import { main as update, USAGE as UPDATE_USAGE } from './commands/update.mjs';

// Flag syntax is language-neutral; only the header word comes from the catalog (`cli.usage.header`). The command lines are listed once here.
const USAGE_INIT = '  teamwain init --repo owner/name [--dir P] [--adapter-deploy firebase|command|pages|none] [--agent claude|agents-md|both] [--sessions none|claude-routines|codex|copilot|agent-cli (then --agent codex|opencode|gemini|aider; muse is coming soon)] [--notify console|webhook|<channel adapter> (webhook needs --format slack|discord|teams|json)] [--build <adapter>] [--language en|cs] [--timezone <Area/City> (default: the time zone of this computer)] [--owner login] [--approver login ...] [--teamwain-dir P] [--ref R] [--chat [--chat-language <language>]] [--server] [--dispatch actions|server|manual] [--runners] [--release-timer] [--pulse] [--package-json create|own (own needs --install-command, --build-command, --check-command, --check-full-command)] [--dry-run]';
/** Help text in a language (`cli.usage.header` from the catalog; the subcommand USAGEs are flag syntax and stay as they are). */
export const usageText = (lang) => [t('cli.usage.header', {}, lang), USAGE_INIT, '  teamwain sync [--dir P] [--check] [--ref R] [--adopt <file>] [--end-takeover --confirm owner/name]', '  teamwain doctor [--dir P] [--online [--checklist]] [--json]', `  ${SETUP_USAGE}`, `  ${CHAT_OK_USAGE}`, `  ${APPROVAL_USAGE}`, `  ${TOUCHES_USAGE}`, `  ${DISPATCH_USAGE}`, `  ${BUILD_USAGE}`, `  ${SECRETS_USAGE}`, `  ${TEAM_USAGE}`, `  ${ROUTINES_USAGE}`, `  ${SERVER_USAGE}`, `  ${OVERVIEW_USAGE}`, `  ${TEMPLATE_USAGE}`, `  ${UI_USAGE}`, `  ${PROFILE_USAGE}`, `  ${REPOMAP_USAGE}`, `  ${MIGRATE_USAGE}`, `  ${UPDATE_USAGE}`, `  ${INSPECT_USAGE}`, `  ${TAKEOVER_USAGE}`, `  ${BLOCKS_USAGE}`, `  ${ADDON_USAGE}`, `  ${SITES_USAGE}`, `  ${STORY_USAGE}`, `  ${EVALS_USAGE}`, `  ${AI_USAGE}`, `  ${OFFICE_USAGE}`].join('\n');

const OPTIONS = {
  dir: { type: 'string', default: '.' }, repo: { type: 'string' }, language: { type: 'string' }, timezone: { type: 'string' }, owner: { type: 'string' }, approver: { type: 'string', multiple: true }, ref: { type: 'string' }, 'teamwain-dir': { type: 'string' },
  'adapter-deploy': { type: 'string' }, agent: { type: 'string' }, sessions: { type: 'string' }, notify: { type: 'string' }, build: { type: 'string' }, format: { type: 'string' }, chat: { type: 'boolean', default: false }, 'chat-language': { type: 'string' }, 'dry-run': { type: 'boolean', default: false }, check: { type: 'boolean', default: false }, adopt: { type: 'string', multiple: true }, 'end-takeover': { type: 'boolean', default: false }, confirm: { type: 'string' }, server: { type: 'boolean', default: false }, dispatch: { type: 'string' }, runners: { type: 'boolean', default: false }, 'release-timer': { type: 'boolean', default: false }, pulse: { type: 'boolean', default: false },
  'package-json': { type: 'string' }, 'install-command': { type: 'string' }, 'build-command': { type: 'string' }, 'check-command': { type: 'string' }, 'check-full-command': { type: 'string' },
};
const ONLY = { init: ['dir', 'repo', 'language', 'timezone', 'owner', 'approver', 'ref', 'teamwain-dir', 'adapter-deploy', 'agent', 'sessions', 'notify', 'build', 'format', 'chat', 'chat-language', 'server', 'dispatch', 'runners', 'release-timer', 'pulse', 'package-json', 'install-command', 'build-command', 'check-command', 'check-full-command', 'dry-run'], sync: ['dir', 'ref', 'check', 'adopt', 'end-takeover', 'confirm'] };

/** T9e: `--install-command` ... -> `commands` of `runInit` (only the ones given). */
const commandsOf = (v) => Object.fromEntries([['install', v['install-command']], ['build', v['build-command']], ['check', v['check-command']], ['checkFull', v['check-full-command']]].filter(([, c]) => c !== undefined));

export function main(argv) {
  let parsed;
  try { parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true }); } catch (e) { return { code: 2, lines: [e.message, usageText()] }; }
  const lang = pickLanguage({ flag: parsed.values.language }); // a first `init` / a bad call has no config yet: --language, else en
  const [cmd, ...rest] = parsed.positionals;
  const given = Object.keys(parsed.values).filter((k) => parsed.values[k] !== OPTIONS[k].default);
  if (!ONLY[cmd] || rest.length) return { code: 2, lines: [usageText(lang)] };
  const stray = given.filter((k) => !ONLY[cmd].includes(k));
  if (stray.length) return { code: 2, lines: [t('cli.usage.optionNotValid', { command: cmd, options: `--${stray.join(', --')}` }, lang), usageText(lang)] };
  const v = parsed.values;
  if (cmd === 'init') return runInit({ dir: v.dir, repo: v.repo, language: v.language, timezone: v.timezone ?? computerTimezone(), owner: v.owner, actors: v.approver, deploy: v['adapter-deploy'], agent: v.agent, sessions: v.sessions, notify: v.notify, build: v.build, format: v.format, chat: v.chat, chatLanguage: v['chat-language'], server: v.server, dispatch: v.dispatch, runners: v.runners, releaseTimer: v['release-timer'], pulse: v.pulse, teamwainDir: v['teamwain-dir'], ref: v.ref, dryRun: v['dry-run'], packageJson: v['package-json'], commands: commandsOf(v) });
  return runSync({ dir: v.dir, check: v.check, ref: v.ref, adopt: v.adopt ?? [], endTakeover: v['end-takeover'] === true, confirm: v.confirm });
}

const DOCTOR_OPTIONS = { dir: { type: 'string', default: '.' }, checklist: { type: 'boolean', default: false }, online: { type: 'boolean', default: false }, json: { type: 'boolean', default: false } };
const ASYNC = { template: (a, d) => template(a, { write: d.write }), ui: (a, d) => ui(a, { env: d.env, deps: d.deps, write: d.deps.log ?? ((s) => console.log(s)) }), overview: (a, d) => overview(a, { env: d.env, deps: d.deps, write: d.write }), 'chat-ok': (a, d) => chatOk(a, d), approval: (a, d) => approval(a, d), 'touches-scope': (a, d) => touchesScope(a, d), dispatch: (a, d) => dispatch(a, d), build: (a, d) => build(a, d), setup: (a, d) => setup(a, { env: d.env, deps: d.deps, write: d.write }), secrets: (a, d) => secrets(a, { env: d.env, deps: d.deps, write: d.write }), profile: (a, d) => profile(a, { env: d.env, deps: d.deps, write: d.write }), team: (a, d) => team(a, { env: d.env, deps: d.deps, write: d.write }), routines: (a, d) => routines(a, { env: d.env, write: d.write }), server: (a, d) => server(a, { env: d.env, write: d.write }), repomap: (a, d) => repomap(a, { env: d.env, write: d.write }), migrate: (a, d) => migrate(a, { env: d.env, write: d.write }), update: (a, d) => update(a, { env: d.env, write: d.write }), inspect: (a, d) => inspect(a, { env: d.env, write: d.write }), takeover: (a, d) => takeover(a, { env: d.env, fetchImpl: d.deps.fetchImpl, write: d.write }), blocks: (a, d) => blocks(a, { env: d.env, gh: d.deps.gh, write: d.write }), addon: (a, d) => addon(a, { env: d.env, write: d.write, ...(d.deps.readAddon ? { read: d.deps.readAddon } : {}) }), sites: (a, d) => sites(a, { env: d.env, write: d.write }), story: (a, d) => story(a, { env: d.env, deps: d.deps, write: d.write }), evals: (a, d) => evals(a, { env: d.env, write: d.write }), ai: (a, d) => ai(a, { env: d.env, deps: d.deps, write: d.deps.log ?? ((s) => console.log(s)) }), office: (a, d) => office(a, { env: d.env, deps: d.deps, write: d.deps.log ?? ((s) => console.log(s)) }) };

/** Every command. `deps` = `{ env, gh, adapters, ... }` for tests (a fake client, nothing real). @returns {Promise<{ code: number, lines: string[] }>} */
export async function run(argv, deps = {}) {
  const [cmd, ...rest] = argv;
  if (cmd === 'doctor') {
    let p;
    try { p = parseArgs({ args: rest, options: DOCTOR_OPTIONS, allowPositionals: false, strict: true }); } catch (e) { return { code: 2, lines: [e.message, usageText()] }; }
    return runDoctor({ dir: p.values.dir, online: p.values.online, json: p.values.json, checklist: p.values.checklist, env: deps.env ?? process.env, client: deps.gh, gcp: deps.gcp, fetchImpl: deps.fetchImpl });
  }
  if (ASYNC[cmd]) {
    const lines = [];
    const code = await ASYNC[cmd](rest, { env: deps.env ?? process.env, deps, write: (s) => lines.push(s) });
    return { code, lines };
  }
  return main(argv);
}

if (isDirectRun(import.meta.url)) { // `npx` starts it through a link in node_modules/.bin: a plain comparison of the paths printed nothing and ended with 0 (#835)
  const { code, lines } = await run(process.argv.slice(2));
  for (const l of lines) console.log(l);
  process.exitCode = code;
}
