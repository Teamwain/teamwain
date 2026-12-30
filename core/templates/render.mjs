// core/templates/render.mjs — pure template renderer: text + context -> text.
// Placeholder = `{{name}}` or `{{a.b}}` (letters, digits, `_`, dots; spaces inside the braces are allowed).
// Fail closed: an unknown variable, a non-scalar value or a malformed `{{` is an ERROR, never an empty string (a silent empty value in a prompt that
// drives agents could turn "never touch <list>" into "never touch ``"). An EMPTY STRING is a valid, explicit value.
// Single pass: a value is never expanded again, so a value that contains `{{x}}` cannot pull in another variable.

const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*)\s*\}\}/g;
const OPEN = /\{\{/g;

/** Value at a dotted path, or `undefined` (own properties only: `constructor`, `__proto__` never resolve). */
export function lookup(context, path) {
  let cur = context;
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object' || !Object.hasOwn(cur, key)) return undefined;
    cur = cur[key];
  }
  return cur;
}

/** Variable names used by a template, in order of first use, without duplicates. */
export function listVariables(template) {
  const names = [];
  for (const m of String(template).matchAll(PLACEHOLDER)) if (!names.includes(m[1])) names.push(m[1]);
  return names;
}

/** Problems of rendering `template` with `context` (empty list = renders). */
export function problems(template, context) {
  const text = String(template);
  const out = [];
  const wellFormed = [...text.matchAll(PLACEHOLDER)].length;
  if ([...text.matchAll(OPEN)].length !== wellFormed) out.push('malformed placeholder: `{{` that is not `{{name}}`');
  for (const name of listVariables(text)) {
    const v = lookup(context, name);
    if (v === undefined || v === null) out.push(`unknown variable: ${name}`);
    else if (!['string', 'number', 'boolean'].includes(typeof v)) out.push(`variable is not a scalar: ${name}`);
  }
  return out;
}

/**
 * Render a template. Throws one Error listing ALL problems (unknown variables, malformed placeholders) so a project fixes its config in one go.
 * @param {string} template
 * @param {object} context nested object (see context.mjs)
 * @param {string} [name] template name for the error message
 */
export function render(template, context, name = 'template') {
  const found = problems(template, context);
  if (found.length) throw new Error(`${name}: ${found.join('; ')}`);
  return String(template).replace(PLACEHOLDER, (_, path) => String(lookup(context, path)));
}
