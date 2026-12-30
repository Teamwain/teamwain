// core/init/server-timer.mjs - renders the server templates of the release-train timer (templates/server/release-timer: systemd units, install.sh, README) from `servers.releaseTimer`
// into `deploy/server/release-timer/` of a project (T4b). Pure: reads only the template directory and the schema, never the project, never executes anything.
// The code the units run is NOT rendered here: it comes with the Dispatcher snapshot (`server` is required, core/ops/release-timer-config.mjs). Fail closed: an invalid value or a placeholder
// left over (except @NODE@, which install.sh fills in) = an error, nothing is rendered. `enabled` does not change the files: it decides about the crons of the caller workflows (workflows.mjs).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { timerValues } from '#core/ops/release-timer-config.mjs';
import { serverValues, renderText } from './server-render.mjs';

const TEMPLATES_DIR = resolve(import.meta.dirname, '..', '..', 'templates');
export const TIMER_TEMPLATES = 'server/release-timer';
export const TIMER_TARGET = 'deploy/server/release-timer';
const TIMER_INSTALL_TIME = ['NODE'];
const SAFE_WORD = /^[A-Za-z0-9._/-]+$/;
const pad = (n) => String(n).padStart(2, '0');

/** All substitution values (placeholder -> text) for one config. */
export function timerVars(config, { schema } = {}) {
  const t = timerValues(config, schema);
  if (!t) return null;
  const s = serverValues(config, schema);
  const hours = [...new Set(t.windowHours)].sort((a, b) => a - b);
  const vars = {
    UNIT_PREFIX: t.unitPrefix, USER: t.user, FORBIDDEN_USER: t.forbiddenUser, RUNNER_LABEL: t.runnerLabel, CONFIG_DIR: t.configDir, NOTIFY_ENV: t.notifyEnvFile,
    PREFIX: s.prefix, OPS_DIR: posix.normalize(posix.join(s.prefix, s.packageDir, 'core/ops')), TIMEZONE: s.timezone, BRANCH: config.project.defaultBranch ?? 'main',
    SLOT_MINUTE: pad(t.captainSlotMinute), EVENT_MINUTES: [...new Set(t.captainEventMinutes)].sort((a, b) => a - b).map(pad).join(','),
    WINDOW_HOURS_TEXT: hours.map((h) => `${pad(h)}:00`).join(', '),
    WINDOW_CALENDAR: hours.map((h) => `OnCalendar=*-*-* ${pad(h)}:00:00 ${s.timezone}`).join('\n'),
  };
  for (const [k, v] of Object.entries(vars)) {
    if (k === 'WINDOW_CALENDAR' || k === 'WINDOW_HOURS_TEXT' || k === 'TIMEZONE') continue; // built from validated numbers / the schema pattern
    for (const w of String(v).split(/[ ,]/)) if (w && !SAFE_WORD.test(w)) throw new Error(`servers.releaseTimer: value of ${k} contains an unsafe word ${JSON.stringify(w)}`);
  }
  return vars;
}

/** @returns {{ files: { path: string, text: string, mode: number, template: string }[], errors: string[] }} `servers.releaseTimer` absent = nothing. */
export function renderTimerTemplates(config, { templatesDir = TEMPLATES_DIR, schema } = {}) {
  const files = [];
  const errors = [];
  let vars;
  try { vars = timerVars(config, { schema }); } catch (e) { return { files, errors: [e.message] }; }
  if (!vars) return { files, errors };
  const dir = join(templatesDir, TIMER_TEMPLATES);
  for (const name of readdirSync(dir).sort()) {
    const src = join(dir, name);
    try {
      files.push({ path: `${TIMER_TARGET}/${renderText(name, vars, `file name ${name}`, TIMER_INSTALL_TIME)}`, text: renderText(readFileSync(src, 'utf8'), vars, name, TIMER_INSTALL_TIME), mode: statSync(src).mode & 0o111 ? 0o755 : 0o644, template: `${TIMER_TEMPLATES}/${name}` });
    } catch (e) { errors.push(e.message); }
  }
  return { files, errors };
}
