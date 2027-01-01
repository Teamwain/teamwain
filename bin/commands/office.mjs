// bin/commands/office.mjs - `teamwain office setup | app | trial | ask | refresh` (T103j, #1203): the office of a company in its own Cloudflare account. Thin: every decision is in core/office.
// `files` (T146, #1325) is another kind: no key, no Cloudflare, it only writes the base of an app for the colleagues into the project it stands in.
// Without --yes it only says what it would do. The key is asked without showing it (or comes from CLOUDFLARE_API_TOKEN) and is used only for this run. The key by which Cloudflare puts out the apps is another one (TEAMWAIN_DEPLOY_KEY, T117).
// `deps.tell(word, values)` = somebody else puts it into words (the workflow of a project, core/office/actions.mjs); then nothing is written here. `deps.note(line)` = the record for IT about the key that puts out the apps, `deps.appFollows` = an app comes right after the desk.
// Exit: 0 = done / a plan, 1 = stopped or not confirmed from outside, 2 = bad input.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cloudflare, CloudflareError, findAccount, KEY_PAGE, KEYS_LIST } from '#core/office/cloudflare.mjs';
import { addApp, refreshApps, switchAsking } from '#core/office/app.mjs';
import { endTrial, removalOf, startTrial, TRIALS_ON } from '#core/office/trial.mjs';
import { builderAt } from '#core/office/builder.mjs';
import { officeFiles } from '#core/office/files.mjs';
import { conversionFiles } from '#core/office/touches.mjs';
import { touchesLine } from '#core/queue/control-touches.mjs';
import { protectedProjectPaths } from '#core/config/index.mjs';
import { listTree } from '#core/queue/bin/repo-inputs.mjs';
import { DEPLOY_KEY, lookEarly } from '#core/office/deploy-key.mjs';
import { CARD, TRIAL_BRANCH, TRIAL_END } from '#core/security/internal-guard.mjs';
import { NAMES, Stop } from '#core/office/parts.mjs';
import { databaseBlock } from '#core/office/record.mjs';
import { EMAIL, setupOffice } from '#core/office/setup.mjs';
import { githubAddresses } from '#core/github/host.mjs';
import { LANGS, say } from '#core/office/words.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';
import { terminalIo } from '#core/setup/prompt.mjs';
import { configOf, parse, redact, rootOf } from './common.mjs';

export const USAGE = 'teamwain office setup --admin <e-mail> [--mail-from <e-mail>] [--github <organization>] [--server] [--renew] | app --name <part-of-the-address> --title "<name>" --admin <e-mail> [--about "<one sentence>"] [--project owner/name] [--data] [--sensitive] | trial --app <part-of-the-address> [--project owner/name] | trial --remove <part-of-the-address>-zkouska [--project owner/name] | ask --app <part-of-the-address> on|off [--project owner/name] | refresh [--new-key] | files [--title "<name>"] [--dir <folder>]   [--account <number>] [--lang cs|en|de] [--commit <40 characters>] [--yes | --dry]';
const text = { type: 'string' }, yes = { type: 'boolean', default: false };
const OPTIONS = { admin: text, 'mail-from': text, github: text, server: yes, renew: yes, 'new-key': yes, name: text, app: text, remove: text, title: text, touches: yes, about: text, project: text, data: yes, sensitive: yes, account: text, lang: { ...text, default: 'cs' }, commit: text, yes, dry: yes };
const PUBLIC = `${githubAddresses().api}/repos/`, COMMIT = /^[0-9a-f]{40}$/;

/** Only `npx` is a script on Windows; the shell there would eat the `^` of `v1.2.3^{}`. */
export const runProgram = (cmd, args, { cwd, env, limit }) => new Promise((done) => {
  const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' && cmd === 'npx', timeout: limit }), log = [];
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log.push(d); if (log.length > 400) log.shift(); });
  child.once('error', (e) => done({ code: 1, log: e.code })); child.once('close', (code) => done({ code: code ?? 1, log: Buffer.concat(log).toString() }));
});
/** What `git` and `gh` of this computer get: never the key to Cloudflare. The keys to GitHub were tried already; with them `gh` would only give the same one back, not the one of the person who is signed in. */
export const helperEnv = (env) => ({ ...Object.fromEntries(Object.entries(env).filter(([name]) => !/^(?:CLOUDFLARE_API_TOKEN|TEAMWAIN_DEPLOY_KEY|GH_TOKEN|GITHUB_TOKEN)$/i.test(name))), GIT_TERMINAL_PROMPT: '0' });
const HELPER_MS = 20_000;
/** Nobody sees what they paste, so it is easily pasted twice (it happened on 27. 12. 2026). */
const once = (value) => { const half = value.slice(0, value.length / 2); return half + half === value ? half : value; };

const ONE_WORD = /^\S{20,255}$/, HEADERS = { Accept: 'application/vnd.github+json', 'User-Agent': 'teamwain' };
/** Asks GitHub about one thing; `null` = it is not there or it cannot be seen. A key that does not work any more is no reason not to see what everybody may see. */
async function askGithub(fetchImpl, path, tokens) {
  for (const token of [...new Set([...tokens.filter(Boolean), ''])]) {
    const res = await fetchImpl(`${PUBLIC}${path}`, { headers: { ...HEADERS, ...(token ? { Authorization: `Bearer ${token}` } : {}) } }).catch(() => null);
    if (res?.ok) return res.json();
  }
  return null;
}
/** The commit of the published version this program is; a tag could move, a commit cannot. Without a sign-in GitHub answers only sixty times an hour for one address, so git is asked then. */
async function commitOf(fetchImpl, tokens, local) {
  const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  let { sha } = await askGithub(fetchImpl, `teamwain/teamwain/commits/v${version}`, tokens) ?? {};
  if (!COMMIT.test(sha ?? '')) {
    const { code, log } = await local('git', ['ls-remote', 'https://github.com/teamwain/teamwain', `refs/tags/v${version}`, `refs/tags/v${version}^{}`]);
    const found = code === 0 ? new Map(log.split('\n').map((l) => l.trim().split(/\s+/).reverse())) : new Map();
    sha = found.get(`refs/tags/v${version}^{}`) ?? found.get(`refs/tags/v${version}`); // the first is the commit an annotated tag leads to
  }
  if (!COMMIT.test(sha ?? '')) throw new Stop('noVersion');
  return sha;
}
/** Does that version read the card beside the command? An older one would refuse every app (the version that runs would stay). When GitHub does not say, nothing is claimed. */
async function readsCard(fetchImpl, commit, tokens, mark = CARD) {
  const file = await askGithub(fetchImpl, `teamwain/teamwain/contents/core/security/internal-guard.mjs?ref=${commit}`, tokens);
  return typeof file?.content !== 'string' || Buffer.from(file.content, 'base64').toString().includes(mark);
}
/** The key of the person who is signed in to the program `gh`; anything else it says is a sentence, not a key. */
const signedIn = async (local) => { const { code, log } = await local('gh', ['auth', 'token', '--hostname', githubAddresses().host]), key = (log ?? '').trim(); return code === 0 && ONE_WORD.test(key) ? [key] : []; };
/** Is the branch there? `null` = GitHub does not show the project, so nobody knows. */
const branchAt = (fetchImpl, tokens, local) => async (repo, branch) => {
  for (const keys of [async () => tokens, () => signedIn(local)]) { const found = await keys(); if (await askGithub(fetchImpl, `${repo}/branches/${encodeURIComponent(branch)}`, found)) return true; if (await askGithub(fetchImpl, repo, found)) return false; }
  return null;
};
/** A private project is seen only by somebody who is signed in: in this window (`GH_TOKEN`, a Codespace) or in the program `gh`. */
const repoAt = (fetchImpl, tokens, local) => async (repo) => {
  const r = await askGithub(fetchImpl, repo, tokens) ?? await askGithub(fetchImpl, repo, await signedIn(local));
  return r && { id: r.id, name: r.name, owner: r.owner.id, login: r.owner.login };
};

/** T146: in the language of the project unless another one is asked for. */
function writeFiles(v, asked, { env, write }) {
  let log = (word, values) => write(say(v.lang)(word, values));
  try {
    const dir = rootOf(v, env), config = configOf(dir), lang = pickLanguage({ config }); if (!asked) log = (word, values) => write(say(lang)(word, values));
    if (v.touches) { const files = listTree(dir, config.project.defaultBranch); write(touchesLine(conversionFiles(files, protectedProjectPaths(dir)), files)); return 0; } // CH29: only prints, for the header of the step
    return officeFiles({ dir, config, title: v.title?.trim(), lang }, log);
  } catch (e) { log('failed', { why: redact(e) }); return 1; }
}

export async function main(argv, { env = process.env, deps = {}, write = (s) => console.log(s) } = {}) {
  if (argv.some((a) => a === '--help' || a === '-h')) { write(`usage: ${USAGE}`); return 0; }
  const { values: v, positionals = [], error } = parse(argv, OPTIONS), [what, turn] = positionals, ofApp = ['trial', 'ask'].includes(what);
  if (error || positionals.length !== (what === 'ask' ? 2 : 1) || !['setup', 'app', 'trial', 'ask', 'refresh', 'files'].includes(what) || (what === 'ask' && (!['on', 'off'].includes(turn) || v.app === undefined)) || ofApp !== (v.app !== undefined || v.remove !== undefined) || (v.app !== undefined && v.remove !== undefined) || !LANGS.includes(v.lang) || (v.commit && !/^[0-9a-f]{40}$/.test(v.commit)) || (v.github && !/^[A-Za-z0-9-]{1,39}$/.test(v.github)) || [v.admin, v['mail-from']].some((m) => m !== undefined && !EMAIL.test(m)) || (['setup', 'app'].includes(what) && !v.admin) || (what === 'files' && v.title?.length > 80) || (v.touches && what !== 'files')) { if (deps.tell) deps.tell('usage', {}); else write(`${error ? `${error}\n` : ''}usage: ${USAGE}`); return 2; }
  if (what === 'files') return writeFiles(v, argv.some((a) => a.startsWith('--lang')), { env, write });
  const t = say(v.lang), log = deps.tell ?? ((word, values) => write(t(word, values))), fetchImpl = deps.fetchImpl ?? fetch, dry = !v.yes || v.dry, tokens = [env.GH_TOKEN, env.GITHUB_TOKEN];
  const local = deps.local ?? (deps.fetchImpl ? async () => ({ code: 1, log: '' }) : (cmd, args) => runProgram(cmd, args, { env: helperEnv(env), limit: HELPER_MS })); // a test never starts a program of the computer
  const off = what === 'trial' && v.remove === undefined && !(deps.trials ?? TRIALS_ON); // `deps.trials` = only the tests
  if (off && !dry) { log('trialOff'); return 1; } // before any key is asked for
  let token = env.CLOUDFLARE_API_TOKEN ?? '';
  const pasted = !token, hidden = async (word, link) => { const io = deps.io ?? terminalIo(); try { return once((await io.askHidden(t(word, { link }))).trim()); } finally { io.close(); } };
  if (pasted) token = await hidden('askKey', KEY_PAGE);
  if (!/^[\w-]{20,200}$/.test(token)) { log('rights', { why: '–' }); return 2; }
  try {
    const account = await findAccount({ key: token, wanted: v.account, fetchImpl }), cf = cloudflare({ key: token, account: account.id, fetchImpl });
    if (deps.tell) deps.tell('in', { name: account.name, id: account.id }); else write(`Cloudflare: ${account.name}`);
    const commit = ['setup', 'ask'].includes(what) || dry || v.remove !== undefined ? v.commit ?? '' : v.commit ?? await commitOf(fetchImpl, tokens, local);
    if (!['setup', 'ask'].includes(what) && commit && !await readsCard(fetchImpl, commit, tokens, what === 'trial' ? TRIAL_END : CARD)) throw new Stop('oldVersion', { commit: commit.slice(0, 7) });
    let gave = false; const tools = { log, note: deps.note, token, fetchImpl, wait: deps.wait ?? ((ms) => new Promise((r) => { setTimeout(r, ms); })), ask: async (link) => { gave = true; if (env[DEPLOY_KEY]) return env[DEPLOY_KEY]; if (!deps.io && !process.stdin.isTTY) throw new Stop('deployMissing', { link, name: DEPLOY_KEY }); return hidden('askDeploy', link); },
      given: (link) => { if (!env[DEPLOY_KEY] && deps.tell) throw new Stop('deployMissing', { link, name: DEPLOY_KEY }); return env[DEPLOY_KEY] ?? ''; } }, ending = () => { if (pasted) log('dropKey', { link: KEYS_LIST }); if (gave) log('keepKey', { name: NAMES.deploy }); };
    if (what === 'refresh') { const { left, broken } = await refreshApps(cf, { commit, renew: v['new-key'], dry }, tools); if (!dry) ending(); if (left.length) log('left', { what: left.join(', ') }); if (dry) log('dry'); return broken.length && !dry ? 1 : 0; }
    if (what === 'ask') { await switchAsking(cf, { app: v.app, on: turn === 'on', repo: v.project, actor: v.admin?.toLowerCase(), dry }, tools); if (dry) log('dry'); else ending(); return 0; }
    if (what === 'trial') {
      const actor = v.admin?.toLowerCase();
      if (v.remove !== undefined) await endTrial(cf, { name: v.remove, repo: v.project, actor, dry }, tools);
      const made = v.remove === undefined && await startTrial(cf, { app: v.app, repo: v.project, actor, commit, dry }, { ...tools, hasBranch: branchAt(fetchImpl, tokens, local) });
      if (dry) { log(off ? 'trialOff' : 'dry'); return 0; }
      if (made) { if (!made.connected) { log('line', { line: made.line, name: CARD, card: made.card }); log('trialByHand', { branch: TRIAL_BRANCH }); } else if (!made.failed) log('trial', { title: made.title, url: made.url }); log('trialRemove', removalOf(`${v.app}${TRIAL_END}`)); }
      ending();
      return made?.failed ? 1 : 0;
    }
    if (what === 'app') {
      const made = await addApp(cf, { name: v.name ?? '', title: v.title ?? '', admin: v.admin.toLowerCase(), about: v.about ?? '', repo: v.project ?? '', builder: builderAt(rootOf(v, env), v.project), data: v.data, sensitive: v.sensitive, commit, dry }, { ...tools, github: repoAt(fetchImpl, tokens, local) });
      if (dry) { log('dry'); return 0; }
      if (made.d1) log('d1', { text: databaseBlock({ name: v.name, id: made.d1 }), name: v.name, id: made.d1 });
      if (!made.connected) log('line', { line: made.line, name: CARD, card: made.card });
      if (!made.failed) log('app', { title: v.title, url: made.url });
      ending();
      return made.failed ? 1 : 0;
    }
    if (dry && deps.appFollows) await lookEarly(cf, { ...tools, given: env[DEPLOY_KEY] });
    const done = await setupOffice(cf, { token, admin: v.admin.toLowerCase(), lang: v.lang, mail: v['mail-from'] ?? '', server: v.server, github: v.github ?? '', renew: v.renew, dry }, { log, run: deps.run ?? runProgram, fetchImpl, ...(deps.wait ? { wait: deps.wait } : {}) });
    if (dry) { log('dry'); return 0; }
    if (done.server) {
      const file = resolve(deps.dir ?? '.', 'company-server.env');
      writeFileSync(file, `OFFICE_URL=${done.server.url}\nOFFICE_ID=${done.server.id}\nOFFICE_SECRET=${done.server.secret}\n`, { mode: 0o600 });
      log('server', { file });
    }
    if (done.open.length) log('open', { what: done.open.join(', ') }); else log('ready', done.urls);
    if (pasted) log('dropKey', { link: KEYS_LIST });
    return done.open.length ? 1 : 0;
  } catch (e) {
    if (e.message === 'account' && e.accounts) { log('account', { accounts: e.accounts }); if (!deps.tell) for (const a of e.accounts) write(`   ${a.id}  ${a.name}`); return 2; }
    if (e instanceof Stop) log(e.word, e.values); else if (e instanceof CloudflareError && [401, 403].includes(e.status)) log('rights', { why: e.message }); else log('failed', { why: redact(e) });
    return 1;
  }
}
