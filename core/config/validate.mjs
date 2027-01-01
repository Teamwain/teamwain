// Minimal JSON Schema subset validator (stdlib only): type, enum, required, properties,
// additionalProperties:false, items, pattern, anyOf (valid when at least one alternative has no errors), minLength, minimum, maximum, default. Errors carry a field path.

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const matchesType = (v, t) => (t === 'number' ? typeof v === 'number' : typeOf(v) === t);

/** T45j (#1179): a secret pasted as the NAME of a field, or as a value of a fixed list, must not be repeated in a message. An ordinary name (letters, a few digits at the end) is shown, so a typo is found. */
const isPlain = (s) => s.length <= 60 && /^[A-Za-z][A-Za-z ._/-]*[0-9]{0,3}$/.test(s);
const HIDDEN = '(not shown, it could be a secret)';
const shownName = (key) => (isPlain(key) ? key : HIDDEN);
const shownValue = (v) => (typeof v === 'string' && v.length > 20 && !isPlain(v) ? HIDDEN : JSON.stringify(v));

/** Fill `default` values (and empty objects that have defaulted children); returns a new value. */
export function applyDefaults(schema, value) {
  if (value === undefined) {
    if ('default' in schema) return structuredClone(schema.default);
    if (schema.type !== 'object' || !schema.properties) return value;
    value = {};
    const filled = applyDefaults(schema, value);
    return Object.keys(filled).length ? filled : undefined;
  }
  if (typeOf(value) === 'object' && schema.properties) {
    const out = { ...value };
    for (const [key, sub] of Object.entries(schema.properties)) {
      const v = applyDefaults(sub, value[key]);
      if (v !== undefined) out[key] = v;
    }
    return out;
  }
  return value;
}

export function validate(schema, value, path = '') {
  const errors = [];
  const at = path || '(root)';
  // T5a3: `anyOf` - at least one alternative must pass; none = one error listing every alternative's reason (never silently ignored = fail-open).
  if (schema.anyOf) {
    const results = schema.anyOf.map((alt) => validate(alt, value, path));
    if (!results.some((r) => r.length === 0)) return [`${at}: matches none of the allowed forms (${results.map((r) => r[0]).join(' | ')})`];
  }
  const types = schema.type === undefined ? null : [].concat(schema.type);
  if (types && !types.some((t) => matchesType(value, t))) {
    return [`${at}: expected ${types.join(' or ')}, got ${typeOf(value)}`];
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${at}: expected one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}, got ${shownValue(value)}`);
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${at}: must not be shorter than ${schema.minLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${at}: does not match ${schema.pattern}`);
  }
  // Review of PR #41: numeric bounds in the schema are enforced, not only documented.
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${at}: must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${at}: must be at most ${schema.maximum}`);
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, i) => errors.push(...validate(schema.items, item, `${path}[${i}]`)));
  }
  if (typeOf(value) === 'object') {
    for (const key of schema.required ?? []) {
      if (!(key in value)) errors.push(`${path ? `${path}.` : ''}${key}: required`);
    }
    for (const [key, v] of Object.entries(value)) {
      const sub = schema.properties?.[key];
      const child = (name) => (path ? `${path}.${name}` : name);
      if (sub) errors.push(...validate(sub, v, child(key)));
      else if (schema.additionalProperties === false) errors.push(`${child(shownName(key))}: unknown field`);
    }
  }
  return errors;
}
