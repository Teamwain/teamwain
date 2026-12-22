// bin/commands/secrets.mjs - `teamwain secrets status|plan|notify` (T4g #171). READ-ONLY, TEXT ONLY: it reads `files.secretRotation` (names, limits, dates) and the optional function registry; it never reads, stores or prints a secret value.
//   teamwain secrets status [--json] [--dir P]              the state of every tracked secret
//   teamwain secrets plan <NAME>|--all [--dir P]             the neutral rotation plan (commands with placeholders; a human runs them)
//   teamwain secrets notify [--min overdue|due-soon|no-date] [--dir P] [--dry-run]    a message through the NOTIFY ADAPTER (without --dry-run it is sent)
// Exit: 0 = nothing overdue (status / plan) or sent / nothing to say (notify), 1 = something overdue or a data error (status), 2 = bad input / no data / no adapter.
import { loadProjectConfig, loadProjectFile } from '#core/config/index.mjs';
import { loadLoopAdapters } from '#core/dispatch/dispatcher-context.mjs';
import { notifyChannel } from '#core/dispatch/notify-channel.mjs';
import { alertMessage, MIN_LEVELS, notifyRotation } from '#core/ops/secret-rotation.mjs';
import { evaluateRotation, parseRotationData, STATE, statusLine } from '#core/security/secret-rotation.mjs';
import { renderPlan, renderTable } from '#adapters/deploy-firebase/lib/secret-rotation-plan.mjs';
import { parse, redact, rootOf } from './common.mjs';

export const USAGE = 'teamwain secrets status [--json] | plan <NAME>|--all | notify [--min overdue|due-soon|no-date] [--dry-run]   [--dir P]';
const OPTIONS = { json: { type: 'boolean', default: false }, all: { type: 'boolean', default: false }, min: { type: 'string', default: 'overdue' }, 'dry-run': { type: 'boolean', default: false } };

function load(root) {
  const config = loadProjectConfig(root);
  if (!config.files?.secretRotation) throw new Error('files.secretRotation is not set in teamwain.config.json - no secret is tracked');
  const raw = loadProjectFile('secretRotation', root);
  const registry = config.files.functionsRegistry ? (() => { try { return loadProjectFile('functionsRegistry', root); } catch { return null; } })() : null;
  const o = config.adapterOptions?.['deploy-firebase'] ?? {};
  return { config, raw, registry, project: o.projectId, region: o.region };
}

export async function main(argv, { env = process.env, deps = {}, write = console.log, now = new Date() } = {}) {
  const p = parse(argv, OPTIONS);
  if (p.error) { write(p.error); write(USAGE); return 2; }
  const [sub, name, ...extra] = p.positionals;
  if (!['status', 'plan', 'notify'].includes(sub) || extra.length) { write(USAGE); return 2; }
  try {
    const root = rootOf(p.values, env);
    const { config, raw, registry, project, region } = load(root);
    if (sub === 'status') {
      const r = evaluateRotation(raw, now);
      if (p.values.json) write(JSON.stringify({ counts: r.counts, errors: r.errors, secrets: r.statuses }, null, 2));
      else { for (const l of renderTable(r.statuses, registry)) write(l); for (const s of r.statuses) write(statusLine(s)); for (const e of r.errors) write(`data error: ${e}`); }
      return r.errors.length || r.counts[STATE.overdue] || r.counts[STATE.futureDate] ? 1 : 0;
    }
    if (sub === 'plan') {
      const { secrets, errors } = parseRotationData(raw);
      if (errors.length) { for (const e of errors) write(`data error: ${e}`); return 2; }
      const pick = p.values.all ? secrets : secrets.filter((s) => s.name === name);
      if (!pick.length) { write(p.values.all ? 'no secret is tracked' : `"${String(name).slice(0, 60)}" is not in files.secretRotation (tracked: ${secrets.map((s) => s.name).join(', ') || 'none'})`); return 2; }
      for (const e of pick) { for (const l of renderPlan(e, { registry, project, region, now })) write(l); write(''); }
      return 0;
    }
    if (!MIN_LEVELS.includes(p.values.min)) { write(`--min must be one of ${MIN_LEVELS.join(', ')}`); return 2; }
    const opts = { now, min: p.values.min, project: config.project?.repo ?? '' };
    if (p.values['dry-run']) { const m = alertMessage(raw, opts); write(m ? m.text : 'nothing to report'); return 0; }
    const { notify } = await (deps.loopAdapters ?? loadLoopAdapters)(config);
    const channel = notifyChannel(notify);
    if (!channel.ok) { write('no notify adapter is configured - nothing was sent (use --dry-run to print the message)'); return 2; }
    const res = await notifyRotation(raw, { ...opts, send: (text, o) => channel.send(text, o) });
    write(res.message ? (res.sent ? `sent: ${res.message.lines.length} line(s)` : 'NOT sent (the notify adapter refused)') : 'nothing to report');
    return res.message && !res.sent ? 2 : 0;
  } catch (e) { write(`secrets: ${redact(e)}`); return 2; }
}
