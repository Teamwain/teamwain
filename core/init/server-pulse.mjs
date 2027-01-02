// core/init/server-pulse.mjs - renders the server templates of the pulse probe (templates/server/pulse: two systemd units + README) from `servers.pulse` into `deploy/server/pulse/` (T4b).
// Pure, fail closed (see server-timer.mjs). The probe runs the code of the Dispatcher snapshot (`server` is required); it is installed by hand once (README), so there is no install.sh.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { pulseValues } from '#core/ops/pulse-config.mjs';
import { serverValues, serverVars, renderText } from './server-render.mjs';

const TEMPLATES_DIR = resolve(import.meta.dirname, '..', '..', 'templates');
export const PULSE_TEMPLATES = 'server/pulse';
export const PULSE_TARGET = 'deploy/server/pulse';
const PULSE_INSTALL_TIME = ['NODE'];
const SAFE_WORD = /^[A-Za-z0-9._/-]+$/;

/** All substitution values for one config (null when `servers.pulse` is absent). */
export function pulseVars(config, { schema } = {}) {
  const p = pulseValues(config, schema);
  if (!p) return null;
  const s = serverValues(config, schema);
  const sv = serverVars(config, { schema });
  const vars = {
    UNIT_PREFIX: p.unitPrefix, USER: p.user, PREFIX: s.prefix, OPS_DIR: posix.normalize(posix.join(s.prefix, s.packageDir, 'core/ops')), TIMEZONE: s.timezone,
    STATE_DIR: sv.STATE_DIR, STATE_MOUNT: sv.STATE_MOUNT, STATE_DIR_PULSE: p.stateDir,
  };
  for (const [k, v] of Object.entries(vars)) if (k !== 'TIMEZONE' && !SAFE_WORD.test(String(v))) throw new Error(`servers.pulse: value of ${k} contains an unsafe word ${JSON.stringify(v)}`);
  return vars;
}

/** @returns {{ files: { path: string, text: string, mode: number, template: string }[], errors: string[] }} `servers.pulse` absent = nothing. */
export function renderPulseTemplates(config, { templatesDir = TEMPLATES_DIR, schema } = {}) {
  const files = [];
  const errors = [];
  let vars;
  try { vars = pulseVars(config, { schema }); } catch (e) { return { files, errors: [e.message] }; }
  if (!vars) return { files, errors };
  const dir = join(templatesDir, PULSE_TEMPLATES);
  for (const name of readdirSync(dir).sort()) {
    const src = join(dir, name);
    try {
      files.push({ path: `${PULSE_TARGET}/${renderText(name, vars, `file name ${name}`, PULSE_INSTALL_TIME)}`, text: renderText(readFileSync(src, 'utf8'), vars, name, PULSE_INSTALL_TIME), mode: statSync(src).mode & 0o111 ? 0o755 : 0o644, template: `${PULSE_TEMPLATES}/${name}` });
    } catch (e) { errors.push(e.message); }
  }
  return { files, errors };
}
