// Ported from <upstream> scripts/release/lib/wf-veto.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// wf-veto.mjs — VETO-WF-R2A-STIN (#1358): may a workflow PR go through veto instead of a human tap?
//
// Pure rules only (no network, no fs). Input = the PR's changes under `.github/workflows/**` in the shape of
// GitHub `GET /pulls/{n}/files` (`filename`, `status`, `previous_filename`) + `patchByFile` (filename → unified diff hunks) + `tapFiles`.
// Output = `{ eligible, reasons }`; anything unknown, missing or unparsable is `eligible: false` (fail closed = tap).
//
// POUCENI(#1358): this module is in the project's `riskB.trustClosure` — a change of the rules is always a tap.
// Called only by wf-veto-verify.mjs and only with `riskB.workflowVeto === true`.
// Port (T2v2): `tapFiles` (the files of the approval / veto / captain mechanism: always a tap, the veto must not approve itself) come from the
// project config `riskB.workflowTapFiles` instead of hard-coded names. Missing / empty / invalid list = EVERY workflow is a tap (fail closed).

const WORKFLOW_PREFIX = '.github/workflows/';

/** Entry of `riskB.workflowTapFiles`: a glob over the lowercased file name (`*` = any run, `?` = one char) or a regex written `/body/` or `/body/i` (always case-insensitive: the name is lowercased, so a case-sensitive pattern with capitals could never match = fail open). */
const MAX_TAP_ENTRY = 200;
const MAX_TAP_ENTRIES = 100;

function compileTapEntry(entry) {
  if (typeof entry !== 'string' || entry.trim() === '' || entry.length > MAX_TAP_ENTRY) return null;
  const rx = /^\/(.+)\/(i?)$/.exec(entry);
  try {
    if (rx) return new RegExp(rx[1], 'i');
    if (entry.includes('/') || entry.includes('\\')) return null; // file names only (matched against the base name)
    return new RegExp(`^${entry.toLowerCase().replace(/[.+^${}()|[\]]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
  } catch {
    return null;
  }
}

/**
 * `riskB.workflowTapFiles` → compiled matchers, or `null` when missing / not an array / empty / too long / any entry invalid (fail closed:
 * the caller then treats every workflow as a tap). One bad entry invalidates the whole list — a silently dropped entry would open a veto path.
 */
export function compileTapFiles(list) {
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_TAP_ENTRIES) return null;
  const out = list.map(compileTapEntry);
  return out.every(Boolean) ? out : null;
}

/** The valid entries of `list` as a plain string array, `[]` when the list does not pass `compileTapFiles` (used by `normalizeRiskB`). */
export const validTapFiles = (list) => (compileTapFiles(list) ? [...list] : []);

// Forbidden in any added or removed line (line lowercased, so `Secrets:` = `secrets:`; `\s*` = spaces around `:` / `.`).
const forbidden = [
  [/permissions/, 'permissions'],
  [/secrets/, 'secrets (secrets. / secrets: / secrets[ / inherit)'],
  [/environment/, 'environment'],
  [/pull_request_target/, 'pull_request_target'],
  [/workflow_run/, 'workflow_run'],
  [/id[-_]token/, 'id-token'],
  [/github_token/, 'GITHUB_TOKEN'],
  [/github\s*(\.\s*token\b|\[\s*['"]token)/, 'github.token'],
  [/captain_workflows_token/, 'CAPTAIN_WORKFLOWS_TOKEN'],
  [/runs-on/, 'runs-on'],
  [/\buses\s*:/, 'uses:'],
  [/docker:\/\//, 'docker:// (obraz akce)'],
  [/[a-z0-9_.-]+\/[a-z0-9_.-]+(?:\/[^\s@'"]*)?@[a-z0-9_.\/-]+/, 'odkaz na akci owner/repo@ref'],
  [/\b(?:actions|attestations|checks|contents|deployments|discussions|issues|models|packages|pages|pull-requests|repository-projects|security-events|statuses)\s*:\s*['"]?(?:read|write|none)\b/, 'rozsah oprávnění (scope: read|write|none)'],
  [/\b(?:read|write)-all\b/, 'read-all / write-all'],
  [/<<\s*:/, 'YAML merge klíč <<:'],
  [/(?:^|[\s:,[{-])[&*][a-z0-9_-]+/, 'YAML kotva / alias (&x, *x)'],
];

// A changed line under one of these keys (or being one) changes rights, triggers, runner or code from outside → tap.
const sensitiveKeys = new Set(['permissions', 'secrets', 'environment', 'runs-on', 'on', 'container', 'services', 'uses']);

// Step item (`- name:` …): never nested in a sensitive key (those are mappings / string lists) → ancestry resolved here.
const stepItem = /^\s*-\s+(?:name|run|id|if|shell|working-directory|continue-on-error|timeout-minutes|env|with)\s*:/i;
const hunkHeader = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;

const indentOf = (s) => /^ */.exec(s)[0].length;
const isBlankOrComment = (s) => s.trim() === '' || s.trim().startsWith('#');

/** Mapping key of a YAML line (`key:` / `- key:` / `"key":`), lowercased; null if the line is not a key. */
export function keyOf(line) {
  const m = /^\s*(?:-\s+)?(["']?)([A-Za-z0-9_.-]+)\1\s*:(?:\s|$)/.exec(line);
  return m ? m[2].toLowerCase() : null;
}

/** Unified diff → hunks of `{ sign, text }` (sign ' ' | '+' | '-'); null = unparsable (no hunk, bad prefix, counts do not match). */
export function parsePatch(patch) {
  if (typeof patch !== 'string' || patch.trim() === '') return null;
  const lines = patch.replace(/\r\n/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  const hunks = [];
  let cur = null;
  for (const line of lines) {
    const h = hunkHeader.exec(line);
    if (h) {
      if (cur && (cur.oldLeft !== 0 || cur.newLeft !== 0)) return null;
      cur = { lines: [], oldLeft: h[1] === undefined ? 1 : Number(h[1]), newLeft: h[2] === undefined ? 1 : Number(h[2]) };
      hunks.push(cur);
      continue;
    }
    if (!cur) return null; // text before the first hunk (file headers, "Binary files …") = not a GitHub patch
    if (line.startsWith('\\')) continue; // "\ No newline at end of file"
    const sign = line === '' ? ' ' : line[0];
    if (sign !== ' ' && sign !== '+' && sign !== '-') return null;
    if (sign !== '+') cur.oldLeft -= 1;
    if (sign !== '-') cur.newLeft -= 1;
    cur.lines.push({ sign, text: line.slice(1) });
  }
  if (hunks.length === 0 || (cur && (cur.oldLeft !== 0 || cur.newLeft !== 0))) return null;
  return hunks;
}

/** Problems of one changed line: forbidden words, sensitive key, odd syntax, and its parents visible in the hunk (`side` = old or new view). */
function lineProblems(side, i) {
  const text = side[i].text;
  const low = text.toLowerCase();
  const out = [];
  for (const [re, label] of forbidden) if (re.test(low)) out.push(`obsahuje ${label}`);
  if (/^\t/.test(text) || /^ *-\s*\t/.test(text)) out.push('tabulátor v odsazení');
  if (/^\s*(?:-\s+)?\?(?:\s|$)/.test(text)) out.push('složený klíč YAML (?)');
  if (/^\s*(?:-\s+)?"[^"]*\\/.test(text)) out.push('escapovaný klíč YAML');
  const own = keyOf(text);
  if (own && sensitiveKeys.has(own)) out.push(`mění klíč ${own}`);
  if (out.length > 0 || isBlankOrComment(text)) return out;
  // Ancestry: walk up to the step item or to the top level; a sensitive parent (e.g. `contents: write` under unchanged `permissions:`) = tap.
  if (stepItem.test(text) || indentOf(text) === 0) return out;
  let level = indentOf(text);
  for (let j = i - 1; j >= 0; j -= 1) {
    const up = side[j].text;
    if (isBlankOrComment(up) || indentOf(up) >= level) continue;
    const key = keyOf(up);
    if (key && sensitiveKeys.has(key)) return [`leží pod klíčem ${key}`];
    if (stepItem.test(up)) return out;
    level = indentOf(up);
    if (level === 0) return out;
  }
  return ['nadřazený klíč není v diffu vidět (nejde vyloučit permissions / secrets / runs-on)'];
}

/** Problems of one parsed patch: every `+` line in the new view, every `-` line in the old view. */
function patchProblems(hunks) {
  const out = [];
  let changed = 0;
  for (const hunk of hunks) {
    for (const [mark, view] of [['+', hunk.lines.filter((l) => l.sign !== '-')], ['-', hunk.lines.filter((l) => l.sign !== '+')]]) {
      view.forEach((l, i) => {
        if (l.sign !== mark) return;
        changed += 1;
        for (const p of lineProblems(view, i)) out.push(`řádek ${mark}${l.text.trim().slice(0, 60)}: ${p}`);
      });
    }
  }
  if (changed === 0) out.push('patch nemá žádný změněný řádek');
  return out;
}

const isWorkflowPath = (f) => typeof f === 'string' && f.startsWith(WORKFLOW_PREFIX) && f.length > WORKFLOW_PREFIX.length
  && !f.includes('\\') && !f.split('/').some((seg) => seg === '..' || seg === '.' || seg === '');

/**
 * May this workflow PR go through veto (no tap)? `files` = changes under `.github/workflows/**` only
 * (`[{ filename, status, previous_filename? }]`), `patchByFile` = `{ [filename]: patch }` (or a Map), `tapFiles` = `riskB.workflowTapFiles` (see compileTapFiles).
 * @returns {{ eligible: boolean, reasons: string[] }} reasons = why not (empty when eligible)
 */
/** Max base-name length tested against `workflowTapFiles` regexes (port fix, review PR #67). */
export const MAX_TAP_NAME = 100;

export function workflowVetoEligible({ files, patchByFile, tapFiles } = {}) {
  const reasons = [];
  if (!Array.isArray(files) || files.length === 0) return { eligible: false, reasons: ['seznam změn workflow chybí nebo je prázdný'] };
  const taps = compileTapFiles(tapFiles);
  if (!taps) return { eligible: false, reasons: ['riskB.workflowTapFiles chybí nebo je neplatné — každý workflow je klepnutí'] };
  const patchOf = (f) => (patchByFile instanceof Map ? patchByFile.get(f)
    : patchByFile && typeof patchByFile === 'object' && Object.hasOwn(patchByFile, f) ? patchByFile[f] : undefined);
  for (const file of files) {
    const name = file && typeof file === 'object' ? file.filename : undefined;
    if (typeof name !== 'string') { reasons.push('položka seznamu bez filename'); continue; }
    if (!isWorkflowPath(name)) { reasons.push(`${name}: soubor mimo .github/workflows/**`); continue; }
    const base = name.slice(name.lastIndexOf('/') + 1).toLowerCase();
    // Port fix (review PR #67): config regexes are matched against an author-chosen name → cap its length (ReDoS = captain outage); longer = tap.
    if (base.length > MAX_TAP_NAME) { reasons.push(`${name}: jméno workflowu delší než ${MAX_TAP_NAME} znaků — klepnutí`); continue; }
    if (taps.some((re) => re.test(base))) { reasons.push(`${name}: mechanismus schvalování / veta / kapitána nebo workflow s identitou / tajemstvím / zápisem — vždy klepnutí`); continue; }
    const status = file.status;
    if (status === 'removed') { reasons.push(`${name}: smazání workflow`); continue; }
    if (status === 'renamed' || status === 'copied' || (file.previous_filename && file.previous_filename !== name)) { reasons.push(`${name}: přejmenování / kopie workflow`); continue; }
    if (status !== 'modified' && status !== 'added') { reasons.push(`${name}: stav „${status ?? 'chybí'}“ nelze posoudit`); continue; }
    const patch = patchOf(name);
    if (typeof patch !== 'string' || patch.trim() === '') { reasons.push(`${name}: patch chybí (binární nebo příliš velký soubor)`); continue; }
    const hunks = parsePatch(patch);
    if (!hunks) { reasons.push(`${name}: patch nejde přečíst`); continue; }
    for (const p of patchProblems(hunks)) reasons.push(`${name}: ${p}`);
  }
  return { eligible: reasons.length === 0, reasons };
}
