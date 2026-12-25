// core/takeover/workflows.mjs — T94b (#903): what the GitHub workflows of an existing project do. PURE, text only: nothing is run and no text of a workflow reaches the output,
// only names of known events and one of the fixed purposes. The core has no YAML parser at run time, so only the shapes of `on:` are read; anything else is `unknown`, never a guess.

const EVENTS = new Set(['branch_protection_rule', 'check_run', 'check_suite', 'create', 'delete', 'deployment', 'deployment_status', 'discussion', 'discussion_comment', 'fork', 'gollum', 'image_version', 'issue_comment', 'issues', 'label', 'merge_group', 'milestone', 'page_build', 'public', 'pull_request', 'pull_request_review', 'pull_request_review_comment', 'pull_request_target', 'push', 'registry_package', 'release', 'repository_dispatch', 'schedule', 'status', 'watch', 'workflow_call', 'workflow_dispatch', 'workflow_run']);
export const UNKNOWN = 'unknown';

const RUN = '(?:npm|pnpm|yarn|bun)(?:\\s+run)?\\s+';
/** `word` and later on the same line `then`. Not one regular expression with `[^\n]*`: over a long line full of `word` that takes minutes. */
const followed = (word, then) => ({ test: (body) => body.split('\n').some((l) => { const m = word.exec(l); return m !== null && then.test(l.slice(m.index + m[0].length)); }) });
/** Fixed signs of a purpose. A workflow may have more than one; none = `unknown`. Fastlane is read by `lanePurposes`; `eas build` alone only builds. */
const PURPOSES = Object.freeze({
  tests: [new RegExp(`${RUN}(?:test|lint|typecheck|check)\\b`), /\bnode\s+--test\b/, /\b(?:vitest|jest|pytest)\b/, /\bplaywright\s+test\b/, /\bflutter\s+(?:test|analyze)\b/, followed(/\bgradlew\b/, /\b(?:test|lint)/), /\bswift\s+test\b/, followed(/\bxcodebuild\b/, /\btest\b/)],
  deploy: [new RegExp(`${RUN}deploy\\b`), /\bfirebase(?:-tools\S{0,100})?\s+(?:\S+\s+){0,4}deploy\b/, /action-hosting-deploy@/i, followed(/\bvercel\b/, /--prod|\bdeploy\b/), /amondnet\/vercel-action@/, /\bnetlify\s+deploy\b/, /actions-netlify@/, /\bwrangler\s+(?:pages\s+)?deploy\b/, /cloudflare\/(?:wrangler|pages)-action@/, /actions\/deploy-pages@/, /actions-gh-pages@/, /\bdocker\s+push\b/, /docker\/build-push-action@/, /\beas\s+(?:submit|update)\b/, followed(/\beas\s+build\b/, /--auto-submit\b/), /\bgcloud\s+(?:run|app|functions)\s+(?:\S+\s+)?deploy\b/, /google-github-actions\/deploy-/],
  ai: [/anthropics\/claude-code/, /openai\/codex/, /run-gemini-cli/, /@anthropic-ai\/claude-code/, /\bclaude\s+(?:-p|--print)\b/, /\bcodex\s+exec\b/, /\b(?:ANTHROPIC|OPENAI|GEMINI)_API_KEY\b/, /\bCLAUDE_CODE_OAUTH_TOKEN\b/],
});
/** A deployment to GitHub Pages leaves no file of its own: the workflow is the sign. */
const PAGES = /actions\/deploy-pages@|actions-gh-pages@/;

/** Lanes with a usual name. Any other lane is `unknown`: its content is in the Fastfile, which is code. */
const LANES = Object.freeze({
  tests: new Set(['test', 'tests', 'unit_tests', 'ui_tests', 'run_tests', 'scan', 'lint', 'swiftlint']),
  deploy: new Set(['deploy', 'release', 'beta', 'alpha', 'production', 'publish', 'distribute', 'submit', 'supply', 'deliver', 'pilot', 'testflight', 'appstore', 'upload_to_testflight', 'upload_to_app_store', 'upload_to_play_store', 'firebase_app_distribution']),
});
/** Commands that only prepare the tool: they say nothing about the purpose. */
const LANE_SETUP = new Set(['install_plugins', 'update_plugins', 'update_fastlane', 'match']);
/** `fastlane [run] [platform] <lane>`; not `gem install fastlane …`. */
const FASTLANE = /(?<![\w.-])(?<!\b(?:install|update|add) )fastlane[ \t]+/g;
const LANE_PREFIX = new Set(['run', 'ios', 'android', 'mac']);

/** Purposes of the fastlane lanes a workflow runs. */
function lanePurposes(body) {
  const found = new Set();
  for (const m of body.matchAll(FASTLANE)) {
    const words = body.slice(m.index + m[0].length, m.index + m[0].length + 200).split('\n')[0].split(/[ \t]+/);
    let at = 0;
    while (LANE_PREFIX.has(words[at]) || /^--?\w/.test(words[at] ?? '')) at += words[at] === '--env' ? 2 : 1;
    if (!words[at] || /^[&|;)<>]/.test(words[at])) continue; // no lane named
    const lane = /^["']?(\w+)["';)]*$/.exec(words[at])?.[1];
    if (LANE_SETUP.has(lane)) continue;
    found.add(Object.keys(LANES).find((id) => LANES[id].has(lane)) ?? UNKNOWN);
  }
  return found;
}

/** Lines without comments. */
const uncomment = (text) => text.split(/\r?\n/).map((l) => { const at = /^\s*#/.test(l) ? 0 : l.search(/\s#/); return at < 0 ? l : l.slice(0, at); });
const bare = (s) => s.trim().replace(/^(["'])(.*)\1$/, '$2');
const known = (names) => [...new Set(names.map((n) => (EVENTS.has(n) ? n : UNKNOWN)))];

/** Events of `on:` (scalar, `[a, b]`, a block list or a block map). Anything else, or a name GitHub does not have, is `unknown`. */
export function triggersOf(text) {
  const lines = uncomment(text);
  const at = lines.findIndex((l) => /^(?:on|"on"|'on')\s*:/.test(l));
  if (at < 0) return [UNKNOWN];
  let head = lines[at].slice(lines[at].indexOf(':') + 1).trim();
  if (head.startsWith('[')) {
    const end = head.includes(']') ? at : lines.findIndex((l, i) => i > at && l.includes(']'));
    if (end < 0) return [UNKNOWN];
    head = [head, ...lines.slice(at + 1, end + 1).map((l) => l.trim())].join(' ');
    if (!/^\[[^[\]]*\]$/.test(head)) return [UNKNOWN];
    const names = head.slice(1, -1).split(',').map(bare).filter(Boolean);
    return names.length ? known(names) : [UNKNOWN];
  }
  if (head) return known([bare(head)]); // a flow map `{ push: … }` is no event name, so it ends as unknown
  const names = [];
  let indent = null;
  for (const line of lines.slice(at + 1)) {
    if (!line.trim()) continue;
    const depth = line.length - line.trimStart().length;
    const item = /^\s*-\s/.test(line) ? line.trim().slice(1) : null;
    if (depth === 0 && item === null) break;
    indent ??= depth;
    if (depth < indent) break;
    if (depth > indent) continue;
    names.push(bare(item ?? line.split(':')[0]));
  }
  return names.length ? known(names) : [UNKNOWN];
}

export function purposesOf(text) {
  const body = uncomment(text).join('\n').replace(/\\\n[ \t]*/g, ' '); // a command continued on the next line is one command
  const lanes = lanePurposes(body.split('\n').filter((l) => !/^\s*(?:-\s+)?name\s*:/.test(l)).join('\n')); // a name is prose
  const found = Object.entries(PURPOSES).filter(([id, res]) => lanes.has(id) || res.some((re) => re.test(body))).map(([id]) => id);
  if (lanes.has(UNKNOWN)) found.push(UNKNOWN);
  return found.length ? found : [UNKNOWN];
}

const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;

/** @returns {{ workflows: { path: string, triggers: string[], purposes: string[] }[], pagesFiles: string[] }} */
export function findWorkflows({ files, read }) {
  const pagesFiles = [];
  const workflows = files.filter((f) => WORKFLOW.test(f)).map((path) => {
    const text = read(path);
    if (text === undefined) return { path, triggers: [UNKNOWN], purposes: [UNKNOWN] };
    if (PAGES.test(uncomment(text).join('\n'))) pagesFiles.push(path);
    return { path, triggers: triggersOf(text), purposes: purposesOf(text) };
  });
  return { workflows, pagesFiles };
}
