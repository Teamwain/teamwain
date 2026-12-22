// bin/commands/ui.mjs — `teamwain ui [--port N] [--language en|cs] [--dir P]` (T10e, #259): the dashboard on http://localhost:3000 (the same page as on GitHub Pages).
// The status is computed here through `gh` (the sign-in of the person, read only: GET); the server listens ONLY on 127.0.0.1 and sends nothing out. Stops with Ctrl+C. Exit: 0 stopped, 2 bad input / no installed project / port busy.
import { loadProject } from '#core/init/project.mjs';
import { defaultResolver } from '#adapters/deploy-pages/lib/domain.mjs';
import { buildStatus } from '#core/ui/status.mjs';
import { DEFAULT_PORT, startUi } from '#core/ui/server.mjs';
import { ghApi, realExec } from '#core/setup/steps/exec.mjs';
import { isLanguage, pickLanguage, t } from '#core/i18n/index.mjs';
import { parse, rootOf } from './common.mjs';

export const USAGE = `teamwain ui [--port ${DEFAULT_PORT}] [--language en|cs] [--dir P]`;
const OPTIONS = { port: { type: 'string' }, language: { type: 'string' } };

/** `deps.start` (tests) replaces the server, `deps.exec` replaces `gh`; `deps.log` prints at once (the server runs until Ctrl+C, so the lines must not wait for the end). */
export async function main(argv, { env = process.env, deps = {}, write = (s) => console.log(s) } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  if (error || positionals.length) { write(`${error ?? `unknown argument: ${positionals.join(' ')}`}\nusage: ${USAGE}`); return 2; }
  const port = values.port === undefined ? DEFAULT_PORT : (/^\d{1,5}$/.test(values.port) ? Number(values.port) : -1);
  if (port < 0 || port > 65535) { write(`ui: --port must be a number from 0 to 65535\nusage: ${USAGE}`); return 2; }
  if (values.language !== undefined && !isLanguage(values.language)) { write(`ui: unknown language ${values.language}`); return 2; }
  const root = rootOf(values, env);
  let project;
  try { project = loadProject(root); } catch (e) { write(`ui: ${String(e.message).split('\n')[0]}`); return 2; }
  const lang = pickLanguage({ config: project.config, flag: values.language });
  const exec = deps.exec ?? realExec;
  const getStatus = () => buildStatus({ api: async (m, p, b) => ghApi(exec, m, p, b), config: project.config, releaseTrain: project.releaseTrain, root, source: 'local', resolver: deps.resolver ?? defaultResolver() }); // T18c (#358): DNS for the card "Custom domain"
  let running;
  try { running = await (deps.start ?? startUi)({ getStatus, port }); } catch (e) { write(t('cli.ui.cannotStart', { port, reason: String(e.code ?? e.message).slice(0, 80) }, lang)); return 2; }
  write(t('cli.ui.running', { url: running.url }, lang));
  write(t('cli.ui.stop', {}, lang));
  if (deps.once) { running.server.close(); return 0; }
  await new Promise((done) => { process.once('SIGINT', done); process.once('SIGTERM', done); running.server.once('close', done); });
  running.server.close();
  return 0;
}
