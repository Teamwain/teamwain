// build-codemagic: what is risky in a `codemagic.yaml` (T95c3, #927). Pure text reading for doctor: no YAML library is a runtime dependency here, so this knows just the block style people write
// (anchors and aliases included). What it cannot read gives no finding; it never says a recipe is right.
/** `environment` keys whose value is a version. */
const VERSION_KEYS = ['flutter', 'xcode', 'cocoapods', 'java', 'node'];
/** An exact version; `fvm` = the exact version is in `.fvmrc`. Flutter and Xcode need at least two parts (`27` alone moves with every image). */
const pinned = (key, v) => (key === 'flutter' && v === 'fvm') || (/^v?\d+(\.\d+)*$/.test(v) && (!['flutter', 'xcode'].includes(key) || v.includes('.')));
const EVERY_CHANGE = /^(?:push|pull_request(?:_labeled)?)$/;
const ANDROID_BUILD = /\bflutter build (?:appbundle|aab|apk)\b|\bgradlew\b/;
const IOS_BUILD = /\bflutter build (?:ipa|ios)\b|\bxcodebuild\b|\bxcode-project["']? build-ipa\b/;
const ALIAS = /(^|[:-][ \t]+)\*([\w-]+)[ \t]*$/m;
const MAX_ALIASES = 200;

const indentOf = (line) => line.length - line.trimStart().length;
const unquote = (v) => v.trim().replace(/^(["'])(.*)\1$/, '$2');
/** Comments go away (a `#` inside quotes stays); so do empty lines. */
const strip = (text) => String(text).split(/\r?\n/).map((l) => l.replace(/^((?:[^"'#]|"[^"]*"|'[^']*'|(?<=\S)#)*?)(?:^|\s)#.*$/, '$1').trimEnd()).filter((l) => l !== '');
/** The lines after `i` that belong to it (deeper indentation). */
function blockAfter(lines, i) {
  const end = lines.findIndex((l, j) => j > i && indentOf(l) <= indentOf(lines[i]));
  return lines.slice(i + 1, end < 0 ? undefined : end);
}

/** `name -> text` of every anchor: a scalar, or the block under it. */
function anchorsOf(lines) {
  const out = new Map();
  lines.forEach((line, i) => {
    const m = /(?:^|[:-])[ \t]+&([\w-]+)(?:[ \t]+(.+))?$/.exec(line);
    if (m) out.set(m[1], m[2] ?? blockAfter(lines, i).join('\n'));
  });
  return out;
}

/** Aliases are replaced by what they name; a block goes on lines of its own. */
function expand(text, anchors) {
  let out = text;
  for (let i = 0; i < MAX_ALIASES && ALIAS.test(out); i += 1) {
    out = out.replace(ALIAS, (_, before, name) => { const v = anchors.get(name) ?? ''; return `${before}${v.includes('\n') ? '\n' : ''}${v}`; });
  }
  return out;
}

/** `[{ id, text }]`: the workflows of the file with aliases expanded. */
export function workflowsOf(text) {
  const lines = strip(text);
  const start = lines.findIndex((l) => /^workflows:$/.test(l));
  if (start < 0) return [];
  const anchors = anchorsOf(lines);
  const body = blockAfter(lines, start);
  const depth = body.length ? indentOf(body[0]) : 0;
  return body.flatMap((l, i) => {
    const id = indentOf(l) === depth ? /^\s*["']?([\w.-]+)["']?:/.exec(l)?.[1] : undefined;
    return id ? [{ id, text: expand(blockAfter(body, i).join('\n'), anchors) }] : [];
  });
}

/** Every event that starts a build: `events:` as a list of lines or in brackets. */
function eventsOf(text) {
  const lines = text.split('\n');
  return lines.flatMap((l, i) => {
    const m = /^\s*events:\s*(.*)$/.exec(l);
    if (!m) return [];
    if (m[1]) return m[1].replace(/^\[|\]$/g, '').split(',').map(unquote);
    const items = [];
    for (const next of lines.slice(i + 1)) { const it = /^\s*-\s+(\S+)$/.exec(next); if (!it) break; items.push(unquote(it[1])); }
    return items;
  });
}

const valuesOf = (text, key) => [...text.matchAll(new RegExp(`^\\s*${key}:[ \\t]*(\\S.*)$`, 'gm'))].map((m) => unquote(m[1]));

/**
 * @param {string} text the text of codemagic.yaml
 * @returns {{ code: 'unpinned'|'every-change'|'shared', workflow: string, detail: string }[]}
 */
export function recipeProblems(text) {
  return workflowsOf(text).flatMap(({ id, text: wf }) => {
    const add = (code, detail = '') => ({ code, workflow: id, detail });
    const loose = VERSION_KEYS.flatMap((k) => valuesOf(wf, k).filter((v) => !pinned(k, v)).map((v) => `${k}: ${v.slice(0, 40)}`));
    if (/\bflutter (?:build|test)\b/.test(wf) && valuesOf(wf, 'flutter').length === 0) loose.push('flutter');
    if (IOS_BUILD.test(wf) && valuesOf(wf, 'xcode').length === 0) loose.push('xcode');
    const every = eventsOf(wf).filter((e) => EVERY_CHANGE.test(e));
    return [
      ...(loose.length ? [add('unpinned', [...new Set(loose)].join(', '))] : []),
      ...(every.length ? [add('every-change', [...new Set(every)].join(', '))] : []),
      ...(ANDROID_BUILD.test(wf) && IOS_BUILD.test(wf) ? [add('shared')] : []),
    ];
  });
}

/** The lowest pinned major version of Xcode among the workflows that build an iPhone app; `null` = not known. */
export function xcodeMajor(text) {
  const majors = workflowsOf(text).filter((w) => IOS_BUILD.test(w.text)).flatMap((w) => valuesOf(w.text, 'xcode')).filter((v) => pinned('xcode', v)).map((v) => Number.parseInt(v, 10));
  return majors.length ? Math.min(...majors) : null;
}
