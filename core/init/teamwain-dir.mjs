// core/init/teamwain-dir.mjs — where the routines find the pinned teamwain checkout (T10i, issue #280).
// A routine runs in a cloud session that sees neither the machine `init` ran on nor the runner of `setup --ci`. So for `claude-routines`
// the default path is ONE fixed place that the session hook (templates/hooks/session-start.sh) fills from the pin; the rendering then
// does not depend on where `init` runs (local, `--ci`). An explicit `--teamwain-dir` always wins; other session kinds keep the package path.
import { TEAMWAIN_ROOT } from './plan.mjs';

export const CLOUD_TEAMWAIN_DIR = '/tmp/teamwain';

/** @param {string|undefined} sessions the `--sessions` choice @returns {string} the absolute `teamwainDir` default */
export const defaultTeamwainDir = (sessions) => (sessions === 'claude-routines' ? CLOUD_TEAMWAIN_DIR : TEAMWAIN_ROOT);
