// Validation of the control sections of the dispatch data (T2l4): `bot`, `stateIssue`, `commands`, `sign`. New in the port (upstream read deploy/dispatch.json unchecked).
// All sections are optional; a present one must be well formed, otherwise an exception (fail closed, never a silent default). Paths of the files are absolute and free of `..`
// (they name files OUTSIDE the project: a key of a daemon, a local socket); state files inside the project are `files.dispatch*` of teamwain.config.json (ledger-path.mjs).
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ABS_PATH = /^\/[A-Za-z0-9_./-]+$/;
const ENV_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const absPath = (v) => typeof v === 'string' && ABS_PATH.test(v) && !v.split('/').includes('..');

/** Throws `dispatch config: …` when a control section is malformed; returns the config. */
export function validateControl(cfg) {
  const need = (c, m) => { if (!c) throw new Error(`dispatch config: ${m}`); };
  const posInt = (v) => Number.isInteger(v) && v > 0;
  const section = (k) => { const s = cfg?.[k]; if (s === undefined) return undefined; need(isPlain(s), `${k} musí být objekt`); return s; };
  const bot = section('bot');
  need(bot?.maxParallelSessionsCeiling === undefined || posInt(bot.maxParallelSessionsCeiling), 'bot.maxParallelSessionsCeiling musí být kladné celé číslo');
  const si = section('stateIssue');
  need(si?.number === undefined || si.number === null || posInt(si.number), 'stateIssue.number musí být kladné celé číslo (nebo null = vypnuto)');
  const c = section('commands');
  need(c?.enabled === undefined || typeof c.enabled === 'boolean', 'commands.enabled musí být true/false');
  need(c?.issue === undefined || c.issue === null || posInt(c.issue), 'commands.issue musí být kladné celé číslo (nebo null)');
  need(c?.maxAgeMin === undefined || posInt(c.maxAgeMin), 'commands.maxAgeMin musí být kladné celé číslo (minuty)');
  need(c?.keyFile === undefined || c.keyFile === null || absPath(c.keyFile), 'commands.keyFile musí být absolutní cesta bez `..` (nebo null)');
  need(c?.enabled !== true || (posInt(c.issue) && absPath(c.keyFile)), 'commands.enabled vyžaduje commands.issue a commands.keyFile (fail closed)');
  const sg = section('sign');
  need(sg?.socket === undefined || sg.socket === null || absPath(sg.socket), 'sign.socket musí být absolutní cesta bez `..` (nebo null = výchozí / prostředí)');
  need(sg?.keyFile === undefined || sg.keyFile === null || absPath(sg.keyFile), 'sign.keyFile musí být absolutní cesta bez `..` (nebo null)');
  // T2l5: the credentials of the signing daemon for the notify adapter: the daemon reads the files `notify-token` / `notify-chat` of its secret directory and hands them to the adapter under THESE environment names.
  const ne = sg?.notifyEnv;
  need(ne === undefined || ne === null || (isPlain(ne) && Object.keys(ne).every((k) => ['token', 'chat'].includes(k)) && Object.values(ne).every((v) => typeof v === 'string' && ENV_NAME.test(v))), 'sign.notifyEnv musí být { token?, chat? } se jmény proměnných prostředí (A-Z, 0-9, _)');
  return cfg;
}
