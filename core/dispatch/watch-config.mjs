// Validation of the watch sections of the dispatch data (T2l3): `stallWatch`, `mergeWatch`, `flowWatch`, `canaryWatch`, `metrics`. New in the port (upstream read deploy/dispatch.json unchecked).
// All sections are optional (a missing section = the watch is off, as upstream: `!cfg.stallWatch` → nothing); a present one must be well formed, otherwise an exception (fail closed, never a silent default).
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const WORKFLOW_FILE = /^[\w.-]+\.ya?ml$/;

/** Throws `dispatch config: …` when a watch section is malformed; returns the config. */
export function validateWatches(cfg) {
  const need = (c, m) => { if (!c) throw new Error(`dispatch config: ${m}`); };
  const section = (k) => { const s = cfg?.[k]; if (s === undefined) return undefined; need(isPlain(s), `${k} musí být objekt`); need(s.enabled === undefined || typeof s.enabled === 'boolean', `${k}.enabled musí být true/false`); return s; };
  const limits = (k, s, { min }) => {
    if (s?.limits === undefined) return;
    need(isPlain(s.limits), `${k}.limits musí být objekt (druh/stav → minuty)`);
    for (const [name, v] of Object.entries(s.limits)) need(Number.isFinite(v) && v >= min, `${k}.limits.${name} musí být číslo ≥ ${min} (minuty)`);
  };
  const sw = section('stallWatch');
  need(sw?.minQueue === undefined || (Number.isInteger(sw.minQueue) && sw.minQueue >= 0), 'stallWatch.minQueue musí být celé číslo ≥ 0');
  limits('stallWatch', sw, { min: 1 });
  const mw = section('mergeWatch');
  if (mw?.allowed !== undefined) {
    need(isPlain(mw.allowed), 'mergeWatch.allowed musí být objekt (login → "any" nebo soubor workflow)');
    for (const [login, rule] of Object.entries(mw.allowed)) need(rule === 'any' || (typeof rule === 'string' && WORKFLOW_FILE.test(rule)), `mergeWatch.allowed.${login} musí být "any" nebo název souboru workflow (*.yml)`);
  }
  const fw = section('flowWatch');
  need(fw?.live === undefined || typeof fw.live === 'boolean', 'flowWatch.live musí být true/false');
  limits('flowWatch', fw, { min: 0 });
  section('canaryWatch');
  const m = section('metrics');
  need(m?.hour === undefined || (Number.isInteger(m.hour) && m.hour >= 0 && m.hour <= 23), 'metrics.hour musí být celé číslo 0–23');
  return cfg;
}
