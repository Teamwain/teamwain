// bin/commands/ai.mjs - `teamwain ai openai|gemini|claude|own` (T59W; `meta` is being prepared, T256: it tries the key and writes nothing): the AI of a project paid by a key, or a model of one's own, instead of a subscription. Thin: every decision is in adapters/sessions-agent-cli/key.
// The key is asked without showing it (or comes from the usual variable, e.g. GEMINI_API_KEY; for a model of one's own only from AGENT_API_KEY, or the key for OpenAI would go to somebody else); it is tried at its provider and then forgotten. The person puts it into GitHub, it is never written to a file or printed.
// Exit: 0 = done / a plan, 1 = the key, the address or the model does not work, 2 = bad input or settings.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { INSTALLED, pages, SECRET, withAi } from '#adapters/sessions-agent-cli/key/apply.mjs';
import { AiKeyError, MEMORY, probe } from '#adapters/sessions-agent-cli/key/probe.mjs';
import { PROVIDERS } from '#adapters/sessions-agent-cli/key/providers.mjs';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { partIsOn } from '#core/config/takeover.mjs';
import { pickLanguage, t } from '#core/i18n/index.mjs';
import { realRoot, writeSafe } from '#core/init/fs-safe.mjs';
import { existingData, loadProject } from '#core/init/project.mjs';
import { runSync } from '#core/init/sync.mjs';
import { stateLabel } from '#core/protocol/tokens.mjs';
import { terminalIo } from '#core/setup/prompt.mjs';
import { configOf, parse, redact, rootOf } from './common.mjs';

export const USAGE = `teamwain ai <${Object.keys(PROVIDERS).filter((k) => !PROVIDERS[k].soon).join('|')}> [--address <http(s)://...> (own)] [--with-key (own)] [--model <name>] [--yes [--replace]] [--dir P]\n       teamwain ai meta [--model <name>]   coming soon: tries the key, writes nothing`;
const OPTIONS = { address: { type: 'string' }, 'with-key': { type: 'boolean', default: false }, model: { type: 'string' }, yes: { type: 'boolean', default: false }, replace: { type: 'boolean', default: false } };

export async function main(argv, { env = process.env, deps = {}, write = (s) => console.log(s) } = {}) {
  const { values: v, positionals = [], error } = parse(argv, OPTIONS), [provider] = positionals, own = provider === 'own';
  if (error || positionals.length !== 1 || !Object.hasOwn(PROVIDERS, provider) || own !== (v.address !== undefined) || (!own && v['with-key'])) { write(`${error ?? ''}\nusage: ${USAGE}`.trim()); return 2; }
  let root; let config;
  try { root = rootOf(v, env); config = configOf(root); } catch (e) { write(redact(e)); return 2; }
  const lang = pickLanguage({ config }), T = (key, vars) => t(`aikey.${key}`, vars, lang), p = PROVIDERS[provider], needsKey = !own || v['with-key'], name = p.name ?? T('own');
  if (p.soon) write(T('soon', { name }));
  let key = needsKey ? String(env[own ? SECRET : p.keyEnv] ?? '').trim() : '';
  if (needsKey && !key && !deps.io && !process.stdin.isTTY) { write(T('no.noTerminal', { variable: own ? SECRET : p.keyEnv })); return 2; }
  if (needsKey && !key) { const io = deps.io ?? terminalIo(); try { key = (await io.askHidden(T(own ? 'askOwn' : 'ask', { name, link: p.keys ?? '' }))).trim(); } catch { return 2; } finally { io.close(); } } // Ctrl+C = nothing happens
  if (own && needsKey && !key) { write(T('no.keyOwn')); return 1; }
  try {
    const { models, endpoint, notes, refused } = await probe({ provider, key, address: v.address, model: v.model, fetchImpl: deps.fetchImpl ?? fetch, ...(deps.wait ? { wait: deps.wait } : {}) });
    write(T(needsKey ? 'works' : 'answers', { name }));
    write(models.small === models.large ? T('one', { model: models.medium }) : T('three', models));
    if (refused.length) write(T('refused', { list: refused.join(', ') }));
    if (notes.includes('memory')) write(T('memory', { need: MEMORY }));
    if (p.soon) { write(T('soonDry')); return v.yes ? 2 : 0; }
    const file = join(root, CONFIG_FILE), text = readFileSync(file, 'utf8'), { config: next, before, repo, workflowFile, environment, runner, stays, leaves } = withAi(JSON.parse(text), { provider, models, endpoint, key: needsKey });
    if (!v.yes) { write(T('dry')); return 0; }
    const { manifest } = loadProject(root);
    const isThere = () => existsSync(join(root, INSTALLED)), replaced = isThere(), adopt = v.replace ? [INSTALLED] : [];
    if (!partIsOn(next, 'dispatch')) { write(T('no.partOff')); return 2; }
    if (!v.replace && (manifest.own.includes(INSTALLED) || (manifest.files[INSTALLED] && !isThere()))) { write(T('no.ownFile', { file: INSTALLED })); return 2; }
    // First only a trial: a file somebody changed by hand stops it before anything is written, or a half of the project would have the new settings.
    const mode = statSync(file).mode & 0o777, settings = (on) => writeSafe(realRoot(root), CONFIG_FILE, on ? `${JSON.stringify(next, null, 2)}\n` : text, { overwrite: true, mode });
    const refuse = (r) => { settings(false); write(T('kept')); for (const l of r.lines) write(`   ${l}`); if (r.conflicts === 1 && !v.replace && r.lines.includes(t('cli.sync.conflict', { path: INSTALLED }, lang))) write(T('mayReplace', { file: INSTALLED })); return 2; };
    settings(true);
    const sync = deps.sync ?? runSync, trial = sync({ dir: root, check: true, adopt });
    if (trial.code === 2 || trial.conflicts) return refuse(trial);
    if (!isThere() && !trial.lines.some((l) => l.includes(INSTALLED))) { settings(false); write(T('no.notInstalled', { file: INSTALLED })); return 2; }
    const done = sync({ dir: root, adopt });
    const at = pages({ repo, workflowFile }), computer = runner ? [T('step.runner', { link: at.runners })] : leaves ? [T('step.leaves', { file: CONFIG_FILE })] : [], task = before === 'chat-task' ? ['', T('task')] : [];
    if (done.code !== 0) { write([T('half'), ...done.lines.map((l) => `   ${l}`), ...computer, ...task].join('\n')); return 2; } // the settings stay new: some files are new already and the same command finishes the rest. What follows from the old settings is said now, the next run does not know them any more
    if (v.replace && replaced) write(T('replaced', { file: INSTALLED }));
    const steps = [...(workflowFile === basename(INSTALLED) ? [] : [T('step.ownWorkflow', { file: `.github/workflows/${workflowFile}` })]), T('step.save'), ...(needsKey ? [T('step.key', { link: at.secret, environment, secret: SECRET })] : []), ...computer, ...(stays ? [T('step.stays', { labels: stays.join(', '), file: CONFIG_FILE })] : []), T('step.requests', { link: at.requests }), T('step.first', { link: at.run, label: stateLabel('pripraveno', existingData(root, next).workQueue, next.project.language) })];
    write(['', T('written', { name }), ...steps.map((s, i) => `${i + 1}. ${s}`), ...task].join('\n'));
    return 0;
  } catch (e) {
    if (e instanceof AiKeyError) { write(T(`no.${e.word}`, e.values)); return 1; }
    write(redact(e)); return 2;
  }
}
