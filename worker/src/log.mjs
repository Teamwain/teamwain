// worker/src/log.mjs — the only logger of the wizard backend (T28d, #468). One JSON line per event with an ALLOW-LIST of fields:
// the event name, the route, an HTTP status, an error code and names of missing config. Never a request body, a header, a cookie, a token, a login or a secret value.
const EVENT_RE = /^[a-z][a-z0-9-]{0,40}$/;
const CODE_RE = /^[a-z][a-z0-9-]{0,40}$/;
const NAME_RE = /^[A-Z][A-Z0-9_]{0,40}$/;

/** `sink` = console-like ({ log }). Returns `log(event, { status?, code?, missing? })`; a field of another shape is dropped, not printed. */
export function makeLog(sink, route = '') {
  return (event, fields = {}) => {
    const line = { evt: EVENT_RE.test(event) ? event : 'event', route: /^[a-z/:-]{0,60}$/.test(route) ? route : '' };
    if (Number.isInteger(fields.status)) line.status = fields.status;
    if (typeof fields.rid === 'string' && /^[0-9]{1,16}$/.test(fields.rid)) line.rid = fields.rid;
    if (typeof fields.code === 'string' && CODE_RE.test(fields.code)) line.code = fields.code;
    if (Array.isArray(fields.missing)) line.missing = fields.missing.filter((n) => typeof n === 'string' && NAME_RE.test(n));
    sink.log(JSON.stringify(line));
  };
}
