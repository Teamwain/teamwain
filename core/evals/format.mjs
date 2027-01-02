// core/evals/format.mjs — T25a (#1150, design: #434): reads the list of questions and the saved answers. The shape is in schemas/teamwain.evals.schema.json.
// A problem is `{ code, line, field?, other?, max? }`: `field` is a name from the schema and never a word of the file, because the file may hold data of a company.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyDefaults } from '#core/config/validate.mjs';
import { JsonLineError, parseWithLines, plain } from './json-lines.mjs';

export const EVALS_FILE = 'teamwain.evals.json';
const SCHEMA = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'schemas', 'teamwain.evals.schema.json'), 'utf8'));

const typeOf = (node) => (node.type !== 'value' ? node.type : node.value === null ? 'null' : Number.isInteger(node.value) ? 'integer' : typeof node.value);

/** The part of JSON Schema the file uses. Not `validate()` of the config: its messages quote the value and the unknown name. */
function shapeProblems(schema, node, field) {
  const at = { line: node.line, field };
  if (schema.type && typeOf(node) !== schema.type) return [{ code: 'type', ...at }];
  if ((schema.enum && !schema.enum.includes(node.value)) || (schema.pattern && !new RegExp(schema.pattern).test(node.value))) return [{ code: 'value', ...at }];
  if (schema.maxLength && [...node.value].length > schema.maxLength) return [{ code: 'tooLong', ...at, max: schema.maxLength }];
  if (node.type === 'array') return node.items.length < (schema.minItems ?? 0) ? [{ code: 'empty', ...at }] : node.items.flatMap((item) => shapeProblems(schema.items, item, field));
  if (node.type !== 'object') return [];
  const missing = schema.required.filter((name) => !node.members.has(name)).map((name) => ({ code: 'missing', line: node.line, field: name }));
  return [...missing, ...[...node.members].flatMap(([name, child]) => (Object.hasOwn(schema.properties, name) ? shapeProblems(schema.properties[name], child, name) : [{ code: 'unknownField', line: child.line }]))];
}

/** The same `id` twice: the second one is the problem, `other` = the line of the first. */
function repeatedIds(items) {
  const seen = new Map();
  return items.flatMap(({ members }) => {
    const { value, line } = members.get('id');
    if (seen.has(value)) return [{ code: 'sameId', line, other: seen.get(value) }];
    seen.set(value, line);
    return [];
  });
}

/** What the schema cannot say: a normal question has `must` and `source`, a question without an answer has neither and needs the phrases. */
function questionProblems(root) {
  return root.members.get('questions').items.flatMap(({ line, members }) => {
    const both = ['must', 'source'];
    if (members.get('unknown')?.value !== true) return both.filter((name) => !members.has(name)).map((field) => ({ code: 'missing', line, field }));
    const extra = both.filter((name) => members.has(name)).map((field) => ({ code: 'notWithUnknown', line: members.get(field).line, field }));
    return root.members.has('unknownPhrases') ? extra : [...extra, { code: 'noPhrases', line: members.get('unknown').line }];
  });
}

function read(text, schema, rules) {
  let root;
  try { root = parseWithLines(text.replace(/^\uFEFF/, '')); } catch (e) {
    if (!(e instanceof JsonLineError)) throw e;
    return { problems: [{ code: e.code, line: e.line }] };
  }
  const shape = shapeProblems(schema, root, 'file');
  const problems = (shape.length ? shape : rules(root)).sort((a, b) => a.line - b.line);
  return problems.length ? { problems } : { problems, value: plain(root) };
}

/** @param {string} text @returns {{ problems: object[], list?: { mode: string, questions: object[], unknownPhrases?: string[] } }} `list` only without a problem */
export function parseQuestions(text) {
  const { problems, value } = read(text, SCHEMA, (root) => [...repeatedIds(root.members.get('questions').items), ...questionProblems(root)]);
  if (!value) return { problems };
  const list = applyDefaults(SCHEMA, value);
  return { problems, list: { ...list, questions: list.questions.map((q) => applyDefaults(SCHEMA.properties.questions.items, q)) } };
}

/** Saved answers of one version of the app. @returns {{ problems: object[], answers?: { id: string, answer?: string, source?: string }[] }} */
export function parseAnswers(text) {
  const { problems, value } = read(text, SCHEMA.$defs.answers, (root) => repeatedIds(root.members.get('answers').items));
  return value ? { problems, answers: value.answers } : { problems };
}
