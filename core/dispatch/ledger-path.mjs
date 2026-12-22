// Where the dispatch ledger (T2l1a) and the metrics file (T2l3) live. New in the port (upstream hard-wires a server path): `files.dispatchLedger` / `files.dispatchMetrics` of teamwain.config.json, relative to the project root.
// Not set = DEFAULT_LEDGER_FILE / DEFAULT_METRICS_FILE. The path must stay inside the root (no `..`, no absolute path) and must not be a symlink target outside it (checked on the existing parent dir).
import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

export const DEFAULT_LEDGER_FILE = '.teamwain/state/dispatch-ledger.jsonl';
export const DEFAULT_METRICS_FILE = '.teamwain/state/factory-metrics.json';
export const DEFAULT_CONTROL_FILE = '.teamwain/state/control.json'; // T2l4
export const DEFAULT_SIGN_STATE_FILE = '.teamwain/state/recenzent-codes.json';
export const DEFAULT_VETO_LOG_FILE = '.teamwain/state/veto.jsonl';
export const DEFAULT_WATCH_FILE = '.teamwain/state/watch.json'; // T2l5: state of the watches and the last stage / state-issue hash (upstream: paths.watch)

/** @returns {string} absolute path of the ledger file; throws when the configured path leaves the project root. */
export const ledgerFile = (config, root) => stateFile(config, root, 'dispatchLedger', DEFAULT_LEDGER_FILE);
/** @returns {string} absolute path of the metrics file (`files.dispatchMetrics`), same rules as the ledger. */
export const metricsFile = (config, root) => stateFile(config, root, 'dispatchMetrics', DEFAULT_METRICS_FILE);
/** T2l4: control file of the bot commands (`files.dispatchControl`), same rules as the ledger. */
export const controlFile = (config, root) => stateFile(config, root, 'dispatchControl', DEFAULT_CONTROL_FILE);
/** T2l4: state of the codes of the B reviewer (`files.dispatchSignState`). */
export const signStateFile = (config, root) => stateFile(config, root, 'dispatchSignState', DEFAULT_SIGN_STATE_FILE);
/** T2l4: the veto log (`files.dispatchVetoLog`). */
export const vetoLogFile = (config, root) => stateFile(config, root, 'dispatchVetoLog', DEFAULT_VETO_LOG_FILE);

/** T2l5: the watch state (`files.dispatchWatch`), same rules as the ledger. */
export const watchFile = (config, root) => stateFile(config, root, 'dispatchWatch', DEFAULT_WATCH_FILE);

function stateFile(config, root, key, fallback) {
  if (typeof root !== 'string' || !root) throw new Error('state file: project root is required');
  const rel = config?.files?.[key] ?? fallback;
  if (typeof rel !== 'string' || !rel) throw new Error(`files.${key} points outside the project root: ${String(rel)}`);
  const abs = resolve(root, rel);
  const inside = relative(resolve(root), abs);
  if (isAbsolute(rel) || inside.startsWith('..') || isAbsolute(inside) || inside === '') throw new Error(`files.${key} points outside the project root: ${String(rel)}`);
  // The nearest existing parent must resolve inside the real root (a symlinked state dir must not redirect the ledger elsewhere).
  let dir = dirname(abs);
  while (!existsSync(dir) && dir !== resolve(root)) dir = dirname(dir);
  const realRel = relative(realpathSync(resolve(root)), realpathSync(dir));
  if (realRel.startsWith('..') || isAbsolute(realRel)) throw new Error(`files.${key} resolves outside the project root (symlink): ${rel}`);
  return join(realpathSync(dir), relative(dir, abs));
}
