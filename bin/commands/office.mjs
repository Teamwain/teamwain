// bin/commands/office.mjs - `teamwain office setup | app | refresh` (T103j, #1203): the office of a company in its own Cloudflare account. Thin: every decision is in core/office.
// Without --yes it only says what it would do. The key is asked without showing it (or comes from CLOUDFLARE_API_TOKEN) and is used only for this run.
// Exit: 0 = done / a plan, 1 = stopped or not confirmed from outside, 2 = bad input.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cloudflare, CloudflareError, findAccount, KEY_PAGE, KEYS_LIST } from '#core/office/cloudflare.mjs';
import { addApp, refreshApps } from '#core/office/app.mjs';
import { Stop } from '#core/office/parts.mjs';
import { EMAIL, setupOffice } from '#core/office/setup.mjs';
import { LANGS, say } from '#core/office/words.mjs';
import { terminalIo } from '#core/setup/prompt.mjs';
import { parse, redact } from './common.mjs';

export const USAGE = 'teamwain office setup --admin <e-mail> [--mail-from <e-mail>] [--github <organization>] [--server] [--renew] | app --name <part-of-the-address> --title "<name>" --admin <e-mail> [--about "<one sentence>"] [--project owner/name] [--data] [--sensitive] | refresh   [--account <number>] [--lang cs|en|de] [--commit <40 characters>] [--yes]';
const text = { type: 'string' }, yes = { type: 'boolean', default: false };
const OPTIONS = { admin: text, 'mail-from': text, github: text, server: yes, renew: yes, name: text, title: text, about: text, project: text, data: yes, sensitive: yes, account: text, lang: { ...text, default: 'cs' }, commit: text, yes };
const PUBLIC = 'https://api.github.com/repos/';

const runProgram = (cmd, args, { cwd, env }) => new Promise((done) => {
  const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' }), log = [];
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log.push(d); if (log.length > 400) log.shift(); });
  child.once('error', (e) => done({ code: 1, log: e.code })); child.once('close', (code) => done({ code, log: Buffer.concat(log).toString() }));
});

/** The commit of the published version this program is; a tag could move, a commit cannot. */
async function commitOf(fetchImpl) {
  const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const res = await fetchImpl(`${PUBLIC}teamwain/teamwain/commits/v${version}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'teamwain' } }).catch(() => null);
  const sha = res?.ok ? (await res.json()).sha : '';
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Stop('noVersion');
  return sha;
}
const repoAt = (fetchImpl, token) => async (repo) => {
  const res = await fetchImpl(`${PUBLIC}${repo}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'teamwain', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (!res.ok) return null;
  const r = await res.json();
  return { id: r.id, name: r.name, owner: r.owner.id, login: r.owner.login };
};

export async function main(argv, { env = process.env, deps = {}, write = (s) => console.log(s) } = {}) {
  const { values: v, positionals, error } = parse(argv, OPTIONS), [what] = positionals;
  if (error || positionals.length !== 1 || !['setup', 'app', 'refresh'].includes(what) || !LANGS.includes(v.lang) || (v.commit && !/^[0-9a-f]{40}$/.test(v.commit)) || (v.github && !/^[A-Za-z0-9-]{1,39}$/.test(v.github)) || [v.admin, v['mail-from']].some((m) => m !== undefined && !EMAIL.test(m)) || (what !== 'refresh' && !v.admin)) { write(`${error ? `${error}\n` : ''}usage: ${USAGE}`); return 2; }
  const t = say(v.lang), log = (word, values) => write(t(word, values)), fetchImpl = deps.fetchImpl ?? fetch, dry = !v.yes;
  let token = env.CLOUDFLARE_API_TOKEN ?? '';
  const pasted = !token;
  if (pasted) { const io = deps.io ?? terminalIo(); try { token = (await io.askHidden(t('askKey', { link: KEY_PAGE }))).trim(); } finally { io.close(); } }
  if (!/^[\w-]{20,200}$/.test(token)) { write(t('rights', { why: '–' })); return 2; }
  try {
    const account = await findAccount({ key: token, wanted: v.account, fetchImpl }), cf = cloudflare({ key: token, account: account.id, fetchImpl });
    write(`Cloudflare: ${account.name}`);
    const commit = what === 'setup' || dry ? v.commit ?? '' : v.commit ?? await commitOf(fetchImpl);
    if (what === 'refresh') { if (dry) { log('dry'); return 0; } const left = await refreshApps(cf, { commit }, { log }); if (left.length) log('left', { what: left.join(', ') }); return 0; }
    if (what === 'app') {
      const made = await addApp(cf, { name: v.name ?? '', title: v.title ?? '', admin: v.admin.toLowerCase(), about: v.about ?? '', repo: v.project ?? '', data: v.data, sensitive: v.sensitive, commit, dry }, { log, github: repoAt(fetchImpl, env.GH_TOKEN ?? env.GITHUB_TOKEN) });
      if (dry) { log('dry'); return 0; }
      if (made.d1) log('d1', { text: `[[d1_databases]]\nbinding = "DB"\ndatabase_name = "${v.name}"\ndatabase_id = "${made.d1}"` });
      if (!made.connected) log('line', { line: made.line });
      log('app', { title: v.title, url: made.url });
      if (pasted) log('dropKey', { link: KEYS_LIST });
      return 0;
    }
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
    if (e.message === 'account' && e.accounts) { write(t('account')); for (const a of e.accounts) write(`   ${a.id}  ${a.name}`); return 2; }
    if (e instanceof Stop) log(e.word, e.values); else if (e instanceof CloudflareError && [401, 403].includes(e.status)) log('rights', { why: e.message }); else log('failed', { why: redact(e) });
    return 1;
  }
}
