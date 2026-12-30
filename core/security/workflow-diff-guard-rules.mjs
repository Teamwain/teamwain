// Ported from <upstream> scripts/ops/lib/workflow-diff-guard.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/workflow-diff-guard-rules.mjs - guard of the `.github/workflows/**` diff for the repair routine: pure function over a unified diff (logic 1:1; inner comments stay in the upstream language).
// ČISTÁ funkce nad unified diffem (`git diff --no-renames`). Opravář smí ve workflow opravit logiku (`if:`, `needs:`, `run:`,
// `timeout-minutes`, komentáře), NIKDY ne práva: každý přidaný / odebraný řádek se hledanými vzory = odmítnuto.
// Fail closed: nečitelný diff, nový / smazaný / přejmenovaný / binární soubor, soubor mimo workflowy, nesedící počty řádků v hunku = odmítnuto.
//
// POUCENI(#1097): draft PR ze stejného repa spouští workflowy se secrety — změna `permissions`, `on:`, `secrets`, `environment`,
// `uses:`, `runs-on` nebo nový host je eskalace práv bez člověka. Odebraný řádek se hlídá stejně (smazané `permissions` = výchozí práva).
// Test: scripts/ops/__tests__/workflow-diff-guard.test.mjs (včetně skutečné opravy 2. kola #1086).

export const WORKFLOW_PREFIX = '.github/workflows/';

const PERMISSION_KEYS = ['actions', 'attestations', 'checks', 'contents', 'deployments', 'discussions', 'id-token', 'issues', 'models',
  'packages', 'pages', 'pull-requests', 'repository-projects', 'security-events', 'statuses'];
const TRIGGER_KEYS = ['on', 'push', 'pull_request', 'pull_request_target', 'pull_request_review', 'pull_request_review_comment',
  'workflow_run', 'workflow_call', 'workflow_dispatch', 'repository_dispatch', 'issue_comment', 'issues', 'schedule', 'merge_group',
  'release', 'check_run', 'check_suite', 'deployment', 'deployment_status', 'registry_package', 'discussion', 'discussion_comment'];
// Pozice klíče YAML: začátek řádku (i položka seznamu `- `) nebo uvnitř flow mappingu `{…}` / `[…]`; klíč smí být v uvozovkách (#1117 bod 1).
const KEY_POS = String.raw`(?:^\s*(?:-\s*)?|[{,[]\s*)`;
const keyRe = (keys) => new RegExp(`${KEY_POS}["']?(?:${keys.map((k) => k.replace(/[-_]/g, (m) => `\\${m}`)).join('|')})["']?\\s*:`, 'i');

/**
 * Odmítané vzory nad textem změněného řádku (bez úvodního `+` / `-`). `id` jde do důvodu i do REPORTu.
 * Pořadí = pořadí v důvodu; jeden řádek může porušit víc vzorů (hlásí se první). Citlivá slova (`uses`, `environment`, `secrets`,
 * `permissions`, `runs-on`) se hledají kdekoli v řádku — uvozovky ani flow mapping je neschovají (#1117 bod 1).
 */
export const FORBIDDEN_PATTERNS = [
  { id: 'permissions', re: /permissions/i },
  { id: 'klíč práv (contents / id-token / … : read|write|none)', re: new RegExp(`(?:^|[\\s{,[])["']?(?:${PERMISSION_KEYS.join('|')})["']?\\s*:\\s*["']?(?:read|write|none)\\b`, 'i') },
  { id: 'write-all / read-all', re: /\b(?:write|read)-all\b/i },
  { id: 'secrets', re: /secrets/i },
  { id: 'environment', re: /\benvironment\b/i },
  { id: 'spouštěč (on: / klíč události)', re: keyRe(TRIGGER_KEYS) },
  { id: 'pull_request_target', re: /\bpull_request_target\b/i },
  { id: 'workflow_run', re: /\bworkflow_run\b/i },
  { id: 'runs-on', re: /runs-on/i },
  { id: 'uses (akce / verze / znovupoužitelný workflow)', re: /\buses\b/i },
  { id: 'kontejner / služba (container: / services: / image:)', re: keyRe(['container', 'services', 'image']) },
  { id: 'GITHUB_TOKEN / github.token', re: /github[._]token|github\s*\[|toJSON\s*\(\s*github\s*\)|\$\{\{\s*github\s*\}\}/i },
  { id: 'ACTIONS_*_TOKEN', re: /ACTIONS_[A-Z_]*(?:TOKEN|URL)/i },
  // #1117 bod 2: explicitní klíč `? x` a tag na pozici klíče (`! push:`, `!<tag:…> push:`) obejdou hledání klíče.
  { id: 'YAML explicitní klíč / tag (? / !)', re: /^\s*(?:-\s*)?[?!]|:\s+![<!\w]|[{,]\s*!\S*\s+["']?[\w-]+["']?\s*:|!!\w/ },
  // #1117 bod 4: kotva `&x` vždy (i s hodnotou), alias `*x` i s textem za ním (komentář), merge `<<`.
  { id: 'YAML kotva / alias / merge (<<, &x, *x)', re: /<<\s*:|(?:^\s*(?:-\s*)?|:\s+|[{,[]\s*)[&*][\w-]/ },
  { id: 'escape v řetězci (\\x / \\u)', re: /\\[xuU][0-9A-Fa-f]/ },
];

/**
 * #1117 bod 6: vzory nad SPOJENÝMI přidanými řádky souboru (výraz rozdělený na dva řádky neprojde): síť, push, token, checkout jiné větve.
 * `\s` v regexu chytá i konec řádku.
 */
export const ADDED_JOINED_PATTERNS = [
  { id: 'gh api / pr / release / workflow / secret', re: /\bgh\s+(?:api|pr|release|workflow|secret)\b/i },
  { id: 'git push', re: /\bgit\s+push\b/i },
  { id: 'GH_TOKEN', re: /\bGH_TOKEN\b/i },
  { id: 'GITHUB_TOKEN', re: /GITHUB_TOKEN/i },
  { id: '/dev/tcp', re: /\/dev\/(?:tcp|udp)\b/i },
  { id: 'persist-credentials', re: /persist-credentials/i },
  { id: 'ref: (checkout jiné revize)', re: /\bref\s*:/i },
  { id: '${{ … secrets }}', re: /\$\{\{[^}]*secrets/i },
];

const NET_TOOL = /\b(?:curl|wget)\b/i;
const URL_HOST = /\b[a-z][a-z0-9+.-]*:\/\/(?:[^\s/@'"`]*@)?([^\s/:'"`?#)}\]]+)/gi;
const hostsOf = (text) => [...String(text).matchAll(URL_HOST)].map((m) => m[1].toLowerCase());

/** Cesta z hlavičky `diff --git a/X b/Y` (bez uvozovek; uvozovaná cesta = null → odmítnuto). */
function parseHeader(line) {
  const m = /^diff --git a\/(\S+) b\/(\S+)$/.exec(line);
  if (!m || m[1] !== m[2]) return null;
  return m[1];
}

/**
 * Rozloží unified diff na soubory. Vrací `{ files: [{ path, flags: string[], added: string[], removed: string[] }], error }`.
 * Kontroluje počty řádků každého hunku (`@@ -a,b +c,d @@`) — nesedí = error.
 */
export function parseUnifiedDiff(diff) {
  if (typeof diff !== 'string') return { files: [], error: 'diff není text' };
  const lines = diff.replace(/\r\n?/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  const files = [];
  let cur = null;
  let hunk = null; // { old, neu } zbývající řádky
  const closeHunk = () => {
    if (hunk && (hunk.old !== 0 || hunk.neu !== 0)) return `hunk v ${cur.path} má nesedící počet řádků`;
    hunk = null;
    return null;
  };
  for (const line of lines) {
    if (hunk && (hunk.old > 0 || hunk.neu > 0)) {
      const tag = line[0];
      if (tag === ' ' || line === '') { hunk.old -= 1; hunk.neu -= 1; }
      else if (tag === '-') { hunk.old -= 1; cur.removed.push(line.slice(1)); }
      else if (tag === '+') { hunk.neu -= 1; cur.added.push(line.slice(1)); }
      else if (tag === '\\') continue;
      else return { files, error: `nečekaný řádek v hunku ${cur.path}: ${line.slice(0, 60)}` };
      if (hunk.old < 0 || hunk.neu < 0) return { files, error: `hunk v ${cur.path} má nesedící počet řádků` };
      continue;
    }
    if (line.startsWith('\\')) continue; // „\ No newline at end of file“ za posledním řádkem hunku
    if (line.startsWith('diff --git ')) {
      const err = cur ? closeHunk() : null;
      if (err) return { files, error: err };
      const path = parseHeader(line);
      if (!path) return { files, error: `nečitelná hlavička: ${line.slice(0, 80)}` };
      cur = { path, flags: [], added: [], removed: [] };
      files.push(cur);
      continue;
    }
    if (!cur) return { files, error: 'diff nezačíná hlavičkou `diff --git`' };
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h) {
      const err = closeHunk();
      if (err) return { files, error: err };
      hunk = { old: h[2] === undefined ? 1 : Number(h[2]), neu: h[4] === undefined ? 1 : Number(h[4]) };
      continue;
    }
    if (hunk) return { files, error: `řádek mimo hunk v ${cur.path}: ${line.slice(0, 60)}` };
    if (/^new file mode/.test(line) || line === '--- /dev/null') cur.flags.push('nový soubor');
    else if (/^deleted file mode/.test(line) || line === '+++ /dev/null') cur.flags.push('smazaný soubor');
    else if (/^(?:rename|copy) (?:from|to) /.test(line) || /^similarity index/.test(line)) cur.flags.push('přejmenování / kopie');
    else if (/^(?:old|new) mode /.test(line)) cur.flags.push('změna módu');
    else if (/^Binary files |^GIT binary patch/.test(line)) cur.flags.push('binární soubor');
    else if (/^index [0-9a-f]+\.\.[0-9a-f]+/.test(line) || /^--- a\//.test(line) || /^\+\+\+ b\//.test(line)) continue;
    else return { files, error: `nečitelný řádek hlavičky v ${cur.path}: ${line.slice(0, 60)}` };
  }
  if (cur) {
    const err = closeHunk();
    if (err) return { files, error: err };
  }
  return { files, error: null };
}

/**
 * Posoudí diff workflowů. `{ ok, reasons: string[], files: string[], changed: number }`.
 * Prázdný diff = ok (žádná změna workflow). Text diffu se nikdy nevykonává, jen se porovnává se vzory.
 */
export function checkWorkflowDiff(diff) {
  const reasons = [];
  if (typeof diff !== 'string') return { ok: false, reasons: ['diff není text (fail closed)'], files: [], changed: 0 };
  if (diff.trim() === '') return { ok: true, reasons: [], files: [], changed: 0 };
  const parsed = parseUnifiedDiff(diff);
  if (parsed.error) return { ok: false, reasons: [`nečitelný diff: ${parsed.error} (fail closed)`], files: parsed.files.map((f) => f.path), changed: 0 };
  let changed = 0;
  for (const f of parsed.files) {
    if (!f.path.startsWith(WORKFLOW_PREFIX) || f.path.includes('..')) reasons.push(`${f.path}: soubor mimo ${WORKFLOW_PREFIX}`);
    for (const flag of new Set(f.flags)) reasons.push(`${f.path}: ${flag} — odmítnuto`);
    const removedHosts = new Set(f.removed.flatMap(hostsOf));
    const removedTrim = new Set(f.removed.map((l) => l.trim()));
    for (const [sign, list] of [['+', f.added], ['-', f.removed]]) {
      for (const text of list) {
        changed += 1;
        const hit = FORBIDDEN_PATTERNS.find((p) => p.re.test(text));
        if (hit) { reasons.push(`${f.path}: ${sign} „${text.trim().slice(0, 80)}“ — ${hit.id}`); continue; }
        if (sign !== '+') continue;
        const newHosts = hostsOf(text).filter((h) => !removedHosts.has(h));
        if (newHosts.length > 0) { reasons.push(`${f.path}: + „${text.trim().slice(0, 80)}“ — nový host ${newHosts.join(', ')}`); continue; }
        if (NET_TOOL.test(text) && hostsOf(text).length === 0 && !removedTrim.has(text.trim())) {
          reasons.push(`${f.path}: + „${text.trim().slice(0, 80)}“ — curl / wget bez ověřitelného hostu`);
        }
      }
    }
    const joined = f.added.join('\n');
    for (const p of ADDED_JOINED_PATTERNS) if (p.re.test(joined)) reasons.push(`${f.path}: přidané řádky — ${p.id}`);
    if (f.added.length === 0 && f.removed.length === 0 && f.flags.length === 0) reasons.push(`${f.path}: soubor bez hunku — nečitelné (fail closed)`);
  }
  return { ok: reasons.length === 0, reasons, files: parsed.files.map((f) => f.path), changed };
}

/** Řádky výstupu CLI (stejné pro REPORT Opraváře). */
export function formatVerdict(v, { base, head } = {}) {
  const range = base && head ? ` ${base.slice(0, 12)}..${head.slice(0, 12)}` : '';
  if (v.ok) return [`✅ workflow-diff-guard${range}: OK — ${v.files.length} soubor(ů) workflow, ${v.changed} změněných řádků, žádný zakázaný vzor`];
  return [`❌ workflow-diff-guard${range}: ODMÍTNUTO (${v.reasons.length})`, ...v.reasons.map((r) => `- ${r}`)];
}
